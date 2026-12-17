"""
GPU 内存池管理：固定页表 + LRU 淘汰 + 预算分配

参考 Spark 2.0 的虚拟内存架构：
- 固定 16M 泼溅页表
- 64K splats 为一页
- LRU 淘汰低优先级页面
"""
import time
import threading
from dataclasses import dataclass
from typing import Dict, Optional
from loguru import logger


@dataclass
class PageEntry:
    """内存页面条目"""
    page_id: str          # 页面唯一 ID (model_id + 偏移)
    model_id: str         # 所属模型
    splat_count: int      # 页面包含的 splat 数
    priority: float = 0.0 # 动态优先级
    last_access: float = 0.0  # 最后访问时间戳
    size_bytes: int = 0   # 内存占用

    def touch(self):
        """更新访问时间"""
        self.last_access = time.time()
        # 每次访问提升优先级
        self.priority = min(1.0, self.priority + 0.1)

    def decay_priority(self):
        """随时间衰减优先级"""
        elapsed = time.time() - self.last_access
        self.priority = max(0.0, self.priority - elapsed * 0.001)


@dataclass
class MemoryPoolConfig:
    """内存池配置"""
    max_pages: int = 256         # 最大页数 (256 × 64K = 16M splats)
    page_size: int = 65536       # 每页 splat 数 (64K)
    eviction_threshold: float = 0.8  # 触发淘汰的阈值 (80% 满)
    verbose: bool = False

    @property
    def max_splats(self) -> int:
        return self.max_pages * self.page_size


class MemoryPool:
    """
    全局 GPU 内存池单例
    
    管理所有模型的 splat 内存分页，支持：
    - LRU 淘汰
    - 优先级调度
    - 动态预算分配
    - 访问统计
    """

    _instance = None
    _lock = threading.Lock()

    def __new__(cls):
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = super().__new__(cls)
                    cls._instance._initialized = False
        return cls._instance

    def __init__(self):
        if getattr(self, '_initialized', False):
            return
        self._initialized = True
        self._lock = threading.Lock()
        self._pages: Dict[str, PageEntry] = {}
        self._config = MemoryPoolConfig()
        self._model_budgets: Dict[str, float] = {}
        self._stats = {
            "hits": 0,
            "misses": 0,
            "evictions": 0,
            "page_ins": 0,
        }
        self._decay_thread = threading.Thread(target=self._decay_loop, daemon=True)
        self._decay_thread.start()
        logger.info(f"MemoryPool initialized: {self._config}")

    # ====== 配置 ======

    def configure(self, max_pages: int = None, page_size: int = None, threshold: float = None):
        """更新配置"""
        if max_pages is not None:
            self._config.max_pages = max_pages
        if page_size is not None:
            self._config.page_size = page_size
        if threshold is not None:
            self._config.eviction_threshold = threshold
        logger.info(f"MemoryPool configured: {self._config}")

    def get_config(self) -> dict:
        return {
            "max_pages": self._config.max_pages,
            "page_size": self._config.page_size,
            "max_splats": self._config.max_splats,
            "eviction_threshold": self._config.eviction_threshold,
        }

    # ====== 页面管理 ======

    def access(self, page_id: str) -> bool:
        """访问一个页面，返回是否在内存中（hit/miss）"""
        with self._lock:
            if page_id in self._pages:
                self._pages[page_id].touch()
                self._stats["hits"] += 1
                return True
            self._stats["misses"] += 1
            return False

    def load(self, page_id: str, model_id: str, splat_count: int, priority: float = 0.5) -> bool:
        """
        加载一个页面到内存池
        如果池满，触发 LRU 淘汰
        """
        with self._lock:
            if page_id in self._pages:
                self._pages[page_id].touch()
                return True

            # 检查是否超过淘汰阈值
            if len(self._pages) >= self._config.max_pages * self._config.eviction_threshold:
                self._evict_lru()

            if len(self._pages) >= self._config.max_pages:
                # 强制淘汰一个页面
                self._evict_lru(force=True)

            if len(self._pages) < self._config.max_pages:
                self._pages[page_id] = PageEntry(
                    page_id=page_id,
                    model_id=model_id,
                    splat_count=splat_count,
                    priority=priority,
                    last_access=time.time(),
                    size_bytes=splat_count * 48,  # 每个 splat ~48 bytes
                )
                self._stats["page_ins"] += 1
                return True

            return False

    def unload(self, page_id: str) -> bool:
        """从内存池卸载一个页面"""
        with self._lock:
            if page_id in self._pages:
                del self._pages[page_id]
                return True
            return False

    def unload_model(self, model_id: str) -> int:
        """卸载一个模型的所有页面"""
        count = 0
        with self._lock:
            to_remove = [pid for pid, page in self._pages.items() if page.model_id == model_id]
            for pid in to_remove:
                del self._pages[pid]
                count += 1
        return count

    # ====== LRU 淘汰 ======

    def _evict_lru(self, force: bool = False) -> Optional[str]:
        """
        LRU 淘汰：淘汰优先级最低 + 最久未访问的页面
        返回被淘汰的 page_id
        """
        if not self._pages:
            return None

        # 按 (优先级, 最后访问时间) 排序
        sorted_pages = sorted(
            self._pages.items(),
            key=lambda item: (item[1].priority, item[1].last_access)
        )

        if force or len(self._pages) >= self._config.max_pages:
            victim_id, victim = sorted_pages[0]
            del self._pages[victim_id]
            self._stats["evictions"] += 1
            if self._config.verbose:
                logger.debug(f"LRU evicted: {victim_id} (p={victim.priority:.2f}, age={time.time()-victim.last_access:.0f}s)")
            return victim_id
        return None

    def _decay_loop(self):
        """后台线程：每 30 秒衰减所有页面优先级"""
        while True:
            time.sleep(30)
            with self._lock:
                for page in self._pages.values():
                    page.decay_priority()

    # ====== 模型预算 ======

    def set_budget(self, model_id: str, budget_millions: float):
        """设置模型的 splat 预算（百万）"""
        self._model_budgets[model_id] = budget_millions

    def get_budget(self, model_id: str) -> float:
        """获取模型分配的预算"""
        return self._model_budgets.get(model_id, 1.0)

    # ====== 状态 & 统计 ======

    def status(self) -> dict:
        with self._lock:
            return {
                "config": self.get_config(),
                "used_pages": len(self._pages),
                "used_splats": sum(p.splat_count for p in self._pages.values()),
                "usage_percent": round(len(self._pages) / self._config.max_pages * 100, 1),
                "models_in_pool": len(set(p.model_id for p in self._pages.values())),
                "stats": {**self._stats},
                "hit_rate": round(
                    self._stats["hits"] / (self._stats["hits"] + self._stats["misses"]) * 100, 1
                    if (self._stats["hits"] + self._stats["misses"]) > 0 else 0
                ),
            }

    def reset_stats(self):
        with self._lock:
            self._stats = {"hits": 0, "misses": 0, "evictions": 0, "page_ins": 0}

    def reset(self):
        with self._lock:
            self._pages.clear()
            self._model_budgets.clear()
            self.reset_stats()


# 全局单例
memory_pool = MemoryPool()
