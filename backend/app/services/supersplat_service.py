"""
SuperSplat 模型下载/转换服务（优化版）

优化点：
- 动态文件列表：从 meta.json 结构推导，不硬编码 REQUIRED_FILES
- 下载重试：3次指数退避重试
- 前置检查：启动时验证 splat-transform 可用性
- CDN 多源：尝试多个已知 CDN 基础路径
- 错误容错：文件缺失不中断，记录警告后继续
"""
import asyncio
import json
import os
import shutil
import subprocess
import time
import urllib.request
import urllib.error
from pathlib import Path
from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession
from loguru import logger

from app.models.supersplat_task import SuperSplatTask

# ====== 配置 ======

# SuperSplat CDN 基础 URL（按优先级排列，多源容错）
CDN_MIRRORS = [
    "https://d28zzqy0iyovbz.cloudfront.net",   # 主 CDN (CloudFront)
    "https://supersplat-cdn.b-cdn.net",          # 备用 (BunnyCDN)
]

# CDN 请求 Headers（模拟官方站点访问，部分 CDN 需要 Referer）
CDN_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": "https://superspl.at/",
    "Accept": "*/*",
    "Origin": "https://superspl.at",
}

# 下载重试配置
MAX_RETRIES = 3
RETRY_BACKOFF_BASE = 2  # 秒

# 模型输出根目录 -> 项目根/models/supersplat
# 统一走 model_path.get_project_root()（禁止再手写层数）。
# 容器内项目根为 /app（compose 设 PROJECT_ROOT=/app），故实际为 /app/models/supersplat，
# 对应离线包 ./models:/app/models 挂载卷；开发侧沿用 4 层逻辑（=web3D/models/supersplat）。
from app.utils.model_path import get_project_root

OUTPUT_ROOT = get_project_root() / "models" / "supersplat"
OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)

# ====== 工具函数 ======


def _pick_cdn(model_id: str, version: int) -> str:
    """探测可用的 CDN，返回第一个能连通的基础 URL"""
    for cdn in CDN_MIRRORS:
        url = f"{cdn}/{model_id}/v{version}/meta.json"
        try:
            req = urllib.request.Request(url, headers=CDN_HEADERS)
            # 检查实际 HTTP 状态码（非 2xx 视为不可用）
            with urllib.request.urlopen(req, timeout=8) as resp:
                if resp.status == 200:
                    return cdn
        except urllib.error.HTTPError as e:
            logger.warning(f"CDN {cdn} 返回 {e.code} 不可用，尝试下一个...")
            continue
        except Exception:
            continue
    logger.warning(f"所有 CDN 均不可用，返回默认 {CDN_MIRRORS[0]}（下载将失败）")
    return CDN_MIRRORS[0]


def build_url(model_id: str, version: int, filename: str, cdn: Optional[str] = None) -> str:
    base = cdn or CDN_MIRRORS[0]
    return f"{base}/{model_id}/v{version}/{filename}"


def download_file(url: str, dest: Path, retries: int = MAX_RETRIES) -> tuple[bool, str]:
    """下载单个文件（带重试），返回 (成功, 大小/错误信息)"""
    last_error = ""
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(url, headers=CDN_HEADERS)
            with urllib.request.urlopen(req, timeout=300) as resp:
                data = resp.read()
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            size_mb = len(data) / (1024 * 1024)
            if attempt > 1:
                logger.info(f"{dest.name} 第 {attempt} 次重试成功")
            return True, f"{size_mb:.2f}MB"
        except urllib.error.HTTPError as e:
            code = e.code
            if code == 403:
                last_error = "HTTP 403 — 模型不存在或CDN禁止访问，请确认模型ID正确且公开"
            elif code == 404:
                last_error = "HTTP 404 — 模型文件不存在"
            else:
                last_error = f"HTTP {code}"
            if code in (403, 404):
                break  # 404/403 不重试
        except Exception as e:
            last_error = str(e)[:100]

        if attempt < retries:
            delay = RETRY_BACKOFF_BASE ** attempt
            logger.warning(f"{dest.name} 下载失败 ({last_error})，{delay}s 后重试 ({attempt}/{retries})")
            time.sleep(delay)

    return False, last_error


def _infer_files_from_meta(meta: dict) -> list[str]:
    """
    从 meta.json 结构推导需要下载的文件列表。
    兼容 SuperSplat v1/v2/v3 格式。

    v1 格式：splat.webp + colors.webp + opacities.webp
    v2 格式：means_l.webp, means_u.webp, quats.webp, scales.webp + 球谐分片
    v3 格式：与 v2 类似，但可能包含额外的属性分片

    返回文件列表（不含 meta.json）
    """
    files = set()

    # --- v2/v3 标准分片 ---
    v2_map = {
        "means":  ["means_l.webp", "means_u.webp"],
        "quats":  ["quats.webp"],
        "scales": ["scales.webp"],
    }

    for key, fnames in v2_map.items():
        if key in meta:
            for fn in fnames:
                files.add(fn)

    # 颜色分片（v1 v2 v3 都可能用）
    if "colors" in meta:
        files.add("colors.webp")

    # 透明度分片
    if "opacities" in meta:
        files.add("opacities.webp")

    # 球谐系数（v2/v3）
    sh0_needed = "sh" in meta or any(k.startswith("sh") for k in meta)
    if sh0_needed:
        files.add("sh0.webp")

    # 高阶球谐(shN)：检查顶层shN键或其内部files列表
    shn = meta.get("shN")
    if isinstance(shn, dict):
        for f in shn.get("files", []):
            if isinstance(f, str) and f.endswith(".webp"):
                files.add(f)

    # v3 扩展属性（covariances, normals等）
    extra_attrs = ["covariances", "normals", "features"]
    for attr in extra_attrs:
        if attr in meta:
            files.add(f"{attr}.webp")

    # 检查 meta 中的 "files" 显式列表（最可靠的方式）
    if "files" in meta and isinstance(meta["files"], list):
        for f in meta["files"]:
            if isinstance(f, str) and f.endswith(".webp") and f != "meta.json":
                files.add(f)

    # 如果上面都匹配不到，用通用候选模式（兜底）
    if not files:
        logger.warning(f"无法从 meta 推导文件列表，使用通用候选模式。meta keys: {list(meta.keys())}")
        all_candidates = [
            "means_l.webp", "means_u.webp",
            "quats.webp", "scales.webp",
            "sh0.webp",
            "colors.webp", "opacities.webp",
            "splat.webp", "covariances.webp", "normals.webp",
            "features.webp",
        ]
        files.update(all_candidates)

    return sorted(files)


def _find_splat_transform() -> str:
    """查找 splat-transform 的可执行文件路径（兼容 PATH 和 npm 全局路径）"""
    # 1. 从 PATH 查找
    found = shutil.which("splat-transform")
    if found:
        return found
    found = shutil.which("splat-transform.cmd")
    if found:
        return found
    # 2. npm 全局安装路径
    npm_cmd = os.path.join(os.path.expanduser("~"), "AppData", "Roaming", "npm", "splat-transform.cmd")
    if os.path.exists(npm_cmd):
        return npm_cmd
    # 3. 最后尝试
    return "splat-transform"


def check_splat_transform() -> tuple[bool, str]:
    """检查 splat-transform 是否可用，返回 (可用, 版本/错误信息)"""
    try:
        splat_bin = _find_splat_transform()
        result = subprocess.run(
            [splat_bin, "--version"],
            capture_output=True, text=True, timeout=15,
        )
        if result.returncode == 0:
            return True, result.stdout.strip()
        else:
            return False, result.stderr.strip() or f"exit code {result.returncode}"
    except FileNotFoundError:
        return False, "splat-transform 未安装。请运行: npm install -g @playcanvas/splat-transform"
    except subprocess.TimeoutExpired:
        return False, "splat-transform 响应超时"
    except Exception as e:
        return False, str(e)


# ====== 数据库操作 ======


async def create_task(
    db: AsyncSession,
    model_id: str,
    version: int = 1,
    title: Optional[str] = None,
) -> SuperSplatTask:
    task = SuperSplatTask(
        model_id=model_id,
        version=version,
        title=title,
        status="pending",
        progress=0,
        message="等待下载...",
    )
    db.add(task)
    await db.commit()
    await db.refresh(task)
    return task


# ====== 下载流程 ======


async def execute_download(db: AsyncSession, task_id: str):
    """执行下载和转换流程"""
    from app.database import async_session_maker

    async with async_session_maker() as session:
        task = await session.get(SuperSplatTask, task_id)
        if not task:
            return

        try:
            model_dir = OUTPUT_ROOT / task.model_id
            model_dir.mkdir(parents=True, exist_ok=True)

            # --- 阶段0: 前置检查 ---
            await _update(session, task, "downloading", 2, "环境检查...")
            tool_ok, tool_msg = check_splat_transform()
            if not tool_ok:
                logger.warning(f"splat-transform 不可用: {tool_msg}")
                # 不阻断流程，继续下载（用户可以手动转换）

            # --- 阶段1: 选择CDN并下载 meta.json ---
            await _update(session, task, "downloading", 5, "探测 CDN...")
            cdn = _pick_cdn(task.model_id, task.version)

            meta_url = build_url(task.model_id, task.version, "meta.json", cdn)
            meta_path = model_dir / "meta.json"
            success, msg = download_file(meta_url, meta_path)
            if not success:
                await _update(session, task, "failed", 0, f"下载 meta.json 失败: {msg}")
                return

            # 读取 meta.json
            meta = json.loads(meta_path.read_text("utf-8"))
            gaussian_count = meta.get("count", 0)
            task.meta_json = meta
            task.gaussian_count = gaussian_count
            await session.commit()

            await _update(session, task, "downloading", 10,
                          f"模型 {task.model_id}: {gaussian_count:,} 个高斯点")

            # --- 阶段2: 动态下载分片文件 ---
            file_list = _infer_files_from_meta(meta)
            total_files = len(file_list)
            downloaded_ok = 0
            total_size_mb = 0.0

            for i, fname in enumerate(file_list):
                progress_base = 10 + int((i / max(total_files, 1)) * 40)
                await _update(session, task, "downloading", progress_base,
                              f"下载 {fname} ({i+1}/{total_files})...")

                url = build_url(task.model_id, task.version, fname, cdn)
                dest = model_dir / fname
                ok, msg = download_file(url, dest)

                if ok:
                    downloaded_ok += 1
                    try:
                        total_size_mb += float(msg.replace("MB", ""))
                    except ValueError:
                        pass
                else:
                    logger.warning(f"分片 {fname} 下载失败: {msg}")

            # 计算总大小（包括 meta.json）
            meta_size = meta_path.stat().st_size / (1024 * 1024) if meta_path.exists() else 0
            total_size_mb += meta_size

            task.compressed_size = round(total_size_mb, 2)
            task.downloaded_files = downloaded_ok
            await session.commit()

            # 必须的分片都失败 → 终止
            if downloaded_ok == 0:
                await _update(session, task, "failed", 0,
                              f"所有分片下载失败 ({total_files} 个文件)，CDN={cdn}")
                return

            # --- 转换前清理 meta.json：移除不存在的文件引用 ---
            try:
                meta_modified = False
                def _clean_files_ref(obj, path=""):
                    nonlocal meta_modified
                    if isinstance(obj, dict):
                        if "files" in obj and isinstance(obj["files"], list):
                            valid = [f for f in obj["files"] if (model_dir / f).exists()]
                            if len(valid) != len(obj["files"]):
                                removed = len(obj["files"]) - len(valid)
                                logger.warning(f"清理 {path}files: 移除 {removed} 个不存在的文件")
                                meta_modified = True
                            obj["files"] = valid
                        for k, v in obj.items():
                            _clean_files_ref(v, f"{path}{k}.")
                    elif isinstance(obj, list):
                        for i, v in enumerate(obj):
                            _clean_files_ref(v, f"{path}[{i}].")
                _clean_files_ref(meta, "")
                if meta_modified:
                    meta_path.write_text(json.dumps(meta, indent=2))
                    logger.info("meta.json 已清理不存在的文件引用")
                    meta = json.loads(meta_path.read_text("utf-8"))
            except Exception as meta_e:
                logger.warning(f"清理 meta.json 时出错（不影响流程）: {meta_e}")

            # --- 下载完成，标记为已下载（等待用户手动转换） ---
            await _update(session, task, "downloaded", 100,
                          f"下载完成: {gaussian_count:,} 高斯点 | {downloaded_ok}/{total_files} 分片 | 压缩 {total_size_mb:.1f}MB")
            task.compressed_size = round(total_size_mb, 2)
            task.downloaded_files = downloaded_ok
            task.output_dir = str(model_dir)
            task.cdn_used = cdn
            await session.commit()
            logger.info(f"下载完成: {task.model_id} [{cdn}]，等待手动转换")

        except Exception as e:
            logger.exception(f"下载异常: {task.model_id}")
            await session.refresh(task)
            task.status = "failed"
            task.progress = 0
            task.message = str(e)[:500]
            task.error_detail = str(e)
            await session.commit()


async def execute_conversion(db: AsyncSession, task_id: str) -> dict:
    """执行 PLY 转换（用户手动触发），返回转换结果"""
    from app.database import async_session_maker
    async with async_session_maker() as session:
        task = await session.get(SuperSplatTask, task_id)
        if not task:
            return {"success": False, "message": "任务不存在"}
        if task.status != "downloaded":
            return {"success": False, "message": f"任务状态为 {task.status}，无法转换"}

        try:
            model_dir = Path(str(task.output_dir)) if task.output_dir else None
            if not model_dir or not model_dir.exists():
                return {"success": False, "message": "模型文件目录不存在"}

            tool_ok, tool_msg = check_splat_transform()
            if not tool_ok:
                await _update(session, task, "failed", 0, f"转换环境异常: {tool_msg}")
                return {"success": False, "message": tool_msg}

            meta_path = model_dir / "meta.json"
            if not meta_path.exists():
                await _update(session, task, "failed", 0, "meta.json 不存在")
                return {"success": False, "message": "meta.json 不存在"}

            await _update(session, task, "converting", 10, "正在转换为 PLY 格式...")

            ply_path = model_dir / "output.ply"
            converted = await _run_splat_transform(meta_path, ply_path)

            # 文件记录
            file_record = [
                {"name": f.name, "size_mb": round(f.stat().st_size / (1024 * 1024), 2)}
                for f in sorted(model_dir.iterdir()) if f.is_file()
            ]

            gaussian_count = task.gaussian_count or 0
            downloaded_ok = task.downloaded_files or 0
            total_size_mb = task.compressed_size or 0

            if converted:
                ply_size_mb = ply_path.stat().st_size / (1024 * 1024)
                task.ply_size = round(ply_size_mb, 2)
                task.ply_path = str(ply_path)
                task.status = "completed"
                task.progress = 100
                task.message = (
                    f"完成: {gaussian_count:,} 高斯点 | "
                    f"分片 {downloaded_ok}/{downloaded_ok} | "
                    f"压缩 {total_size_mb:.1f}MB | "
                    f"PLY {ply_size_mb:.1f}MB"
                )
                task.file_list = file_record
                await session.commit()
                logger.info(f"PLY 转换成功: {task.model_id} ({ply_size_mb:.1f}MB)")
                return {"success": True, "message": f"PLY 转换成功 ({ply_size_mb:.1f}MB)"}
            else:
                task.status = "partial"
                task.progress = 100
                task.message = f"完成: {gaussian_count:,} 高斯点 | PLY 转换失败，可重试"
                task.file_list = file_record
                await session.commit()
                logger.warning(f"PLY 转换失败: {task.model_id}")
                return {"success": False, "message": "PLY 转换失败，请检查环境或重试"}

        except Exception as e:
            logger.exception(f"转换异常: {task.model_id}")
            await session.refresh(task)
            task.status = "failed"
            task.progress = 0
            task.message = str(e)[:500]
            task.error_detail = str(e)
            await session.commit()
            return {"success": False, "message": str(e)[:200]}


async def _update(session, task, status: str, progress: int, message: str):
    task.status = status
    task.progress = progress
    task.message = message
    await session.commit()
    await asyncio.sleep(0.01)


async def _run_splat_transform(meta_path: Path, ply_path: Path) -> bool:
    """运行 splat-transform 转换 meta.json → output.ply（同步调用，避免Windows asyncio子进程问题）"""
    try:
        import subprocess
        splat_bin = _find_splat_transform()
        result = subprocess.run(
            [splat_bin, str(meta_path), str(ply_path), "-w"],
            capture_output=True, text=True, timeout=600,
        )
        if result.returncode == 0 and ply_path.exists():
            size = ply_path.stat().st_size / (1024 * 1024)
            logger.info(f"PLY 转换成功: {ply_path} ({size:.1f}MB)")
            return True

        err = result.stderr[:200] if result.stderr else f"exit code {result.returncode}"
        logger.error(f"PLY 转换失败: {err}")
        return False

    except subprocess.TimeoutExpired:
        logger.error("PLY 转换超时 (>10min)")
        return False
    except Exception as e:
        logger.exception(f"PLY 转换异常: {e}")
        return False


async def delete_model_files(model_id: str, db: AsyncSession) -> bool:
    """删除模型文件和任务记录"""
    model_dir = OUTPUT_ROOT / model_id
    try:
        if model_dir.exists():
            import shutil
            shutil.rmtree(model_dir)
        from sqlalchemy import delete
        await db.execute(delete(SuperSplatTask).where(SuperSplatTask.model_id == model_id))
        await db.commit()
        return True
    except Exception as e:
        logger.error(f"删除失败: {e}")
        return False
