"""
Web3D Backend - 任务状态存储抽象层
Task Store abstraction layer for 3D generation task state persistence

支持两种后端：
- RedisTaskStore: 生产环境，持久化 + TTL
- MemoryTaskStore: 开发/降级环境，内存字典回退
"""
from abc import ABC, abstractmethod
import json
import asyncio
from pathlib import Path
from typing import Optional, Dict, List
from loguru import logger
from app.config import settings  # 统一路径真源（无循环依赖）


# ============== 运行时状态快照（.runtime.json） ==============
# 位置：<backend>/logs/opensplat/{uid}.runtime.json（2026-08-10 迁移自 models/opensplat/_logs/）
# 解决问题：task_store（内存/Redis）在重启后清空，导致训练中任务的 progress/step_info/phase 全部丢失。
# 策略：每次 update_task/set_task 时同步写轻量 JSON 快照到磁盘；
#       list_tasks / get_task_status 在内存找不到时，从 .runtime.json 恢复。
import time as _time

def _resolve_runtime_dir() -> Path:
    """解析运行时快照目录（统一指向 settings.OPENSLAT_LOGS_DIR = backend/logs/opensplat）。"""
    return Path(settings.OPENSLAT_LOGS_DIR)


def _runtime_path(uid: str) -> Path:
    """获取 {uid}.runtime.json 路径。"""
    return _resolve_runtime_dir() / f'{uid}.runtime.json'


def save_runtime_snapshot(uid: str, data: dict) -> None:
    """将任务运行时状态快照到磁盘（轻量 JSON，只含关键字段）。

    调用时机：TaskStore.update_task / set_task 内部自动调用。
    快照字段：status, progress, step_info, phase, message, task_type, device,
              total_iters, checkpoint_step, engine, updated_at。
    """
    if not uid or not isinstance(data, dict):
        return
    try:
        rt_dir = _resolve_runtime_dir()
        rt_dir.mkdir(parents=True, exist_ok=True)
        # 只持久化关键字段（排除大字段如 ai/log 内容）
        snapshot = {
            'uid': uid,
            'task_id': uid,
            'status': data.get('status', 'unknown'),
            'progress': data.get('progress', 0),
            'step_info': data.get('step_info', ''),
            'phase': data.get('phase', ''),
            'message': data.get('message', ''),
            'task_type': data.get('task_type', 'train'),
            'engine': data.get('engine', 'opensplat'),
            'device': data.get('device', 'cpu'),
            'total_iters': data.get('total_iters'),
            'checkpoint_step': data.get('checkpoint_step'),
            'updated_at': _time.strftime('%Y-%m-%d %H:%M:%S'),
        }
        # 去除 None 值
        snapshot = {k: v for k, v in snapshot.items() if v is not None}
        _runtime_path(uid).write_text(
            json.dumps(snapshot, ensure_ascii=False, indent=2),
            encoding='utf-8',
        )
    except Exception as e:
        logger.warning(f"[TaskStore] 运行时快照写入失败 {uid}: {e}")


def load_runtime_snapshot(uid: str) -> dict | None:
    """从磁盘读取运行时状态快照。

    Returns:
        快照字典（无则返回 None）。调用方应用此数据恢复内存任务或直接返回给前端。
    """
    rp = _runtime_path(uid)
    if not rp.exists():
        return None
    try:
        data = json.loads(rp.read_text(encoding='utf-8', errors='replace'))
        if isinstance(data, dict) and data.get('uid'):
            return data
    except Exception as e:
        logger.warning(f"[TaskStore] 运行时快照读取失败 {uid}: {e}")
    return None


def list_runtime_snapshots() -> list[dict]:
    """扫描 _logs/*.runtime.json，返回所有快照列表（用于 list_tasks 兜底恢复进度）。"""
    rt_dir = _resolve_runtime_dir()
    if not rt_dir.exists():
        return []
    snapshots = []
    for rf in rt_dir.glob('*.runtime.json'):
        try:
            data = json.loads(rf.read_text(encoding='utf-8', errors='replace'))
            if isinstance(data, dict) and data.get('uid'):
                snapshots.append(data)
        except Exception:
            continue
    return snapshots


def cleanup_runtime_snapshot(uid: str) -> None:
    """删除运行时快照（任务完成/取消后清理）。"""
    try:
        rp = _runtime_path(uid)
        if rp.exists():
            rp.unlink()
    except Exception:
        pass


# ============== 历史任务持久化（tasks_meta.json） ==============
# 位置：<backend>/logs/opensplat/tasks_meta.json（2026-08-10 迁移自 models/opensplat/_logs/）
# 实时任务存在内存/Redis，重启即丢；历史持久化保证重启后日志/列表不丢失。
_HISTORY_META_PATH = None


def _resolve_history_meta_path() -> Path:
    """解析 tasks_meta.json 路径（统一指向 settings.OPENSLAT_LOGS_DIR 下）。"""
    global _HISTORY_META_PATH
    if _HISTORY_META_PATH is None:
        _HISTORY_META_PATH = Path(settings.OPENSLAT_LOGS_DIR) / 'tasks_meta.json'
    return _HISTORY_META_PATH


def load_history_tasks() -> List[dict]:
    """从 tasks_meta.json 加载历史任务列表（持久化，重启不丢）。"""
    meta_file = _resolve_history_meta_path()
    if not meta_file.exists():
        return []
    try:
        data = json.loads(meta_file.read_text(encoding='utf-8', errors='replace'))
        if isinstance(data, dict):
            return [v for v in data.values() if isinstance(v, dict)]
        if isinstance(data, list):
            return [v for v in data if isinstance(v, dict)]
    except Exception as e:
        logger.warning(f"[TaskStore] 读取历史任务元数据失败: {e}")
    return []


def save_history_task(task: dict) -> None:
    """将单个任务持久化到 tasks_meta.json（按 task_id/uid 合并去重）。

    用于 opensplat 任务在 完成/失败 时自动落盘，重启后日志列表与模型列表
    仍可通过历史元数据查到任务（根因修复：原仅存内存/Redis，重启即丢）。
    """
    if not isinstance(task, dict):
        return
    tid = task.get('task_id') or task.get('uid')
    if not tid:
        return
    meta_file = _resolve_history_meta_path()
    try:
        meta_file.parent.mkdir(parents=True, exist_ok=True)
        data: Dict[str, dict] = {}
        if meta_file.exists():
            try:
                raw = json.loads(meta_file.read_text(encoding='utf-8', errors='replace'))
                if isinstance(raw, dict):
                    data = raw
            except Exception:
                data = {}
        # 合并：保留历史中本次未提供的字段（如日志文件名），仅覆盖新字段
        existing = data.get(tid, {})
        merged = dict(existing)
        merged.update(task)
        merged['task_id'] = tid
        merged.setdefault('uid', tid)
        data[tid] = merged
        meta_file.write_text(
            json.dumps(data, ensure_ascii=False, indent=2),
            encoding='utf-8',
        )
        logger.info(f"[TaskStore] 历史任务已持久化: {tid} ({merged.get('status')})")
        # ★ 单一真源：同步回填 DB（opensplat_tasks 表），保证历史终态跨重启/断网可查。
        #   原 cleanup_runtime_snapshot 只删快照文件，但 DB 才是权威真源，不能只靠快照。
        try:
            import asyncio as _asyncio
            # 尽力同步回填（非阻塞；失败不阻塞历史任务落盘）
            _asyncio.get_event_loop().create_task(_db_backfill_history_task(merged, tid))
        except Exception as _bf_e:
            logger.warning(f"[TaskStore] DB 回填历史任务失败 {tid}: {_bf_e}")
        # 清理运行时快照（任务已结束，不再需要实时恢复；DB 已承载状态）
        cleanup_runtime_snapshot(tid)
    except Exception as e:
        logger.warning(f"[TaskStore] 持久化历史任务失败 {tid}: {e}")


async def _db_backfill_history_task(task: dict, tid: str) -> None:
    """把历史任务终态回填到 opensplat_tasks 表（DB 单一真源）。"""
    try:
        from app.services.opensplat_db import upsert_task
        fields = {
            'status': task.get('status', 'completed'),
            'progress': task.get('progress', 100),
            'step_info': task.get('step_info'),
            'phase': task.get('phase'),
            'total_iters': task.get('total_iters'),
            'checkpoint_step': task.get('checkpoint_step'),
            'message': task.get('message'),
            'task_type': task.get('task_type', 'train'),
            'engine': task.get('engine', 'opensplat'),
            'device': task.get('device', 'cpu'),
            'result_url': task.get('result_url'),
            'error_detail': task.get('error_detail'),
            'ai': task.get('ai'),
            'started_at': task.get('started_at'),
            'finished_at': task.get('finished_at'),
        }
        await upsert_task(tid, {k: v for k, v in fields.items() if v is not None})
    except Exception as e:
        logger.warning(f"[TaskStore] DB 回填历史任务失败 {tid}: {e}")


# ============== 全局实例管理 ==============
_task_store_instance: Optional["TaskStore"] = None


def get_task_store() -> "TaskStore":
    """获取当前全局TaskStore实例
    
    Raises:
        RuntimeError: 如果TaskStore尚未初始化
    """
    if _task_store_instance is None:
        raise RuntimeError(
            "TaskStore not initialized. "
            "Please ensure app startup event has run."
        )
    return _task_store_instance


def set_task_store(store: "TaskStore") -> None:
    """设置全局TaskStore实例（由main.py startup调用）"""
    global _task_store_instance
    _task_store_instance = store
    logger.info(f"[TaskStore] Global instance set: {store.__class__.__name__}")


# ============== 抽象基类 ==============
class TaskStore(ABC):
    """任务状态存储抽象基类
    
    所有3D生成任务的状态读写都通过此接口，
    底层可以是Redis或内存字典。
    """

    @abstractmethod
    async def set_task(self, task_id: str, data: dict, ttl: int = 86400) -> None:
        """创建或覆盖任务状态
        
        Args:
            task_id: 任务唯一标识
            data: 任务数据字典（会被JSON序列化）
            ttl: 过期时间（秒），默认24小时
        """
        ...

    @abstractmethod
    async def get_task(self, task_id: str) -> Optional[dict]:
        """获取任务状态
        
        Args:
            task_id: 任务唯一标识
            
        Returns:
            任务数据字典，如果不存在返回None
        """
        ...

    @abstractmethod
    async def delete_task(self, task_id: str) -> None:
        """删除任务状态
        
        Args:
            task_id: 任务唯一标识
        """
        ...

    @abstractmethod
    async def update_task(self, task_id: str, updates: dict) -> None:
        """增量更新任务状态
        
        Args:
            task_id: 任务唯一标识
            updates: 需要更新的字段字典（会合并到现有数据中）
        """
        ...

    @abstractmethod
    async def list_tasks(self, limit: int = 100, offset: int = 0) -> list:
        """列出所有任务（按创建时间倒序）
        
        Args:
            limit: 返回数量上限
            offset: 偏移量（分页）
            
        Returns:
            任务字典列表（含 task_id 字段）
        """
        ...


# ============== Redis实现 ==============
class RedisTaskStore(TaskStore):
    """Redis Hash存储实现
    
    Key格式: task:{task_id}
    使用Redis Hash存储字段，支持TTL自动过期。
    """

    def __init__(self, redis_client):
        """
        Args:
            redis_client: 已连接的redis.asyncio.Redis实例
        """
        self.redis = redis_client

    async def set_task(self, task_id: str, data: dict, ttl: int = 86400) -> None:
        key = f"task:{task_id}"
        # JSON序列化整个字典存储为单个hash字段
        await self.redis.hset(key, mapping={"data": json.dumps(data, ensure_ascii=False)})
        await self.redis.expire(key, ttl)
        # ★ 同步写运行时快照到磁盘
        save_runtime_snapshot(task_id, data)
        logger.debug(f"[RedisTaskStore] SET {key} (ttl={ttl}s)")

    async def get_task(self, task_id: str) -> Optional[dict]:
        key = f"task:{task_id}"
        result = await self.redis.hget(key, "data")
        if result is None:
            return None
        # redis返回的是bytes，需要解码
        if isinstance(result, bytes):
            result = result.decode("utf-8")
        return json.loads(result)

    async def delete_task(self, task_id: str) -> None:
        key = f"task:{task_id}"
        await self.redis.delete(key)
        cleanup_runtime_snapshot(task_id)
        logger.debug(f"[RedisTaskStore] DEL {key}")

    async def update_task(self, task_id: str, updates: dict) -> None:
        key = f"task:{task_id}"
        # 先读取现有数据
        existing = await self.get_task(task_id)
        if existing is None:
            existing = {}
        # 合并更新
        existing.update(updates)
        # 写回（保留原有TTL）
        ttl = await self.redis.ttl(key)
        await self.set_task(task_id, existing, ttl=max(ttl, 60))
        logger.debug(f"[RedisTaskStore] UPDATE {key} fields={list(updates.keys())}")

    async def list_tasks(self, limit: int = 100, offset: int = 0) -> list:
        """Redis 实现：SCAN 枚举所有 task:* key 并读取数据。"""
        tasks = []
        async for key in self.redis.scan_iter(match="task:*", count=200):
            task_id = key[len("task:"):] if isinstance(key, str) else key.decode("utf-8")[len("task:"):]
            data = await self.get_task(task_id)
            if data is not None:
                item = dict(data)
                item["task_id"] = task_id
                tasks.append(item)
        # 按创建时间倒序（无 created_at 的排后面）
        tasks.sort(key=lambda t: t.get("created_at", ""), reverse=True)
        return tasks[offset: offset + limit]


# ============== 内存回退实现 ==============
class MemoryTaskStore(TaskStore):
    """内存字典实现（向后兼容 / Redis不可用时降级）
    
    与原有的 task_status = {} 行为完全一致，
    但实现了TaskStore接口，可无缝替换。
    """

    def __init__(self):
        self._store: Dict[str, dict] = {}
        self._lock = asyncio.Lock()

    async def set_task(self, task_id: str, data: dict, ttl: int = 86400) -> None:
        # 内存实现忽略TTL，但保留接口一致性
        async with self._lock:
            self._store[task_id] = data.copy()
        # ★ 同步写运行时快照到磁盘（重启后可恢复）
        save_runtime_snapshot(task_id, data)
        logger.debug(f"[MemoryTaskStore] SET task:{task_id}")

    async def get_task(self, task_id: str) -> Optional[dict]:
        async with self._lock:
            data = self._store.get(task_id)
            return data.copy() if data is not None else None

    async def delete_task(self, task_id: str) -> None:
        async with self._lock:
            self._store.pop(task_id, None)
        # 清理磁盘快照
        cleanup_runtime_snapshot(task_id)
        logger.debug(f"[MemoryTaskStore] DEL task:{task_id}")

    async def update_task(self, task_id: str, updates: dict) -> None:
        async with self._lock:
            if task_id not in self._store:
                self._store[task_id] = {}
            self._store[task_id].update(updates)
            merged = self._store[task_id]
        # ★ 同步写运行时快照到磁盘（训练中 progress/step_info/phase 持久化）
        save_runtime_snapshot(task_id, merged)
        logger.debug(f"[MemoryTaskStore] UPDATE task:{task_id} fields={list(updates.keys())}")

    async def list_tasks(self, limit: int = 100, offset: int = 0) -> list:
        async with self._lock:
            tasks = []
            for task_id, data in self._store.items():
                item = dict(data)
                item["task_id"] = task_id
                tasks.append(item)
        tasks.sort(key=lambda t: t.get("created_at", ""), reverse=True)
        return tasks[offset: offset + limit]
