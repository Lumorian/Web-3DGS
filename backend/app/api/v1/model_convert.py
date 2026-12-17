"""
3D模型格式转换 API
支持异步后台转换 + 实时进度查询 + 文件下载

🔴 下游 Node 转换微服务调用指引（2026-08-11 更新）：
  - 微服务目录：services/splat-convert-service/（原名 backend-node/ 已重命名删除，勿再引用旧名）
  - 端口：3001  （app/config.py: NODE_SERVICE_URL）
  - 直连客户端：app/services/splat_client.py（本文件通过 convert_auto / check_health 调用它）
  - 调用链：前端 ModelConvertPage → /api/v1/settings/model-convert/* → 本路由 → splat_client → :3001
  - 容错：若 services/splat-convert-service/ 未启动，本路由自动回退 CLI（splat-transform），不会整体报错
  - ⚠️ 前端【不】直接调用 3001，全部经 Python 后端中转；删除旧 backend-node 相关代码不影响前端
"""
import asyncio
import json
import shutil
import uuid
import time
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Request
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from loguru import logger

from app.database import get_db
from app.models.user import User
from app.models.model import Model3D
from app.dependencies import require_role
from app.config import settings
from app.core.rate_limiter import limiter
from app.services.model_analyzer import analyze_ply_bounds, analyze_meta_json
from app.services.ply_sorter import sort_ply_by_contribution
from app.services.memory_pool import memory_pool
from app.services.splat_client import convert_auto, check_health as node_check
from app.services.anchor_compressor import compress_ply, QUALITY_PRESETS

router = APIRouter()


# ==================== 大文件串行开关（前端「暂停串行」按钮）====================
# 默认开启串行（>50MB 大文件一次只跑一个，防止 OOM）。
# 客户关闭后，大文件也并行执行，由客户自行权衡内存风险。
@router.get("/model-convert/serialize-large")
async def get_serialize_large():
    """获取大文件串行开关状态。"""
    return {
        "serialize_large": _LARGE_FILE_SERIALIZE,
        "threshold_mb": _LARGE_FILE_THRESHOLD_MB,
    }


@router.post("/model-convert/serialize-large")
async def set_serialize_large(body: dict):
    """设置大文件串行开关（前端「暂停串行」按钮）。"""
    global _LARGE_FILE_SERIALIZE
    enabled = body.get("enabled")
    if enabled is None:
        raise HTTPException(status_code=400, detail="缺少 enabled 字段")
    _LARGE_FILE_SERIALIZE = bool(enabled)
    logger.info(f"大文件串行开关被切换为: {_LARGE_FILE_SERIALIZE}")
    return {"serialize_large": _LARGE_FILE_SERIALIZE}


# ==================== 运行中任务进程注册表（前端「停止」按钮）====================
# key = task_id, value = subprocess.Popen 实例
# 每个后台转换启动时注册，完成/失败/取消时移除。
# 前端点击「停止」→ cancel 接口 kill 进程 → 标记 failed。
# 扩展：支持暂停/恢复（SIGSTOP/SIGCONT），用于客户临时释放 CPU 给其他任务。
_RUNNING_PROCS: dict[str, "subprocess.Popen[bytes]"] = {}
_PAUSED_TASKS: set[str] = set()  # 已暂停的 task_id 集合
_CANCELLED_TASKS: set[str] = set()  # 已取消的 task_id 集合（含排队中等锁的任务）


def _register_proc(task_id: str, proc: "subprocess.Popen[bytes]") -> None:
    """注册运行中的进程句柄，供取消/暂停接口使用。"""
    _RUNNING_PROCS[task_id] = proc


def _unregister_proc(task_id: str) -> None:
    """注销进程句柄（同时清理暂停状态）。"""
    _RUNNING_PROCS.pop(task_id, None)
    _PAUSED_TASKS.discard(task_id)


def _is_paused(task_id: str) -> bool:
    return task_id in _PAUSED_TASKS


@router.post("/model-convert/cancel/{task_id}")
async def cancel_task(task_id: str):
    """取消/停止转换任务：排队中的任务直接出队，运行中的任务终止子进程。"""
    import subprocess as sp
    # 场景1：任务正在排队等串行锁（进程尚未启动）
    if task_id in _CANCELLED_TASKS:
        return {"success": True, "message": "任务已取消排队"}
    # 场景2：进程已注册（运行中/已暂停）
    if task_id not in _RUNNING_PROCS:
        # 检查是否正在排队但还没进入取消流程（等待锁的过程中）
        # 加入取消集合，由等待循环感知并退出
        _CANCELLED_TASKS.add(task_id)
        return {"success": True, "message": "任务已取消（排队中）"}
    # 场景3：进程运行中
    # 先恢复（如果处于暂停状态），再终止
    if task_id in _PAUSED_TASKS:
        _PAUSED_TASKS.discard(task_id)
        proc = _RUNNING_PROCS.get(task_id)
        if proc and proc.poll() is None:
            try:
                _send_sigcont(proc)
            except Exception:
                pass
    proc = _RUNNING_PROCS.get(task_id)
    if not proc or (proc and proc.poll() is not None):
        # 进程已不在或已死 → 直接标记失败
        _unregister_proc(task_id)
        _write_status(task_id, "failed", 0, "已由用户手动取消（进程已结束）")
        asyncio.create_task(_upsert_db_record(task_id, "failed", 0, "已取消"))
        return {"success": True, "message": "任务已标记为取消（进程已结束）"}
    try:
        if proc.poll() is None:  # 进程还活着
            proc.terminate()  # 先 SIGTERM
            try:
                proc.wait(timeout=5)  # 等待 5 秒优雅退出
            except sp.TimeoutExpired:
                proc.kill()  # 强制 SIGKILL
                proc.wait(timeout=3)
        logger.info(f"[{task_id}] 任务已被用户手动取消")
        _write_status(task_id, "failed", 0, "已由用户手动取消")
        asyncio.create_task(_upsert_db_record(task_id, "failed", 0, "已由用户手动取消"))
        _unregister_proc(task_id)
        return {"success": True, "message": "任务已取消"}
    except Exception as e:
        logger.error(f"[{task_id}] 取消任务异常: {e}")
        raise HTTPException(status_code=500, detail=f"取消失败: {str(e)[:200]}")


@router.post("/model-convert/pause/{task_id}")
async def pause_task(task_id: str):
    """暂停正在运行的转换任务（发送 SIGSTOP，进程挂起但保留内存状态）。"""
    proc = _RUNNING_PROCS.get(task_id)
    if not proc:
        # 进程不在注册表中 → 可能已被看门狗终止或服务重启
        # 友好处理：标记为失败而不是报错
        _write_status(task_id, "failed", 0, "进程已结束（无法暂停）")
        asyncio.create_task(_upsert_db_record(task_id, "failed", 0, "进程已结束"))
        return {"success": False, "message": "任务已结束（可能被看门狗终止或服务重启），无需暂停"}
    if task_id in _PAUSED_TASKS:
        raise HTTPException(status_code=400, detail=f"任务 {task_id} 已经处于暂停状态")
    if proc.poll() is not None:
        # 进程已死 → 清理并友好返回
        _unregister_proc(task_id)
        _write_status(task_id, "failed", 0, "进程已结束（无法暂停）")
        asyncio.create_task(_upsert_db_record(task_id, "failed", 0, "进程已结束"))
        return {"success": False, "message": "任务进程已结束，无需暂停"}
    try:
        _send_sigstop(proc)
        _PAUSED_TASKS.add(task_id)
        _write_status(task_id, "paused", 0, "已由用户手动暂停")
        asyncio.create_task(_upsert_db_record(task_id, "paused", 0, "已由用户手动暂停"))
        logger.info(f"[{task_id}] 任务已被用户暂停")
        return {"success": True, "message": "任务已暂停"}
    except Exception as e:
        logger.error(f"[{task_id}] 暂停任务异常: {e}")
        raise HTTPException(status_code=500, detail=f"暂停失败: {str(e)[:200]}")


@router.post("/model-convert/resume/{task_id}")
async def resume_task(task_id: str):
    """恢复已暂停的转换任务（发送 SIGCONT）。"""
    if task_id not in _PAUSED_TASKS:
        raise HTTPException(status_code=400, detail=f"任务 {task_id} 未处于暂停状态")
    proc = _RUNNING_PROCS.get(task_id)
    if not proc or proc.poll() is not None:
        # 进程已消失，清理
        _PAUSED_TASKS.discard(task_id)
        _unregister_proc(task_id)
        raise HTTPException(status_code=410, detail=f"任务 {task_id} 进程已不存在")
    try:
        _send_sigcont(proc)
        _PAUSED_TASKS.discard(task_id)
        _write_status(task_id, "running", 30, "已恢复运行")  # 恢复后进度从 30% 继续（实际由监控线程更新）
        asyncio.create_task(_upsert_db_record(task_id, "running", 30, "已恢复运行"))
        logger.info(f"[{task_id}] 任务已被用户恢复")
        return {"success": True, "message": "任务已恢复"}
    except Exception as e:
        logger.error(f"[{task_id}] 恢复任务异常: {e}")
        raise HTTPException(status_code=500, detail=f"恢复失败: {str(e)[:200]}")


@router.post("/model-convert/force-start/{task_id}")
async def force_start_task(task_id: str):
    """强制启动排队中的任务（跳过串行锁，立即开始转换）。
    
    适用场景：用户不想等前一个大文件转完，愿意承担 OOM 风险直接启动。
    """
    # 检查任务是否处于 queued 状态
    status = _read_status(task_id)
    if status.get("status") != "queued":
        raise HTTPException(status_code=400, detail=f"任务 {task_id} 不处于排队状态（当前: {status.get('status', 'unknown')}）")
    _FORCE_START_TASKS.add(task_id)
    logger.info(f"[{task_id}] 用户请求强制启动，已标记")
    return {"success": True, "message": "任务将立即启动（跳过串行队列）"}


@router.post("/model-convert/retry/{task_id}")
async def retry_partial_task(task_id: str):
    """续传补全：对 partial 状态（webp 已生成但缺 meta.json / 或解码阶段 OOM）的任务，
    复用任务目录中已保留的 input.* 源文件重新转换。
    
    适用场景：
      - 24cee0f3：5/5 webp 已生成，仅写 meta.json 时 OOM → 重跑会重新生成 webp 并成功写 meta(耗时但稳定)
      - 5a637043：0 webp，解码阶段 OOM → 重跑以低内存模式串行执行，避免再次 OOM
    
    不删除 input.*，只重新跑 splat-transform（串行 + 低内存 CLI 回退优先，避免 OOM）。
    """
    task_dir = OUTPUT_DIR / task_id
    if not task_dir.exists():
        raise HTTPException(status_code=404, detail=f"任务目录不存在: {task_id}")
    # 查找保留的源文件（input.sog / input.ply / input.spz 等）
    input_files = list(task_dir.glob("input.*"))
    if not input_files:
        raise HTTPException(status_code=400, detail="任务目录无保留的源文件，无法续传（需重新上传）")
    input_path = input_files[0]
    src_ext = input_path.suffix.lower()
    # 从 status.json 还原真实文件名（input.* 是续传占位名，避免历史/DB 显示 "input.sog"）
    orig_file_name = input_path.name
    status_file = task_dir / "status.json"
    if status_file.exists():
        try:
            _st = json.loads(status_file.read_text(encoding="utf-8"))
            orig_file_name = _st.get("file_name", input_path.name)
        except Exception:
            pass
    # 清理旧的残缺产物（保留 input.* 和 status.json）
    for f in task_dir.iterdir():
        if f.is_file() and not f.name.startswith("input.") and f.name != "status.json":
            try:
                f.unlink()
            except Exception:
                pass
    _write_status(task_id, "queued", 0, f"续传排队中（复用 input{src_ext}，串行低内存模式）...")
    asyncio.create_task(_upsert_db_record(task_id, "queued", 0, "续传排队中"))
    # 复用串行锁：作为大文件走串行队列
    asyncio.create_task(_run_background_auto_convert(
        task_id=task_id,
        temp_dir=task_dir,  # ★ 直接复用原任务目录（含 input.*）
        input_path=input_path,
        src_ext=src_ext,
        file_name=orig_file_name,  # 还原真实文件名(非 input.sog 占位名)
        file_size_mb=input_path.stat().st_size / (1024 * 1024),
        keep_input=True,  # ★ 续传：保留 input.* 以备再次重试
    ))
    logger.info(f"[{task_id}] 续传任务已启动（复用 input{src_ext}）")
    return {"success": True, "message": "续传已启动（串行低内存模式，复用原有源文件）"}


@router.get("/model-convert/open-dir/{task_id}")
async def open_task_dir(task_id: str):
    """打开转换任务的输出目录（系统文件管理器）。"""
    task_dir = OUTPUT_DIR / task_id
    if not task_dir.exists():
        raise HTTPException(status_code=404, detail=f"任务目录不存在: {task_id}")
    import subprocess, platform
    try:
        if platform.system() == "Windows":
            # Windows: explorer.exe 打开并选中目录
            subprocess.Popen(["explorer", str(task_dir)], close_fds=True)
        elif platform.system() == "Darwin":
            # macOS: Finder 打开
            subprocess.Popen(["open", str(task_dir)], close_fds=True)
        else:
            # Linux: xdg-open
            subprocess.Popen(["xdg-open", str(task_dir)], close_fds=True)
        return {"success": True, "message": f"已打开文件夹: {task_dir}"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"打开文件夹失败: {e}")


def _send_sigstop(proc: "subprocess.Popen[bytes]") -> None:
    """跨平台发送暂停信号（Windows 用 SuspendThread，Unix 用 SIGSTOP）。"""
    import signal
    import platform
    if platform.system() == "Windows":
        # Windows: 使用 ctypes 调用 SuspendThread
        import ctypes
        from ctypes import wintypes
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        OpenProcess = kernel32.OpenProcess
        OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        OpenProcess.restype = wintypes.HANDLE
        SuspendThread = kernel32.SuspendThread
        SuspendThread.argtypes = [wintypes.HANDLE]
        SuspendThread.restype = wintypes.DWORD
        PROCESS_SUSPEND_RESUME = 0x0800
        handle = OpenProcess(PROCESS_SUSPEND_RESUME, False, proc.pid)
        if not handle:
            raise OSError(f"无法打开进程 PID={proc.pid}")
        SuspendThread(handle)
        kernel32.CloseHandle(handle)
    else:
        proc.send_signal(signal.SIGSTOP)


def _send_sigcont(proc: "subprocess.Popen[bytes]") -> None:
    """跨平台发送恢复信号（Windows 用 ResumeThread，Unix 用 SIGCONT）。"""
    import signal
    import platform
    if platform.system() == "Windows":
        import ctypes
        from ctypes import wintypes
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        OpenProcess = kernel32.OpenProcess
        OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        OpenProcess.restype = wintypes.HANDLE
        ResumeThread = kernel32.ResumeThread
        ResumeThread.argtypes = [wintypes.HANDLE]
        ResumeThread.restype = wintypes.DWORD
        PROCESS_SUSPEND_RESUME = 0x0800
        handle = OpenProcess(PROCESS_SUSPEND_RESUME, False, proc.pid)
        if not handle:
            raise OSError(f"无法打开进程 PID={proc.pid}")
        ResumeThread(handle)
        kernel32.CloseHandle(handle)
    else:
        proc.send_signal(signal.SIGCONT)



# ==================== 路径设置 ====================
# model_convert.py 在 backend/app/api/v1/，需 5 次 parent 到项目根
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent.parent
MODELS_DIR = PROJECT_ROOT / "models"  # 模型文件根目录（stream_url 的 /static-models 物理根）
OUTPUT_DIR = MODELS_DIR / "converted"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
logger.info(f"Convert OUTPUT_DIR: {OUTPUT_DIR}")

# CPU 转换线程池（最多 2 个并发转换任务）
_conversion_pool = ThreadPoolExecutor(max_workers=2)

# ==================== GPU 预检缓存 ====================
# splat-transform 默认先试 GPU(WebGPU) 再降级 CPU。在「无 GPU 的机器」上，
# 每次转换都会白白尝试一次 GPU 再失败降级，浪费数秒。这里用一次性 nvidia-smi
# 探测结果做缓存：探测不到 CUDA GPU 时，CLI 回退路径直接走 CPU，跳过无效 GPU 尝试。
# 注意：若机器有 AMD/Intel 核显（WebGPU 可用但无 nvidia-smi），本预检不会误伤——
# 仅当明确探测不到任何 CUDA GPU 时才跳过 GPU 尝试。
_GPU_AVAILABLE_CACHE: bool | None = None

def _check_gpu_available() -> bool:
    """探测本机是否存在可用的 CUDA GPU（结果缓存，仅首次执行探测）。"""
    global _GPU_AVAILABLE_CACHE
    if _GPU_AVAILABLE_CACHE is not None:
        return _GPU_AVAILABLE_CACHE
    try:
        import shutil as _shutil
        if _shutil.which("nvidia-smi"):
            _GPU_AVAILABLE_CACHE = True
            logger.info("GPU 预检: 检测到 nvidia-smi，存在 CUDA GPU")
        else:
            _GPU_AVAILABLE_CACHE = False
            logger.info("GPU 预检: 未检测到 nvidia-smi，CLI 回退将直接走 CPU")
    except Exception:
        _GPU_AVAILABLE_CACHE = False
    return _GPU_AVAILABLE_CACHE

# ==================== 大文件串行锁 ====================
# 大体积 GSplat 文件（如 78MB .sog）解码需数 GB 内存，并发两个即可能 OOM 崩溃
# (exit=0xC0000006)。此处用 asyncio.Lock 对「大文件」串行化：大文件一次只跑一个，
# 小文件仍并发（受 _conversion_pool 限制）。阈值 50MB（大于该体积视为大文件）。
_LARGE_FILE_LOCK = asyncio.Lock()
_LARGE_FILE_THRESHOLD_MB = 50.0
# ★ 大文件串行开关（由前端「暂停串行」按钮控制）：
#   True  = 默认开启串行（>阈值的大文件一次只跑一个，防止 OOM）
#   False = 关闭串行（大文件也并行，交由客户自行权衡内存风险）
_LARGE_FILE_SERIALIZE = True
# ★ 强制启动集合：用户点击"立即启动"时，排队中的任务跳过串行锁直接执行
_FORCE_START_TASKS: set[str] = set()


# ==================== 启动时孤儿扫描 ====================
# 后端重启后，之前标记为 running/queued/paused 的任务可能进程已死。
# 此函数在启动时扫描所有 status.json，若进程不存在则标记 failed，
# 避免前端显示永远卡住的"运行中"任务。
async def _cleanup_orphan_tasks():
    """扫描 OUTPUT_DIR 下所有 running/queued/paused 任务，进程不存在则标记 failed。"""
    import psutil
    orphan_count = 0
    for task_dir in OUTPUT_DIR.iterdir():
        if not task_dir.is_dir():
            continue
        status_file = task_dir / "status.json"
        if not status_file.exists():
            continue
        try:
            info = json.loads(status_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        status = info.get("status", "")
        if status not in ("running", "queued", "paused"):
            continue
        tid = task_dir.name

        # 检查进程是否存活
        proc = _RUNNING_PROCS.get(tid)
        is_alive = False
        if proc:
            try:
                is_alive = proc.poll() is None
            except Exception:
                pass
        if not is_alive:
            # 进程已死或从未注册 → 标记 failed
            _write_status(tid, "failed", 0, f"进程已结束（启动时孤儿清理）：{info.get('message', '')[:80]}")
            await _upsert_db_record(tid, "failed", 0, "进程已结束（服务重启后清理）")
            _unregister_proc(tid)
            _PAUSED_TASKS.discard(tid)
            _CANCELLED_TASKS.discard(tid)
            _FORCE_START_TASKS.discard(tid)
            orphan_count += 1
            logger.info(f"[{tid}] 孤儿任务已清理（原状态={status}）")

    if orphan_count > 0:
        logger.warning(f"[Startup] 清理了 {orphan_count} 个孤儿转换任务")
    else:
        logger.info("[Startup] 无孤儿转换任务")

# ==================== 输出文件扫描 ====================
# 流式纹理转换的预期产物（用于真实进度计算兜底默认值）。
# ⚠️ 文件名必须以 splat-transform 真实输出为准，不能猜测！
# 真实 v2.4.0 输出（已用 mobile-apps 内 butterfly-gs / ferrari-race 的 meta.json 验证）：
#   means → means_l.webp + means_u.webp ; scales → scales.webp ; quats → quats.webp
#   sh0 → sh0.webp ; shN → shN_centroids.webp + shN_labels.webp（注意：不是 shN.webp！）
#   opacity → 仅部分源文件单独输出 opacity.webp（低 SH 度模型可能没有）
# 「期望文件数」优先读 meta.json 里工具自己声明的 files 数组，此处仅作兜底默认。
_EXPECTED_STREAMING_FILES = [
    "means_l.webp", "means_u.webp", "quats.webp", "scales.webp",
    "sh0.webp", "shN_centroids.webp", "shN_labels.webp", "opacity.webp", "meta.json",
]


def _expected_file_count_from_meta(task_dir: Path) -> int | None:
    """从 splat-transform 自己生成的 meta.json 推导真实期望文件数（最可靠）。"""
    meta = task_dir / "meta.json"
    if not meta.exists():
        return None
    try:
        data = json.loads(meta.read_text(encoding="utf-8"))
    except Exception:
        return None
    count = 1  # meta.json 本身
    for key in ("means", "quats", "scales", "sh0", "shN", "opacity"):
        item = data.get(key)
        if isinstance(item, dict) and "files" in item:
            count += len(item["files"])
    return count if count > 1 else None


def _scan_output_files(task_id: str) -> dict:
    """扫描任务目录，返回已生成的输出文件信息。
    
    返回: {
        "output_path": str (任务目录绝对路径),
        "output_files": [{"name", "size", "path", "mtime"}],
        "generated_count": int,
        "expected_count": int,
        "progress_by_files": float (0-100),
    }
    """
    task_dir = OUTPUT_DIR / task_id
    if not task_dir.exists():
        return {"output_path": "", "output_files": [], "generated_count": 0, "expected_count": len(_EXPECTED_STREAMING_FILES), "progress_by_files": 0.0}
    
    files = []
    for f in task_dir.iterdir():
        if not f.is_file():
            continue
        # 排除状态文件本身和输入源文件（如 input.sog），源文件不计入进度
        if f.name == "status.json":
            continue
        if f.name.startswith("input."):
            continue
        try:
            st = f.stat()
            files.append({
                "name": f.name,
                "size": st.st_size,
                "size_mb": round(st.st_size / (1024*1024), 2),
                "path": str(f.absolute()),
                "mtime": time.strftime("%H:%M:%S", time.localtime(st.st_mtime)),
            })
        except Exception:
            continue
    
    # 按预期文件顺序排序，方便前端展示
    def sort_key(x):
        try: return _EXPECTED_STREAMING_FILES.index(x["name"])
        except ValueError: return 999
    
    files.sort(key=sort_key)
    
    # ★ 期望数优先取 meta.json 真实声明；meta.json 未生成时回退默认常量
    expected = _expected_file_count_from_meta(task_dir) or len(_EXPECTED_STREAMING_FILES)
    # 已生成 = 目录内「非状态/非输入」的全部文件（含 meta.json 本身）
    generated = len(files)
    progress = round(generated / expected * 100, 1) if expected else 0.0
    
    return {
        "output_path": str(task_dir.absolute()),
        "output_files": files,
        "generated_count": generated,
        "expected_count": expected,
        "progress_by_files": progress,
    }


# ==================== 格式兼容矩阵 ====================
SUPPORTED_CONVERSIONS = {
    (".ply", ".glb"): "trimesh",
    (".ply", ".gltf"): "trimesh",
    (".ply", ".obj"): "trimesh",
    (".ply", ".sog"): "splat_transform",
    (".ply", ".compressed.ply"): "splat_transform",
    (".glb", ".ply"): "trimesh",
    (".glb", ".obj"): "trimesh",
    (".glb", ".gltf"): "pygltflib",
    (".gltf", ".glb"): "pygltflib",
    (".obj", ".ply"): "trimesh",
    (".obj", ".glb"): "trimesh",
    (".obj", ".stl"): "trimesh",
    (".stl", ".ply"): "trimesh",
    (".stl", ".glb"): "trimesh",
    (".splat", ".ply"): "splat_transform",
    (".sog", ".ply"): "splat_transform",
    (".compressed.ply", ".ply"): "splat_transform",
    # v2.4.0 新增格式
    (".spz", ".ply"): "splat_transform",
    (".spz", ".sog"): "splat_transform",
    (".spz", ".compressed.ply"): "splat_transform",
    (".spz", ".glb"): "splat_transform",
    # v2.4.0 新增扩展格式
    (".ply", ".spz"): "splat_transform",
    (".ply", ".voxel.json"): "splat_transform",
    (".ply", ".webp"): "splat_transform",
    (".ply", ".html"): "splat_transform",
    (".sog", ".voxel.json"): "splat_transform",
    (".sog", ".webp"): "splat_transform",
    (".spz", ".voxel.json"): "splat_transform",
    (".spz", ".webp"): "splat_transform",
    (".spz", ".html"): "splat_transform",
}

# ==================== 状态文件管理 ====================


def _status_path(task_id: str) -> Path:
    return OUTPUT_DIR / task_id / "status.json"


def _write_status(task_id: str, status: str, progress: int, message: str, **extra):
    """写入转换状态到 status.json（前端轮询读取）"""
    data = {
        "task_id": task_id,
        "status": status,
        "progress": min(progress, 100),
        "message": message,
        "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        **extra,
    }
    p = _status_path(task_id)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        logger.debug(f"[{task_id}] status={status} progress={progress} msg={message}")
    except Exception as e:
        logger.warning(f"[{task_id}] 写状态文件失败: {e}")


def _read_status(task_id: str) -> dict:
    """读取 status.json，文件不存在时返回 not_found"""
    p = _status_path(task_id)
    if not p.exists():
        return {"task_id": task_id, "status": "not_found", "progress": 0, "message": "任务不存在"}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception as e:
        return {"task_id": task_id, "status": "unknown", "progress": 0, "message": f"状态解析失败: {e}"}


# ==================== DB 持久化（解决刷新丢失问题）====================
# _write_status 只写磁盘文件（status.json），不写数据库。
# 历史记录接口只读 DB → 运行中/排队中的任务刷新后丢失。
# 此函数在任务创建和状态变更时同步写 DB，确保 history 接口能返回所有状态的任务。

async def _upsert_db_record(
    task_id: str,
    status: str,
    progress: int,
    message: str,
    file_name: str = "",
    source_format: str = "",
    target_format: str = "",
    file_size: str = "",
    output_path: str = "",
):
    """创建或更新 ConvertTask 数据库记录（幂等 upsert）。
    
    - 首次调用（上传时）：INSERT 新记录，status='running'
    - 后续调用（进度更新/完成/失败）：UPDATE 已有记录
    - 无论成功失败都保证 DB 里有记录，history 接口能查到
    """
    from sqlalchemy import select
    from app.models.convert_task import ConvertTask
    from app.database import async_session_maker

    try:
        async with async_session_maker() as db:
            # 查找已有记录
            result = await db.execute(select(ConvertTask).where(ConvertTask.task_id == task_id))
            existing = result.scalar_one_or_none()

            if existing:
                # 更新已有记录
                existing.status = status
                existing.progress = min(progress, 100)
                existing.message = message
                if output_path:
                    existing.output_path = output_path
                # SQLAlchemy onupdate 会自动更新 updated_at
            else:
                # 创建新记录（上传时首次调用）
                ct = ConvertTask(
                    id=task_id,  # 用 task_id 作为主键也行，保持一致
                    file_name=file_name or "未知文件",
                    source_format=source_format or "unknown",
                    target_format=target_format or "streaming",
                    file_size=file_size or "",
                    status=status,
                    progress=min(progress, 100),
                    message=message,
                    output_path=output_path or None,
                    quality="standard",
                    task_id=task_id,
                )
                db.add(ct)
            await db.commit()
            logger.debug(f"[{task_id}] DB 记录已同步: status={status} progress={progress}")
    except Exception as e:
        # DB 写入失败不应阻塞主流程（磁盘 status.json 仍是主要状态源）
        logger.warning(f"[{task_id}] DB 持久化失败（非致命）: {e}")

# ==================== 转换引擎 ====================


def _convert_trimesh(input_path: Path, output_path: Path, target_ext: str, task_id: str = "") -> str:
    """trimesh 转换，成功返回 ''，失败返回错误信息"""
    import trimesh
    try:
        _write_status(task_id, "running", 10, "正在加载网格数据...")
        mesh = trimesh.load(str(input_path))
        _write_status(task_id, "running", 40, "正在导出...")
        mesh.export(str(output_path), file_type=target_ext.lstrip("."))
        if output_path.exists() and output_path.stat().st_size > 0:
            _write_status(task_id, "running", 90, "导出完成")
            return ""
        return "trimesh 导出失败"
    except Exception as e:
        return f"trimesh: {e}"


def _convert_pygltflib(input_path: Path, output_path: Path, task_id: str = "") -> str:
    """pygltflib 转换，成功返回 ''，失败返回错误信息"""
    import pygltflib
    try:
        _write_status(task_id, "running", 20, "正在加载 GLTF...")
        gltf = pygltflib.GLTF2().load(str(input_path))
        _write_status(task_id, "running", 50, "正在保存...")
        gltf.save(str(output_path))
        if output_path.exists() and output_path.stat().st_size > 0:
            _write_status(task_id, "running", 90, "保存完成")
            return ""
        return "pygltflib 导出失败"
    except Exception as e:
        return f"pygltflib: {e}"


def _convert_splat(input_path: Path, output_path: Path, quality: str = "standard", task_id: str = "") -> str:
    """
    splat-transform 转换
    优先通过 Node.js 服务（http://localhost:3001，使用GPU加速）调用，失败后回退到 CLI
    CLI 回退时优先使用 GPU 模式（去掉 -g cpu 让 splat-transform 自动检测），仅 GPU 失败时最后尝试 CPU
    """
    import subprocess
    import threading
    import time
    import asyncio
    dst_ext = ''.join(output_path.suffixes).lower()

    # ★ 优先尝试 Node.js 服务（GPU 加速）
    _write_status(task_id, "running", 5, "尝试Node.js转换服务（GPU加速）...")
    try:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        healthy = loop.run_until_complete(node_check())
        if healthy:
            logger.info(f"[{task_id}] Node.js服务可用，通过HTTP调用（GPU加速）")
            # ★ keep-alive 监控：Node.js 单次 HTTP 无中间进度，仅每 5s 更新耗时
            start_time = time.time()
            stop_monitor = threading.Event()

            def node_monitor():
                while not stop_monitor.is_set():
                    elapsed = int(time.time() - start_time)
                    _write_status(task_id, "running", 5, f"Node.js GPU 转换中... [{elapsed}s]")
                    stop_monitor.wait(5)

            node_monitor_thread = threading.Thread(target=node_monitor, daemon=True)
            node_monitor_thread.start()

            result = loop.run_until_complete(convert_auto(str(input_path), str(output_path)))
            stop_monitor.set()
            node_monitor_thread.join(timeout=2)

            loop.close()
            _write_status(task_id, "completed", 100, f"转换完成: {result.get('format', 'unknown')}")
            return ""
        loop.close()
    except Exception as e:
        logger.warning(f"[{task_id}] Node.js服务调用失败，回退CLI: {e}")

    # ★ 回退：CLI subprocess
    tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")
    if not tool:
        return "splat-transform 未安装"

    _write_status(task_id, "running", 5, "正在启动 splat-transform (CLI)...")
    # ★ GPU 预检：无 CUDA 时直接跳过 GPU 尝试，避免每次白等数秒再降级
    _force_cpu = not _check_gpu_available()
    if _force_cpu:
        logger.info(f"[{task_id}] _convert_splat: GPU 预检未通过，直接走 CPU 模式")

    def q(s):
        return f'"{s}"'

    # 优先使用 GPU 模式（不指定 -g，让 splat-transform 自动检测 WebGPU）
    # CPU 模式比 GPU 慢 5-10 倍（根据官方文档）
    # 若预检无 CUDA 则直接加 -g cpu 跳过 GPU 尝试
    parts = [q(tool)]
    if _force_cpu:
        parts += ['-g', 'cpu']
    parts += [q(str(input_path)), q(str(output_path))]

    _mode_label = "CPU" if _force_cpu else "GPU"
    if ".sog" in dst_ext:
        parts += ["-i", "1"]
        _write_status(task_id, "running", 5, f"SOG转换 ({_mode_label}, 1次迭代)...")

    if ".compressed.ply" in dst_ext:
        n = {"standard": 512, "high": 1024, "ultra": 2048}.get(quality, 512)
        parts += ["-C", str(n)]

    parts.append("-w")
    cmd_str = ' '.join(parts)
    logger.info(f"[{task_id}] Running: {cmd_str}")

    try:
        # 启动子进程（无 text=True，避免 Windows 编码问题）
        proc = subprocess.Popen(
            cmd_str, shell=True,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            bufsize=0,
        )

        input_size = input_path.stat().st_size
        last_pct = 5
        prev_size = 0
        start_time = time.time()

        # ---------- 监控线程：每 5 秒检查输出文件 + 写 keep-alive ----------
        stop_monitor = threading.Event()

        def monitor():
            nonlocal last_pct, prev_size
            while not stop_monitor.is_set() and proc.poll() is None:
                elapsed = int(time.time() - start_time)
                # ★ 真实进度：基于已生成的流式纹理文件数 / 预期文件数
                scan = _scan_output_files(task_id)
                if scan["generated_count"] > 0:
                    # 用文件数计算真实进度（替代模糊的 5%/10% 硬编码）
                    file_progress = scan["progress_by_files"]
                    if file_progress > last_pct:
                        last_pct = file_progress
                    # 消息包含已生成文件清单
                    files_str = ", ".join(f["name"] for f in scan["output_files"][:6])
                    more = f" 等{scan['generated_count']}个" if scan["generated_count"] > 6 else ""
                    _write_status(task_id, "running", last_pct,
                                  f"转换中 ({last_pct}%)... 已生成: {files_str}{more} [{elapsed}s]",
                                  output_files=scan["output_files"],
                                  output_path=scan["output_path"],
                                  generated_count=scan["generated_count"],
                                  expected_count=scan["expected_count"])
                elif output_path.exists():
                    # 退化方案：无标准文件但目录有内容，用大小估算
                    cur_size = output_path.stat().st_size
                    if cur_size > prev_size + 512 * 1024:
                        prev_size = cur_size
                        ratio = min(int(cur_size / input_size * 50), 85)
                        if ratio > last_pct:
                            last_pct = ratio
                            _write_status(task_id, "running", last_pct,
                                          f"转换中 ({last_pct}%)... [{elapsed}s]",
                                          output_path=str(output_path.absolute()))
                else:
                    # 每 5 秒写一次 keep-alive（即使进度没变）
                    _write_status(task_id, "running", last_pct,
                                  f"处理中（准备输出）... [{elapsed}s]",
                                  output_path=str(output_path.absolute()))
                stop_monitor.wait(5)

        monitor_thread = threading.Thread(target=monitor, daemon=True)
        monitor_thread.start()

        # ---------- 主线程：读取 stdout ----------
        while True:
            raw = proc.stdout.readline() if proc.stdout else b""
            if not raw and proc.poll() is not None:
                break

            try:
                line = raw.decode("utf-8", errors="ignore").strip()
            except Exception:
                line = ""

            if not line:
                continue

            # 提取进度百分比
            m = re.search(r'(\d+)%', line)
            if m:
                pct = int(m.group(1))
                if 5 < pct <= 95 and pct > last_pct:
                    last_pct = pct
                    _write_status(task_id, "running", pct, f"转换中 ({pct}%)...")

        proc.wait()
        stop_monitor.set()
        monitor_thread.join(timeout=3)

        if proc.returncode != 0:
            remaining = ""
            try:
                remaining_data = proc.stdout.read() if proc.stdout else b""
                remaining = remaining_data.decode("utf-8", errors="ignore")[:2000]
            except Exception:
                pass
            err = remaining or "未知错误"
            # ★ GPU 模式失败，自动降级到 CPU 模式重试一次
            if "gpu" in err.lower() or "webgpu" in err.lower() or "adapter" in err.lower():
                logger.warning(f"[{task_id}] GPU 模式失败，降级到 CPU 模式重试: {err[:200]}")
                _write_status(task_id, "running", 5, "GPU不可用，降级到CPU模式重试...")
                cpu_parts = [q(tool), '-g', 'cpu', q(str(input_path)), q(str(output_path))]
                if ".sog" in dst_ext:
                    cpu_parts += ["-i", "1"]
                cpu_parts.append("-w")
                cpu_cmd = ' '.join(cpu_parts)
                logger.info(f"[{task_id}] Retry (CPU): {cpu_cmd}")
                cpu_proc = subprocess.Popen(
                    cpu_cmd, shell=True,
                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                    bufsize=0,
                )
                # 简单等待
                cpu_proc.wait()
                if cpu_proc.returncode == 0 and output_path.exists():
                    return ""
                cpu_err = ""
                try:
                    cpu_err = (cpu_proc.stdout.read() if cpu_proc.stdout else b"").decode("utf-8", errors="ignore")[:2000]
                except Exception:
                    pass
                return f"GPU/CPU 均失败 (GPU:{err[:300]} | CPU:{cpu_err[:300]})"
            return f"执行失败 ({proc.returncode}): {err[:2000]}"

        if not output_path.exists():
            tmp_files = list(output_path.parent.glob(f"{output_path.stem}*.tmp"))
            if tmp_files:
                return "转换超时，已生成临时文件但未完成"
            return "输出文件未生成"
        return ""
    except Exception as e:
        try:
            proc.kill()
        except Exception:
            pass
        return f"异常: {e}"


# ==================== 后台转换任务 ====================


async def _run_background_conversion(
    task_id: str,
    input_path: Path,
    output_path: Path,
    converter: str,
    quality: str,
    dst_ext: str,
    original_name: str,
    source_format: str = "",
    file_size_str: str = "",
):
    """在线程池中执行转换，实时更新 status.json，完成后写入数据库"""
    from app.database import async_session_maker
    from app.models.convert_task import ConvertTask
    from sqlalchemy import select

    try:
        _write_status(task_id, "running", 0, "初始化...")
        loop = asyncio.get_running_loop()

        if converter == "trimesh":
            err = await loop.run_in_executor(
                _conversion_pool, _convert_trimesh, input_path, output_path, dst_ext, task_id,
            )
        elif converter == "pygltflib":
            err = await loop.run_in_executor(
                _conversion_pool, _convert_pygltflib, input_path, output_path, task_id,
            )
        elif converter == "splat_transform":
            err = await loop.run_in_executor(
                _conversion_pool, _convert_splat, input_path, output_path, quality, task_id,
            )
        else:
            err = "不支持的转换引擎"

        # 读取 status.json 中的额外信息
        stat = _read_status(task_id)
        src_fmt = source_format or stat.get("source_format", "")
        tgt_fmt = dst_ext.lstrip(".")
        fsize = file_size_str or stat.get("file_size_mb", "")

        if err:
            _write_status(task_id, "failed", 0, err)
            # 写入数据库（失败记录）
            async with async_session_maker() as db:
                ct = ConvertTask(
                    file_name=original_name,
                    source_format=src_fmt,
                    target_format=tgt_fmt,
                    file_size=str(fsize),
                    status="failed",
                    progress=0,
                    message=err[:500],
                    output_path="",
                    quality=quality,
                    task_id=task_id,
                )
                db.add(ct)
                await db.commit()
            return

        if output_path.exists():
            size_mb = output_path.stat().st_size / (1024 * 1024)
            output_path_str = str(output_path)
            _write_status(
                task_id, "completed", 100,
                f"转换成功 ({size_mb:.1f}MB)",
                output_path=output_path_str,
                file_name=original_name,
                file_size=round(size_mb, 2),
            )
            # 写入数据库
            async with async_session_maker() as db:
                ct = ConvertTask(
                    file_name=original_name,
                    source_format=src_fmt,
                    target_format=tgt_fmt,
                    file_size=f"{size_mb:.1f}MB",
                    status="completed",
                    progress=100,
                    message=f"转换成功 ({size_mb:.1f}MB)",
                    output_path=output_path_str,
                    quality=quality,
                    task_id=task_id,
                )
                db.add(ct)
                await db.commit()
            # 删除输入文件释放空间
            try:
                if input_path.exists():
                    input_path.unlink()
            except Exception:
                pass
        else:
            _write_status(task_id, "failed", 0, "输出文件未生成")
            async with async_session_maker() as db:
                ct = ConvertTask(
                    file_name=original_name,
                    source_format=src_fmt,
                    target_format=tgt_fmt,
                    file_size=str(fsize),
                    status="failed",
                    progress=0,
                    message="输出文件未生成",
                    output_path="",
                    quality=quality,
                    task_id=task_id,
                )
                db.add(ct)
                await db.commit()
    except Exception as e:
        logger.exception(f"[{task_id}] 后台转换异常: {e}")
        _write_status(task_id, "failed", 0, str(e)[:2000])
        async with async_session_maker() as db:
            ct = ConvertTask(
                file_name=original_name,
                source_format=source_format or "",
                target_format=dst_ext.lstrip("."),
                file_size=file_size_str,
                status="failed",
                progress=0,
                message=str(e)[:2000],
                output_path="",
                quality=quality,
                task_id=task_id,
            )
            db.add(ct)
            await db.commit()


async def _run_background_auto_convert(
    task_id: str,
    temp_dir: Path,
    input_path: Path,
    src_ext: str,
    file_name: str,
    file_size_mb: float,
    model_id: str = "",
    keep_input: bool = False,  # ★ 续传场景：保留 input.* 以便再次重试
):
    """后台自动转换：源文件 → meta.json + .webp 纹理（流式格式）
    
    splat-transform v2.4.0 支持的输入格式（可直接转 meta.json）：
      .ply, .compressed.ply, .sog, .spz, meta.json, .ksplat, .splat
    不支持的格式（传统网格，非GSplat）：
      .glb, .gltf, .obj, .stl, .fbx

    优化：SPZ/SPLAT 等格式跳过 PLY 中间步骤，直接转 meta.json+webp
    如果 model_id 不为空，自动更新 models_3d 表的 stream_url 指向 meta.json
    """
    from app.database import async_session_maker
    from app.models.convert_task import ConvertTask

    try:
        _is_large = False
        # splat-transform v2.4.0 可直接读取的 GSplat 格式
        gsplat_inputs = {'.ply', '.compressed.ply', '.sog', '.spz', '.splat', '.ksplat', '.lcc'}
        # 传统网格格式（不支持 GSplat 转换）
        mesh_only = {'.glb', '.gltf', '.obj', '.stl', '.fbx'}

        if src_ext in mesh_only:
            _write_status(task_id, "failed", 0,
                          f".{src_ext.lstrip('.')} 是传统网格格式，不支持GSplat流式转换")
            return

        # splat-transform v2.4.0 可以直接读取 SPZ/SOG/PLY/SPLAT 等格式
        # 无需经过 PLY 中间步骤
        source_for_meta = input_path
        if src_ext not in gsplat_inputs:
            # 未知格式，尝试用 splat-transform 读取
            _write_status(task_id, "failed", 0,
                          f"不支持的格式: .{src_ext.lstrip('.')}")
            return

        # ★ 大文件串行化：超大 GSplat 文件（如 78MB .sog）解码需数 GB 内存，
        # 并发两个即可能 OOM 崩溃(exit=0xC0000006)。超过阈值且串行开关开启时串行执行。
        # 串行开关由前端「暂停串行」按钮控制，默认开启（防 OOM），客户可关闭改并行。
        file_size_mb = input_path.stat().st_size / (1024 * 1024)
        _is_large = file_size_mb > _LARGE_FILE_THRESHOLD_MB
        if _is_large and _LARGE_FILE_SERIALIZE:
            logger.info(f"[{task_id}] 大文件 {file_size_mb:.1f}MB，串行模式开启，等待串行锁（排队中）...")
            _write_status(task_id, "queued", 0, f"排队等待中（大文件 {file_size_mb:.1f}MB，前一个任务完成后自动开始）")
            asyncio.create_task(_upsert_db_record(
                task_id, "queued", 0, f"排队等待中（大文件 {file_size_mb:.1f}MB）",
                file_name=file_name,
                source_format=src_ext.lstrip("."),
                target_format="streaming",
                file_size=f"{file_size_mb:.1f}MB",
            ))
            # 等待锁的过程中，检查取消/强制启动标记
            queue_start = time.time()
            while True:
                if task_id in _CANCELLED_TASKS:
                    _write_status(task_id, "failed", 0, "已取消排队")
                    asyncio.create_task(_upsert_db_record(task_id, "failed", 0, "已取消排队"))
                    _CANCELLED_TASKS.discard(task_id)
                    return
                # ★ 强制启动：用户点击"立即启动"，跳过串行锁直接执行
                if task_id in _FORCE_START_TASKS:
                    _FORCE_START_TASKS.discard(task_id)
                    logger.info(f"[{task_id}] 用户强制启动，跳过串行锁")
                    break
                try:
                    await asyncio.wait_for(_LARGE_FILE_LOCK.acquire(), timeout=1.0)
                    break
                except asyncio.TimeoutError:
                    # 每 5 秒更新一次排队等待时间
                    waited = int(time.time() - queue_start)
                    if waited % 5 == 0 and waited > 0:
                        _write_status(task_id, "queued", 0,
                            f"排队等待中... 已等待 {waited}s（大文件 {file_size_mb:.1f}MB）")
                    continue
            _CANCELLED_TASKS.discard(task_id)
            _write_status(task_id, "running", 30, "已获得执行权限，开始转换...")

        meta_path = temp_dir / "meta.json"
        _write_status(task_id, "running", 30, "正在生成流式渲染纹理 (meta.json + .webp)...")

        # ★ 优先尝试 Node.js 服务（开源 @playcanvas/splat-transform，GPU 加速）
        # 这是推荐的开源路径；本地 CLI 仅作为 Node 不可用时的兜底。
        node_ok = await _run_node_auto_convert(task_id, source_for_meta, meta_path)

        if not node_ok:
            tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")
            if not tool:
                _write_status(task_id, "failed", 0,
                              "转换失败：Node 转换服务与本地 splat-transform 均不可用。"
                              "请启动 services/splat-convert-service（node src/index.js）"
                              "或全局安装 @playcanvas/splat-transform CLI。")
                return
            cli_success = await _run_cli_fallback(task_id, tool, source_for_meta, temp_dir, meta_path, file_size_mb)
            if not cli_success:
                return

        has_meta = meta_path.exists()
        # 收集生成的 .webp 文件
        webp_files = list(temp_dir.glob("*.webp"))

        # 验证 meta.json 内容完整性
        meta_valid = False
        meta_error = ""
        if has_meta:
            try:
                meta_data = json.loads(meta_path.read_text(encoding='utf-8'))
                meta_count = meta_data.get('count', 0)
                if meta_count <= 0:
                    meta_error = "meta.json count <= 0"
                else:
                    # 检查所有 files 字段引用的文件是否存在
                    missing = []
                    for key in ['means', 'quats', 'scales', 'sh0', 'shN', 'opacity']:
                        item = meta_data.get(key, {})
                        if isinstance(item, dict) and 'files' in item:
                            for f in item['files']:
                                if not (temp_dir / f).exists():
                                    missing.append(f)
                    if missing:
                        meta_error = f"meta.json 引用缺失文件: {missing[:5]}"
                    else:
                        meta_valid = True
            except json.JSONDecodeError as e:
                meta_error = f"meta.json JSON 解析失败: {e}"
            except Exception as e:
                meta_error = f"meta.json 验证异常: {e}"

        if has_meta and webp_files and meta_valid:
            total_size = sum(f.stat().st_size for f in webp_files) / (1024 * 1024)
            # ★ ★ ★ 先标记成功再执行 DB 操作，防止 DB 异常覆盖成功状态 ★ ★ ★
            # 先写 status.json 为 completed（记录转换成功的物理证据）
            success_msg = f"自动转换完成: meta.json + {len(webp_files)} 个webp纹理 ({total_size:.1f}MB)"
            _write_status(task_id, "completed", 100, success_msg,
                          output_path=str(meta_path),
                          file_name=file_name,
                          file_size=f"{total_size:.1f}MB",
                          format="streaming",
                          output_files=_scan_output_files(task_id)["output_files"],
                          task_dir=str((OUTPUT_DIR / task_id).absolute()))

            # ★ DB 写入失败不影响转换结果，只记日志 ★
            try:
                async with async_session_maker() as db:
                    ct = ConvertTask(
                        file_name=file_name,
                        source_format=src_ext.lstrip("."),
                        target_format="streaming",
                        file_size=f"{total_size:.1f}MB",
                        status="completed",
                        progress=100,
                        message=success_msg,
                        output_path=str(meta_path),
                        quality="standard",
                        task_id=task_id,
                    )
                    db.add(ct)
                    await db.commit()

                    # 如果提供了 model_id，同步更新 models_3d 的 stream_url
                    if model_id:
                        try:
                            from app.models.model import Model3D
                            from sqlalchemy import select
                            result = await db.execute(select(Model3D).where(Model3D.id == model_id))
                            mdl = result.scalar_one_or_none()
                            if mdl:
                                relative = str(meta_path.relative_to(MODELS_DIR)).replace("\\", "/")
                                stream_url = f"/static-models/{relative}"
                                mdl.stream_url = stream_url
                                # ★ 方案A：转换完成后用 json+webp 流式包真实大小覆盖 file_size，
                                # 源文件大小（如原始 PLY 的 2.2GB）存入 metadata_json.source_file_size，
                                # 避免前端/列表把源格式大小误当成流式包大小显示。
                                pkg_bytes = meta_path.stat().st_size + sum(f.stat().st_size for f in webp_files)
                                src_meta = mdl.metadata_json or {}
                                if not src_meta.get("source_file_size"):
                                    src_meta["source_file_size"] = mdl.file_size
                                src_meta["streaming_package_size"] = pkg_bytes
                                mdl.metadata_json = src_meta
                                mdl.file_size = pkg_bytes
                                await db.commit()
                                logger.info(
                                    f"[{task_id}] 已更新模型 {model_id} stream_url -> {stream_url}, "
                                    f"file_size -> {pkg_bytes}B (流式包), "
                                    f"source_file_size={src_meta.get('source_file_size')}B"
                                )
                        except Exception as e:
                            logger.warning(f"[{task_id}] 更新模型 stream_url/file_size 失败: {e}")
            except Exception as e:
                logger.warning(f"[{task_id}] 写入 DB 失败（转换已成功）: {e}")

            # 删除输入文件（续传场景保留 keep_input=True）
            try:
                if input_path.exists() and not keep_input:
                    input_path.unlink()
            except Exception:
                pass
        else:
            reason = "未知错误"
            if not has_meta:
                reason = "未生成 meta.json"
            elif not meta_valid:
                reason = meta_error or "meta.json 验证失败"
            elif not webp_files:
                reason = "未生成 .webp 纹理"
            _write_status(task_id, "failed", 0, f"自动转换失败：{reason}")
            # ★ 同步更新 DB（确保 history 能查到）
            asyncio.create_task(_upsert_db_record(
                task_id, "failed", 0, f"自动转换失败：{reason}",
                file_name=file_name,
                source_format=src_ext.lstrip("."),
                target_format="streaming",
            ))

    except Exception as e:
        logger.exception(f"[{task_id}] 后台自动转换异常: {e}")
        _write_status(task_id, "failed", 0, str(e)[:2000])
        async with async_session_maker() as db:
            ct = ConvertTask(
                file_name=file_name,
                source_format=src_ext.lstrip("."),
                    target_format="streaming",
                    file_size=f"{file_size_mb}MB",
                    status="failed",
                progress=0,
                message=str(e)[:2000],
                output_path="",
                quality="standard",
                task_id=task_id,
            )
            db.add(ct)
            await db.commit()
    finally:
        # 大文件串行锁释放（所有退出路径都要释放，避免死锁后续转换）
        if _is_large and _LARGE_FILE_LOCK.locked():
            _LARGE_FILE_LOCK.release()
        # 进程句柄注销 + 取消标记清理（无论成功/失败/超时/取消，都清理注册表）
        _unregister_proc(task_id)
        _CANCELLED_TASKS.discard(task_id)


# ==================== 转换子函数（从 _run_background_auto_convert 抽取，行为不变）====================

async def _run_node_auto_convert(task_id: str, source_for_meta: Path, meta_path: Path) -> bool:
    """通过 Node.js 服务执行流式转换。返回 True=成功生成 meta.json+webp。"""
    try:
        healthy = await node_check()
        if healthy:
            logger.info(f"[{task_id}] Node.js服务可用，通过HTTP调用进行流式转换")
            await convert_auto(str(source_for_meta), str(meta_path))
            has_meta = meta_path.exists()
            webp_files = list(meta_path.parent.glob("*.webp"))
            if has_meta and webp_files:
                _write_status(task_id, "running", 70, "Node.js转换完成，写入数据库...")
                return True
            else:
                logger.warning(f"[{task_id}] Node.js返回成功但文件未生成，回退CLI")
    except Exception as e:
        logger.warning(f"[{task_id}] Node.js服务不可用，回退CLI: {e}")
    return False


async def _run_cli_fallback(
    task_id: str,
    tool: str,
    source_for_meta: Path,
    temp_dir: Path,
    meta_path: Path,
    file_size_mb: float,
) -> bool:
    """本地 splat-transform CLI 回退（含看门狗/超时/GPU降级）。返回 True=成功。"""
    for cli_attempt in range(2):
        is_gpu = (cli_attempt == 0)
        if is_gpu and not _check_gpu_available():
            logger.info(f"[{task_id}] GPU 预检未通过，跳过 GPU 尝试直接走 CPU")
            continue
        mode_label = "GPU" if is_gpu else "CPU"
        _write_status(task_id, "running", 30, f"正在生成流式渲染纹理 ({mode_label}模式)...")

        args = [tool]
        if not is_gpu:
            args += ['-g', 'cpu']
        args += [str(source_for_meta), str(meta_path), '-w', '-i', '1']

        import threading
        import subprocess as sp
        stop_monitor = threading.Event()
        monitor_start = time.time()
        prev_out_size = 0
        last_growth_time = monitor_start
        proc_holder: dict = {}
        STALL_TIMEOUT = 600  # 默认 10 分钟
        input_size = source_for_meta.stat().st_size
        # ★ 动态超时：大文件需要更长时间（78MB SOG CPU 转换可能需 30-60min）
        #   基准：10MB→10min, 每增加 10MB +5min，上限 90min
        input_size_mb = input_size / (1024 * 1024)
        if input_size_mb > _LARGE_FILE_THRESHOLD_MB:
            STALL_TIMEOUT = int(600 + (input_size_mb - _LARGE_FILE_THRESHOLD_MB) * 30)
            STALL_TIMEOUT = min(STALL_TIMEOUT, 5400)  # 上限 90 分钟
            logger.info(f"[{task_id}] 大文件 {input_size_mb:.1f}MB，看门狗超时调整为 {STALL_TIMEOUT//60}分钟")
        stalled = {"flag": False}

        def _total_output_size():
            total = 0
            try:
                for f in temp_dir.iterdir():
                    if f.is_file():
                        total += f.stat().st_size
            except Exception:
                pass
            return total

        def monitor_progress():
            nonlocal prev_out_size, last_growth_time
            while not stop_monitor.is_set():
                now = time.time()
                elapsed = int(now - monitor_start)
                elapsed_str = f"{elapsed//60}分{elapsed%60}秒" if elapsed >= 60 else f"{elapsed}秒"
                cur_out = _total_output_size()
                scan = _scan_output_files(task_id)
                file_pct = scan["progress_by_files"]
                ratio = cur_out / max(1, input_size)
                vol_pct = min(30 + int(ratio * 50), 85)
                pct = max(file_pct, vol_pct)
                if cur_out > prev_out_size + 1024:
                    prev_out_size = cur_out
                    last_growth_time = now
                    _write_status(task_id, "running", pct,
                                  f"生成流式纹理中 ({pct}%)... 输出: {cur_out // 1024}KB"
                                  + (f"，已生成 {scan['generated_count']}/{scan['expected_count']} 文件" if scan['expected_count'] else ""))
                else:
                    if task_id in _PAUSED_TASKS:
                        last_growth_time = now
                        _write_status(task_id, "paused", 0, "已暂停（进程挂起，等待恢复）")
                        stop_monitor.wait(5)
                        continue
                    idle = int(now - last_growth_time)
                    if idle >= STALL_TIMEOUT:
                        stalled["flag"] = True
                        _write_status(task_id, "running", 30,
                                      f"转换疑似卡死(已 {idle//60} 分钟无输出进展)，正在终止 ({mode_label})...")
                        p = proc_holder.get("proc")
                        if p and p.poll() is None:
                            try:
                                p.kill()
                            except Exception:
                                pass
                        stop_monitor.set()
                        return
                    elif idle > 30:
                        _write_status(task_id, "running", pct,
                                      f"正在生成流式渲染纹理 ({mode_label})... 已等待 {idle}秒 [{elapsed_str}]")
                    else:
                        _write_status(task_id, "running", pct,
                                      f"正在生成流式渲染纹理 ({mode_label})... [{elapsed_str}]")
                stop_monitor.wait(5)

        monitor_thread = threading.Thread(target=monitor_progress, daemon=True)
        monitor_thread.start()

        def run_cli():
            p = sp.Popen(args, stdout=sp.PIPE, stderr=sp.PIPE)
            proc_holder["proc"] = p
            _register_proc(task_id, p)  # ★ 注册到全局表，供前端「停止」按钮使用
            try:
                stdout_b, stderr_b = p.communicate(timeout=3600)
            except sp.TimeoutExpired:
                p.kill()
                stdout_b, stderr_b = p.communicate()
                raise
            return p, stdout_b, stderr_b

        try:
            loop = asyncio.get_running_loop()
            proc, stdout, stderr = await asyncio.wait_for(
                loop.run_in_executor(_conversion_pool, run_cli),
                timeout=3700,
            )
        except asyncio.TimeoutError:
            stop_monitor.set()
            monitor_thread.join(timeout=3)
            _write_status(task_id, "failed", 30, f"流式纹理生成超时（>60分钟）({mode_label})")
            return False
        except Exception as e:
            stop_monitor.set()
            monitor_thread.join(timeout=3)
            err_text = str(e)[:2000]
            if is_gpu and not stalled["flag"]:
                logger.warning(f"[{task_id}] GPU模式失败，降级CPU重试: {err_text[:200]}")
                continue
            else:
                _write_status(task_id, "failed", 30, f"流式纹理生成失败 ({mode_label}: {err_text})")
                return False
        finally:
            stop_monitor.set()
            monitor_thread.join(timeout=3)

        if stalled["flag"]:
            _write_status(task_id, "failed", 0,
                          f"转换卡死已终止（超过 {STALL_TIMEOUT//60} 分钟无进展），请尝试更小文件或检查源文件完整性")
            return False

        if proc.returncode == 0:
            return True
        else:
            err_text = ((stderr or stdout or b'').decode('utf-8', errors='replace'))[:2000]
            if is_gpu:
                logger.warning(f"[{task_id}] GPU模式失败 (exit={proc.returncode})，降级CPU重试: {err_text[:200]}")
                continue
            else:
                oom_codes = (3221225786, 0xC0000006, -1073741819)
                if proc.returncode in oom_codes or 'C0000006' in err_text:
                    fail_msg = (
                        f"内存不足（OOM）：文件 {input_size_mb:.1f}MB 过大，"
                        f"splat-transform 解码需要约 {int(input_size_mb*4)}-{int(input_size_mb*10)}MB 内存。"
                        f"建议：①使用 GPU 模式（需 NVIDIA 显卡）②减小源文件 ③增加系统内存"
                    )
                else:
                    fail_msg = f"流式纹理生成失败 ({mode_label} exit={proc.returncode}: {err_text})"
                _write_status(task_id, "failed", 30, fail_msg)
                return False
    return False


# ==================== 建造过程（多层级LOD生成）====================
async def _run_background_lod_build(
    task_id: str,
    model_dir: str,
    file_name: str,
    model_id: str = "",
):
    """
    后台执行建造过程：生成多层级 PlayCanvas octree LOD（lod-meta.json）
    调用 scripts/build-multi-lod-v4.mjs（decimate → stackLods → writeLodSource）
    在模型源目录原地生成标准 octree 格式:
      - lod-meta.json (PlayCanvas octree 索引，含 tree.bound/tree.children/tree.lods)
      - 0_0/meta.json (LOD0 轮廓 ~25%)
      - 1_0/meta.json (LOD1 中等 ~60%)
      - 2_0/meta.json (LOD2 完整 ~100%)
    """
    from app.database import async_session_maker
    from app.models.convert_task import ConvertTask
    import subprocess

    try:
        _write_status(task_id, "running", 5,
                      "读取源 PLY，准备生成 3 个 LOD 层级...")

        script = str(PROJECT_ROOT / "scripts" / "build-multi-lod-v4.mjs")
        if not Path(script).exists():
            _write_status(task_id, "failed", 0,
                          f"脚本不存在: {script}")
            return

        loop = asyncio.get_running_loop()

        # 实时解析脚本 JSON 进度输出
        def _run():
            import json
            proc = subprocess.Popen(
                ["node", "--max-old-space-size=8192", script, model_dir],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                cwd=str(PROJECT_ROOT),
                encoding="utf-8", errors="ignore",
            )
            stdout_lines = []
            last_progress = 10
            last_message = "正在生成多层级 LOD：轮廓 25% → 中等 60% → 完整 100% ..."

            if proc.stdout:
                for line in proc.stdout:
                    stdout_lines.append(line)
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        evt = json.loads(line)
                        kind = evt.get("kind")
                        msg = evt.get("message", "")
                        if kind == "progress" and "level" in evt:
                            pct = 10 + int((evt["level"] + 1) / 3 * 70)
                            last_progress = min(90, pct)
                            last_message = f"LOD{evt['level']} ({evt.get('ratio', '')}) {msg}"
                            _write_status(
                                task_id, "running", last_progress, last_message
                            )
                        elif kind == "complete":
                            levels = evt.get("levels", [])
                            counts = ", ".join(
                                f"LOD{l.get('level')}: {l.get('count', 0):,}"
                                for l in levels
                            )
                            last_message = f"建造完成: {counts}"
                    except json.JSONDecodeError:
                        pass

            return_code = proc.wait(timeout=1800)
            full_stdout = "".join(stdout_lines)
            return subprocess.CompletedProcess(
                proc.args, return_code,
                stdout=full_stdout, stderr=""
            )

        _write_status(task_id, "running", 10,
                      "正在生成 octree 多层级 LOD：轮廓 25% → 中等 60% → 完整 100% ...")
        result = await loop.run_in_executor(_conversion_pool, _run)

        # 打印脚本输出到日志
        out_text = (result.stdout or "")[:4000]
        err_text = (result.stderr or "")[:4000]
        logger.info(f"[{task_id}] build-multi-lod-v3 stdout:\n{out_text}")
        if err_text:
            logger.warning(f"[{task_id}] build-multi-lod-v3 stderr:\n{err_text}")

        if result.returncode != 0:
            error_msg = (err_text or out_text or "未知错误")[:2000]
            _write_status(task_id, "failed", 0,
                          f"建造失败 (exit={result.returncode}): {error_msg}")

            async with async_session_maker() as db:
                ct = ConvertTask(
                    file_name=file_name,
                    source_format="ply",
                    target_format="sog-lod",
                    file_size="-",
                    status="failed",
                    progress=0,
                    message=f"[{result.returncode}] {error_msg[:500]}",
                    output_path="",
                    task_id=task_id,
                )
                db.add(ct)
                await db.commit()
            return

        # 验证 lod-meta.json 是否生成
        lod_file = Path(model_dir) / "lod-meta.json"
        if not lod_file.exists():
            _write_status(task_id, "failed", 0,
                          "lod-meta.json 未生成，请检查脚本输出")
            return

        # 计算总输出大小
        total_size = lod_file.stat().st_size
        for sub in Path(model_dir).glob("[0-9]_*"):
            if sub.is_dir():
                for f in sub.rglob("*"):
                    if f.is_file():
                        total_size += f.stat().st_size

        size_mb = round(total_size / (1024 * 1024), 2)
        _write_status(
            task_id, "completed", 100,
            f"建造完成！3层级 LOD 已生成 (总大小 {size_mb}MB)",
            output_path=str(lod_file),
            file_name=file_name,
            file_size=size_mb,
        )

        # 持久化到数据库
        async with async_session_maker() as db:
            ct = ConvertTask(
                file_name=file_name,
                source_format="ply",
                target_format="sog-lod",
                file_size=f"{size_mb}MB",
                status="completed",
                progress=100,
                message=f"3层级LOD建造完成: 轮廓25%→中等60%→完整100%",
                output_path=str(lod_file),
                task_id=task_id,
            )
            db.add(ct)
            await db.commit()

            # 注意: has_lod 是动态计算的（检查磁盘上 lod-meta.json 是否存在）
            # 脚本已在上方生成 lod-meta.json，下次 API 列表请求会自动返回 has_lod=true

        logger.info(f"[{task_id}] 建造过程完成, lod-meta.json: {lod_file}")

    except subprocess.TimeoutExpired:
        _write_status(task_id, "failed", 0, "建造过程超时 (>10分钟)")
    except Exception as e:
        logger.exception(f"[{task_id}] 建造过程异常")
        _write_status(task_id, "failed", 0, f"建造异常: {e}")


@router.post("/model-convert/upload", summary="上传并转换3D模型格式（异步）")
async def upload_and_convert(
    file: UploadFile = File(...),
    target_format: str = Form("auto"),
    quality: str = Form("standard"),
    model_id: str = Form(""),
    current_user: User = Depends(require_role("admin")),
):
    """
    上传3D模型文件并启动异步后台转换
    - target_format="auto"（默认）：自动转换所有流式渲染格式（推荐）
      自动生成 meta.json + .webp 纹理 + 更新 stream_url 到数据库
      用户只需上传文件，无需手动选择格式
    - 手动指定格式：按传统方式转换到指定格式
    """
    src_ext = Path(file.filename).suffix.lower()
    dst_ext = f".{target_format.lstrip('.')}"
    content = await file.read()
    task_id = str(uuid.uuid4())
    temp_dir = OUTPUT_DIR / task_id
    temp_dir.mkdir(parents=True, exist_ok=True)
    input_path = temp_dir / f"input{src_ext}"
    input_path.write_bytes(content)
    file_size_mb = round(len(content) / (1024 * 1024), 2)

    # ====== AUTO 模式：异步后台生成流式渲染数据 ======
    if target_format == "auto":
        # 注意：本地 splat-transform CLI 不是必须项。
        # 开源标准路径是 Node 微服务（@playcanvas/splat-transform v2.4.0，GPU 加速），
        # 仅当 Node 服务不可用时才回退本地 CLI。此处不提前硬性校验 CLI，
        # 由后台 _run_background_auto_convert 自行决策（Node → CLI → 报错），
        # 避免「Node 服务正常却因没装 CLI 直接报 未安装」的误判。
        tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")

        # 定义 GSplat 格式（可转流式）和 网格格式（不可转流式）
        gsplat_inputs = {'.ply', '.compressed.ply', '.sog', '.spz', '.splat', '.ksplat', '.lcc'}
        mesh_only = {'.glb', '.gltf', '.obj', '.stl', '.fbx'}

        if src_ext in mesh_only:
            raise HTTPException(
                status_code=400,
                detail=f".{src_ext.lstrip('.')} 是传统网格格式（三角形面片），"
                       f"不是高斯泼溅格式（点云），无法转换为流式渲染数据。"
                       f"支持自动转换的 GSplat 格式: .ply .spz .sog .splat .ksplat"
            )
        if src_ext not in gsplat_inputs:
            raise HTTPException(
                status_code=400,
                detail=f".{src_ext.lstrip('.')} 不是支持的 3D 格式。"
                       f"支持自动转换的 GSplat 格式: .ply .spz .sog .splat .ksplat"
            )

        # 写入初始状态（磁盘 + 数据库双写，确保刷新不丢失）
        _write_status(
            task_id, "running", 0, "任务已提交，等待处理...",
            source_format=src_ext.lstrip("."),
            target_format="streaming",
            file_name=file.filename,
            file_size_mb=f"{file_size_mb}MB",
        )
        # ★ 立即写 DB 记录（history 接口能查到运行中的任务）
        asyncio.create_task(_upsert_db_record(
            task_id, "running", 0, "任务已提交，等待处理...",
            file_name=file.filename,
            source_format=src_ext.lstrip("."),
            target_format="streaming",
            file_size=f"{file_size_mb}MB",
        ))

        # 后台执行自动转换（异步，不阻塞 HTTP 响应）
        asyncio.create_task(_run_background_auto_convert(
            task_id, temp_dir, input_path, src_ext,
            file.filename, file_size_mb, model_id=model_id,
        ))

        return {
            "task_id": task_id,
            "message": "自动转换任务已提交，请通过状态接口查询进度",
            "status_url": f"/api/v1/settings/model-convert/status/{task_id}",
        }

    # ====== 传统单格式转换 ======
    output_path = temp_dir / f"output{dst_ext}"

    # 建造过程仅支持从模型库发起（需要模型目录有 output.ply）
    if target_format == "sog-lod":
        raise HTTPException(
            status_code=400,
            detail="建造过程需从模型库中发起。请在左侧选择已入库模型，再选「🏗️ 建造过程」格式。"
        )

    converter = SUPPORTED_CONVERSIONS.get((src_ext, dst_ext))
    if not converter:
        raise HTTPException(status_code=400, detail=f"不支持 {src_ext} → {dst_ext} 转换")

    _write_status(
        task_id, "running", 0, "任务已提交，等待处理...",
        source_format=src_ext.lstrip("."),
        target_format=dst_ext.lstrip("."),
        file_name=file.filename,
        file_size_mb=file_size_mb,
    )
    # ★ 立即写 DB 记录
    asyncio.create_task(_upsert_db_record(
        task_id, "running", 0, "任务已提交，等待处理...",
        file_name=file.filename,
        source_format=src_ext.lstrip("."),
        target_format=dst_ext.lstrip("."),
        file_size=f"{file_size_mb}MB",
    ))
    asyncio.create_task(_run_background_conversion(
        task_id, input_path, output_path, converter, quality, dst_ext,
        f"{Path(file.filename).stem}{dst_ext}",
        source_format=src_ext.lstrip("."),
        file_size_str=f"{file_size_mb}MB",
    ))

    return {
        "task_id": task_id,
        "message": "转换任务已提交，请通过状态接口查询进度",
        "status_url": f"/api/v1/settings/model-convert/status/{task_id}",
    }


@router.post("/model-convert/from-library", summary="从模型库中选择模型进行格式转换（异步）")
async def convert_from_library(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    从模型库中选择模型进行异步后台格式转换
    接受 JSON body: {"model_id": "...", "target_format": "auto|glb|...", "quality": "standard|high|ultra"}
    """
    from sqlalchemy import select
    body = await request.json()
    model_id = body.get("model_id", "")
    target_format = body.get("target_format", "glb")
    quality = body.get("quality", "standard")
    if not model_id:
        raise HTTPException(status_code=422, detail="model_id 不能为空")
    result = await db.execute(select(Model3D).where(Model3D.id == model_id))
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="模型不存在")

    src_ext = f".{model.format}"
    dst_ext = f".{target_format.lstrip('.')}"

    # 查找模型文件：将 /static-models/{path} 映射到 {PROJECT_ROOT}/models/{path}
    # ★ 先解码 URL 编码（中文文件名如 %E6%9D%91%E8%90%BD → 村落），再解析路径
    from urllib.parse import unquote
    raw_url = model.model_url or ""
    raw_url_decoded = unquote(raw_url)
    if raw_url_decoded.startswith("/static-models/"):
        rel_path = raw_url_decoded[len("/static-models/"):]
        model_path = PROJECT_ROOT / "models" / rel_path
    elif raw_url.startswith("/static-models/"):
        rel_path = raw_url[len("/static-models/"):]
        model_path = PROJECT_ROOT / "models" / rel_path
    else:
        # 直接使用原始路径尝试
        model_path = Path(raw_url)

    if not model_path.exists():
        logger.error(f"模型文件路径无效: {raw_url} -> tried {model_path}")
        raise HTTPException(status_code=404, detail=f"模型文件不存在: {raw_url}")

    task_id = str(uuid.uuid4())
    output_dir = OUTPUT_DIR / task_id
    output_dir.mkdir(parents=True, exist_ok=True)

    # 获取模型文件大小
    try:
        msize = model_path.stat().st_size / (1024 * 1024)
        file_size_str = f"{msize:.1f}MB"
    except Exception:
        file_size_str = "-"

    # ====== AUTO 模式 ======
    if target_format == "auto":
        src_ext_val = src_ext.lstrip(".")
        gsplat_inputs = {'.ply', '.compressed.ply', '.sog', '.spz', '.splat', '.ksplat'}
        mesh_only = {'.glb', '.gltf', '.obj', '.stl', '.fbx'}
        if src_ext in mesh_only:
            raise HTTPException(
                status_code=400,
                detail=f".{src_ext.lstrip('.')} 是传统网格格式（三角形面片），"
                       f"不是高斯泼溅格式（点云），无法转换为流式渲染数据。"
                       f"支持自动转换的 GSplat 格式: .ply .spz .sog .splat .ksplat"
            )
        if src_ext not in gsplat_inputs:
            raise HTTPException(
                status_code=400,
                detail=f".{src_ext.lstrip('.')} 不是支持的 3D 格式。"
                       f"支持自动转换的 GSplat 格式: .ply .spz .sog .splat .ksplat"
            )

        _write_status(
            task_id, "running", 0, "任务已提交，等待处理...",
            source_format=src_ext_val,
            target_format="streaming",
            file_name=f"{model.name}_auto",
            file_size_mb=file_size_str,
        )

        # 拷贝模型文件到临时目录
        # ★ 所有点云源格式（已在 models/ 下）直接复用原路径，不复制；
        #   mesh 格式(.glb/.obj/.gltf)本就不会进此分支（流式只支持点云）
        POINT_CLOUD_EXTS = {'.ply', '.spz', '.sog', '.splat', '.ksplat'}
        if model_path.suffix.lower() not in POINT_CLOUD_EXTS:
            shutil.copy2(str(model_path), str(output_dir / f"input{src_ext}"))
            task_input = output_dir / f"input{src_ext}"
        else:
            task_input = model_path

        asyncio.create_task(_run_background_auto_convert(
            task_id, output_dir, task_input, src_ext,
            f"{model.name}_auto", msize, model_id=model.id,
        ))

        return {
            "task_id": task_id,
            "message": "自动转换任务已提交，请通过状态接口查询进度",
            "status_url": f"/api/v1/settings/model-convert/status/{task_id}",
        }

    # ====== 建造过程 (多层级LOD) ======
    if target_format == "sog-lod":
        model_dir = model_path.parent  # models/supersplat/{id}/
        ply_path = model_dir / "output.ply"
        if not ply_path.exists():
            # 检查同级目录下的 ply 文件
            plies = list(model_dir.glob("*.ply"))
            if plies:
                ply_path = plies[0]
            else:
                raise HTTPException(status_code=400, detail=f"源PLY文件不存在: {ply_path}")

        _write_status(
            task_id, "running", 0, "建造过程已提交，等待处理...",
            source_format=src_ext.lstrip("."),
            target_format="sog-lod",
            file_name=f"{model.name}_LOD建造",
            file_size_mb=file_size_str,
        )

        asyncio.create_task(_run_background_lod_build(
            task_id, str(model_dir), f"{model.name}_LOD建造", model_id=model.id,
        ))

        return {
            "task_id": task_id,
            "message": "建造过程任务已提交，请通过状态接口查询进度",
            "status_url": f"/api/v1/settings/model-convert/status/{task_id}",
        }

    # ====== 传统单格式转换 ======
    converter = SUPPORTED_CONVERSIONS.get((src_ext, dst_ext))
    if not converter:
        raise HTTPException(status_code=400, detail=f"不支持 {src_ext} → {dst_ext} 转换")

    output_path = output_dir / f"output{dst_ext}"

    # 写入初始状态
    _write_status(
        task_id, "running", 0, "任务已提交，等待处理...",
        source_format=model.format,
        target_format=dst_ext.lstrip("."),
        file_name=f"{model.name}_{target_format}",
        file_size_mb=file_size_str,
    )

    # 后台执行转换（含数据库持久化）
    asyncio.create_task(_run_background_conversion(
        task_id, model_path, output_path, converter, quality, dst_ext,
        f"{model.name}_{target_format}",
        source_format=model.format,
        file_size_str=file_size_str,
    ))

    return {
        "task_id": task_id,
        "message": "转换任务已提交，请通过状态接口查询进度",
        "status_url": f"/api/v1/settings/model-convert/status/{task_id}",
    }


@router.get("/model-convert/status/{task_id}", summary="查询转换任务状态")
@limiter.exempt
async def get_convert_status(task_id: str, request: Request):
    """
    查询转换任务的实时状态
    返回: { task_id, status(running/completed/failed), progress(0-100), message, ... }
    """
    status = _read_status(task_id)
    now = time.time()

    # 检测卡住任务：running 超过 2 小时且无 meta.json → 标记为失败
    if status["status"] == "running":
        task_dir = OUTPUT_DIR / task_id
        has_meta = task_dir.exists() and (task_dir / "meta.json").exists()
        updated_at_str = status.get("updated_at", "")
        is_stale = False
        if updated_at_str:
            try:
                updated_ts = time.mktime(time.strptime(updated_at_str, "%Y-%m-%d %H:%M:%S"))
                if now - updated_ts > 7200 and not has_meta:
                    is_stale = True
            except Exception:
                pass
        if is_stale:
            _write_status(task_id, "failed", 0, "转换超时或进程崩溃")
            return {"task_id": task_id, "status": "failed", "progress": 0, "message": "转换超时或进程崩溃"}
        if has_meta:
            _write_status(task_id, "completed", 100, "转换已完成")
            return {"task_id": task_id, "status": "completed", "progress": 100, "message": "转换已完成"}

    if status["status"] == "not_found":
        # 回退：检查是否有已完成文件的遗留任务目录
        task_dir = OUTPUT_DIR / task_id
        if task_dir.exists():
            # 检查是否有 meta.json（流式格式）
            meta_path = task_dir / "meta.json"
            if meta_path.exists():
                webp_files = list(task_dir.glob("*.webp"))
                size_mb = sum(f.stat().st_size for f in webp_files) / (1024 * 1024) if webp_files else 0
                return {
                    "task_id": task_id,
                    "status": "completed",
                    "progress": 100,
                    "message": f"自动转换完成: meta.json + {len(webp_files)} 个纹理 ({size_mb:.1f}MB)",
                    "output_path": str(meta_path),
                    "outputPath": str(meta_path),
                    "target_format": "streaming",
                    "targetFormat": "streaming",
                    "format": "streaming",
                    "file_size": round(size_mb, 2),
                }
            # 回退：检查 output.* 文件
            output_files = [f for f in task_dir.iterdir() if f.is_file() and f.name.startswith("output")]
            if output_files:
                of = output_files[0]
                size_mb = of.stat().st_size / (1024 * 1024)
                return {
                    "task_id": task_id,
                    "status": "completed",
                    "progress": 100,
                    "message": f"转换成功 ({size_mb:.1f}MB)",
                    "output_path": str(of),
                    "file_size": round(size_mb, 2),
                }
            return {"task_id": task_id, "status": "running", "progress": 0, "message": "正在处理..."}
    return status


@router.get("/model-convert/download/{task_id}", summary="下载转换后的模型文件")
async def download_converted(task_id: str):
    """下载指定转换任务的输出文件

    - 流式格式(meta.json+webp): 打包为 zip 返回
    - 单一文件格式: 直接返回该文件
    """
    task_dir = OUTPUT_DIR / task_id
    if not task_dir.exists():
        raise HTTPException(status_code=404, detail="任务不存在")

    # 优先检测流式输出目录
    meta_file = task_dir / "meta.json"
    if meta_file.exists():
        # 打包 meta.json + webp 纹理
        zip_path = task_dir / f"{task_id}-streaming.zip"
        with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
            for f in task_dir.iterdir():
                if f.is_file() and f.suffix in {'.json', '.webp'}:
                    zf.write(f, arcname=f.name)
        return FileResponse(
            path=str(zip_path),
            filename=f"{task_id}-streaming.zip",
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{task_id}-streaming.zip"'}
        )

    output_files = [f for f in task_dir.iterdir() if f.is_file() and f.name.startswith("output")]
    if not output_files:
        raise HTTPException(status_code=404, detail="输出文件不存在")

    output_path = output_files[0]
    return FileResponse(
        path=str(output_path),
        filename=output_path.name,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{output_path.name}"'},
    )


@router.get("/model-convert/history", summary="获取转换历史记录")
async def get_convert_history(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    获取所有转换历史记录（已持久化到数据库，刷新不丢失）
    - 读取 DB 中的 ConvertTask 记录
    - 合并扫描 output 目录中未记录到 DB 的遗留任务
    """
    from sqlalchemy import select, desc
    from app.models.convert_task import ConvertTask

    items = []

    # 1. 读取数据库记录
    result = await db.execute(
        select(ConvertTask).order_by(desc(ConvertTask.created_at)).limit(200)
    )
    db_records = result.scalars().all()
    seen_task_ids = set()
    for r in db_records:
        seen_task_ids.add(r.task_id)
        # ★ 自动修正：DB 里 status 仍为 running 但实际已完成的任务（进程退出后未更新 DB）
        EXPECTED_WEBP_COUNT = 6  # means_l/u, quats, scales, opacities, sh0
        if r.status == "running":
            task_dir = OUTPUT_DIR / r.task_id
            if task_dir.exists():
                meta_path = task_dir / "meta.json"
                status_path = task_dir / "status.json"
                # 实际已完成：有 meta.json 或 status.json 标记 completed
                actually_completed = False
                if meta_path.exists():
                    actually_completed = True
                elif status_path.exists():
                    try:
                        sd = json.loads(status_path.read_text(encoding="utf-8"))
                        if sd.get("status") == "completed":
                            actually_completed = True
                    except Exception:
                        pass
                if actually_completed:
                    r.status = "completed"
                    r.progress = 100
                    r.message = r.message or "转换完成"
                    try:
                        output_meta = task_dir / "meta.json"
                        if output_meta.exists():
                            r.output_path = str(output_meta)
                        await db.commit()
                        logger.info(f"[history] 自动修正任务 {r.task_id} status: running → completed")
                    except Exception as e:
                        logger.warning(f"[history] 修正任务 {r.task_id} DB 状态失败: {e}")
                else:
                    # ★ 僵尸检测：status=running 但进程已死 + 超时无输出
                    # 根据实际生成文件数返回精确状态（而非简单标 failed）
                    is_zombie = False
                    zombie_reason = ""
                    actual_webp_count = 0

                    # ★ 前置检查：任务是否在活跃队列中（正在运行 → 绝非僵尸）
                    is_actively_running = r.task_id in _ACTIVE_TASKS or r.task_id in _FORCE_START_TASKS

                    if not is_actively_running:
                        # 检查1: status.json 超过 30 分钟未更新（SOG 大文件解码可能需较长时间）
                        if status_path.exists():
                            try:
                                mtime = status_path.stat().st_mtime
                                stale_secs = time.time() - mtime
                                if stale_secs > 1800:  # 30 分钟（原 10 分钟对 SOG 太短）
                                    zombie_reason = f"status.json 已 {stale_secs//60} 分钟未更新"
                                    is_zombie = True
                            except Exception:
                                pass
                        # 检查2: 有 webp 文件但缺 meta.json（OOM 在最后一步 kill）
                        if not is_zombie and not meta_path.exists():
                            webp_files = list(task_dir.glob("*.webp"))
                            actual_webp_count = len(webp_files)
                            if actual_webp_count >= 1:
                                zombie_reason = f"已生成 {actual_webp_count}/{EXPECTED_WEBP_COUNT} 个 webp 但缺 meta.json"
                                is_zombie = True

                    if is_zombie:
                        # 根据实际完成度设置状态
                        if actual_webp_count >= EXPECTED_WEBP_COUNT - 1:
                            # 几乎完成，只差 meta → partial（部分完成）
                            r.status = "partial"
                            r.progress = 95
                            r.message = f"部分完成({actual_webp_count}/{EXPECTED_WEBP_COUNT} webp 已生成，缺 meta.json)"
                        elif actual_webp_count > 0:
                            # 部分生成
                            r.status = "partial"
                            r.progress = min(50 + actual_webp_count * 8, 90)
                            r.message = f"部分完成({actual_webp_count}/{EXPECTED_WEBP_COUNT} webp)"
                        else:
                            # 完全没生成 webp（解码阶段就 OOM）
                            r.status = "failed"
                            r.progress = 0
                            r.message = f"转换异常终止({zombie_reason})"
                        try:
                            await db.commit()
                            logger.info(f"[history] 僵尸任务 {r.task_id} 标记 {r.status}: {r.message}")
                        except Exception as e:
                            logger.warning(f"[history] 僵尸任务 DB 更新失败: {e}")
        item = r.to_dict()
        # ★ 对 running/partial 状态的任务，扫描实际生成的 webp 文件数
        if item.get("status") in ("running", "partial", "converting"):
            scan_dir = OUTPUT_DIR / r.task_id
            if scan_dir.exists():
                wp_count = len(list(scan_dir.glob("*.webp")))
                if wp_count > 0:
                    item["generatedCount"] = wp_count
                    item["expectedCount"] = EXPECTED_WEBP_COUNT
                    # 如果 message 没包含文件数信息，补充
                    if "webp" not in (item.get("message") or ""):
                        item["message"] = f"已生成 {wp_count}/{EXPECTED_WEBP_COUNT} 个 webp"
        items.append(item)

    # 2. 扫描 output 目录中遗留的已完成任务（有 output 文件但没有 DB 记录）
    if OUTPUT_DIR.exists():
        for task_dir in sorted(OUTPUT_DIR.iterdir(), reverse=True):
            if not task_dir.is_dir():
                continue
            tid = task_dir.name
            if tid in seen_task_ids:
                continue
            # ★ 优先检测流式格式 (meta.json)
            meta_path = task_dir / "meta.json"
            if meta_path.exists():
                webp_files = list(task_dir.glob("*.webp"))
                total_size = meta_path.stat().st_size + sum(f.stat().st_size for f in webp_files)
                items.append({
                    "id": tid,
                    "file_name": "流式格式 (meta.json + webp)",
                    "source_format": "ply",
                    "target_format": "streaming",
                    "targetFormat": "streaming",
                    "sourceFormat": "ply",
                    "fileName": "流式格式 (meta.json + webp)",
                    "file_size": f"{total_size / (1024 * 1024):.1f}MB",
                    "fileSize": f"{total_size / (1024 * 1024):.1f}MB",
                    "status": "completed",
                    "progress": 100,
                    "message": f"流式格式: meta.json + {len(webp_files)} 个纹理",
                    "output_path": str(meta_path),
                    "outputPath": str(meta_path),
                    "quality": "standard",
                    "task_id": tid,
                    "taskId": tid,
                    "created_at": "",
                    "createdAt": "",
                    "updated_at": "",
                    "updatedAt": "",
                })
                seen_task_ids.add(tid)
                continue
            output_files = [f for f in task_dir.iterdir() if f.is_file() and f.name.startswith("output")]
            if not output_files:
                continue
            of = output_files[0]
            tgt_fmt = ''.join(Path(of.name).suffixes).lstrip(".")
            size_mb = of.stat().st_size / (1024 * 1024)
            items.append({
                "id": tid,
                "file_name": f"output.{tgt_fmt}",
                "source_format": "",
                "target_format": tgt_fmt,
                "targetFormat": tgt_fmt,
                "sourceFormat": "",
                "fileName": f"output.{tgt_fmt}",
                "file_size": f"{size_mb:.1f}MB",
                "fileSize": f"{size_mb:.1f}MB",
                "status": "completed",
                "progress": 100,
                "message": f"转换成功 ({size_mb:.1f}MB)",
                "output_path": str(of),
                "outputPath": str(of),
                "quality": "standard",
                "task_id": tid,
                "taskId": tid,
                "created_at": "",
                "createdAt": "",
                "updated_at": "",
                "updatedAt": "",
            })

    items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return items


@router.delete("/model-convert/history/{record_id}", summary="删除单条转换记录")
async def delete_convert_history(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    删除数据库中的转换记录，并同步清理对应的输出目录（meta.json/webp/output 等）。
    record_id 既可以是 ConvertTask.id（UUID），也可以是 task_id（目录名）。
    """
    from app.models.convert_task import ConvertTask
    from sqlalchemy import select

    task_id_for_cleanup = record_id
    deleted_db = False

    try:
        # 先按 UUID 主键查找
        result = await db.execute(select(ConvertTask).where(ConvertTask.id == record_id))
        rec = result.scalar_one_or_none()
        if rec:
            task_id_for_cleanup = rec.task_id
            await db.delete(rec)
            await db.commit()
            deleted_db = True
        else:
            # 再按 task_id 查找
            result = await db.execute(select(ConvertTask).where(ConvertTask.task_id == record_id))
            rec = result.scalar_one_or_none()
            if rec:
                task_id_for_cleanup = rec.task_id
                await db.delete(rec)
                await db.commit()
                deleted_db = True
    except Exception as e:
        logger.warning(f"删除数据库转换记录失败 record_id={record_id}: {e}")
        await db.rollback()

    # 同步清理输出目录
    try:
        task_dir = OUTPUT_DIR / task_id_for_cleanup
        if task_dir.exists() and task_dir.is_dir():
            shutil.rmtree(task_dir, ignore_errors=True)
            logger.info(f"已删除转换输出目录: {task_dir}")
    except Exception as e:
        logger.warning(f"删除转换输出目录失败 {task_id_for_cleanup}: {e}")

    return {
        "success": True,
        "deleted_db": deleted_db,
        "task_id": task_id_for_cleanup,
        "message": "记录已删除" if deleted_db else "本地记录/目录已清理",
    }


@router.post("/model-convert/register-local", summary="从本地文件路径注册模型（免上传）")
async def register_local_file(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    从本地文件系统路径直接注册一个模型文件到转换记录列表
    不需要上传，直接引用已有文件路径（如 models/supersplat/xxx/output.splat）
    注册后可直接预览、转换、导入模型库
    请求体: { file_path: "/absolute/path/to/file.splat", name?: "自定义名称" }
    """
    from app.models.convert_task import ConvertTask

    body = await request.json()
    file_path_str = body.get("file_path", "").strip()
    custom_name = body.get("name", "").strip()

    if not file_path_str:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    fp = Path(file_path_str)
    if not fp.exists():
        raise HTTPException(status_code=404, detail=f"文件不存在: {file_path_str}")
    if not fp.is_file():
        raise HTTPException(status_code=400, detail="路径必须指向一个文件")

    # 解析格式
    ext = fp.suffix.lower()
    valid_exts = {".ply", ".splat", ".sog", ".glb", ".gltf", ".obj", ".stl", ".spz"}
    if ext not in valid_exts and ".ply" not in fp.suffixes and ".sog" not in "".join(fp.suffixes):
        raise HTTPException(status_code=400, detail=f"不支持的文件格式: {ext}")

    # 格式规范化
    fmt = ext.lstrip(".")
    if ".compressed.ply" in "".join(fp.suffixes):
        fmt = "compressed.ply"
    elif ".sog" in "".join(fp.suffixes):
        fmt = "sog"

    name = custom_name or fp.name
    size_mb = fp.stat().st_size / (1024 * 1024)
    file_name = name
    task_id = str(uuid.uuid4())

    # 写入 status.json（标记为已完成，直接可预览）
    _write_status(
        task_id, "completed", 100,
        f"本地文件已注册 ({size_mb:.1f}MB)",
        output_path=str(fp),
        file_name=name,
        file_size=round(size_mb, 2),
    )

    # 写入数据库
    ct = ConvertTask(
        file_name=name,
        source_format=fmt,
        target_format=fmt,
        file_size=f"{size_mb:.1f}MB",
        status="completed",
        progress=100,
        message=f"本地文件已注册 ({size_mb:.1f}MB)",
        output_path=str(fp),
        quality="standard",
        task_id=task_id,
    )
    db.add(ct)
    await db.commit()

    logger.info(f"Local file registered: {fp} ({size_mb:.1f}MB) by {current_user.username}")

    return {
        "success": True,
        "task_id": task_id,
        "file_name": name,
        "format": fmt,
        "file_size": f"{size_mb:.1f}MB",
        "output_path": str(fp),
        "message": f"文件已注册到转换列表，可直接预览",
    }


@router.get("/model-convert/scan-local-dirs", summary="扫描本地模型文件目录")
async def scan_local_dirs():
    """
    扫描 models/supersplat/ 和 models/converted/ 目录下的模型文件
    返回文件列表供前端选择，无需手动输入路径
    """
    scanned = []
    valid_exts = {".ply", ".splat", ".sog", ".glb", ".gltf", ".obj", ".stl", ".spz"}

    scan_dirs = [
        ("supersplat", PROJECT_ROOT / "models" / "supersplat"),
        ("converted", OUTPUT_DIR),
    ]

    for label, scan_dir in scan_dirs:
        if not scan_dir.exists():
            continue
        for entry in sorted(scan_dir.iterdir(), reverse=True):
            fp = Path(entry)
            if fp.is_file():
                ext = fp.suffix.lower()
                if ext in valid_exts or ".sog" in "".join(fp.suffixes) or ".compressed.ply" in "".join(fp.suffixes):
                    fmt = ext.lstrip(".")
                    if ".compressed.ply" in "".join(fp.suffixes):
                        fmt = "compressed.ply"
                    elif ".sog" in "".join(fp.suffixes):
                        fmt = "sog"
                    scanned.append({
                        "name": fp.name,
                        "path": str(fp),
                        "format": fmt,
                        "size_bytes": fp.stat().st_size,
                        "size_mb": round(fp.stat().st_size / (1024 * 1024), 1),
                        "dir": label,
                        "has_meta": False,
                    })
            elif fp.is_dir():
                # converted 子目录：只包含有 meta.json 的完成目录
                has_meta = (fp / "meta.json").exists()
                if label == "converted" and not has_meta:
                    continue  # 跳过失败/卡住目录
                # 扫描子目录中的 output.* 文件和 meta.json
                for sub_file in fp.iterdir():
                    if not sub_file.is_file():
                        continue
                    sf = sub_file.name.lower()
                    if sf == "meta.json" or any(sf.startswith("output." + ext) for ext in ["ply", "splat", "sog", "glb", "gltf", "obj"]):
                        fmt = "meta" if sf == "meta.json" else sf.split(".")[-1]
                        scanned.append({
                            "name": f"{fp.name}/{sub_file.name}",
                            "path": str(sub_file),
                            "format": fmt,
                            "size_bytes": sub_file.stat().st_size,
                            "size_mb": round(sub_file.stat().st_size / (1024 * 1024), 1),
                            "dir": label,
                            "has_meta": has_meta,
                        })

    scanned.sort(key=lambda x: (-x["size_bytes"] if x["format"] in ("ply", "splat") else 0, x["name"]))
    return scanned


@router.post("/model-convert/anchor-compress", summary="Anchor 3DGS 压缩")
async def anchor_compress(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """
    Anchor-based 3DGS 压缩：通过体素锚点 + 贡献度排序减少高斯数量
    
    请求体:
    {
        "file_path": "/static-models/supersplat/{id}/output.ply",  // 必填
        "quality": "balanced",  // ultra | high | balanced | fast (默认 balanced)
        "voxel_size": null,     // 自定义体素大小(m)，覆盖 quality 预设
        "target_count": null,   // 自定义目标高斯数，覆盖 quality 预设
        "reconvert": false      // 压缩后是否自动重新生成流式数据
    }
    
    质量预设:
    - ultra: 2M → 800K (40%)，体素 0.8cm
    - high:  2M → 400K (20%)，体素 1.5cm
    - balanced: 2M → 250K (12.5%)，体素 2cm
    - fast: 2M → 150K (7.5%)，体素 3cm
    """
    body = await request.json()
    file_path = body.get("file_path", "").strip()
    quality = body.get("quality", "balanced")
    voxel_size = body.get("voxel_size")
    target_count = body.get("target_count")
    reconvert = body.get("reconvert", False)

    if not file_path:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    if quality not in QUALITY_PRESETS:
        raise HTTPException(
            status_code=400,
            detail=f"无效的 quality: {quality}。可选: {list(QUALITY_PRESETS.keys())}"
        )

    # 映射到绝对路径
    fp = Path(file_path)
    if not fp.exists() and file_path.startswith('/static-models/'):
        fp = PROJECT_ROOT / "models" / file_path[len('/static-models/'):]

    if not fp.exists():
        raise HTTPException(status_code=404, detail=f"文件不存在: {file_path}")

    input_path = str(fp)
    output_path = str(fp.with_stem(fp.stem + f'_a{quality[:2]}'))

    # 执行压缩
    stats = compress_ply(
        input_path=input_path,
        output_path=output_path,
        quality=quality,
        voxel_size=voxel_size,
        target_count=target_count,
    )

    if 'error' in stats:
        raise HTTPException(status_code=500, detail=stats['error'])

    # 如果请求重新转换流式数据
    stream_result = None
    if reconvert:
        try:
            import subprocess
            tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")
            if not tool:
                stream_result = {'error': 'splat-transform 未安装'}
            else:
                meta_path = str(fp.parent / f"{fp.stem}_a{quality[:2]}.json")
                cmd = [tool, str(fp), meta_path, '-w', '-i', '1']
                result = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
                if result.returncode == 0:
                    rel = fp.relative_to(PROJECT_ROOT / "models")
                    stream_result = {
                        'stream_url': f"/static-models/{rel.parent.as_posix()}/{fp.stem}_a{quality[:2]}.json",
                        'meta_path': meta_path,
                    }
                else:
                    stream_result = {'error': result.stderr[:200]}
        except Exception as e:
            stream_result = {'error': str(e)}

    return {
        **stats,
        'stream_convert': stream_result,
    }


@router.post("/model-convert/auto-optimize", summary="自动优化模型至流式格式")
async def auto_optimize(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """
    全格式自动优化：输入本地文件路径，自动转换为 SOG 格式
    - .sog → 直接返回原路径（已是最优）
    - .ply / .splat → 自动转换为 .sog
    - .compressed.ply → 自动转换为 .sog
    - .glb / .obj → 暂不支持高斯转换（返回提示）
    """
    body = await request.json()
    file_path_str = body.get("file_path", "").strip()

    if not file_path_str:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    fp = Path(file_path_str)
    # HTTP URL → 文件系统路径转换
    if not fp.exists() and file_path_str.startswith('/static-models/'):
        rel = file_path_str[len('/static-models/'):]
        fp = PROJECT_ROOT / "models" / rel

    if not fp.exists():
        raise HTTPException(status_code=404, detail=f"文件不存在: {file_path_str}")

    ext = fp.suffix.lower()
    # 判断是否已是最优格式
    if ext == '.sog' or '.sog' in ''.join(fp.suffixes):
        return {
            "optimized": True,
            "already_optimized": True,
            "output_path": str(fp),
            "format": "sog",
            "message": "该文件已是 SOG 格式，可直接使用全部技术",
        }

    # 非高斯格式 → 提示
    if ext in ('.glb', '.gltf', '.obj', '.stl', '.fbx'):
        return {
            "optimized": False,
            "not_supported": True,
            "message": f".{ext.lstrip('.')} 为传统网格格式，不支持高斯泼溅渲染。请使用模型画廊的 WebGL 预览。",
        }

    # PLY / SPLAT / compressed.ply → 自动转换为 SOG
    task_id = str(uuid.uuid4())
    temp_dir = OUTPUT_DIR / task_id
    temp_dir.mkdir(parents=True, exist_ok=True)
    output_path = temp_dir / "output.sog"

    # 写入初始状态
    _write_status(task_id, "running", 0, "自动优化中...",
                  source_format=ext.lstrip("."),
                  target_format="sog",
                  file_name=fp.name,
                  file_size_mb=f"{fp.stat().st_size / (1024 * 1024):.1f}MB")

    # 后台执行 SOG 转换（标准质量，快速）
    asyncio.create_task(_run_background_conversion(
        task_id, fp, output_path, "splat_transform", "standard", ".sog",
        f"{fp.stem}.sog",
        source_format=ext.lstrip("."),
        file_size_str=f"{fp.stat().st_size / (1024 * 1024):.1f}MB",
    ))

    return {
        "optimized": False,
        "optimizing": True,
        "task_id": task_id,
        "output_path": str(output_path),
        "source_format": ext.lstrip("."),
        "target_format": "sog",
        "message": f"正在自动优化 .{ext.lstrip('.')} → .sog，请轮询状态",
        "status_url": f"/api/v1/settings/model-convert/status/{task_id}",
    }


@router.post("/model-convert/build-lod", summary="生成分层流式 LOD 数据")
async def build_lod_streaming(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """
    从单个 .ply/.splat 文件生成多级 LOD 的分层流式数据
    生成 3 个精度级别的 SOG 文件，然后合并为 lod-meta.json
    加载时使用: ?content=/path/to/output.lod-meta.json
    """
    import subprocess, json as json_mod
    body = await request.json()
    file_path_str = body.get("file_path", "").strip()

    if not file_path_str:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    fp = Path(file_path_str)
    if not fp.exists() and file_path_str.startswith('/static-models/'):
        rel = file_path_str[len('/static-models/'):]
        fp = PROJECT_ROOT / "models" / rel

    if not fp.exists():
        raise HTTPException(status_code=404, detail=f"文件不存在: {file_path_str}")

    ext = fp.suffix.lower()
    if ext not in ('.ply', '.splat', '.sog', '.spz') and '.compressed.ply' not in ''.join(fp.suffixes):
        raise HTTPException(status_code=400, detail=f"不支持的分层流式格式: .{ext}")

    tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")
    if not tool:
        raise HTTPException(status_code=500, detail="splat-transform 未安装")

    task_id = str(uuid.uuid4())
    lod_dir = OUTPUT_DIR / task_id
    lod_dir.mkdir(parents=True, exist_ok=True)

    def q(s): return f'"{s}"'

    # 三级 LOD：统一使用 1 次迭代避免 GPU 超时
    lod_levels = [
        ("lod0-low.sog", 1),
        ("lod1-mid.sog", 1),
        ("lod2-high.sog", 1),
    ]

    _write_status(task_id, "running", 5, f"生成 LOD 分层流式... ({len(lod_levels)} 级)")

    try:
        loop = asyncio.get_running_loop()
        for idx, (fname, iters) in enumerate(lod_levels):
            pct = 10 + int(idx / len(lod_levels) * 70)
            _write_status(task_id, "running", pct, f"生成 LOD{idx} ({iters}次迭代)...")
            out_path = lod_dir / fname
            cmd = f'{q(tool)} {q(str(fp))} {q(str(out_path))} -i {iters} -w'
            logger.info(f"[{task_id}] LOD{idx}: {cmd}")
            result = await loop.run_in_executor(
                _conversion_pool,
                lambda c=cmd: subprocess.run(c, capture_output=True, text=True, timeout=1800, shell=True, encoding='utf-8', errors='ignore')
            )
            if result.returncode != 0 or not out_path.exists():
                err_msg = (result.stderr or result.stdout or "")[:2000]
                _write_status(task_id, "failed", 0, f"LOD{idx} 生成失败: {err_msg}")
                return {"task_id": task_id, "status": "failed", "message": f"LOD{idx} 生成失败"}

        _write_status(task_id, "running", 85, "合并分层流式数据...")

        # 用 splat-transform build-lod 合并
        meta_path = lod_dir / "output.lod-meta.json"
        input_files = [str(lod_dir / f) for f, _ in lod_levels if (lod_dir / f).exists()]
        build_cmd = f'{q(tool)} build-lod {" ".join(q(f) for f in input_files)} {q(str(meta_path))}'
        logger.info(f"[{task_id}] Build LOD: {build_cmd}")

        try:
            build_result = await loop.run_in_executor(
                _conversion_pool,
                lambda: subprocess.run(build_cmd, capture_output=True, text=True, timeout=600, shell=True, encoding='utf-8', errors='ignore')
            )
        except Exception:
            build_result = None

        # 如果 build-lod 失败或 meta_path 不存在，手动创建 lod-meta.json
        if build_result is None or build_result.returncode != 0 or not meta_path.exists():
            meta = {
                "version": 1,
                "levels": [
                    {"url": f"/static-models/converted/{task_id}/{fname}", "quality": iters}
                    for fname, iters in lod_levels if (lod_dir / fname).exists()
                ]
            }
            meta_path.write_text(json_mod.dumps(meta, indent=2), encoding='utf-8')

        if not meta_path.exists():
            _write_status(task_id, "failed", 0, "lod-meta.json 生成失败")
            return {"task_id": task_id, "status": "failed", "message": "lod-meta.json 生成失败"}

        _write_status(task_id, "completed", 100,
                      f"LOD 分层流式生成完成 ({len(lod_levels)}级)",
                      output_path=str(meta_path))

        return {
            "task_id": task_id,
            "status": "completed",
            "lod_meta_path": str(meta_path),
            "lod_url": f"/static-models/converted/{task_id}/output.lod-meta.json",
            "levels": len(lod_levels),
            "message": f"分层流式数据已生成，使用 ?content=/static-models/converted/{task_id}/output.lod-meta.json 加载",
        }

    except Exception as e:
        logger.exception(f"[{task_id}] LOD build error: {e}")
        _write_status(task_id, "failed", 0, str(e)[:300])
        return {"task_id": task_id, "status": "failed", "message": str(e)[:300]}


@router.post("/model-convert/analyze", summary="分析模型文件获取包围盒和中心点")
async def analyze_model(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """
    分析模型文件结构：
    - .ply: 采样 1% 点估算包围盒和中心
    - SOG 目录: 读取 meta.json 提取包围盒
    - .splat: 暂不支持
    返回 { center, bounds_min, bounds_max, point_count }
    """
    body = await request.json()
    file_path_str = body.get("file_path", "").strip()

    if not file_path_str:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    fp = Path(file_path_str)
    if not fp.exists() and file_path_str.startswith('/static-models/'):
        rel = file_path_str[len('/static-models/'):]
        fp = PROJECT_ROOT / "models" / rel

    if not fp.exists():
        raise HTTPException(status_code=404, detail=f"文件不存在: {file_path_str}")

    ext = fp.suffix.lower()
    result = {}

    if ext == '.ply':
        result = analyze_ply_bounds(fp)
        result["format_type"] = "ply"
    elif fp.is_dir():
        meta = fp / "meta.json"
        if meta.exists():
            result = analyze_meta_json(meta)
            result["format_type"] = "sog_dir"
        else:
            raise HTTPException(status_code=400, detail="目录中没有找到 meta.json")
    else:
        raise HTTPException(status_code=400, detail=f"暂不支持分析格式: .{ext}")

    # 计算统计信息
    bounds = result.get("bounds_min", [0,0,0]), result.get("bounds_max", [0,0,0])
    if bounds[0] and bounds[1]:
        size_x = abs(bounds[1][0] - bounds[0][0])
        size_y = abs(bounds[1][1] - bounds[0][1])
        size_z = abs(bounds[1][2] - bounds[0][2])
        result["size"] = [round(size_x, 3), round(size_y, 3), round(size_z, 3)]
        result["volume"] = round(size_x * size_y * size_z, 3)

    return result


@router.post("/model-convert/sort-by-contribution", summary="按贡献度重排 PLY 点序")
async def sort_ply_contribution(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """
    按"距中心距离 + 不透明度 × 尺度"贡献度重排 PLY 点序
    重排后的文件在生成 SOG 时，中心高贡献区域会被优先加载
    请求体: { file_path: "/path/to/input.ply" }
    """
    body = await request.json()
    file_path_str = body.get("file_path", "").strip()
    if not file_path_str:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    fp = Path(file_path_str)
    if not fp.exists() and file_path_str.startswith('/static-models/'):
        rel = file_path_str[len('/static-models/'):]
        fp = PROJECT_ROOT / "models" / rel

    if not fp.exists():
        raise HTTPException(status_code=404, detail=f"文件不存在: {file_path_str}")

    ext = fp.suffix.lower()
    if ext != '.ply':
        raise HTTPException(status_code=400, detail=f"仅支持 .ply 格式排序，当前: .{ext}")

    task_id = str(uuid.uuid4())
    output_dir = OUTPUT_DIR / task_id
    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / f"{fp.stem}_sorted.ply"

    loop = asyncio.get_running_loop()
    try:
        result = await loop.run_in_executor(
            _conversion_pool,
            sort_ply_by_contribution, fp, output_path, None
        )
        return {
            "task_id": task_id,
            "status": "completed",
            "point_count": result["point_count"],
            "sorted": result["sorted"],
            "output_path": str(result["output_path"]),
            "output_url": f"/static-models/converted/{task_id}/{output_path.name}",
            "message": f"已重排 {result['point_count']} 个点，中心高贡献区域优先",
        }
    except Exception as e:
        logger.exception(f"Sort error: {e}")
        raise HTTPException(status_code=500, detail=str(e)[:2000])


@router.post("/model-convert/generate-viewer-settings", summary="生成注视点优化 settings.json")
async def generate_viewer_settings(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """
    生成自定义 settings.json，配置：
    - camera position: 自动对准模型中心
    - highPrecisionRendering: 开启
    - 注视点参数（与 Spark 2.0 coneFov 对齐）
    """
    import json as json_mod
    body = await request.json()
    file_path_str = body.get("file_path", "").strip()
    cone_fov0 = body.get("coneFov0", 30)
    cone_fov = body.get("coneFov", 60)
    hpr = body.get("highPrecisionRendering", True)

    # 尝试获取模型中心
    center = None
    bounds_min, bounds_max = None, None
    if file_path_str:
        fp = Path(file_path_str)
        if not fp.exists() and file_path_str.startswith('/static-models/'):
            fp = PROJECT_ROOT / "models" / file_path_str[len('/static-models/'):]
        if fp.exists():
            if fp.suffix.lower() == '.ply':
                analysis = analyze_ply_bounds(fp)
            elif fp.is_dir() and (fp / "meta.json").exists():
                analysis = analyze_meta_json(fp / "meta.json")
            else:
                analysis = {}
            center = analysis.get("center")
            bounds_min = analysis.get("bounds_min")
            bounds_max = analysis.get("bounds_max")

    # 构建 settings
    settings = {
        "version": 2,
        "highPrecisionRendering": hpr,
        "tonemapping": "aces",
        "annotations": [],
        "animTracks": [],
        "postEffectSettings": {
            "bloom": {"enabled": False, "intensity": 0.5, "blurLevel": 5},
            "sharpness": {"enabled": False, "amount": 0.5},
        },
    }

    # 添加注视点 camera
    if center:
        settings["cameras"] = [
            {
                "initial": {
                    "position": [center[0] + 3, center[1], center[2]],
                    "target": [center[0], center[1], center[2]],
                    "fov": cone_fov0,
                }
            }
        ]

    # 写入自定义 settings（存在 models/viewer-settings/ 下，通过 /static-models/ 可访问）
    settings_dir = PROJECT_ROOT / "models" / "viewer-settings"
    settings_dir.mkdir(parents=True, exist_ok=True)
    sid = str(uuid.uuid4())[:8]
    settings_path = settings_dir / f"foveated-{sid}.json"
    settings_path.write_text(json_mod.dumps(settings, indent=2), encoding='utf-8')

    return {
        "task_id": sid,
        "settings_url": f"/static-models/viewer-settings/foveated-{sid}.json",
        "settings_path": str(settings_path),
        "center": center,
        "coneFov0": cone_fov0,
        "coneFov": cone_fov,
        "cameras": settings.get("cameras", []),
        "message": f"注视点 settings 已生成 (FOV₀={cone_fov0}°)",
        "viewer_url_snippet": f"?settings=/configs/viewer-settings/foveated-{sid}.json&content=...",
    }


@router.get("/model-convert/memory-pool/status", summary="GPU 内存池状态")
async def memory_pool_status():
    """获取内存池当前状态：使用率、命中率、淘汰数"""
    return memory_pool.status()


@router.post("/model-convert/memory-pool/configure", summary="配置 GPU 内存池")
async def memory_pool_configure(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """配置内存池参数：max_pages, page_size, eviction_threshold"""
    body = await request.json()
    memory_pool.configure(
        max_pages=body.get("max_pages"),
        page_size=body.get("page_size"),
        threshold=body.get("eviction_threshold"),
    )
    return {"message": "Memory pool configured", "config": memory_pool.get_config()}


@router.post("/model-convert/memory-pool/reset", summary="重置内存池")
async def memory_pool_reset(
    current_user: User = Depends(require_role("admin")),
):
    """清空所有页面和统计"""
    memory_pool.reset()
    return {"message": "Memory pool reset", "status": memory_pool.status()}


@router.get("/model-convert/range-check", summary="检查文件是否支持 HTTP Range 分块")
async def check_file_range(
    request: Request,
    current_user: User = Depends(require_role("admin")),
):
    """
    检查模型文件是否支持 HTTP Range 分块请求
    通过实际发送 Range 请求验证服务器支持
    """
    import httpx
    file_url = request.query_params.get("url", "").strip()
    if not file_url:
        raise HTTPException(status_code=400, detail="url 参数不能为空")

    results = {}
    for size in [1024, 65536, 1048576]:  # 1KB, 64KB, 1MB
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                headers = {"Range": f"bytes=0-{size-1}"}
                resp = await client.get(file_url, headers=headers)
                supported = resp.status_code == 206
                results[f"range_{size}"] = {
                    "supported": supported,
                    "status": resp.status_code,
                    "content_length": resp.headers.get("content-length"),
                    "content_range": resp.headers.get("content-range"),
                }
        except Exception as e:
            results[f"range_{size}"] = {"supported": False, "error": str(e)[:2000]}

    all_supported = all(r.get("supported", False) for r in results.values())
    return {
        "url": file_url,
        "range_supported": all_supported,
        "recommendation": "支持分块加载" if all_supported else "建议检查服务器 Range 配置",
        "details": results,
    }


@router.get("/model-convert/health", summary="转换环境健康检查")
async def convert_health_check():
    """检查 splat-transform 和 trimesh 是否可用"""
    checks = {}
    tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")
    checks["splat_transform"] = "可用" if tool else "未安装 (npm install -g @playcanvas/splat-transform)"
    try:
        import trimesh
        checks["trimesh"] = "可用"
    except ImportError:
        checks["trimesh"] = "未安装"
    try:
        import pygltflib
        checks["pygltflib"] = "可用"
    except ImportError:
        checks["pygltflib"] = "未安装"
    checks["output_dir"] = str(OUTPUT_DIR)
    checks["output_dir_exists"] = OUTPUT_DIR.exists()
    return checks


@router.post("/model-convert/models/{model_id}/prepare-stream", summary="生成流式渲染数据并更新数据库")
async def prepare_stream(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    为指定模型生成流式渲染数据（meta.json + .webp 纹理 / .sog）
    完成后自动更新数据库的 stream_url 字段

    流程:
    1. 从 model_url 解析原始文件路径
    2. 使用 splat-transform 生成流式格式
    3. 更新数据库 stream_url 指向新格式
    """
    from sqlalchemy import select
    from app.services.sog_service import get_meta_json_url
    import subprocess
    from pathlib import Path

    # 查询模型
    result = await db.execute(select(Model3D).where(Model3D.id == model_id))
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="模型不存在")

    model_url = model.model_url
    if not model_url:
        raise HTTPException(status_code=400, detail="模型没有文件路径")

    # 解析本地路径（★ 先解码 URL 编码的中文文件名）
    from urllib.parse import unquote
    model_url_decoded = unquote(model_url)
    if model_url_decoded.startswith('/static-models/'):
        rel_path = model_url_decoded.replace('/static-models/', '')
        resolved = PROJECT_ROOT / 'models' / rel_path
    elif model_url.startswith('/'):
        resolved = Path(model_url.lstrip('/'))
    else:
        resolved = Path(model_url)
    resolved = resolved.resolve() if hasattr(resolved, 'resolve') else resolved

    if not resolved or not resolved.exists():
        raise HTTPException(status_code=400, detail=f"模型文件不存在: {model_url}")

    input_path = resolved
    model_dir = input_path.parent
    meta_json_path = model_dir / "meta.json"
    sog_path = model_dir / "output.sog"

    # 检查是否已有流式数据
    stream_url = None
    if sog_path.exists():
        stream_url = model_url.replace(input_path.name, "output.sog")
    elif meta_json_path.exists():
        stream_url = model_url.replace(input_path.name, "meta.json")

    if stream_url:
        # 已有流式数据，直接更新数据库
        model.stream_url = stream_url
        await db.commit()
        return {"success": True, "stream_url": stream_url, "note": "已有流式数据"}

    # splat-transform v2.4.0 可直接读取的 GSplat 格式（无需 PLY 中间步骤）
    gsplat_supported = {'.ply', '.compressed.ply', '.sog', '.spz', '.splat', '.ksplat', '.lcc'}
    if input_path.suffix.lower() not in gsplat_supported:
        raise HTTPException(status_code=400, detail=f"不支持的格式: {input_path.suffix}")

    # 运行 splat-transform 生成 meta.json + .webp 纹理（流式 LOD）
    # ★ 不再生成 .sog（GPU 超时风险高），直接使用 meta.json 流式格式
    tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")
    if not tool:
        raise HTTPException(status_code=500, detail="splat-transform 未安装")

    meta_path = model_dir / "meta.json"
    stream_url = None

    # ★ 优先 GPU 模式，失败后自动降级 CPU
    for cli_attempt in range(2):
        is_gpu = (cli_attempt == 0)
        mode_label = "GPU" if is_gpu else "CPU"

        args = [tool]
        if not is_gpu:
            args += ['-g', 'cpu']
        args += [str(input_path), str(meta_path), '-w', '-i', '1']

        proc = await asyncio.create_subprocess_exec(
            *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
        )

        try:
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)
        except asyncio.TimeoutError:
            if is_gpu:
                logger.warning(f"prepare_stream GPU 超时，降级 CPU 重试")
                continue  # 降级 CPU 重试
            raise HTTPException(status_code=500, detail="流式纹理生成超时（>60分钟）")
        finally:
            if proc.returncode != 0:
                # 确保子进程已终止
                if proc.returncode is None:
                    proc.kill()

        if proc.returncode == 0:
            if meta_path.exists() and meta_path.stat().st_size > 0:
                stream_url = model_url.replace(input_path.name, "meta.json")
                model.format = "streaming"
            break  # 成功
        else:
            err = (stderr or stdout or b'').decode('utf-8', errors='replace')[:2000]
            if is_gpu:
                # GPU 失败，降级 CPU 重试
                logger.warning(f"prepare_stream GPU 失败 (exit={proc.returncode})，降级 CPU 重试: {err[:200]}")
                continue
            else:
                # CPU 也失败
                raise HTTPException(status_code=500, detail=f"流式纹理生成失败 (exit={proc.returncode}): {err}")

    if not stream_url:
        raise HTTPException(status_code=500, detail="流式纹理生成失败：输出文件未生成")

    # ★ 清理旧 output.sog 文件（避免旧格式"污染"系统，确保只用 meta.json 流式格式）
    if sog_path.exists():
        try:
            sog_path.unlink()
            logger.info(f"已清理旧 output.sog 文件: {sog_path}")
        except Exception as e:
            logger.warning(f"清理旧 output.sog 失败: {e}")

    # 更新数据库
    model.stream_url = stream_url
    model.format = "streaming"
    # ★ 方案A：流式转换完成后用 meta.json + .webp 真实包大小覆盖 file_size，
    # 源文件大小存入 metadata_json.source_file_size，避免前端显示虚高的源格式大小。
    try:
        webp_files = list(model_dir.glob("*.webp"))
        pkg_bytes = meta_path.stat().st_size + sum(f.stat().st_size for f in webp_files)
        src_meta = model.metadata_json or {}
        if not src_meta.get("source_file_size"):
            src_meta["source_file_size"] = model.file_size
        src_meta["streaming_package_size"] = pkg_bytes
        model.metadata_json = src_meta
        model.file_size = pkg_bytes
    except Exception as e:
        logger.warning(f"更新 file_size (流式包) 失败: {e}")
    await db.commit()

    return {"success": True, "stream_url": stream_url, "format": "streaming", "source": "meta_json"}


@router.post("/model-convert/auto-convert-full", summary="全自动转换：源文件→流式渲染+更新数据库")
async def auto_convert_full(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    一键全自动转换：输入任意源文件路径或 model_id
    自动完成所有流程：
    1. 非GSplat格式(.glb/.obj) → 跳过
    2. 直接生成 meta.json + .webp 纹理（流式LOD，-i 1 单次迭代）
    3. GPU 模式优先，失败自动降级 CPU（消除 GPU 超时 bug）
    4. 更新数据库 stream_url 指向 meta.json
    5. 清理临时中间文件
    ★ 不再生成 .sog（GPU 超时风险高）

    用户只需要上传文件 → 调用此API → 全部完成
    """
    body = await request.json()
    file_path = body.get("file_path", "").strip()
    model_id = body.get("model_id", "").strip()

    # 1. 定位源文件
    input_path = None
    model = None

    if model_id:
        from sqlalchemy import select
        result = await db.execute(select(Model3D).where(Model3D.id == model_id))
        model = result.scalar_one_or_none()
        if not model:
            raise HTTPException(status_code=404, detail="模型不存在")
        file_path = model.model_url

    if file_path:
        # 解析路径（★ 先解码 URL 编码的中文文件名）
        from urllib.parse import unquote
        file_path_decoded = unquote(file_path)
        if file_path_decoded.startswith('/static-models/'):
            rel = file_path_decoded.replace('/static-models/', '')
            input_path = PROJECT_ROOT / 'models' / rel
        else:
            input_path = Path(file_path)

        if not input_path or not input_path.exists():
            raise HTTPException(status_code=404, detail=f"文件不存在: {file_path}")

    if not input_path:
        raise HTTPException(status_code=400, detail="请提供 file_path 或 model_id")

    ext = input_path.suffix.lower()
    gsplat_inputs = {'.ply', '.compressed.ply', '.sog', '.spz', '.splat', '.ksplat', '.lcc'}
    if ext in ('.glb', '.gltf', '.obj', '.stl', '.fbx'):
        return {"success": False, "message": f".{ext.lstrip('.')} 是传统网格格式，不支持GSplat流式转换。支持: .ply .spz .sog .splat"}
    if ext not in gsplat_inputs:
        return {"success": False, "message": f".{ext.lstrip('.')} 不是支持的 3D 格式。支持: .ply .spz .sog .splat .ksplat"}

    model_dir = input_path.parent
    tool = shutil.which("splat-transform.cmd") or shutil.which("splat-transform")
    if not tool:
        raise HTTPException(status_code=500, detail="splat-transform 未安装")

    # 直接使用源文件生成 meta.json + .webp（跳过冗余的 PLY 中间步骤）
    # ★ GPU→CPU 降级循环：消除 GPU 超时 bug
    meta_path = model_dir / "meta.json"

    if not meta_path.exists():
        for cli_attempt in range(2):
            is_gpu = (cli_attempt == 0)
            mode_label = "GPU" if is_gpu else "CPU"
            _write_status("convert", "running", 20, f"正在生成流式渲染纹理 ({mode_label}, -i 1)...")

            args = [tool]
            if not is_gpu:
                args += ['-g', 'cpu']
            args += [str(input_path), str(meta_path), '-w', '-i', '1']

            proc = await asyncio.create_subprocess_exec(
                *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
            )
            try:
                stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)
            except asyncio.TimeoutError:
                if is_gpu:
                    _write_status("convert", "running", 20, f"GPU 超时，降级 CPU 重试...")
                    continue
                _write_status("convert", "failed", 20, "流式纹理生成超时（>60分钟）")
                return {"success": False, "error": "流式纹理生成超时（>60分钟）"}
            finally:
                if proc.returncode is None:
                    proc.kill()

            if proc.returncode == 0:
                break  # 成功
            else:
                err = (stderr or stdout or b'').decode('utf-8', errors='replace')[:2000]
                if is_gpu:
                    _write_status("convert", "running", 20, f"GPU 失败 (exit={proc.returncode})，降级 CPU 重试...")
                    continue
                _write_status("convert", "failed", 0, f"流式纹理生成失败 (exit={proc.returncode}): {err}")
                return {"success": False, "error": f"流式纹理生成失败 (exit={proc.returncode}): {err}"}

        if not meta_path.exists() or meta_path.stat().st_size == 0:
            _write_status("convert", "failed", 0, "流式纹理生成失败：输出文件未生成")
            return {"success": False, "error": "流式纹理生成失败：输出文件未生成"}

    _write_status("convert", "running", 60, "正在更新数据库...")

    # 4. 计算stream_url
    has_meta = meta_path.exists()
    has_webp = len(list(model_dir.glob("*.webp"))) > 0
    stream_url = None
    file_url = f"/static-models/{input_path.relative_to(PROJECT_ROOT / 'models').as_posix()}" if input_path.is_relative_to(PROJECT_ROOT / 'models') else file_path

    if has_meta:
        stream_url = file_url.replace(input_path.name, "meta.json")

    # ★ 清理旧 output.sog 文件（避免旧格式污染系统）
    sog_path = model_dir / "output.sog"
    if sog_path.exists():
        try:
            sog_path.unlink()
        except Exception:
            pass  # 非致命错误，继续

    # 5. 更新数据库
    if model:
        if stream_url:
            model.stream_url = stream_url
        if has_meta:
            model.format = "streaming"
            # ★ 方案A：流式转换完成后用 meta.json + .webp 真实包大小覆盖 file_size，
            # 源文件大小存入 metadata_json.source_file_size。
            try:
                webp_files = list(model_dir.glob("*.webp"))
                pkg_bytes = meta_path.stat().st_size + sum(f.stat().st_size for f in webp_files)
                src_meta = model.metadata_json or {}
                if not src_meta.get("source_file_size"):
                    src_meta["source_file_size"] = model.file_size
                src_meta["streaming_package_size"] = pkg_bytes
                model.metadata_json = src_meta
                model.file_size = pkg_bytes
            except Exception as e:
                logger.warning(f"更新 file_size (流式包) 失败: {e}")
        await db.commit()

    return {
        "success": True,
        "message": "全自动转换完成",
        "stream_url": stream_url,
        "format": "streaming",
        "has_meta_json": has_meta,
        "has_webp_textures": has_webp,
        "splat_transform": "v2.4.0"
    }

