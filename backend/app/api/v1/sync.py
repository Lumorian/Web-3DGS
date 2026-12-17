"""
本地-远程同步端点（offline-first mobile sync）
Sync endpoints for offline-first mobile clients.

设计依据：docs/本地远程数据同步设计方案-v1.0.md §4 / §5。
- push：CAS（compare-and-swap）按 sync_key（模型=models_3d.id / 标注=model_annotations.sync_uuid）
        比对 sync_version。详见 §4.1 不变量。
- pull：按 last_pull_time（since）增量返回增改 + 软删记录。
- 不影响现有 models.py 的 REST（replace_annotations / add_annotation / delete_annotation）。

★ 零破坏：仅新增路由，不修改任何现有路由；annotation 表仅新增 sync_uuid / sync_version 两列。
"""
from fastapi import APIRouter, Depends, HTTPException, Query, status, File, Form, Request, UploadFile
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional, Any, Dict, List
import os
import json
import uuid
import urllib.parse
from datetime import datetime, timezone

from app.database import get_db
from app.models.user import User
from app.models.model import Model3D
from app.models.annotation import Annotation
from app.dependencies import get_current_user
from loguru import logger

router = APIRouter()


def _now_iso() -> str:
    """RFC3339 / ISO8601 UTC，SQLite 与 PG 均可按字典序比较。"""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _norm_dt(v) -> Optional[str]:
    """把 SQLAlchemy DATETIME / None / 字符串统一为 ISO8601 字符串（pull 输出用）。"""
    if v is None:
        return None
    if isinstance(v, str):
        return v
    try:
        return v.strftime("%Y-%m-%dT%H:%M:%SZ")
    except Exception:
        return str(v)


def _to_dt(v):
    """把 ISO8601 字符串 / datetime 统一为 datetime 对象（写库用，兼容 SQLite/PG）。"""
    if v is None:
        return None
    if isinstance(v, str):
        try:
            # 兼容尾部 Z（SQLite 不接受 'Z'，需替换为 +00:00）
            s = v.replace("Z", "+00:00")
            return datetime.fromisoformat(s)
        except Exception:
            return None
    return v


@router.post("/sync/push")
async def sync_push(
    payload: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    上行同步。客户端传入 change_log 序列；服务端按 §4.1 CAS 逐条处理。
    - annotation：匹配 model_annotations.sync_uuid
    - model：匹配 models_3d.id
    返回 applied / conflicts。冲突项 HTTP 409（非 500）。
    """
    changes = payload.get("changes") or []
    if not isinstance(changes, list):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="changes 必须是数组")

    applied: List[Dict[str, Any]] = []
    conflicts: List[Dict[str, Any]] = []

    for ch in changes:
        table = ch.get("table")
        sync_key = ch.get("sync_key")
        operation = ch.get("operation")
        data = ch.get("data") or {}
        if not sync_key or operation not in ("INSERT", "UPDATE", "DELETE"):
            continue

        if table == "annotation":
            rec = await _apply_annotation(db, sync_key, operation, data, current_user)
        elif table == "model":
            rec = await _apply_model(db, sync_key, operation, data, current_user)
        else:
            continue

        if rec is None:
            continue
        if rec.get("conflict"):
            conflicts.append(rec)
        else:
            applied.append(rec)

    # 批量推送：始终 200，冲突在 conflicts 数组（避免单条冲突导致整批失败）。
    return {"success": True, "applied": applied, "conflicts": conflicts, "server_time": _now_iso()}


async def _apply_annotation(db, sync_key, operation, data, current_user) -> Optional[Dict[str, Any]]:
    """按 §4.1 CAS 处理单条 annotation。返回 applied 或 conflict 字典。"""
    incoming_version = data.get("sync_version") or 1

    existing = (await db.execute(
        # ★ 2026-09-08 修复：同 models.py 注——历史脏数据可能同 sync_uuid 多条活跃行，
        #   scalar_one_or_none() 抛 MultipleResultsFound → 整批 sync/push 失败；取最新一条。
        select(Annotation).where(Annotation.sync_uuid == sync_key)
        .order_by(Annotation.id.desc()).limit(1)
    )).scalar_one_or_none()

    if operation == "DELETE":
        deleted_at = _to_dt(data.get("deleted_at") or _now_iso())
        if existing is None:
            ann = Annotation(
                sync_uuid=sync_key,
                annotation_id=data.get("annotation_id") or str(uuid.uuid4()),
                model_id=data.get("model_id"),
                tenant_id=current_user.tenant_id,
                level=int(data.get("level") or 0),
                kind=str(data.get("kind") or "pin"),
                min_dist=data.get("min_dist"),
                max_dist=data.get("max_dist"),
                sort_order=int(data.get("sort_order") or 0),
                data=data.get("data") or {},
                sync_version=incoming_version + 1,
                created_by=current_user.id,
                deleted_at=deleted_at,
            )
            db.add(ann)
            await db.flush()
            return {"table": "annotation", "sync_key": sync_key,
                    "new_sync_version": ann.sync_version, "operation": "DELETE"}
        if existing.sync_version == incoming_version:
            existing.deleted_at = deleted_at
            existing.sync_version = incoming_version + 1
            await db.flush()
            return {"table": "annotation", "sync_key": sync_key,
                    "new_sync_version": existing.sync_version, "operation": "DELETE"}
        return {"table": "annotation", "sync_key": sync_key, "conflict": True,
                "remote": {"sync_version": existing.sync_version, "updated_at": _norm_dt(existing.updated_at)}}

    if existing is None:
        ann = Annotation(
            sync_uuid=sync_key,
            annotation_id=data.get("annotation_id") or str(uuid.uuid4()),
            model_id=data.get("model_id"),
            tenant_id=current_user.tenant_id,
            parent_id=data.get("parent_id"),
            level=int(data.get("level") or 0),
            kind=str(data.get("kind") or "pin"),
            min_dist=data.get("min_dist"),
            max_dist=data.get("max_dist"),
            sort_order=int(data.get("sort_order") or 0),
            data=data.get("data") or {},
            sync_version=incoming_version + 1,
            created_by=current_user.id,
        )
        db.add(ann)
        await db.flush()
        return {"table": "annotation", "sync_key": sync_key,
                "new_sync_version": ann.sync_version, "operation": "INSERT"}

    if existing.sync_version == incoming_version:
        existing.data = data.get("data") or existing.data
        existing.parent_id = data.get("parent_id", existing.parent_id)
        existing.level = int(data.get("level") or existing.level or 0)
        existing.kind = str(data.get("kind") or existing.kind or "pin")
        existing.min_dist = data.get("min_dist", existing.min_dist)
        existing.max_dist = data.get("max_dist", existing.max_dist)
        existing.sort_order = int(data.get("sort_order") or existing.sort_order or 0)
        existing.sync_version = incoming_version + 1
        await db.flush()
        return {"table": "annotation", "sync_key": sync_key,
                "new_sync_version": existing.sync_version, "operation": "UPDATE"}

    return {"table": "annotation", "sync_key": sync_key, "conflict": True,
            "remote": {"sync_version": existing.sync_version, "updated_at": _norm_dt(existing.updated_at)}}


async def _apply_model(db, sync_key, operation, data, current_user) -> Optional[Dict[str, Any]]:
    """按 §4.1 CAS 处理单条 model（同步键 = models_3d.id）。
    Model3D 无 sync_version 列，按 updated_at 兜底比较。"""
    existing = (await db.execute(
        select(Model3D).where(Model3D.id == sync_key)
    )).scalar_one_or_none()
    if existing is None:
        return None

    if operation == "DELETE":
        # model 无 sync_version 列，按 updated_at 游标比较：客户端传入的 updated_at 应为
        # 最近一次 pull 得到的 server_time（ISO8601）。服务端以字符串比较（SQLite/PG 均按字典序兼容）。
        # 若传入为空或 >= 远程最新，则接受软删；仅当传入明确小于远程时才判冲突。
        remote_updated = _norm_dt(existing.updated_at)
        incoming_updated = data.get("updated_at")
        if incoming_updated and remote_updated and incoming_updated < remote_updated:
            return {"table": "model", "sync_key": sync_key, "conflict": True,
                    "remote": {"updated_at": remote_updated}}
        existing.updated_at = func.now()
        await db.flush()
        return {"table": "model", "sync_key": sync_key, "operation": "DELETE"}

    if data.get("name") is not None:
        existing.name = data["name"]
    if data.get("description") is not None:
        existing.description = data["description"]
    if data.get("model_url") is not None:
        existing.model_url = data["model_url"]
    if data.get("thumbnail_url") is not None:
        existing.thumbnail_url = data["thumbnail_url"]
    if data.get("format") is not None:
        existing.format = data["format"]
    if data.get("file_size") is not None:
        existing.file_size = data["file_size"]
    if data.get("metadata_json") is not None:
        existing.metadata_json = data["metadata_json"]
    if data.get("camera_params") is not None:
        existing.camera_params = data["camera_params"]
        existing.updated_at = func.now()
    await db.flush()
    return {"table": "model", "sync_key": sync_key, "operation": "UPDATE"}


@router.get("/sync/pull")
async def sync_pull(
    since: Optional[str] = Query(None, description="上次 pull 的 server_time（ISO8601 UTC）"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """下行同步：返回 since 之后（含软删）的全部变更。游标统一 ISO8601。"""
    tenant_id = current_user.tenant_id

    ann_q = select(Annotation).where(Annotation.tenant_id == tenant_id)
    if since:
        ann_q = ann_q.where(Annotation.updated_at > since)
    ann_rows = (await db.execute(ann_q.order_by(Annotation.updated_at))).scalars().all()

    model_q = select(Model3D).where(Model3D.tenant_id == tenant_id)
    if since:
        model_q = model_q.where(Model3D.updated_at > since)
    model_rows = (await db.execute(model_q.order_by(Model3D.updated_at))).scalars().all()

    changes = []
    for a in ann_rows:
        payload = dict(a.data or {}) if isinstance(a.data, dict) else {}
        payload.update({
            "sync_uuid": a.sync_uuid,
            "model_id": a.model_id,
            "level": a.level,
            "kind": a.kind,
            "min_dist": a.min_dist,
            "max_dist": a.max_dist,
            "sort_order": a.sort_order,
            "sync_version": a.sync_version,
            "deleted_at": _norm_dt(a.deleted_at),
            "updated_at": _norm_dt(a.updated_at),
        })
        changes.append({"table": "annotation", "sync_key": a.sync_uuid,
                        "operation": "DELETE" if a.deleted_at else "UPDATE", "data": payload})

    for m in model_rows:
        changes.append({
            "table": "model", "sync_key": m.id, "operation": "UPDATE",
            "data": {
                "id": m.id, "name": m.name, "description": m.description,
                "model_url": m.model_url, "thumbnail_url": m.thumbnail_url,
                "format": m.format, "file_size": m.file_size,
                "metadata_json": m.metadata_json, "camera_params": m.camera_params,
                "updated_at": _norm_dt(m.updated_at),
            },
        })

    return {"changes": changes, "server_time": _now_iso()}


@router.post("/mobile/upload")
async def mobile_upload(
    request: Request,
    file: UploadFile = File(...),
    category: Optional[str] = Form(None),
    display_name: Optional[str] = Form(None),
    metadata_json: Optional[str] = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    手机端模型上传（与现有 /upload 并存）。落本地 models/ 目录，回写 model_url/thumbnail_url，
    data_source='mobile'，返回可下载 URL。
    """
    VALID_EXTENSIONS = {'.glb', '.gltf', '.ply', '.spz', '.obj', '.fbx', '.stl', '.splat', '.sog'}
    original_filename = file.filename or 'model.bin'
    ext = os.path.splitext(original_filename)[1].lower()
    if ext not in VALID_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的模型格式: {ext}",
        )

    tenant_id = current_user.tenant_id or getattr(request.state, "tenant_id", None)
    current_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(current_dir))))
    models_dir = os.path.join(project_root, "models")
    os.makedirs(models_dir, exist_ok=True)

    base_name = os.path.splitext(original_filename)[0]
    safe_filename = f"{uuid.uuid4().hex[:12]}{ext}"

    try:
        content = await file.read()
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"文件读取失败: {str(e)}")

    file_path = os.path.join(models_dir, safe_filename)
    with open(file_path, "wb") as f:
        f.write(content)

    name_fallback = base_name.replace('-', ' ').replace('_', ' ').replace('.', ' ')
    name_fallback = ' '.join(w.capitalize() for w in name_fallback.split() if w) or base_name

    valid_categories = ['character', 'scene', 'prop', 'vehicle', 'box', 'animation',
                        'nature', 'animal', 'architecture', 'food', 'industry', 'art', 'other']
    cat = category if category and category in valid_categories else 'other'

    model_url = f"/static-models/{urllib.parse.quote(safe_filename)}"
    new_model = Model3D(
        id=str(uuid.uuid4()),
        name=display_name or name_fallback,
        description=f"手机上传: {original_filename}",
        category=cat,
        status="approved",
        model_url=model_url,
        format=ext.lstrip('.'),
        file_size=len(content),
        created_by=current_user.id,
        tenant_id=tenant_id,
        data_source="mobile",
        tags=['mobile'],
    )
    if metadata_json:
        try:
            new_model.metadata_json = json.loads(metadata_json)
        except json.JSONDecodeError:
            logger.warning(f"Invalid metadata_json: {metadata_json}")

    db.add(new_model)
    await db.flush()
    await db.refresh(new_model)
    return {"id": new_model.id, "model_url": model_url, "thumbnail_url": new_model.thumbnail_url,
            "name": new_model.name, "format": new_model.format}
