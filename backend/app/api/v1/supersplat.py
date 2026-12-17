"""
SuperSplat 模型下载 - API 路由
"""
import asyncio
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, desc, func
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional
from loguru import logger

from app.database import get_db
from app.models.supersplat_task import SuperSplatTask
from app.models.user import User
from app.models.model import Model3D
from app.dependencies import require_role
from app.services.supersplat_service import (
    create_task,
    execute_download,
    execute_conversion,
    delete_model_files,
    _pick_cdn,
    check_splat_transform,
    CDN_MIRRORS,
)

router = APIRouter()


class DownloadRequest(BaseModel):
    model_id: str = Field(..., description="SuperSplat 模型ID", min_length=1, max_length=64)
    version: int = Field(1, ge=1, description="模型版本号")
    title: Optional[str] = Field(None, max_length=256, description="自定义标题")


class ResolveRequest(BaseModel):
    url: str = Field(..., description="SuperSplat 模型链接或纯ID", min_length=1, max_length=2048)


class UpdateTaskRequest(BaseModel):
    title: Optional[str] = Field(None, max_length=256, description="模型标题")
    remark: Optional[str] = Field(None, max_length=512, description="备注")


class TaskResponse(BaseModel):
    id: str
    model_id: str
    title: str
    status: str
    progress: int
    message: Optional[str]
    gaussian_count: Optional[int]
    compressed_size: Optional[float]
    ply_size: Optional[float]
    ply_path: Optional[str]
    error_detail: Optional[str]
    imported: bool = False
    imported_model_id: Optional[str] = None
    created_at: Optional[str]
    updated_at: Optional[str]


@router.post("/supersplat/download", summary="提交 SuperSplat 模型下载任务")
async def start_download(
    body: DownloadRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    提交模型下载任务（异步执行）
    - 从 CloudFront CDN 下载模型分片文件
    - 自动转换为标准 PLY 格式
    """
    # 检查是否已存在
    result = await db.execute(
        select(SuperSplatTask).where(SuperSplatTask.model_id == body.model_id).limit(1)
    )
    existing = result.scalar_one_or_none()
    if existing and existing.status in ("pending", "downloading", "converting"):
        return {"task": existing.to_dict(), "message": "该模型已有进行中的任务"}

    task = await create_task(db, body.model_id, body.version, body.title)

    # 后台执行下载
    asyncio.create_task(execute_download(db, task.id))

    return {"task": task.to_dict(), "message": "下载任务已提交"}


@router.get("/supersplat/tasks", summary="获取下载任务列表")
async def list_tasks(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
    status: Optional[str] = Query(None, description="筛选状态"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    """获取所有下载任务，支持分页和状态筛选"""
    # 子查询：每个 model_id 取 latest
    from sqlalchemy import and_
    latest_subq = (
        select(
            SuperSplatTask.model_id,
            func.max(SuperSplatTask.created_at).label("max_created"),
        )
        .group_by(SuperSplatTask.model_id)
        .subquery()
    )

    query = (
        select(SuperSplatTask)
        .join(
            latest_subq,
            and_(
                SuperSplatTask.model_id == latest_subq.c.model_id,
                SuperSplatTask.created_at == latest_subq.c.max_created,
            ),
        )
    )

    if status:
        query = query.where(SuperSplatTask.status == status)

    query = query.order_by(desc(SuperSplatTask.created_at))

    # 总数（去重后）
    count_subq = (
        select(SuperSplatTask.model_id)
        .join(
            latest_subq,
            and_(
                SuperSplatTask.model_id == latest_subq.c.model_id,
                SuperSplatTask.created_at == latest_subq.c.max_created,
            ),
        )
    )
    if status:
        count_subq = count_subq.where(SuperSplatTask.status == status)
    count_query = select(func.count()).select_from(count_subq.subquery())
    total_result = await db.execute(count_query)
    total = total_result.scalar()

    # 分页
    offset = (page - 1) * page_size
    result = await db.execute(query.offset(offset).limit(page_size))
    tasks = result.scalars().all()

    return {
        "items": [t.to_dict() for t in tasks],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/supersplat/tasks/{task_id}", summary="获取单个任务详情")
async def get_task(
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    result = await db.execute(select(SuperSplatTask).where(SuperSplatTask.id == task_id))
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task.to_dict()


@router.get("/supersplat/tasks/by-model/{model_id}", summary="按模型ID获取任务")
async def get_task_by_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    result = await db.execute(
        select(SuperSplatTask)
        .where(SuperSplatTask.model_id == model_id)
        .order_by(desc(SuperSplatTask.created_at))
        .limit(1)
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="未找到该模型的任务")
    return task.to_dict()


@router.delete("/supersplat/models/{model_id}", summary="删除已下载的模型")
async def delete_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    ok = await delete_model_files(model_id, db)
    if ok:
        return {"message": f"模型 {model_id} 已删除"}
    else:
        raise HTTPException(status_code=500, detail="删除失败")


@router.post("/supersplat/retry/{model_id}", summary="重试失败的下载任务")
async def retry_task(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """重新提交之前失败的任务"""
    # 查找是否有失败的任务
    result = await db.execute(
        select(SuperSplatTask)
        .where(SuperSplatTask.model_id == model_id)
        .order_by(desc(SuperSplatTask.created_at))
        .limit(1)
    )
    existing = result.scalar_one_or_none()
    if not existing:
        raise HTTPException(status_code=404, detail="未找到该模型的下载记录")

    version = existing.version or 1

    # 删除旧任务记录
    from sqlalchemy import delete as sql_delete
    await db.execute(
        sql_delete(SuperSplatTask).where(
            SuperSplatTask.model_id == model_id,
            SuperSplatTask.status == "failed",
        )
    )
    await db.commit()

    # 创建新任务
    task = await create_task(db, model_id, version)
    asyncio.create_task(execute_download(db, task.id))

    return {"task": task.to_dict(), "message": f"模型 {model_id} 重试任务已提交"}


@router.put("/supersplat/tasks/{task_id}", summary="更新下载任务信息")
async def update_task(
    task_id: str,
    body: UpdateTaskRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """更新任务标题/备注"""
    result = await db.execute(select(SuperSplatTask).where(SuperSplatTask.id == task_id))
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")

    if body.title is not None:
        task.title = body.title
    if body.remark is not None:
        task.remark = body.remark
    await db.commit()
    await db.refresh(task)
    return {"task": task.to_dict(), "message": "已更新"}


@router.post("/supersplat/resolve", summary="从任意链接解析模型ID并预览")
async def resolve_url(
    body: ResolveRequest,
    current_user: User = Depends(require_role("admin")),
):
    """
    支持任意 superspl.at 链接格式，自动从中提取模型ID并返回预览信息。
    输入可以是:
    - 纯ID: 85dd3c91
    - 旧URL: https://superspl.at/s?id=30269d18
    - 新URL: https://superspl.at/scene/85dd3c91
    - 任意含模型数据的 superspl.at 页面
    """
    import re as _re
    import urllib.request
    import json
    import urllib.error

    raw = body.url.strip()
    model_id = None
    version = 1

    # 1. 纯ID
    if _re.match(r'^[a-f0-9]{6,32}$', raw, _re.IGNORECASE):
        model_id = raw

    # 2. URL 路径中提取: /scene/xxx, /s/xxx
    if not model_id:
        m = _re.search(r'/(scene|s)/([a-f0-9]{6,32})', raw, _re.IGNORECASE)
        if m:
            model_id = m.group(2)

    # 3. URL 查询参数: ?id=xxx
    if not model_id:
        m = _re.search(r'[?&]id=([a-f0-9]{6,32})', raw, _re.IGNORECASE)
        if m:
            model_id = m.group(1)

    # 4. 以上都失败 → 抓取页面 HTML 提取
    if not model_id and raw.startswith("http"):
        try:
            req = urllib.request.Request(
                raw,
                headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                    "Accept": "text/html,*/*",
                }
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                html = resp.read().decode("utf-8", errors="replace")

            # 尝试多种提取策略
            for pattern in [
                r'["\']id["\']\s*[:=]\s*["\']([a-f0-9]{6,32})["\']',
                r'data-model-id=["\']([a-f0-9]{6,32})["\']',
                r'modelId["\']\s*[:=]\s*["\']([a-f0-9]{6,32})["\']',
                r'/api/(?:scene|model)/([a-f0-9]{6,32})',
                r'/([a-f0-9]{6,32})/v\d+/',
            ]:
                m = _re.search(pattern, html, _re.IGNORECASE)
                if m:
                    model_id = m.group(1)
                    break
        except Exception as e:
            logger.warning(f"抓取页面失败: {e}")

    if not model_id:
        raise HTTPException(status_code=400, detail="无法从此链接中提取模型ID，请检查链接格式")

    # --- 提取成功，验证模型是否存在 ---
    cdn = _pick_cdn(model_id, version)
    meta_url = f"{cdn}/{model_id}/v{version}/meta.json"
    try:
        req = urllib.request.Request(meta_url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            meta = json.loads(resp.read().decode("utf-8"))

        preview_url = f"https://s3-eu-west-1.amazonaws.com/images.playcanvas.com/splat/{model_id}/v{version}/xl.webp"

        return {
            "success": True,
            "model_id": model_id,
            "version": meta.get("version", version),
            "gaussian_count": meta.get("count"),
            "generator": meta.get("asset", {}).get("generator"),
            "bounds": {
                "min": meta.get("means", {}).get("mins"),
                "max": meta.get("means", {}).get("maxs"),
            },
            "preview_url": preview_url,
            "resolved_from": raw if raw != model_id else None,
            "cdn": cdn,
        }
    except urllib.error.HTTPError as e:
        raise HTTPException(status_code=404, detail=f"模型 {model_id} 不存在 (CDN HTTP {e.code})")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"解析失败: {str(e)}")


@router.post("/supersplat/preview", summary="预览模型信息（不下载）")
async def preview_model(
    body: DownloadRequest,
    current_user: User = Depends(require_role("admin")),
):
    """获取模型 meta.json 预览信息"""
    import urllib.request
    import json
    import urllib.error

    cdn = _pick_cdn(body.model_id, body.version)
    meta_url = f"{cdn}/{body.model_id}/v{body.version}/meta.json"
    try:
        req = urllib.request.Request(meta_url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            meta = json.loads(resp.read().decode("utf-8"))

        preview_url = f"https://s3-eu-west-1.amazonaws.com/images.playcanvas.com/splat/{body.model_id}/v{body.version}/xl.webp"

        return {
            "model_id": body.model_id,
            "version": meta.get("version"),
            "gaussian_count": meta.get("count"),
            "generator": meta.get("asset", {}).get("generator"),
            "bounds": {
                "min": meta.get("means", {}).get("mins"),
                "max": meta.get("means", {}).get("maxs"),
            },
            "preview_url": preview_url,
            "cdn": cdn,
        }
    except urllib.error.HTTPError as e:
        raise HTTPException(status_code=404, detail=f"模型不存在 (HTTP {e.code})")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/supersplat/health", summary="环境健康检查")
async def health_check(
    current_user: User = Depends(require_role("admin")),
):
    """
    检查下载环境是否就绪：
    - splat-transform 工具可用性
    - CDN 连通性
    """
    import urllib.request
    import urllib.error

    checks = {}

    # splat-transform
    ok, msg = check_splat_transform()
    checks["splat_transform"] = {"ok": ok, "message": msg}

    # CDN 连通性（用已知存在的模型探测）
    test_id = "30269d18"
    for cdn in CDN_MIRRORS:
        try:
            req = urllib.request.Request(
                f"{cdn}/{test_id}/v1/meta.json",
                headers={"User-Agent": "Mozilla/5.0"},
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                resp.read()
            checks[cdn] = "ok"
        except urllib.error.HTTPError as e:
            checks[cdn] = f"HTTP {e.code}"
        except Exception as e:
            checks[cdn] = str(e)[:100]

    overall = all(v == "ok" for k, v in checks.items() if k != "splat_transform") and checks.get("splat_transform", {}).get("ok", False)
    return {"healthy": overall, "checks": checks}


@router.post("/supersplat/tasks/{task_id}/convert", summary="手动触发 PLY 转换")
async def convert_task(
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """手动触发已下载模型的 PLY 转换（用户点击"转换"按钮时调用）"""
    return await execute_conversion(db, task_id)


@router.get("/supersplat/tasks/{task_id}/convert-status", summary="检查转换结果")
async def check_convert_status(
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """检查任务当前的转换状态"""
    task = await db.get(SuperSplatTask, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    return {
        "status": task.status,
        "progress": task.progress,
        "message": task.message,
        "ply_path": task.ply_path,
    }


@router.post("/supersplat/models/{model_id}/import", summary="导入下载的模型到模型管理")
async def import_to_model_list(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """将已下载的 SuperSplat 模型导入到模型管理列表"""
    import os as _os
    from pathlib import Path as _Path
    import uuid as _uuid

    # 查找 SuperSplat 任务
    result = await db.execute(
        select(SuperSplatTask)
        .where(SuperSplatTask.model_id == model_id)
        .order_by(desc(SuperSplatTask.created_at))
        .limit(1)
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="未找到该模型的下载记录")
    if task.status not in ("completed", "partial"):
        raise HTTPException(status_code=400, detail=f"模型状态为 {task.status}，无法导入")

    # 如果已标记导入，直接返回导入信息
    if task.imported:
        return {
            "message": f"该模型已于之前导入到模型管理 (ID: {task.imported_model_id or '未知'})",
            "already_imported": True,
            "model": {"id": task.imported_model_id} if task.imported_model_id else {},
        }

    # ★ 优先使用流式格式 (2026-08-05)：如果 output_dir 下存在 meta.json + *.webp 流式目录，
    #   直接以 streaming 格式入库（model_url = meta.json URL），大幅节省首加载带宽。
    #   PLY 仅在流式文件不存在时作为 fallback。
    ply_path = task.ply_path
    if not ply_path or not _Path(ply_path).exists():
        model_dir = _Path(str(task.output_dir)) if task.output_dir else None
        if model_dir and (model_dir / "output.ply").exists():
            ply_path = str(model_dir / "output.ply")
        else:
            raise HTTPException(status_code=404, detail="模型文件不存在，请先下载完成")

    model_dir = _Path(str(task.output_dir)) if task.output_dir else _Path(ply_path).parent
    has_streaming = model_dir and (model_dir / "meta.json").exists()
    if not has_streaming and not ply_path:
        raise HTTPException(status_code=404, detail="模型文件不存在，请先下载完成")

    # 检查是否已存在同名模型
    existing = await db.execute(
        select(Model3D).where(Model3D.name == (task.title or task.model_id)).limit(1)
    )
    existing_model = existing.scalar_one_or_none()
    if existing_model:
        # ★ 已存在但未被标记 → 自动升级为流式（如果当前目录有 meta.json）+ 更新标记后返回
        #   解决"历史导入为 PLY，但目录其实有 meta.json"的问题（如飞机引擎 522MB → 7MB 流式）
        upgraded_to_streaming = False
        if has_streaming and (existing_model.format != "streaming" or not existing_model.stream_url):
            meta_abs = (model_dir / "meta.json").resolve()
            new_model_url = _to_static_url(meta_abs)
            existing_model.format = "streaming"
            existing_model.model_url = new_model_url
            existing_model.stream_url = new_model_url
            total_size = sum(p.stat().st_size for p in model_dir.rglob("*") if p.is_file())
            existing_model.file_size = total_size
            existing_model.description = (existing_model.description or "") + " [已自动升级为流式]"
            upgraded_to_streaming = True
        task.imported = True
        task.imported_model_id = existing_model.id
        await db.commit()
        msg = f"该模型已存在于模型管理列表 (ID: {existing_model.id})"
        if upgraded_to_streaming:
            msg += "，已自动从 PLY 升级为流式"
        return {
            "message": msg,
            "already_imported": True,
            "upgraded_to_streaming": upgraded_to_streaming,
            "model": {
                "id": existing_model.id,
                "name": existing_model.name,
                "format": existing_model.format,
                "stream_url": existing_model.stream_url,
            },
        }

    # ★ 决定入库格式：流式（优先）vs PLY（兜底）
    # ★ 2026-08-24 修复: 此前 _Path×4/models 指向 backend/models（错误），
    #   与 /static-models 挂载的 web3D/models 不一致 → relative_to 抛 ValueError → 绝对路径入库。
    #   统一走权威入口 get_models_root()。
    from app.utils.model_path import get_models_root as _gmr
    models_root = _gmr()

    def _to_static_url(abs_path: _Path) -> str:
        try:
            rel = abs_path.resolve().relative_to(models_root)
            return f"/static-models/{rel.as_posix()}"
        except ValueError:
            return str(abs_path)

    if has_streaming:
        meta_abs = (model_dir / "meta.json").resolve()
        model_url = _to_static_url(meta_abs)
        # ★ 流式格式：file_size 统计目录总大小（meta.json + 所有 .webp 分片）
        total_size = sum(p.stat().st_size for p in model_dir.rglob("*") if p.is_file())
        fmt = "streaming"
        stream_url_value = model_url
        description = f"从 SuperSplat 导入(流式优先): {task.model_id}"
    else:
        ply_abs = _Path(ply_path).resolve()
        model_url = _to_static_url(ply_abs)
        total_size = ply_abs.stat().st_size
        fmt = "ply"
        stream_url_value = None
        description = f"从 SuperSplat 导入(仅PLY): {task.model_id}"

    new_model = Model3D(
        id=str(_uuid.uuid4()),
        name=task.title or task.model_id,
        description=description,
        category="other",
        status="pending",
        model_url=model_url,
        format=fmt,
        stream_url=stream_url_value,  # ★ 流式 URL 字段（流式格式时指向 meta.json）
        file_size=total_size,
        polygon_count=task.gaussian_count,
        created_by=current_user.id,
    )
    db.add(new_model)
    await db.commit()
    await db.refresh(new_model)

    # 标记任务为已导入
    task.imported = True
    task.imported_model_id = new_model.id
    await db.commit()

    # ★ 提示用户本次用了流式 vs PLY
    used_format_msg = "流式" if has_streaming else "PLY"
    return {
        "message": f"模型 {new_model.name} 已以【{used_format_msg}】格式导入模型管理，等待审核",
        "already_imported": False,
        "model": {
            "id": new_model.id,
            "name": new_model.name,
            "status": new_model.status,
            "format": new_model.format,
            "stream_url": new_model.stream_url,
            "file_size": total_size,
            "file_size": file_size,
        },
    }
