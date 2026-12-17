"""
Web3D Backend - 渲染引擎插件化与版本控制数据模型
Render Engine Plugin & Version Control models:

  RenderEngine        - 渲染引擎版本注册表（每个 engine_key + version 一行）
  RenderStrategy       - 渲染策略（engine_chain 按格式/设备的自定义回退链）
  RenderConfigSnapshot - 配置快照（引擎晋升/菜单绑版本时写入，支持一键回滚）
  OfficialRepo         - PlayCanvas 官方开源套件同步清单（引擎中心备份说明用，
                          记录每个上游仓库的本地路径/实际版本/commit/同步日期）

设计依据：docs/03-技术文档/OK渲染引擎插件化与后台版本控制-可行性技术方案-v1.1.md §3.2 / §3.12 / §3.13
"""
from sqlalchemy import (
    Column, String, Integer, Boolean, DateTime, BigInteger, JSON, Text, UniqueConstraint, ForeignKey,
)
from sqlalchemy.sql import func
import uuid

from app.database import Base


class RenderEngine(Base):
    """
    渲染引擎版本表
    每个 (engine_key, version) 唯一一行；引擎路径/状态/优先级/类型均存于此。
    """
    __tablename__ = "render_engines"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    engine_key = Column(String(32), nullable=False, index=True)   # iframe/spark/threepipe/playcanvas/cesium/osm
    version = Column(String(32), nullable=False)
    # ★ 可读别名（2026-08-05 新增）：后台/菜单下拉展示用，如 "官网稳定版" / "SOG实验版" / "流式引擎v2"
    #   缺省时前端回退显示 engine_key@version，避免破坏现有数据。
    display_name = Column(String(64), nullable=True)
    # ★ 业务别名（2026-08-15 新增）：渲染引擎/编辑引擎/标注引擎/转换引擎等用途标注
    alias = Column(String(64), nullable=True)
    engine_kind = Column(String(16), nullable=False, index=True)  # iframe/spark/threepipe（取代前端硬编码判断）
    viewer_path = Column(String(255), nullable=True)              # iframe 类引擎的相对路径，如 /app/supersplat-viewer26/index.html
    entry_params = Column(JSON, nullable=True, default=dict)      # 版本相关查询参数模板，如 {"model": "${url}"}
    supported_formats = Column(JSON, nullable=True, default=list) # 支持的模型格式列表
    gpu_tier = Column(String(16), nullable=True)                  # low/mid/high
    max_file_size = Column(BigInteger, nullable=True)             # 最大文件字节数
    is_active = Column(Boolean, default=True)
    status = Column(String(16), default="beta")                  # stable/beta/disabled/archived
    priority = Column(Integer, default=0)                        # 同 engine_key 内 stable 的最高 priority 优先
    checksum = Column(String(64), nullable=True)                 # 版本目录构建指纹（sha256），完整性校验
    archived_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("engine_key", "version", name="uq_render_engines_key_version"),
    )

    def to_dict(self) -> dict:
        # ★ 2026-08-06 自动 fallback：若数据库 display_name 为空（如 seed 时未填），
        #   从 INITIAL_OFFICIAL_REPOS 找同名 repo_key 的 display_name 兜底，
        #   让前端下拉和列表都能展示可读名称，不必用户手动一个个填。
        display_name = self.display_name
        if not display_name:
            for repo in INITIAL_OFFICIAL_REPOS:
                if repo.get("repo_key") == self.engine_key:
                    display_name = repo.get("display_name")
                    break
        return {
            "id": self.id,
            "engine_key": self.engine_key,
            "version": self.version,
            "display_name": display_name,
            "alias": self.alias,
            "engine_kind": self.engine_kind,
            "viewer_path": self.viewer_path,
            "entry_params": self.entry_params or {},
            "supported_formats": self.supported_formats or [],
            "gpu_tier": self.gpu_tier,
            "max_file_size": self.max_file_size,
            "is_active": self.is_active,
            "status": self.status,
            "priority": self.priority,
            "checksum": self.checksum,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class RenderStrategy(Base):
    """
    渲染策略表
    engine_chain 为 [{engine_key, version?}] 数组；version 省略时取该 engine_key 的 stable 最高 priority。
    """
    __tablename__ = "render_strategy"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name = Column(String(64), nullable=False)
    engine_chain = Column(JSON, nullable=False, default=list)
    rollout = Column(Integer, default=100)                        # 灰度百分比 0-100
    created_at = Column(DateTime, server_default=func.now())

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "engine_chain": self.engine_chain or [],
            "rollout": self.rollout,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class TenantEnginePolicy(Base):
    """
    租户引擎策略表（多租户引擎绑定控制，方案 docs/03-技术文档/多租户架构技术方案-v1.0.md §7.2）

    引擎版本(render_engines)是平台全局共享基础设施（无 tenant_id）；
    本表控制"某租户可用哪些引擎 / 某格式默认引擎"，实现按租户下发渲染能力。
    无记录 = 该租户使用全部 active 引擎（平台默认）。
    """
    __tablename__ = "tenant_engine_policy"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    tenant_id = Column(String(36), ForeignKey("tenants.id"), nullable=False, index=True)
    engine_key = Column(String(32), nullable=False, index=True)
    is_enabled = Column(Boolean, default=True)              # 该租户是否可用此引擎
    is_default = Column(Boolean, default=False)             # 该引擎作为某格式默认
    priority = Column(Integer, default=0)                   # 同格式多引擎时的优先序
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("tenant_id", "engine_key", name="uq_tenant_engine_policy"),
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "tenant_id": self.tenant_id,
            "engine_key": self.engine_key,
            "is_enabled": self.is_enabled,
            "is_default": self.is_default,
            "priority": self.priority,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class RenderConfigSnapshot(Base):
    """
    配置快照表（阶段 6 启用）
    记录 render_engines / render_strategy / nav_menus.config 的完整状态，支持一键回滚。
    """
    __tablename__ = "render_config_snapshots"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    snapshot = Column(JSON, nullable=False)                       # 三表完整状态
    reason = Column(String(255), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "snapshot": self.snapshot,
            "reason": self.reason,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


# 初始引擎 seed 清单（§3.13.2）：v1.0.0 全部 stable 作为上线基线
# ★ 2026-08-05：已移除 playcanvas/cesium/osm 死链（viewer 目录不存在 / 前端无对应引擎）。
#   避免表清空后 ensure_seed_engines 把已清理的死链重新 seed 复活。
INITIAL_ENGINES = [
    {"engine_key": "iframe",     "version": "v1.0.0", "engine_kind": "iframe",    "display_name": "Viewer26 默认 iframe 渲染器", "viewer_path": "/app/supersplat-viewer26/index.html"},
    {"engine_key": "spark",      "version": "v1.0.0", "engine_kind": "spark",     "display_name": "Spark 3D 编辑器（本地 Three.js）", "viewer_path": None},
    {"engine_key": "threepipe",  "version": "v1.0.0", "engine_kind": "threepipe", "display_name": "Threepipe 引擎（高级配置）",        "viewer_path": None},
    {"engine_key": "twin-dashboard", "version": "v0.1.0-beta", "engine_kind": "iframe", "display_name": "数字联动编辑器", "viewer_path": "/app/twin-dashboard/index.html"},
]


class OfficialRepo(Base):
    """
    PlayCanvas 官方开源套件同步清单（引擎中心「官方套件」备份说明用）
    记录每个上游仓库的本地路径、实际版本(commit)、同步日期、状态等。
    repo_key 唯一；本表只做备份说明，不承载实际渲染逻辑。
    """
    __tablename__ = "official_repos"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    repo_key = Column(String(64), nullable=False, unique=True, index=True)  # supersplat/supersplat-viewer/editor/splat-transform/engine/pcui/model-viewer
    display_name = Column(String(64), nullable=False)                        # 展示名，如 "SuperSplat 编辑器"
    upstream = Column(String(128), nullable=True)                            # 上游 GitHub 仓库地址
    repo_type = Column(String(32), nullable=True)                            # editor/viewer/toolkit/engine
    local_path = Column(String(255), nullable=True)                          # 本地源码路径（vendors/... 或 src/...）
    version = Column(String(64), nullable=True)                              # 实际同步版本号，如 v2.30.1 / v1.28.0
    commit = Column(String(64), nullable=True)                               # 上游 commit hash
    branch = Column(String(32), nullable=True, default="main")
    synced_at = Column(DateTime, nullable=True)                              # 最近同步日期
    status = Column(String(16), default="synced")                            # synced/outdated/untracked
    note = Column(Text, nullable=True)                                       # 备份说明
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "repo_key": self.repo_key,
            "display_name": self.display_name,
            "upstream": self.upstream,
            "repo_type": self.repo_type,
            "local_path": self.local_path,
            "version": self.version,
            "commit": self.commit,
            "branch": self.branch,
            "synced_at": self.synced_at.isoformat() if self.synced_at else None,
            "status": self.status,
            "note": self.note,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


# 官方套件初始 seed（基于 2026-08-05 实际同步结果）
INITIAL_OFFICIAL_REPOS = [
    {"repo_key": "supersplat", "display_name": "SuperSplat 编辑器", "upstream": "https://github.com/playcanvas/supersplat",
     "repo_type": "editor", "local_path": "vendors/supersplat", "version": "v2.32.3", "commit": "b9e3cb6",
     "status": "synced", "note": "官方高斯泼溅编辑器，2026-08-05 同步"},
    {"repo_key": "supersplat-viewer", "display_name": "SuperSplat 纯查看器", "upstream": "https://github.com/playcanvas/supersplat-viewer",
     "repo_type": "viewer", "local_path": "vendors/supersplat-viewer", "version": "v1.28.0", "commit": "5c50edf",
     "status": "synced", "note": "官方纯渲染 Viewer，支持 ?noui/?skybox/?content，实验界面候选"},
    {"repo_key": "editor", "display_name": "PlayCanvas 编辑器", "upstream": "https://github.com/playcanvas/editor",
     "repo_type": "editor", "local_path": "vendors/editor", "version": "v2.30.1", "commit": "8cf77f5",
     "status": "synced", "note": "PlayCanvas 完整编辑器"},
    {"repo_key": "splat-transform", "display_name": "splat-transform 转换库", "upstream": "https://github.com/playcanvas/splat-transform",
     "repo_type": "toolkit", "local_path": "vendors/splat-transform", "version": "v3.2.0", "commit": "8d6b801",
     "status": "synced", "note": "高斯泼溅转换工具库（PLY→SPZ/SOG）"},
    {"repo_key": "engine", "display_name": "PlayCanvas 引擎", "upstream": "https://github.com/playcanvas/engine",
     "repo_type": "engine", "local_path": "vendors/engine", "version": "v2.22.0-beta.9", "commit": "d88289f",
     "status": "synced", "note": "PlayCanvas 渲染引擎"},
    {"repo_key": "pcui", "display_name": "PlayCanvas PCUI 组件库", "upstream": "https://github.com/playcanvas/pcui",
     "repo_type": "toolkit", "local_path": "vendors/pcui", "version": "", "commit": "164587c",
     "status": "synced", "note": "PlayCanvas UI 组件库"},
    {"repo_key": "model-viewer", "display_name": "PlayCanvas 模型查看器", "upstream": "https://github.com/playcanvas/model-viewer",
     "repo_type": "viewer", "local_path": "vendors/model-viewer", "version": "", "commit": "7a46bb7",
     "status": "synced", "note": "PlayCanvas 通用模型查看器"},
]
