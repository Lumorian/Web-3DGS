"""
Web3D Backend - 渲染引擎插件化与版本控制 API
Render Engine Plugin & Version Control API endpoints.

依据：docs/03-技术文档/OK渲染引擎插件化与后台版本控制-可行性技术方案-v1.1.md
  - GET   /api/v1/render-engines        列表（可按 status 过滤）
  - POST  /api/v1/render-engines        注册新引擎版本
  - POST  /api/v1/render-engines/{id}/clone   复制引擎（物理复制 viewer 目录 + 注册新引擎）
  - GET   /api/v1/render-strategy       策略列表
  - POST  /api/v1/render-strategy       新增/更新策略
阶段 1 仅提供读取 + 注册能力；晋升/回滚 UI 在阶段 5/6 接入。
"""
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Any, Dict, List, Optional
import uuid
import os
import shutil
import re

from app.database import get_db
from app.models.render_engine import (
    RenderEngine, RenderStrategy, RenderConfigSnapshot, INITIAL_ENGINES,
    TenantEnginePolicy,
)
from loguru import logger

router = APIRouter()


# ---------- 阶段 6：配置快照 ----------
async def capture_snapshot(db: AsyncSession, reason: str) -> None:
    """
    写入一条 render_config_snapshots，记录当前 render_engines + render_strategy 全量状态。
    在「晋升 / 绑版本 / 策略变更 / 下线」等写操作后调用，支持一键回滚（§3.6-4）。
    """
    eng_rows = (await db.execute(select(RenderEngine))).scalars().all()
    strat_rows = (await db.execute(select(RenderStrategy))).scalars().all()
    snapshot = {
        "engines": [r.to_dict() for r in eng_rows],
        "strategies": [r.to_dict() for r in strat_rows],
    }
    db.add(RenderConfigSnapshot(snapshot=snapshot, reason=reason))
    # 与后续写操作同事务提交，故此处不单独 commit
    logger.info(f"📸 配置快照已记录：{reason}（engines={len(eng_rows)}, strategies={len(strat_rows)}）")

# 合法枚举值（与前端 resolveViewer / EngineManager 的 KNOWN_ENGINES 对齐）
VALID_STATUS = {"stable", "beta", "disabled", "archived"}
VALID_ENGINE_KIND = {"iframe", "spark", "threepipe", "aholo", "mkkellogg", "playcanvas"}
VALID_GPU_TIER = {"low", "mid", "high"}


# ---------- Pydantic 模型 ----------
class RenderEngineCreate(BaseModel):
    engine_key: str = Field(..., min_length=1, max_length=32)
    version: str = Field(..., min_length=1, max_length=32)
    display_name: Optional[str] = Field(None, max_length=64)  # ★ 可读别名，如 "官网稳定版"
    alias: Optional[str] = Field(None, max_length=64)          # ★ 业务别名，如 渲染引擎/编辑引擎/标注引擎/转换引擎
    engine_kind: str = Field(..., max_length=16)   # iframe/spark/threepipe
    viewer_path: Optional[str] = Field(None, max_length=255)
    entry_params: Optional[Dict[str, Any]] = None
    supported_formats: Optional[List[str]] = None
    gpu_tier: Optional[str] = None
    max_file_size: Optional[int] = Field(None, ge=0)
    status: str = "beta"                            # stable/beta/disabled/archived
    priority: int = Field(0, ge=0)
    checksum: Optional[str] = Field(None, max_length=64)

    @field_validator("status")
    @classmethod
    def _check_status(cls, v: str) -> str:
        if v not in VALID_STATUS:
            raise ValueError(f"status 必须是 {sorted(VALID_STATUS)} 之一，收到: {v}")
        return v

    @field_validator("engine_kind")
    @classmethod
    def _check_kind(cls, v: str) -> str:
        if v not in VALID_ENGINE_KIND:
            raise ValueError(f"engine_kind 必须是 {sorted(VALID_ENGINE_KIND)} 之一，收到: {v}")
        return v

    @field_validator("gpu_tier")
    @classmethod
    def _check_tier(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and v not in VALID_GPU_TIER:
            raise ValueError(f"gpu_tier 必须是 {sorted(VALID_GPU_TIER)} 之一，收到: {v}")
        return v

    @field_validator("viewer_path")
    @classmethod
    def _check_viewer_path(cls, v: Optional[str]) -> Optional[str]:
        # 前端 toAbsoluteViewerPath 会拼接 engineBase，故此处要求相对路径或完整 http(s) 地址
        if v and not (v.startswith("/") or v.startswith("http://") or v.startswith("https://")):
            raise ValueError("viewer_path 必须以 / 开头（相对路径）或为完整 http(s) 地址")
        return v


class EngineChainItem(BaseModel):
    engine_key: str = Field(..., min_length=1, max_length=32)
    version: Optional[str] = Field(None, max_length=32)


class RenderStrategyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    engine_chain: List[EngineChainItem]
    rollout: int = Field(100, ge=0, le=100)


# ---------- 初始 seed ----------
async def ensure_seed_engines(db: AsyncSession) -> None:
    """
    首次访问时若 render_engines 为空，写入 §3.13.2 初始 6 引擎（v1.0.0 全 stable）。

    ★ 幂等 + 并发安全：首屏多张卡片会并发打到 GET /render-engines，
      两个请求可能同时读到空表并各自插入，触发 uq_render_engines_key_version 唯一约束。
      这里捕获 IntegrityError 并回滚视为"已被其他请求 seed 完成"，不向上抛错。
    """
    result = await db.execute(select(RenderEngine).limit(1))
    if result.scalars().first() is not None:
        return
    for item in INITIAL_ENGINES:
        db.add(RenderEngine(
            engine_key=item["engine_key"],
            version=item["version"],
            engine_kind=item["engine_kind"],
            display_name=item.get("display_name"),  # ★ 2026-08-06 seed 时写入 display_name（若定义）
            viewer_path=item["viewer_path"],
            status="stable",
            priority=100,
        ))
    try:
        await db.commit()
        logger.info(f"✅ Seeded {len(INITIAL_ENGINES)} initial render engines (v1.0.0 stable)")
    except IntegrityError:
        await db.rollback()
        logger.debug("render_engines 已由并发请求完成 seed，跳过")


# ---------- 路由 ----------
@router.get("/render-engines")
async def list_render_engines(
    status: Optional[str] = Query(None, description="按 status 过滤: stable/beta/disabled/archived"),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    await ensure_seed_engines(db)
    if status and status not in VALID_STATUS:
        raise HTTPException(status_code=400, detail=f"status 必须是 {sorted(VALID_STATUS)} 之一")
    stmt = select(RenderEngine)
    if status:
        stmt = stmt.where(RenderEngine.status == status)
    # ★ 前端 pickStable 依赖"同 engine_key 内 priority 降序取首个"，
    #   priority 相同时用 created_at 降序保证新版本优先，避免顺序不确定
    stmt = stmt.order_by(
        RenderEngine.engine_key,
        RenderEngine.priority.desc(),
        RenderEngine.created_at.desc(),
    )
    result = await db.execute(stmt)
    rows = result.scalars().all()
    return {"success": True, "total": len(rows), "data": [r.to_dict() for r in rows]}


# ---------- 手机端多租户引擎配置 ----------
# 引擎 kind -> 手机端 viewer html 文件（手机端离线 viewer 资源，与 engine-core.js 对齐）
ENGINE_KIND_VIEWER_FILE = {
    "iframe": "viewer.html",
    "spark": "spark-viewer.html",
    "threepipe": "mesh-viewer.html",
}
# 引擎 kind -> 默认支持格式（引擎未声明 formats 时回退）
ENGINE_KIND_FORMATS = {
    "iframe": ["ply", "splat", "spz", "streaming"],
    "spark": ["ply", "rad", "ksplat", "spz", "splat"],
    "threepipe": ["glb", "gltf", "obj"],
    "playcanvas": ["glb", "gltf"],
}


@router.get("/render-engines/mobile-config", summary="手机端引擎配置（多租户绑定）")
async def mobile_engine_config(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """
    返回当前租户可用的引擎注册表 + 默认策略，供手机端 engine-core.js 绑定渲染。

    优先级链（与 Web resolveViewer 同源）：
      URL(?engine=) > 模型/菜单绑定 > 租户策略默认 > 全局 stable > builtin
    本端点提供"租户策略默认 + 全局 stable"两层所需数据。

    - 未配置 tenant_engine_policy -> 返回全部 active 引擎（平台默认）
    - 已配置 -> 仅返回 is_enabled=true 的引擎，并标注 is_default
    """
    tenant_id = getattr(request.state, "tenant_id", None)

    # 1) 取全部 active 引擎
    result = await db.execute(
        select(RenderEngine).where(
            RenderEngine.is_active == True,  # noqa: E712
            RenderEngine.status.notin_(["disabled", "archived"]),
        )
    )
    engines = result.scalars().all()

    # 2) 取租户策略（若有）
    policy_map: Dict[str, Any] = {}
    if tenant_id:
        pres = await db.execute(
            select(TenantEnginePolicy).where(TenantEnginePolicy.tenant_id == tenant_id)
        )
        for p in pres.scalars().all():
            policy_map[p.engine_key] = p

    out_engines = []
    for e in engines:
        kind = (e.engine_kind or "iframe").lower()
        policy = policy_map.get(e.engine_key)
        # 有策略且被禁用 -> 跳过
        if policy is not None and not policy.is_enabled:
            continue
        # supported_formats：优先用引擎声明的 formats，回退按 kind 推断
        formats = []
        if e.formats:
            try:
                formats = e.formats if isinstance(e.formats, list) else json.loads(e.formats)
            except Exception:
                formats = []
        if not formats:
            formats = ENGINE_KIND_FORMATS.get(kind, ["ply", "splat", "spz"])
        # 是否为该租户默认（策略 is_default 或 平台全局 is_default）
        is_default = bool(policy.is_default) if policy is not None else bool(getattr(e, "is_default", False))
        out_engines.append({
            "engine_key": e.engine_key,
            "version": e.version,
            "engine_kind": kind,
            "viewer_file": ENGINE_KIND_VIEWER_FILE.get(kind, "viewer.html"),
            "display_name": e.display_name or e.engine_key,
            "supported_formats": formats,
            "is_default": is_default,
            "priority": policy.priority if policy is not None else 0,
            "status": e.status,
        })

    # 按 priority 降序，保证 stable 在前
    out_engines.sort(key=lambda x: (x["priority"], 0 if x["is_default"] else -1), reverse=True)

    return {
        "tenant_id": tenant_id,
        "viewer_base": "/app/engines",
        "engines": out_engines,
    }


# ---------- 阶段 5-③：viewer 路径健康检查 ----------
# ★ 必须注册在 /render-engines/{engine_id} 类路由之前，避免 'health' 被当成 engine_id 误匹配
@router.get("/render-engines/health")
async def check_render_engine_health(
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """
    阶段 5-③：对每个引擎的 viewer_path 做物理目录健康检查。
    - iframe 类引擎：检查 /app 静态目录下入口文件是否存在 → OK / BROKEN
    - spark/threepipe 等 npm 包渲染引擎：无 viewer_path，标记 OK(npm)
    前端在引擎版本列表中据此展示红/绿状态，避免死链。
    """
    await ensure_seed_engines(db)
    result = await db.execute(select(RenderEngine))
    rows = result.scalars().all()
    report = []
    for r in rows:
        vp = r.viewer_path
        if not vp:
            # npm 包渲染引擎（spark/threepipe 等）
            report.append({
                "engine_key": r.engine_key,
                "version": r.version,
                "engine_kind": r.engine_kind,
                "viewer_path": vp,
                "status": "OK",
                "detail": "npm 包渲染引擎，无需静态目录",
            })
            continue
        if vp.startswith("http://") or vp.startswith("https://"):
            # 外链引擎：不做本地可达性检查（可能跨域）
            report.append({
                "engine_key": r.engine_key,
                "version": r.version,
                "engine_kind": r.engine_kind,
                "viewer_path": vp,
                "status": "OK",
                "detail": "外链引擎，未做本地可达性检查",
            })
            continue
        # 本站静态目录：解析物理路径并检查入口文件
        phys = _resolve_viewer_src(vp)
        entry_ok = bool(phys and os.path.isfile(phys))
        report.append({
            "engine_key": r.engine_key,
            "version": r.version,
            "engine_kind": r.engine_kind,
            "viewer_path": vp,
            "status": "OK" if entry_ok else "BROKEN",
            "detail": "viewer 静态文件存在" if entry_ok
                     else f"viewer 静态文件缺失: {phys or vp}",
        })
    broken = [r for r in report if r["status"] == "BROKEN"]
    return {"success": True, "total": len(report), "broken": len(broken), "data": report}


class RenderEngineClone(BaseModel):
    """复制引擎请求载荷：克隆一份引擎（含 viewer 目录物理副本），供某菜单路由作为独立渲染实例。
    新引擎获得独立 engine_key + 独立 viewer 目录，真身升级不影响副本（堡垒级版本隔离）。"""
    new_engine_key: Optional[str] = Field(None, min_length=1, max_length=32)
    new_display_name: Optional[str] = Field(None, max_length=64)
    new_alias: Optional[str] = Field(None, max_length=64)
    new_version: Optional[str] = Field(None, min_length=1, max_length=32)
    # ★ 默认副本放 backend/static/_clones/{key}/（与原始引擎隔离）；
    #   开启 direct_root 则直接放 backend/static/{key}/，viewer_path = /app/{key}/index.html，
    #   用于创建真正独立的顶层 viewer 实例（如 /app/twin-viewer/index.html）。
    direct_root: bool = Field(False, description="是否直接复制到 static 根目录（viewer_path = /app/{key}/...）")

    @field_validator("new_engine_key")
    @classmethod
    def _check_key(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", v):
            raise ValueError("new_engine_key 只能包含小写字母/数字/连字符，且以字母或数字开头")
        return v


class RenderEngineUpdate(BaseModel):
    """阶段 5-①：引擎版本状态机/晋升/回滚的更新载荷（仅允许改运维相关字段）"""
    status: Optional[str] = Field(None)                  # stable/beta/disabled/archived
    priority: Optional[int] = Field(None, ge=0)
    viewer_path: Optional[str] = Field(None, max_length=255)
    entry_params: Optional[Dict[str, Any]] = None
    gpu_tier: Optional[str] = None
    max_file_size: Optional[int] = Field(None, ge=0)
    checksum: Optional[str] = Field(None, max_length=64)
    # ★ 2026-08-06 修复：display_name 之前没在 Update schema 里，Pydantic 自动丢弃，导致前端 PUT body
    #   里带 display_name 但后端不更新，用户无法修改名称。补上这个字段。
    display_name: Optional[str] = Field(None, max_length=64)
    alias: Optional[str] = Field(None, max_length=64)  # 业务别名
    # ★ 2026-08-25 修复：version 之前没在 Update schema 里，编辑弹窗改了版本号但后端不更新。
    #   用户需要改 beta → v1.1.0-beta 等语义化版本来区分迭代。
    version: Optional[str] = Field(None, max_length=32)

    @field_validator("status")
    @classmethod
    def _check_status(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and v not in VALID_STATUS:
            raise ValueError(f"status 必须是 {sorted(VALID_STATUS)} 之一，收到: {v}")
        return v

    @field_validator("gpu_tier")
    @classmethod
    def _check_tier(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and v not in VALID_GPU_TIER:
            raise ValueError(f"gpu_tier 必须是 {sorted(VALID_GPU_TIER)} 之一，收到: {v}")
        return v

    @field_validator("viewer_path")
    @classmethod
    def _check_viewer_path(cls, v: Optional[str]) -> Optional[str]:
        if v and not (v.startswith("/") or v.startswith("http://") or v.startswith("https://")):
            raise ValueError("viewer_path 必须以 / 开头（相对路径）或为完整 http(s) 地址")
        return v


@router.put("/render-engines/{engine_id}")
async def update_render_engine(
    engine_id: str,
    payload: RenderEngineUpdate,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """阶段 5-①：更新引擎版本（状态机晋升/回滚、优先级、路径等）。"""
    result = await db.execute(select(RenderEngine).where(RenderEngine.id == engine_id))
    row = result.scalars().first()
    if not row:
        raise HTTPException(status_code=404, detail=f"引擎版本不存在: {engine_id}")

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return {"success": True, "data": row.to_dict()}

    # 引擎 kind 一旦注册不允许改（影响 resolveViewer 的 kind 分支选择），防御性拒绝
    if "engine_kind" in updates:
        raise HTTPException(status_code=400, detail="engine_kind 为只读字段，注册后不可修改")

    for field, value in updates.items():
        setattr(row, field, value)
    # 阶段 6：写操作前先记录快照（同事务，确保可回滚）
    await capture_snapshot(db, f"更新引擎版本 {row.engine_key}@{row.version}")
    try:
        await db.commit()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(status_code=400, detail=f"更新失败: {e.orig}")
    await db.refresh(row)
    logger.info(f"✅ 更新渲染引擎版本: {row.engine_key}@{row.version} → status={row.status}, priority={row.priority}")
    return {"success": True, "data": row.to_dict()}


@router.delete("/render-engines/{engine_id}")
async def delete_render_engine(
    engine_id: str,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """阶段 5-①：下线引擎版本（物理删除；方案 §3.7.2 的"低峰窗口"由调用方保证）。"""
    result = await db.execute(select(RenderEngine).where(RenderEngine.id == engine_id))
    row = result.scalars().first()
    if not row:
        raise HTTPException(status_code=404, detail=f"引擎版本不存在: {engine_id}")

    # 防御：禁止删除某 engine_kind 下的「最后一个 stable」版本，否则 resolveViewer 在该技术栈下
    # 将无稳定版可解析，被迫回退到硬编码 FALLBACK_VIEWER_RELATIVE，线上渲染静默降级（§3.8.2）。
    # 运维需先晋升其他版本为 stable 或将该版本降级为 beta 后，方可删除。
    if row.status == 'stable':
        others = await db.execute(
            select(RenderEngine).where(
                RenderEngine.engine_kind == row.engine_kind,
                RenderEngine.status == 'stable',
                RenderEngine.id != row.id,
            )
        )
        if not others.scalars().first():
            raise HTTPException(
                status_code=409,
                detail=f"拒绝删除：{row.engine_kind} 技术栈下仅剩此 stable 版本，"
                       f"请先晋升其他版本或将其降级为 beta 后再删除（避免全站静默降级）",
            )

    label = f"{row.engine_key}@{row.version}"
    # 阶段 6：下线前记录快照，便于回滚恢复
    await capture_snapshot(db, f"下线引擎版本 {label}")
    await db.delete(row)
    await db.commit()
    logger.info(f"🗑 下线渲染引擎版本: {label}")
    return {"success": True, "deleted": label}


@router.post("/render-engines")
async def create_render_engine(
    payload: RenderEngineCreate,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    # 唯一约束 (engine_key, version) 由 DB 保证；此处先查重给友好提示
    existing = await db.execute(
        select(RenderEngine).where(
            RenderEngine.engine_key == payload.engine_key,
            RenderEngine.version == payload.version,
        )
    )
    if existing.scalars().first():
        raise HTTPException(status_code=409, detail=f"引擎已存在: {payload.engine_key}@{payload.version}")

    # iframe 类引擎必须有 viewer_path，否则前端解析后拿不到可加载地址
    if payload.engine_kind == "iframe" and not payload.viewer_path:
        raise HTTPException(status_code=400, detail="engine_kind=iframe 时 viewer_path 不能为空")

    row = RenderEngine(
        engine_key=payload.engine_key,
        version=payload.version,
        display_name=payload.display_name,          # ★ 补传可读别名（此前遗漏，导致注册引擎无 display_name）
        alias=payload.alias,                        # 业务别名
        engine_kind=payload.engine_kind,
        viewer_path=payload.viewer_path,
        entry_params=payload.entry_params or {},
        supported_formats=payload.supported_formats or [],
        gpu_tier=payload.gpu_tier,
        max_file_size=payload.max_file_size,
        is_active=True,
        status=payload.status,
        priority=payload.priority,
        checksum=payload.checksum,
    )
    db.add(row)
    # 阶段 6：注册前记录快照
    await capture_snapshot(db, f"注册引擎版本 {row.engine_key}@{row.version}")
    try:
        await db.commit()
    except IntegrityError:
        # 并发注册同一 (engine_key, version)：唯一约束兜底
        await db.rollback()
        raise HTTPException(status_code=409, detail=f"引擎已存在: {payload.engine_key}@{payload.version}")
    await db.refresh(row)
    logger.info(f"✅ 注册渲染引擎版本: {row.engine_key}@{row.version} ({row.status})")
    return {"success": True, "data": row.to_dict()}


# ---------- 复制引擎（物理隔离副本） ----------
# 静态目录物理根路径：/app → backend/static（见 main.py application.mount("/app", StaticFiles(static_dir))）
# __file__ = backend/app/api/v1/render_engines.py，上溯 4 层到 backend/，再拼 static/。
# 优先取真实存在的目录（backend/static），否则回退到候选目录。
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
_STATIC_CANDIDATES = [
    os.path.join(BACKEND_DIR, "static"),
    os.path.join(BACKEND_DIR, "app", "static"),
]
STATIC_ROOT = next((p for p in _STATIC_CANDIDATES if os.path.isdir(p)), _STATIC_CANDIDATES[0])
# 排除复制时无需拷贝的临时/无关文件
CLONE_SKIP_NAMES = {".git", ".svn", "__pycache__", "node_modules", ".DS_Store"}


def _resolve_viewer_src(viewer_path: Optional[str]) -> Optional[str]:
    """把 /app/supersplat-viewer26/index.html 解析为物理文件路径 backend/static/supersplat-viewer26/index.html。
    仅支持本站点静态目录内的相对 viewer（排除 http(s) 外链）。"""
    if not viewer_path:
        return None
    if viewer_path.startswith("http://") or viewer_path.startswith("https://"):
        return None  # 外部引擎无法本地复制
    # 去掉 /app 前缀，得到 static 相对路径
    rel = viewer_path
    for prefix in ("/app/", "/static/", "/"):
        if rel.startswith(prefix):
            rel = rel[len(prefix):]
            break
    phys = os.path.normpath(os.path.join(STATIC_ROOT, rel))
    # 防目录穿越
    if not phys.startswith(os.path.normpath(STATIC_ROOT)):
        return None
    return phys


@router.post("/render-engines/{engine_id}/clone")
async def clone_render_engine(
    engine_id: str,
    payload: RenderEngineClone,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """
    阶段 5-②：复制渲染引擎（物理隔离副本）。
    将一个引擎的 viewer 静态目录复制为独立副本，并注册为新 engine_key 的引擎记录。
    → 菜单可绑定到新引擎，获得与真身完全隔离的渲染代码实例（升级真身不影响副本）。

    复制策略（规避软链接不可靠问题，采用物理复制）：
      1. 找到源引擎的 viewer_path，解析为物理目录；
      2. shutil.copytree 复制目录 → backend/static/_clones/{new_engine_key}/（与原始引擎根目录分离）；
      3. 注册新 RenderEngine（new_engine_key / new version / status=stable / 新 priority）；
      4. 记录配置快照 + 失效引擎缓存。
      viewer_path = /app/_clones/{new_engine_key}/index.html（/app 通配挂载自动服务）
    """
    result = await db.execute(select(RenderEngine).where(RenderEngine.id == engine_id))
    src = result.scalars().first()
    if not src:
        raise HTTPException(status_code=404, detail=f"引擎版本不存在: {engine_id}")

    # 1. 新 engine_key（自动生成或用户指定）
    #    统一归一化：小写、去空格、仅保留 [a-z0-9-]；源 key 作为 fallback 时也需合法化
    raw_base = (payload.new_engine_key or "").strip() or f"{src.engine_key}-copy"
    base_key = re.sub(r"[^a-z0-9-]", "-", raw_base.lower()).strip("-")
    if not base_key or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", base_key):
        base_key = f"{src.engine_key}-copy"
    new_key = base_key
    # 自动去重：若 engine_key 已存在，追加 -1/-2...
    suffix = 0
    while True:
        # ★ 异步 SQLAlchemy 修正：await 返回的是 CursorResult，.scalars().first() 是同步方法链
        #    错误写法：await db.execute(stmt).scalars().first() — 表达式本身不是 awaitable
        #    正确写法：先 await db.execute(stmt) 拿 Result，再 .scalars().first() 同步取行
        result = await db.execute(
            select(RenderEngine).where(RenderEngine.engine_key == new_key).limit(1)
        )
        if not result.scalars().first():
            break
        suffix += 1
        new_key = f"{base_key}-{suffix}"

    # 2. 新 version（默认沿用源，若冲突则追加 -clone）
    new_version = payload.new_version or src.version
    version_check = await db.execute(
        select(RenderEngine).where(
            RenderEngine.engine_key == new_key,
            RenderEngine.version == new_version,
        )
    )
    if version_check.scalars().first():
        new_version = f"{new_version}-clone"

    # 3. 复制 viewer 静态目录（仅当源是本站相对路径）
    #     ★ 默认复制目标 backend/static/_clones/{new_key}/，与原始引擎根目录分离，
    #       避免复制品污染 static 根目录，且一眼区分"原始引擎"与"自研副本"。
    #     ★ direct_root=True 时直接复制到 backend/static/{new_key}/，生成 viewer_path = /app/{new_key}/index.html，
    #       用于创建完全独立的顶层 viewer 实例（如 /app/twin-viewer/index.html）。
    copied_dir_name = None
    new_viewer_path = None
    src_phys = _resolve_viewer_src(src.viewer_path)
    if src_phys and os.path.isfile(src_phys):
        src_dir = os.path.dirname(src_phys)
        if payload.direct_root:
            clones_root = STATIC_ROOT
            relative_dir = new_key
            new_viewer_path = f"/app/{new_key}/{os.path.basename(src_phys)}"
        else:
            clones_root = os.path.join(STATIC_ROOT, "_clones")
            relative_dir = os.path.join("_clones", new_key)
            new_viewer_path = f"/app/_clones/{new_key}/{os.path.basename(src_phys)}"
        dst_dir = os.path.join(clones_root, new_key)
        if os.path.exists(dst_dir):
            raise HTTPException(status_code=409, detail=f"目标静态目录已存在: {relative_dir}")
        try:
            os.makedirs(clones_root, exist_ok=True)
            shutil.copytree(
                src_dir,
                dst_dir,
                ignore=shutil.ignore_patterns(*CLONE_SKIP_NAMES),
            )
            # 复制完成后校验入口文件确实存在，避免"目录存在但缺 index.html"的静默坏副本
            if not os.path.isfile(os.path.join(dst_dir, os.path.basename(src_phys))):
                raise RuntimeError(f"复制后缺少入口文件 {os.path.basename(src_phys)}")
            copied_dir_name = new_key
            copied_dir_path = dst_dir
        except Exception as e:
            # 复制中断时清理不完整的残留目录，避免污染 static/
            shutil.rmtree(dst_dir, ignore_errors=True)
            raise HTTPException(
                status_code=500,
                detail=f"复制 viewer 目录失败: {str(e)}",
            )
    elif src.viewer_path and (src.viewer_path.startswith("http://") or src.viewer_path.startswith("https://")):
        # 外部引擎：无法本地复制，仅复制引擎记录（viewer_path 沿用源外链）
        new_viewer_path = src.viewer_path
    else:
        # spark/threepipe 等非 iframe 引擎可能无 viewer_path，仅复制记录
        new_viewer_path = src.viewer_path

    # 4. 注册新引擎
    row = RenderEngine(
        engine_key=new_key,
        version=new_version,
        display_name=payload.new_display_name or (f"{src.display_name or src.engine_key} 副本" if copied_dir_name else f"{src.display_name or src.engine_key} 引用副本"),
        alias=payload.new_alias or src.alias,
        engine_kind=src.engine_kind,
        viewer_path=new_viewer_path,
        entry_params=dict(src.entry_params or {}),
        supported_formats=list(src.supported_formats or []),
        gpu_tier=src.gpu_tier,
        max_file_size=src.max_file_size,
        is_active=True,
        status="stable",
        # ★ 修复：副本 priority 设为极低（1），避免抢占「全局 stable」策略（pickGlobalStable 取全局 priority 最高）。
        #   副本仅供「菜单显式绑定」（按 engine_key 精确匹配，不参与全局 priority 竞争）时使用；
        #   若 priority 继承 src+1（更高），会让所有未绑定引擎的官网页面静默改用副本，违背"某菜单专用"语义。
        priority=1,
        checksum=src.checksum,
    )
    db.add(row)
    # 阶段 6：复制前记录快照（同事务）
    await capture_snapshot(
        db,
        f"复制引擎 {src.engine_key}@{src.version} → {new_key}@{new_version}"
        + ("（含静态目录副本）" if copied_dir_name else "（仅记录副本）"),
    )
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        # 若目录已复制但 DB 冲突，回滚后清理已复制目录，避免残留
        if copied_dir_name:
            shutil.rmtree(copied_dir_path, ignore_errors=True)
        raise HTTPException(status_code=409, detail=f"复制引擎冲突: 新 key 或目录已存在")
    except Exception:
        await db.rollback()
        # 其他 DB 异常（连接断开等）：同样清理已复制目录，避免"有目录无记录"的孤儿目录
        if copied_dir_name:
            shutil.rmtree(copied_dir_path, ignore_errors=True)
        raise
    await db.refresh(row)
    logger.info(
        f"✅ 复制渲染引擎: {src.engine_key}@{src.version} → {new_key}@{new_version} "
        f"(viewer={new_viewer_path}, dir_copied={bool(copied_dir_name)})"
    )
    return {"success": True, "data": row.to_dict(), "dir_copied": bool(copied_dir_name)}


@router.get("/render-strategy")
async def list_render_strategy(
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    result = await db.execute(select(RenderStrategy))
    rows = result.scalars().all()
    return {"success": True, "total": len(rows), "data": [r.to_dict() for r in rows]}


@router.post("/render-strategy")
async def create_render_strategy(
    payload: RenderStrategyCreate,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    if not payload.engine_chain:
        raise HTTPException(status_code=400, detail="engine_chain 不能为空")

    row = RenderStrategy(
        name=payload.name,
        engine_chain=[item.model_dump() for item in payload.engine_chain],
        rollout=payload.rollout,
    )
    db.add(row)
    # 阶段 6：策略变更前记录快照
    await capture_snapshot(db, f"创建渲染策略 {row.name}")
    try:
        await db.commit()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(status_code=409, detail=f"策略创建失败: {e.orig}")
    await db.refresh(row)
    logger.info(f"✅ 创建渲染策略: {row.name} (rollout={row.rollout}%)")
    return {"success": True, "data": row.to_dict()}


# ---------- 阶段 6：配置快照列表 + 回滚 ----------
@router.get("/render-snapshots")
async def list_snapshots(
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """列出所有配置快照（按创建时间倒序），供后台「一键回滚」选择。"""
    result = await db.execute(select(RenderConfigSnapshot).order_by(RenderConfigSnapshot.created_at.desc()))
    rows = result.scalars().all()
    return {"success": True, "total": len(rows), "data": [r.to_dict() for r in rows]}


@router.post("/render-snapshots/{snapshot_id}/restore")
async def restore_snapshot(
    snapshot_id: str,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """
    阶段 6 一键回滚：将 render_engines + render_strategy 恢复到指定快照状态。
    采用「清空当前 + 按快照重建」以保证状态严格一致（快照中缺失的引擎/策略将被移除）。
    """
    result = await db.execute(select(RenderConfigSnapshot).where(RenderConfigSnapshot.id == snapshot_id))
    snap = result.scalars().first()
    if not snap:
        raise HTTPException(status_code=404, detail=f"快照不存在: {snapshot_id}")

    snapshot = snap.snapshot or {}
    eng_list = snapshot.get("engines", []) or []
    strat_list = snapshot.get("strategies", []) or []

    # 清空当前两张表（快照即完整状态，无需保留差异）
    current_eng = (await db.execute(select(RenderEngine))).scalars().all()
    current_str = (await db.execute(select(RenderStrategy))).scalars().all()
    for r in current_eng:
        await db.delete(r)
    for r in current_str:
        await db.delete(r)
    await db.flush()

    # 重建 engines（保留原 id，使前端 resolveViewer 缓存按 id 命中的条目同步刷新）
    restored_engine_ids: List[str] = []
    for item in eng_list:
        eid = item.get("id") or str(uuid.uuid4())
        restored_engine_ids.append(eid)
        db.add(RenderEngine(
            id=eid,
            engine_key=item["engine_key"],
            version=item["version"],
            display_name=item.get("display_name"),          # ★ 回滚必须恢复可读别名，否则复制引擎/官网稳定版名称丢失
            alias=item.get("alias"),
            engine_kind=item["engine_kind"],
            viewer_path=item.get("viewer_path"),
            entry_params=item.get("entry_params") or {},
            supported_formats=item.get("supported_formats") or [],
            gpu_tier=item.get("gpu_tier"),
            max_file_size=item.get("max_file_size"),
            is_active=item.get("is_active", True),
            status=item.get("status", "beta"),
            priority=item.get("priority", 0),
            checksum=item.get("checksum"),
            archived_at=None,
        ))
    # 重建 strategies
    for item in strat_list:
        db.add(RenderStrategy(
            id=item.get("id") or str(uuid.uuid4()),
            name=item["name"],
            engine_chain=item.get("engine_chain") or [],
            rollout=item.get("rollout", 100),
        ))

    # 关键：先 flush 让重建的行进入 session 可查询状态，否则下方 capture_snapshot
    # 会读到「已清空、未重建」的空表，导致回滚快照本身变成空配置（破坏 A→B→A 闭环）。
    await db.flush()
    # 回滚本身也记一条快照（此时读到的已是目标快照的完整重建状态），保证可再回滚
    await capture_snapshot(db, f"回滚到快照 {snap.created_at}")
    await db.commit()
    logger.info(f"♻️ 已回滚到快照 {snapshot_id}（engines={len(eng_list)}, strategies={len(strat_list)}）")
    return {
        "success": True,
        "restored": {"engines": len(eng_list), "strategies": len(strat_list)},
        "snapshot_created_at": snap.created_at.isoformat() if snap.created_at else None,
    }
