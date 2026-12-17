"""
媒体处理 API 路由 - 视频抽帧（轮询模式）
Media processing API - Video frame extraction (polling mode)

独立工具接口：用户上传视频 → 后端 OpenCV 抽帧 → 输出 JPG/PNG/WebP 图片序列 → 预览/下载。

架构：POST 提交任务 → 立即返回 task_id → 前端 GET 轮询进度/结果。
比 SSE 更稳定，不受代理/防火墙/CORS 影响。
"""
import json
import os
import re
import shutil
import time
import logging
from pathlib import Path
from typing import Dict, Any
from concurrent.futures import ThreadPoolExecutor

try:
    import numpy as np
except ImportError:  # 后端可能在无 numpy 环境做语法校验
    np = None  # type: ignore
try:
    from PIL import Image as PILImage
except ImportError:
    PILImage = None  # type: ignore
from fastapi import APIRouter, UploadFile, File, Form, HTTPException, BackgroundTasks
from fastapi.responses import StreamingResponse, FileResponse

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/media", tags=["媒体处理"])

# 帧存储根目录（使用绝对路径，避免工作目录变化导致找不到文件）
FRAMES_ROOT = Path(__file__).resolve().parent.parent.parent.parent / "uploads" / "media" / "frames"
FRAMES_ROOT.mkdir(parents=True, exist_ok=True)

VIDEO_EXTS = (
    '.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.flv',
    '.wmv', '.3gp', '.ts', '.mts', '.m2ts', '.vob', '.ogv',
    '.dv', '.gif', '.rm', '.rmvb', '.asf', '.f4v',
)
# OpenCV VideoCapture 实际支持的格式远超此列表
# 此列表仅用于前端文件选择器的 accept 提示和快速校验
# 后端实际解码能力取决于系统安装的 ffmpeg/opencv 编译选项

# 内存中的任务状态存储（生产环境应换 Redis）
_tasks: Dict[str, Dict[str, Any]] = {}

# 全局线程池（复用，避免每次创建新线程池开销）
_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="frame-extract")


# ─── OpenCV 延迟导入 ───

def _cv2():
    try:
        import cv2
        return cv2
    except ImportError:
        logger.error("[抽帧] opencv-python 未安装")
        return None


def _cv(name):
    c = _cv2()
    if c is None:
        raise RuntimeError("opencv-python 未安装，无法抽帧")
    return getattr(c, name)


# ─── 工具函数 ───

def _parse_time(t: str) -> float:
    if not t:
        return 0.0
    t = t.strip()
    m = re.match(r'^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$', t)
    if m:
        mm = int(m.group(1))
        ss = int(m.group(2))
        frac = int((m.group(3) or '0').ljust(3, '0')) / 1000.0
        return float(mm * 60 + ss) + frac
    try:
        return float(t)
    except ValueError:
        return 0.0


def _save_frame(frame, out_path: Path, fmt: str) -> bool:
    cv2 = _cv2()
    try:
        if fmt == 'jpg':
            cv2.imwrite(str(out_path), frame, [int(_cv('IMWRITE_JPEG_QUALITY')), 92])
        elif fmt == 'png':
            cv2.imwrite(str(out_path), frame, [int(_cv('IMWRITE_PNG_COMPRESSION')), 6])
        elif fmt == 'webp':
            cv2.imwrite(str(out_path), frame, [int(_cv('IMWRITE_WEBP_QUALITY')), 88])
        else:
            cv2.imwrite(str(out_path), frame)
        return out_path.exists() and out_path.stat().st_size > 0
    except Exception as e:
        logger.warning(f"[抽帧] 保存帧失败 {out_path.name}: {e}")
        return False


def _update_progress(task_id: str, phase: str, percent: int, current: int = 0, total: int = 0):
    """更新内存中任务进度（含帧数）。"""
    if task_id in _tasks:
        _tasks[task_id]['phase'] = phase
        _tasks[task_id]['percent'] = percent
        _tasks[task_id]['current_frame'] = current
        _tasks[task_id]['total_frames'] = total
        # 日志：方便调试进度不走动问题
        logger.debug(f"[进度] task={task_id[:8]}... phase={phase} pct={percent} frame={current}/{total}")


# ─── 核心抽帧逻辑（同步） ───

def _extract_core(
    task_id: str,
    video_path: Path,
    out_dir: Path,
    *,
    fmt: str,
    frame_rate: float,
    time_start: float,
    time_end: float,
    max_frames: int,
    name_prefix: str = "img",
    name_suffix_mode: str = "_00001",
    # ── 新增：视角角度抽帧（L2） ──
    mode: str = "time",
    angle_step: float = 20.0,
    rotation_period: float = 8.0,
    auto_period: bool = False,
    # ── 新增：质量过滤（L2） ──
    blur_threshold: float = 100.0,
    ssim_threshold: float = 0.92,
    min_frames: int = 8,
    min_overlap: float = 0.0,
    # ── 新增：自动抠图（L3） ──
    auto_matting: bool = False,
    matting_model: str = "u2net",
    matting_only_object: bool = True,
    matting_fallback: bool = True,
    # ── 新增：命名含角度元数据 ──
    naming: str = "seq",
    # ── 是否保留视频文件到本地 ──
    keep_video_local: bool = True,
):
    """核心抽帧（同步，在线程池执行）。直接写 _tasks 状态供轮询读取。

    兼容说明：
    - mode="time"（默认）时，行为与改造前 100% 一致（按 1/fps 抽，不剔除、不抠图）。
    - 所有新增参数均有默认值，旧调用方不传新参数也能跑旧逻辑。
    """
    cv2 = _cv2()

    # 标记开始
    _update_progress(task_id, 'extract', 0, 0, 0)

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        _tasks[task_id]['status'] = 'error'
        _tasks[task_id]['error'] = f"无法打开视频：{video_path.name}"
        return

    # ── 第一步：获取视频元信息 ──
    video_fps = cap.get(int(_cv('CAP_PROP_FPS'))) or 25.0
    video_fps = max(1.0, video_fps)  # 防止 0 或负数
    total_video_frames = int(cap.get(int(_cv('CAP_PROP_FRAME_COUNT'))) or 0)
    video_duration = (total_video_frames / video_fps) if total_video_frames > 0 else 0.0

    logger.info(f"[抽帧] 视频: {video_path.name}, fps={video_fps:.2f}, 总帧={total_video_frames}, 时长={video_duration:.2f}s")

    # ── 第二步：计算时间范围和采样参数 ──
    start_sec = max(0.0, time_start)
    end_sec = min(time_end if (time_end and time_end > start_sec) else (video_duration or 3600), video_duration or 3600)

    # 目标抽帧率（每秒抽多少帧）
    target_fps = max(0.1, frame_rate) if frame_rate and frame_rate > 0 else 5.0

    # 计算采样间隔（每隔多少秒抽一帧）
    mode = (mode or "time").lower()
    if mode == "angle":
        # 角度模式：sample_interval_sec = angle_step / 360 * rotation_period
        if auto_period:
            est = _estimate_rotation_period(cap, video_fps, start_sec, end_sec)
            if est and est > 0:
                rotation_period = est
                logger.info(f"[抽帧] auto_period 估算旋转周期 = {rotation_period:.2f}s")
            else:
                logger.warning("[抽帧] auto_period 估算失败，使用传入 rotation_period")
        rotation_period = max(0.5, rotation_period)
        angle_step = max(1.0, angle_step)
        sample_interval_sec = (angle_step / 360.0) * rotation_period
        logger.info(f"[抽帧] 角度模式: angle_step={angle_step}°, rotation_period={rotation_period}s → 每 {sample_interval_sec:.3f}s 一帧")
    else:
        sample_interval_sec = 1.0 / target_fps  # 例如 5fps → 每 0.2 秒一帧
        mode = "time"

    total_estimate = min(max_frames, int((end_sec - start_sec) / max(1e-6, sample_interval_sec)))
    if total_estimate <= 0:
        total_estimate = 1

    logger.info(f"[抽帧] 时间范围: {start_sec:.2f}s ~ {end_sec:.2f}s, 模式={mode}, 预估帧数={total_estimate}")

    # ⭐ 关键修复：在开始抽帧前就设置 total_frames，这样前端能立即显示总帧数
    _update_progress(task_id, 'extract', 1, 0, total_estimate)

    ext = '.png' if fmt == 'png' else ('.webp' if fmt == 'webp' else '.jpg')
    # 抠图输出统一为 png（透明背景）
    matted_ext = '.png'
    saved: list[Path] = []
    saved_angles: list[float] = []  # 角度模式时记录每帧理论角度

    # ── 命名格式化函数 ──
    def _make_filename(idx: int, t_sec: float, angle_deg: float | None = None) -> str:
        """根据命名规范生成文件名。"""
        seq = idx + 1  # 1-based
        if naming == "angle" and angle_deg is not None:
            # 含角度元数据，便于回溯"第几度拍的"
            # 格式约定 _{seq:03d}_{angle:03d}deg（如 000_020deg），与 2.0 契约 P5 一致（D1 修正）
            suffix = f"_{seq:03d}_{int(round(angle_deg)):03d}deg"
        elif name_suffix_mode == '_00001':
            suffix = f"_{seq:05d}"
        elif name_suffix_mode == '_00007':
            suffix = f"_{seq:07d}"
        elif name_suffix_mode == '_at_1m02s':
            total_sec = int(t_sec)
            m, s = divmod(total_sec, 60)
            suffix = f"_at_{m}m{s:02d}s"
        else:
            suffix = f"_{seq:05d}"
        return f"{name_prefix}{suffix}{ext}"

    # ── 第三步：按时间戳逐帧采样（最可靠的方式） ──
    current_time = start_sec
    saved_count = 0
    frame_angle = 0.0  # 角度模式下的累计角度

    while current_time <= end_sec and saved_count < max_frames:
        # 方式：直接用 CAP_PROP_POS_MSEC 定位到毫秒时间戳（比按帧号定位更可靠）
        msec = int(current_time * 1000)
        cap.set(int(_cv('CAP_PROP_POS_MSEC')), msec)
        ok, frame = cap.read()

        if not ok:
            # 读不到帧了，可能到了视频末尾
            logger.info(f"[抽帧] 在 t={current_time:.2f}s 处无法读取帧，停止")
            break

        # 保存当前帧（使用命名规范）
        angle_for_name = None
        if mode == "angle":
            angle_for_name = frame_angle % 360.0
        out_path = out_dir / _make_filename(saved_count, current_time, angle_for_name)
        if _save_frame(frame, out_path, fmt):
            saved.append(out_path)
            saved_angles.append(frame_angle % 360.0 if mode == "angle" else -1.0)
            saved_count += 1

            # 每帧都更新进度（190帧的更新开销可忽略不计）
            pct = int((saved_count / max(1, total_estimate)) * 100)
            _update_progress(task_id, 'extract', min(pct, 99), saved_count, total_estimate)

        # 推进到下一个采样时间点
        current_time += sample_interval_sec
        if mode == "angle":
            frame_angle += angle_step

    cap.release()
    logger.info(f"[抽帧] 完成，共保存 {len(saved)} 帧")

    # 清晰度分析
    best_idx = -1
    total_saved = len(saved)
    if saved:
        _update_progress(task_id, 'analyze', 5, 0, total_saved)
        best_idx = _analyze_sharpness(saved, task_id=task_id)
        _update_progress(task_id, 'analyze', 100, total_saved, total_saved)

    # ── 第四步（新增）：质量过滤 ──
    kept, dropped_blur, dropped_sim, dropped_overlap = saved, 0, 0, 0
    # 触发条件：angle 模式自动启用；time 模式若用户调整了任意阈值或 min_overlap>0 也启用。
    # 仅当用户在 time 模式下完全未调参（阈值保持默认且 min_overlap=0）时，保持旧行为不剔除。
    filter_enabled = (mode != "time") or (min_overlap > 0) or \
        (blur_threshold != 100) or (ssim_threshold != 0.92)
    if filter_enabled:
        _update_progress(task_id, 'filter', 0, 0, total_saved)
        kept, dropped_blur, dropped_sim, dropped_overlap = _filter_frames(
            saved, saved_angles,
            blur_threshold=blur_threshold if mode != "time" else 0.0,
            ssim_threshold=ssim_threshold if mode != "time" else 1.0,
            min_overlap=min_overlap,
            min_frames=min_frames,
            keep_names={saved[best_idx].name} if best_idx >= 0 else set(),
            task_id=task_id,
        )
        _update_progress(task_id, 'filter', 100, len(kept), total_saved)
        logger.info(f"[过滤] 原图={total_saved} → 保留={len(kept)} (模糊丢{dropped_blur}, 相似丢{dropped_sim}, 位移丢{dropped_overlap})")

    # ── 第五步（新增）：自动抠图 ──
    matted: list[Path] = []
    if auto_matting and kept:
        matted_dir = out_dir / "matted"
        matted_dir.mkdir(parents=True, exist_ok=True)
        _update_progress(task_id, 'matting', 0, 0, len(kept))
        matted = _auto_matting(
            kept, matted_dir, matted_ext,
            model=matting_model, only_object=matting_only_object,
            fallback=matting_fallback, task_id=task_id,
        )
        _update_progress(task_id, 'matting', 100, len(matted), len(kept))
        logger.info(f"[抠图] 完成 {len(matted)} 张透明 PNG")

    # 写入最终结果到 _tasks
    _tasks[task_id]['status'] = 'done'
    _tasks[task_id]['phase'] = 'done'
    _tasks[task_id]['percent'] = 100
    _tasks[task_id]['current_frame'] = total_saved
    _tasks[task_id]['total_frames'] = total_saved
    _tasks[task_id]['count'] = len(saved)
    # 增强字段（只增不删，旧字段保留）
    _tasks[task_id]['mode'] = mode
    _tasks[task_id]['angle_step'] = angle_step if mode == "angle" else 0.0
    _tasks[task_id]['rotation_period'] = rotation_period if mode == "angle" else 0.0
    _tasks[task_id]['total_raw'] = total_saved
    _tasks[task_id]['total_filtered'] = len(kept)
    _tasks[task_id]['total_matted'] = len(matted) if auto_matting else 0
    _tasks[task_id]['dropped_blur'] = dropped_blur
    _tasks[task_id]['dropped_sim'] = dropped_sim
    _tasks[task_id]['dropped_overlap'] = dropped_overlap
    _tasks[task_id]['auto_matting'] = auto_matting

    kept_set = set(str(p) for p in kept)
    matted_map = {p.stem: p for p in matted} if auto_matting else {}
    _tasks[task_id]['frames'] = [
        {
            "name": p.name,
            "url": f"/api/v1/media/frames/{task_id}/{p.name}",
            "sharpest": (p == saved[best_idx] if best_idx >= 0 else False),
            "angle_deg": (saved_angles[i] if i < len(saved_angles) else -1.0),
            "sharpness": round(float(_sharpness_score(p)), 1),
            "dropped": str(p) not in kept_set,
            "matted_url": (
                f"/api/v1/media/frames/{task_id}/matted/{matted_map[p.stem].name}"
                if (auto_matting and p.stem in matted_map) else None
            ),
        }
        for i, p in enumerate(saved)
    ]
    _tasks[task_id]['zip_url'] = f"/api/v1/media/frames/{task_id}/archive.zip"
    if auto_matting:
        _tasks[task_id]['zip_matted'] = f"/api/v1/media/frames/{task_id}/matted/archive.zip"

    # ── 不保存视频到本地：抽帧完成后删除视频文件以释放空间 ──
    if not keep_video_local and video_path.exists():
        try:
            video_path.unlink()
            logger.info(f"[抽帧] 已删除临时视频文件：{video_path}")
        except Exception as e:
            logger.warning(f"[抽帧] 删除临时视频失败：{e}")


def _analyze_sharpness(frames: list[Path], task_id: str | None = None) -> int:
    """分析所有帧的清晰度，返回最清晰帧的索引。"""
    cv2 = _cv2()
    try:
        import numpy as np
    except ImportError:
        logger.warning("[抽帧] numpy 未安装，跳过清晰度分析")
        return -1

    total = len(frames)
    best_idx, best_score = -1, -1.0
    for i, p in enumerate(frames):
        try:
            img = cv2.imread(str(p), int(_cv('IMREAD_GRAYSCALE')))
            if img is None:
                continue
            score = cv2.Laplacian(img, int(_cv('CV_64F'))).var()
            if score > best_score:
                best_score, best_idx = score, i

            # 每分析 10% 更新一次进度
            if task_id and total > 0 and (i + 1) % max(1, total // 10) == 0:
                pct = 5 + int(((i + 1) / total) * 90)  # 5% ~ 95%
                _update_progress(task_id, 'analyze', min(pct, 95), i + 1, total)

        except Exception:
            continue
    return best_idx


def _sharpness_score(p: Path) -> float:
    """计算单帧清晰度（Laplacian 方差）。"""
    cv2 = _cv2()
    try:
        img = cv2.imread(str(p), int(_cv('IMREAD_GRAYSCALE')))
        if img is None:
            return 0.0
        return float(cv2.Laplacian(img, int(_cv('CV_64F'))).var())
    except Exception:
        return 0.0


def _phash(img) -> str:
    """感知哈希（供全局去重用）。"""
    try:
        import numpy as np
        cv2 = _cv2()
        # 缩到 32x32 灰度
        small = cv2.resize(img, (32, 32), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY) if small.ndim == 3 else small
        # 离散余弦变换取低频
        dct = cv2.dct(np.float32(gray))
        top = dct[:8, :8].flatten()
        med = np.median(top)
        return ''.join('1' if v > med else '0' for v in top)
    except Exception:
        return ""


def _hamming(a: str, b: str) -> int:
    return sum(1 for x, y in zip(a, b) if x != y)


def _filter_frames(
    frames: list[Path],
    angles: list[float],
    *,
    blur_threshold: float,
    ssim_threshold: float,
    min_overlap: float,
    min_frames: int,
    keep_names: set,
    task_id: str | None = None,
) -> tuple[list[Path], int, int, int]:
    """质量过滤：模糊剔除 + 相似去重（SSIM 相邻 + phash 全局）+ 最小位移。

    返回：(保留列表, 模糊丢弃数, 相似丢弃数, 位移丢弃数)
    保底：若保留数 < min_frames，逐级放宽阈值。sharpest 白名单始终保留。
    """
    cv2 = _cv2()
    try:
        import numpy as np
        from skimage.metrics import structural_similarity as ssim
    except ImportError:
        logger.warning("[过滤] numpy/skimage 缺失，跳过过滤，返回原图")
        return frames, 0, 0, 0

    dropped_blur = dropped_sim = dropped_overlap = 0
    kept: list[Path] = []
    prev_gray = None
    prev_phash = None
    prev_score = -1.0

    def _read_gray(p: Path):
        img = cv2.imread(str(p), int(_cv('IMREAD_COLOR')))
        if img is None:
            return None
        return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # 第一遍：模糊剔除 + 最小位移 + 相邻 SSIM
    for i, p in enumerate(frames):
        gray = _read_gray(p)
        if gray is None:
            continue
        score = float(cv2.Laplacian(gray, int(_cv('CV_64F'))).var())

        # 模糊剔除（白名单豁免）
        if blur_threshold > 0 and score < blur_threshold and p.name not in keep_names:
            dropped_blur += 1
            continue

        # 最小位移（相邻帧光流位移占比）
        if min_overlap > 0 and prev_gray is not None:
            try:
                h, w = gray.shape
                flow = cv2.calcOpticalFlowFarneback(
                    prev_gray, gray, None, 0.5, 3, 15, 3, 5, 1.2, 0)
                mag = np.sqrt(flow[..., 0] ** 2 + flow[..., 1] ** 2)
                move_ratio = float(mag.mean()) / max(1.0, float(np.sqrt(h * h + w * w)))
                if move_ratio < min_overlap:
                    dropped_overlap += 1
                    prev_gray = gray
                    continue
            except Exception:
                pass

        # 相邻相似去重
        if ssim_threshold < 1.0 and prev_gray is not None:
            try:
                h = min(gray.shape[0], prev_gray.shape[0])
                w = min(gray.shape[1], prev_gray.shape[1])
                s = ssim(prev_gray[:h, :w], gray[:h, :w])
                if s > ssim_threshold:
                    dropped_sim += 1
                    prev_gray = gray
                    continue
            except Exception:
                pass

        kept.append(p)
        prev_gray = gray
        prev_score = score

    # 第二遍：全局 phash 去重（防跳变重复）
    if len(kept) > 1:
        final = []
        seen = []
        for p in kept:
            gray = _read_gray(p)
            if gray is None:
                final.append(p)
                continue
            h = _phash(gray)
            dup = False
            for sh, sp in seen:
                if sh and h and _hamming(sh, h) <= 4:
                    dup = True
                    break
            if not dup:
                final.append(p)
                seen.append((h, p))
            else:
                dropped_sim += 1
        kept = final

    # 保底：保留数不足 min_frames → 逐级放宽
    if 0 < len(kept) < max(1, min_frames):
        logger.warning(f"[过滤] 保留 {len(kept)} < min_frames {min_frames}，放宽阈值重试")
        bt, st = blur_threshold * 0.6, min(0.99, ssim_threshold + 0.04)
        kept2, _, _, _ = _filter_frames(
            frames, angles, blur_threshold=bt, ssim_threshold=st,
            min_overlap=0.0, min_frames=min_frames,
            keep_names=keep_names, task_id=None)
        if len(kept2) >= len(kept):
            kept = kept2

    return kept, dropped_blur, dropped_sim, dropped_overlap


def _auto_matting(
    frames: list[Path],
    out_dir: Path,
    ext: str,
    *,
    model: str = "u2net",
    only_object: bool = True,
    fallback: bool = True,
    task_id: str | None = None,
) -> list[Path]:
    """自动去背景（支持多引擎：rembg U²-Net / SAM2）。

    引擎选择：
      - u2net / u2netp / silueta: rembg 内置模型（快速，通用）
      - sam2_hq: SAM2 高质量分割（精准，保留细节，推荐产品图）

    异常时回退原图，不丢帧。
    """
    try:
        from PIL import Image
        import numpy as np
    except ImportError as e:
        logger.error(f"[抠图] PIL/numpy 未安装，跳过抠图：{e}")
        return []

    # ── 引擎路由 ──
    if model.startswith("sam2"):
        return _auto_matting_sam2(frames, out_dir, ext, model=model, fallback=fallback, task_id=task_id)
    else:
        return _auto_matting_rembg(frames, out_dir, ext, model=model, fallback=fallback, task_id=task_id)


def _auto_matting_rembg(
    frames: list[Path],
    out_dir: Path,
    ext: str,
    *,
    model: str = "u2net",
    fallback: bool = True,
    task_id: str | None = None,
) -> list[Path]:
    """rembg U²-Net 抠图（原有逻辑 + 边缘羽化增强）。"""
    try:
        from rembg import new_session, remove
        from PIL import Image, ImageFilter
        import numpy as np
    except ImportError as e:
        logger.error(f"[抠图] rembg 未安装，跳过：{e}")
        return []

    try:
        sess = new_session(model)
    except Exception as e:
        logger.error(f"[抠图] 创建 session 失败(模型={model})：{e}")
        if model != "u2netp":
            try:
                sess = new_session("u2netp")
                logger.warning("[抠图] 回退使用 u2netp")
            except Exception:
                return []
        else:
            return []

    out: list[Path] = []
    total = len(frames)
    for i, p in enumerate(frames):
        try:
            img = Image.open(p).convert("RGBA")
            res = remove(img, session=sess)

            # ── 边缘羽化增强：对 alpha 通道做轻微高斯模糊，减少锯齿 ──
            if fallback:
                arr = np.array(res)
                alpha = arr[:, :, 3] if arr.ndim == 3 and arr.shape[2] == 4 else None
                if alpha is not None and alpha.mean() < 5:
                    logger.warning(f"[抠图] {p.name} 几乎全透明，回退原图")
                    res = img
                elif alpha is not None:
                    # 对 alpha 做半径 1px 的高斯模糊，柔化边缘
                    alpha_img = Image.fromarray(alpha).filter(ImageFilter.GaussianBlur(radius=1))
                    arr[:, :, 3] = np.array(alpha_img)
                    res = Image.fromarray(arr)

            out_path = out_dir / f"{Path(p).stem}{ext}"
            res.save(out_path)
            out.append(out_path)
        except Exception as e:
            logger.warning(f"[抠图] {p.name} 失败：{e}")
            if fallback:
                try:
                    shutil.copy(p, out_dir / f"{Path(p).stem}{ext}")
                    out.append(out_dir / f"{Path(p).stem}{ext}")
                except Exception:
                    pass
        if task_id:
            _update_progress(task_id, 'matting', int(((i + 1) / max(1, total)) * 100), i + 1, total)
    return out


# ─────────────────────────────────────────────────────────────────────────────
# SAM2 视频传播能力（阶段 B 新增，从 0 到 1）
# 与单图 _auto_matting_sam2 共用同一套权重/配置解析与后处理，但走
# SAM2VideoPredictor + propagate_in_video 实现「首帧提示 → 全帧光流跟踪」。
# ─────────────────────────────────────────────────────────────────────────────

# 视频 predictor 实例缓存：避免逐次抽帧都 rebuild 模型（CPU/GPU 加载昂贵）
_SAM2_VIDEO_PREDICTORS: dict[str, object] = {}


def _sam2_resolve_model(model: str):
    """解析 SAM2 权重路径与 yaml 配置（单图/视频 predictor 共用）。

    返回 (resolved_model: Path, resolved_cfg: Path, model_key: str)，
    找不到时返回 (None, None, model_key)，调用方据此回退 rembg。
    """
    import sam2 as _sam2_pkg

    model_map = {
        "sam2_hq": ("sam2.1_hiera_l.yaml", "sam2.1_hiera_large.pt"),
        "sam2_tiny": ("sam2.1_hiera_t.yaml", "sam2.1_hiera_tiny.pt"),
        "sam2_small": ("sam2.1_hiera_s.yaml", "sam2.1_hiera_small.pt"),
        "sam2_base": ("sam2.1_hiera_b+.yaml", "sam2.1_hiera_base_plus.pt"),
    }
    model_key = model if model in model_map else "sam2_hq"
    cfg_name, ckpt_name = model_map[model_key]

    backend_root = Path(__file__).resolve().parent.parent.parent.parent  # backend/
    possible_paths = [
        backend_root / "models" / "segment-anything-2" / ckpt_name,
        Path.home() / ".cache" / "segment-anything-2" / ckpt_name,
        Path("/root") / "models" / "segment-anything-2" / ckpt_name,
    ]
    resolved_model = next((mp for mp in possible_paths if mp.exists()), None)

    possible_cfgs = [
        Path(_sam2_pkg.__file__).parent / "configs" / "sam2.1" / cfg_name,
        Path(_sam2_pkg.__file__).parent / "configs" / "sam2" / cfg_name,
        backend_root / "models" / "segment-anything-2" / cfg_name,
    ]
    resolved_cfg = next((cp for cp in possible_cfgs if cp.exists()), None)
    return resolved_model, resolved_cfg, model_key


def _sam2_load_video_predictor(model: str = "sam2_hq"):
    """加载（带缓存）SAM2VideoPredictor 实例。失败返回 None（回退 rembg）。"""
    import torch

    if model in _SAM2_VIDEO_PREDICTORS:
        return _SAM2_VIDEO_PREDICTORS[model]

    try:
        from sam2.build_sam import build_sam2_video_predictor
    except ImportError:
        logger.warning("[抠图-SAM2Video] segment-anything-2 未安装，回退 rembg")
        return None

    resolved_model, resolved_cfg, _ = _sam2_resolve_model(model)
    if not resolved_model or not resolved_cfg:
        logger.warning("[抠图-SAM2Video] 权重/配置未找到，回退 rembg")
        return None

    try:
        device = "cuda" if torch.cuda.is_available() else "cpu"
        predictor = build_sam2_video_predictor(
            str(resolved_cfg), ckpt_path=str(resolved_model), device=device,
        )
        _SAM2_VIDEO_PREDICTORS[model] = predictor
        logger.info(f"[抠图-SAM2Video] 加载完成 model={model} → {device}")
        return predictor
    except Exception as e:
        logger.error(f"[抠图-SAM2Video] 加载失败：{e}")
        return None


def _encode_mask_input(mask_input: np.ndarray) -> str:
    """将 256×256 低分辨率 mask prompt（float/bool 数组）编码为 base64 PNG 字符串。"""
    from PIL import Image as _PILImage
    import io as _io
    import base64 as _b64

    m = np.asarray(mask_input)
    if m.dtype != np.uint8:
        m = (np.clip(m, 0, 1) * 255).astype(np.uint8)
    # 单通道灰度（SAM2 要求低分辨率 mask prompt）
    if m.ndim == 3:
        m = m[:, :, 0]
    img = _PILImage.fromarray(m, mode="L")
    buf = _io.BytesIO()
    img.save(buf, format="PNG")
    return _b64.b64encode(buf.getvalue()).decode("ascii")


def _decode_mask_input(b64: str) -> np.ndarray:
    """将 base64 PNG 字符串解码回 256×256 单通道 uint8 数组（供 predict 的 mask_input）。"""
    import base64 as _b64
    from PIL import Image as _PILImage
    import io as _io

    raw = _b64.b64decode(b64)
    img = _PILImage.open(_io.BytesIO(raw)).convert("L")
    return np.array(img, dtype=np.uint8)


def _predict_refined(predictor, *, point_coords=None, point_labels=None, box=None,
                     mask_input=None, multimask_output=True, refine_rounds: int = 1):
    """单图 predictor 预测 + mask_input 迭代精修（阶段 B 核心）。

    参数：
      predictor: SAM2ImagePredictor 实例
      mask_input: 上一轮选中的 256×256 低分辨率 mask（base64 字符串）或 None
      refine_rounds: 1~3 轮，每轮把上一轮输出的低分 mask 作为下一轮 mask_input 回传，
                     实现「迭代精修」而非重算；上限 3 轮防过拟合收缩。

    返回：
      (masks, scores, logits, selected_mask_input_b64)
      selected_mask_input_b64 为选中候选对应的 256×256 低分 mask 的 base64（供前端回传精修）
    """
    # 首轮：把 base64 mask_input 解码为 SAM2 需要的 low_res 张量前的 numpy
    prev_mask_np = _decode_mask_input(mask_input) if isinstance(mask_input, str) and mask_input else None

    last_masks = last_scores = last_logits = None
    selected_b64 = None
    for r in range(max(1, min(3, refine_rounds))):
        kwargs = dict(multimask_output=multimask_output)
        if point_coords is not None:
            kwargs["point_coords"] = point_coords
            kwargs["point_labels"] = point_labels
        if box is not None:
            kwargs["box"] = box[None, :] if box.ndim == 1 else box
        if prev_mask_np is not None:
            # SAM2 predict 的 mask_input 需要 (1, 1, H, W) float 格式的 low_res mask，
            # 这里用 numpy 透传，predict 内部会处理；若 predictor 要求 tensor 则在调用处转换。
            kwargs["mask_input"] = prev_mask_np[None, None, :, :].astype(np.float32)
        masks, scores, logits = predictor.predict(**kwargs)
        last_masks, last_scores, last_logits = masks, scores, logits

        # 取最高分候选，并把其 low_res mask 编码回传（供下一轮/前端精修）
        best_idx = int(scores.argmax())
        if logits is not None:
            low_res = logits[best_idx]  # (H, W) 低分辨率 mask logits
            if low_res.ndim == 3:
                low_res = low_res[0]
            selected_b64 = _encode_mask_input(low_res)
            prev_mask_np = (low_res > 0).astype(np.uint8)
        else:
            selected_b64 = None
            break

    return last_masks, last_scores, last_logits, selected_b64


def _sam2_interactive_candidates(
    src: Path,
    out_dir: Path,
    *,
    model: str = "sam2_hq",
    box: tuple[float, float, float, float] | None = None,
    polygon: list[dict[str, float]] | None = None,
    color_region: tuple[float, float, float, float] | None = None,
    neg_pts: list[dict[str, float]] | None = None,
    mask_input_b64: str | None = None,
    candidate: int = 1,
) -> dict | None:
    """单图 SAM2 交互候选分支（阶段 B）。

    - 返回 3 个候选（紧/中/松），每项带 mask_input_b64（供前端切换/精修）
    - 支持 neg_pts（背景点 label=0）分离粘连主体
    - 支持 mask_input_b64 回传做迭代精修，按 candidate 选定写回 matted 图

    返回：{"matted_path": Path, "candidates": [...], "mask_input_b64": str}
    失败回退 rembg 时返回 None。
    """
    import numpy as np
    from PIL import Image

    try:
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor
    except ImportError:
        logger.warning("[抠图-SAM2] segment-anything-2 未安装，回退 rembg")
        return None

    resolved_model, resolved_cfg, _ = _sam2_resolve_model(model)
    if not resolved_model or not resolved_cfg:
        logger.warning("[抠图-SAM2] 权重/配置未找到，回退 rembg")
        return None

    try:
        import torch
        device = "cuda" if torch.cuda.is_available() else "cpu"
        sam2_model = build_sam2(str(resolved_cfg), str(resolved_model), device=device)
        predictor = SAM2ImagePredictor(sam2_model)
    except Exception as e:
        logger.error(f"[抠图-SAM2] 加载失败：{e}")
        return None

    try:
        img = Image.open(src).convert("RGB")
        img_np = np.array(img)
        h, w = img_np.shape[:2]
        predictor.set_image(img_np)

        point_coords_list: list[list[float]] = []
        point_labels_list: list[int] = []

        # 前景点：polygon 顶点 / 色调区域采样点（复用 color_region 逻辑）/ box 中心
        if polygon is not None and len(polygon) >= 3:
            for pp in polygon:
                px = max(0.0, min(1.0, float(pp.get("x", 0.0))))
                py = max(0.0, min(1.0, float(pp.get("y", 0.0))))
                point_coords_list.append([px * w, py * h])
                point_labels_list.append(1)
            xs = [x for x, _ in [(p["x"], p["y"]) for p in polygon]]
            ys = [y for _, y in [(p["x"], p["y"]) for p in polygon]]
            box_px = np.array([
                max(0, int(min(xs) * w)), max(0, int(min(ys) * h)),
                min(w, int(max(xs) * w)), min(h, int(max(ys) * h)),
            ], dtype=np.float32)
        elif color_region is not None:
            cx, cy, cw, ch = color_region
            x1 = max(0, int(cx * w)); y1 = max(0, int(cy * h))
            x2 = min(w, int((cx + cw) * w)); y2 = min(h, int((cy + ch) * h))
            region = img_np[y1:y2, x1:x2]
            region_rgb = region.reshape(-1, 3).astype(np.float32)
            main_color = np.median(region_rgb, axis=0)
            diff = img_np.astype(np.float32) - main_color[None, None, :]
            dist = np.sqrt((diff ** 2).sum(axis=2))
            color_mask = (dist < 60).astype(np.uint8)
            ys, xs = np.where(color_mask > 0)
            if len(xs) > 0:
                n_samples = min(12, len(xs))
                idx = np.linspace(0, len(xs) - 1, n_samples).astype(int)
                for i in idx:
                    point_coords_list.append([float(xs[i]), float(ys[i])])
                    point_labels_list.append(1)
                box_px = np.array([xs.min(), ys.min(), xs.max(), ys.max()], dtype=np.float32)
            else:
                box_px = np.array([x1, y1, x2, y2], dtype=np.float32)
        else:
            # 用 box 作为强提示 + box 中心前景点
            bx, by, bw, bh = box  # type: ignore[misc]
            x1 = max(0, int(bx * w)); y1 = max(0, int(by * h))
            x2 = min(w, int((bx + bw) * w)); y2 = min(h, int((by + bh) * h))
            box_px = np.array([x1, y1, x2, y2], dtype=np.float32)
            point_coords_list.append([(x1 + x2) / 2, (y1 + y2) / 2])
            point_labels_list.append(1)

        # 负样本点（背景点，label=0）
        if neg_pts:
            for pp in neg_pts:
                px = max(0.0, min(1.0, float(pp.get("x", 0.0))))
                py = max(0.0, min(1.0, float(pp.get("y", 0.0))))
                point_coords_list.append([px * w, py * h])
                point_labels_list.append(0)

        pc = np.array(point_coords_list, dtype=np.float32) if point_coords_list else None
        pl = np.array(point_labels_list, dtype=np.int32) if point_coords_list else None

        # 迭代精修（mask_input 回传 1~3 轮）
        masks, scores, logits, selected_b64 = _predict_refined(
            predictor,
            point_coords=pc,
            point_labels=pl,
            box=box_px,
            mask_input=mask_input_b64,
            multimask_output=True,
            refine_rounds=1 if not mask_input_b64 else 2,
        )

        # 候选列表（紧/中/松），每项带 mask_input_b64
        candidates = []
        tightness = ["tight", "medium", "loose"]
        for i, m in enumerate(masks):
            low_res = logits[i] if logits is not None else None
            cand_b64 = _encode_mask_input(low_res) if low_res is not None else None
            candidates.append({
                "index": i,
                "tightness": tightness[i] if i < len(tightness) else "medium",
                "score": float(scores[i]),
                "mask_input_b64": cand_b64,
            })

        # 按 candidate 选定写回 matted 图（默认 1=中）
        cand_idx = max(0, min(len(masks) - 1, int(candidate)))
        mask = (masks[cand_idx] > 0).astype(np.uint8)
        result = _apply_alpha_trimap(img_np, mask)
        out_path = out_dir / f"{Path(src).stem}.png"
        result.save(out_path)
        return {"matted_path": out_path, "candidates": candidates, "mask_input_b64": selected_b64}
    except Exception as e:
        logger.error(f"[抠图-SAM2候选] 失败：{e}")
        return None


def _apply_alpha_trimap(img_np: np.ndarray, mask: np.ndarray) -> "PILImage.Image":
    """对分割 mask 做边缘羽化合成 RGBA（与 _auto_matting_sam2 后处理一致）。"""
    import numpy as np
    from PIL import Image
    from scipy.ndimage import binary_erosion, binary_dilation, gaussian_filter, distance_transform_edt
    import scipy.ndimage as ndimage

    eroded = binary_erosion(mask, iterations=2)
    dilated = binary_dilation(mask, iterations=3)
    trimap = np.full_like(mask, 0, dtype=np.uint8)
    trimap[mask & ~eroded] = 128
    trimap[eroded] = 255

    alpha = np.where(trimap == 255, 255, 0).astype(np.float64)
    boundary = (trimap == 128)
    if boundary.any():
        dist_in = ndimage.distance_transform_edt(eroded)
        dist_out = ndimage.distance_transform_edt(~mask)
        dist_total = dist_in + dist_out
        dist_total = np.clip(dist_total, 1e-6, None)
        alpha[boundary] = (dist_in[boundary] / dist_total[boundary]) * 255
    alpha = gaussian_filter(alpha, sigma=0.8).clip(0, 255).astype(np.uint8)
    result = np.dstack([img_np, alpha])
    return Image.fromarray(result, mode="RGBA")


def _auto_matting_sam2(
    frames: list[Path],
    out_dir: Path,
    ext: str,
    *,
    model: str = "sam2_hq",
    fallback: bool = True,
    task_id: str | None = None,
    # ── 交互式 prompt（归一化坐标，范围 0~1）──
    # box：矩形框 (x, y, w, h)，SAM2 以 box 为强提示精准抠出框内主体
    # polygon：多边形顶点 [{x, y}, ...]（≥3 点），转为多前景点 prompt + 包围盒
    # 不传则回退到自动网格点（全自动，可能误删主体附近标签/文字）。
    box: tuple[float, float, float, float] | None = None,
    polygon: list[dict[str, float]] | None = None,
    color_region: tuple[float, float, float, float] | None = None,
) -> list[Path]:
    """SAM2 (Segment Anything Model 2) 高质量抠图。

    特点：
      - 基于 promptable segmentation，自动检测主体
      - 边缘精度远超 U²-Net，适合产品/物体图
      - 自动生成 trimap，边缘过渡自然

    依赖：pip install segment-anything-2 torchvision
    """
    import numpy as np
    import torch

    # 尝试导入 SAM2
    try:
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor
    except ImportError:
        logger.warning("[抠图-SAM2] segment-anything-2 未安装，回退到 rembg u2net")
        return _auto_matting_rembg(frames, out_dir, ext, model="u2net", fallback=fallback, task_id=task_id)

    # 模型路径映射：(yaml 配置名, 权重文件名)
    model_map = {
        "sam2_hq": ("sam2.1_hiera_l.yaml", "sam2.1_hiera_large.pt"),
        "sam2_tiny": ("sam2.1_hiera_t.yaml", "sam2.1_hiera_tiny.pt"),
        "sam2_small": ("sam2.1_hiera_s.yaml", "sam2.1_hiera_small.pt"),
        "sam2_base": ("sam2.1_hiera_b+.yaml", "sam2.1_hiera_base_plus.pt"),
    }
    model_key = model if model in model_map else "sam2_hq"
    cfg_name, ckpt_name = model_map[model_key]

    # 查找模型权重文件（支持多个可能位置）
    backend_root = Path(__file__).resolve().parent.parent.parent.parent  # backend/
    possible_paths = [
        backend_root / "models" / "segment-anything-2" / ckpt_name,
        Path.home() / ".cache" / "segment-anything-2" / ckpt_name,
        Path("/root") / "models" / "segment-anything-2" / ckpt_name,
    ]
    resolved_model = None
    for mp in possible_paths:
        if mp.exists():
            resolved_model = mp
            break

    if not resolved_model:
        logger.warning(f"[抠图-SAM2] 模型未找到({ckpt_name})，回退到 rembg u2net")
        return _auto_matting_rembg(frames, out_dir, ext, model="u2net", fallback=fallback, task_id=task_id)

    # 查找 SAM2 yaml 配置：优先 sam2 包自带 configs（与权重版本匹配），回退本地
    import sam2 as _sam2_pkg
    possible_cfgs = [
        Path(_sam2_pkg.__file__).parent / "configs" / "sam2.1" / cfg_name,
        Path(_sam2_pkg.__file__).parent / "configs" / "sam2" / cfg_name,
        backend_root / "models" / "segment-anything-2" / cfg_name,
    ]
    resolved_cfg = None
    for cp in possible_cfgs:
        if cp.exists():
            resolved_cfg = cp
            break

    if not resolved_cfg:
        logger.warning(f"[抠图-SAM2] 配置未找到({cfg_name})，回退到 rembg u2net")
        return _auto_matting_rembg(frames, out_dir, ext, model="u2net", fallback=fallback, task_id=task_id)

    try:
        device = "cuda" if torch.cuda.is_available() else "cpu"
        logger.info(f"[抠图-SAM2] 加载模型 {model_key} → {device} (cfg={resolved_cfg.name})")
        sam2_model = build_sam2(
            str(resolved_cfg),   # yaml 配置文件路径
            str(resolved_model),  # 权重路径
            device=device,
        )
        predictor = SAM2ImagePredictor(sam2_model)
    except Exception as e:
        logger.error(f"[抠图-SAM2] 加载失败：{e}，回退到 rembg u2net")
        return _auto_matting_rembg(frames, out_dir, ext, model="u2net", fallback=fallback, task_id=task_id)

    out: list[Path] = []
    total = len(frames)
    for i, p in enumerate(frames):
        try:
            from PIL import Image
            img = Image.open(p).convert("RGB")
            img_np = np.array(img)

            # 设置图像
            predictor.set_image(img_np)

            h, w = img_np.shape[:2]

            if polygon is not None and len(polygon) >= 3:
                # ── 交互式：多边形顶点作多前景点 prompt + 包围盒 ──
                # 归一化坐标转像素
                pts = []
                for pp in polygon:
                    px = max(0.0, min(1.0, float(pp.get("x", 0.0))))
                    py = max(0.0, min(1.0, float(pp.get("y", 0.0))))
                    pts.append((px, py))
                point_coords = np.array([[x * w, y * h] for x, y in pts], dtype=np.float32)
                point_labels = np.ones(len(point_coords), dtype=np.int32)  # 1 = 前景
                xs = [x for x, _ in pts]; ys = [y for _, y in pts]
                box_px = np.array([
                    max(0, int(min(xs) * w)), max(0, int(min(ys) * h)),
                    min(w, int(max(xs) * w)), min(h, int(max(ys) * h)),
                ], dtype=np.float32)
                logger.info(f"[抠图-SAM2] 交互模式 polygon={len(pts)}点 box=({box_px[0]},{box_px[1]},{box_px[2]},{box_px[3]})")
                masks, scores, logits = predictor.predict(
                    point_coords=point_coords,
                    point_labels=point_labels,
                    box=box_px[None, :],
                    multimask_output=True,
                )
            elif color_region is not None:
                # ── 色调引导精修：用户框选一块「同色调区域」──
                # 1) 提取该区域主色调（HSV 聚类）
                # 2) 在全图做颜色相似度分割，得到初始 mask
                # 3) 在 mask 区域内采样多个前景点 → SAM2 精准 refine
                cx, cy, cw, ch = color_region
                x1 = max(0, int(cx * w)); y1 = max(0, int(cy * h))
                x2 = min(w, int((cx + cw) * w)); y2 = min(h, int((cy + ch) * h))
                region = img_np[y1:y2, x1:x2]
                # 主色调（区域内中位数 RGB）
                region_rgb = region.reshape(-1, 3).astype(np.float32)
                main_color = np.median(region_rgb, axis=0)  # [R, G, B]
                # 全图颜色相似度（与主色调欧氏距离 < 阈值 视为前景候选）
                diff = img_np.astype(np.float32) - main_color[None, None, :]
                dist = np.sqrt((diff ** 2).sum(axis=2))
                color_mask = (dist < 60).astype(np.uint8)  # 容差 60（0~255）
                # 在 color_mask 前景区采样多个点作为 SAM2 前景 prompt
                ys, xs = np.where(color_mask > 0)
                if len(xs) > 0:
                    # 最多取 12 个点（均匀采样）
                    n_samples = min(12, len(xs))
                    idx = np.linspace(0, len(xs) - 1, n_samples).astype(int)
                    point_coords = np.array([[xs[i], ys[i]] for i in idx], dtype=np.float32)
                    point_labels = np.ones(len(point_coords), dtype=np.int32)
                    # 用颜色 mask 的包围盒作 box 强提示
                    box_px = np.array([xs.min(), ys.min(), xs.max(), ys.max()], dtype=np.float32)
                    logger.info(f"[抠图-SAM2] 色调引导：主色调 RGB={main_color.astype(int)} 候选点 {len(point_coords)}")
                    masks, scores, logits = predictor.predict(
                        point_coords=point_coords, point_labels=point_labels,
                        box=box_px[None, :], multimask_output=True,
                    )
                else:
                    # 颜色区域太小，回退 box
                    box_px = np.array([x1, y1, x2, y2], dtype=np.float32)
                    masks, scores, logits = predictor.predict(box=box_px[None, :], multimask_output=True)
            elif box is not None and box[2] > 0.01 and box[3] > 0.01:
                # ── 交互式：用户框选主体，box 为强提示，精准抠出框内物体 ──
                # box 归一化坐标 (x, y, w, h)，转像素 (x1, y1, x2, y2)
                bx, by, bw, bh = box
                x1 = max(0, int(bx * w))
                y1 = max(0, int(by * h))
                x2 = min(w, int((bx + bw) * w))
                y2 = min(h, int((by + bh) * h))
                box_px = np.array([x1, y1, x2, y2], dtype=np.float32)
                logger.info(f"[抠图-SAM2] 交互模式 box=({x1},{y1},{x2},{y2})")
                masks, scores, logits = predictor.predict(
                    box=box_px[None, :],
                    multimask_output=True,
                )
            else:
                # ── 全自动：用 SAM2 官方 AutomaticMaskGenerator（AMG）扫描整图 ──
                # 一次性返回图中所有物体 mask，挑「面积最大 + 置信度最高」的作为主体
                # 比网格点 hack 精准得多（不会把背景当主体）
                from sam2.automatic_mask_generator import SamAutomaticMaskGenerator
                amg = SamAutomaticMaskGenerator(
                    model=sam2_model,
                    points_per_side=32,
                    pred_iou_thresh=0.85,
                    stability_score_thresh=0.92,
                    crop_n_layers=1,
                    crop_overlap_ratio=0.3,
                    min_mask_region_area=1000,
                )
                amg_masks = amg.generate(img_np)
                if amg_masks:
                    # 排序：优先面积大（主体）+ 置信度高
                    img_area = float(w * h)
                    amg_masks.sort(
                        key=lambda m: (m["area"] / img_area) * 0.6 + m["predicted_iou"] * 0.4,
                        reverse=True,
                    )
                    mask = (amg_masks[0]["segmentation"] > 0).astype(np.uint8)
                    logger.info(f"[抠图-SAM2] AMG 自动模式：找到 {len(amg_masks)} 个候选，选中面积占比 {amg_masks[0]['area']/img_area:.1%}")
                else:
                    logger.warning("[抠图-SAM2] AMG 未生成任何 mask，回退网格点")
                    y_coords = [h // 4, h // 2, h * 3 // 4]
                    x_coords = [w // 4, w // 2, w * 3 // 4]
                    point_coords = np.array([[x, y] for y in y_coords for x in x_coords], dtype=np.float32)
                    point_labels = np.ones(len(point_coords), dtype=np.int32)
                    masks, scores, logits = predictor.predict(
                        point_coords=point_coords, point_labels=point_labels, multimask_output=True,
                    )
                    best_idx = int(scores.argmax())
                    mask = masks[best_idx].astype(np.uint8)

            # 注：有 AMG 分支时 mask 已直接得到；有 prompt 分支时 mask 在下方统一取
            if "masks" in dir() and "mask" not in dir():
                best_idx = int(scores.argmax())
                mask = masks[best_idx].astype(np.uint8)  # SAM2 输出 bool，转 uint8

            # ── 后处理：边缘羽化 ──
            from scipy.ndimage import binary_erosion, binary_dilation, gaussian_filter, distance_transform_edt
            import scipy.ndimage as ndimage
            # 生成 trimap：前景(255) / 边缘(128) / 背景(0)
            eroded = binary_erosion(mask, iterations=2)
            dilated = binary_dilation(mask, iterations=3)
            trimap = np.full_like(mask, 0, dtype=np.uint8)
            trimap[mask & ~eroded] = 128   # 边界带
            trimap[eroded] = 255           # 纯前景

            # alpha 通道：边界带做渐变
            alpha = np.where(trimap == 255, 255, 0).astype(np.float64)
            boundary = (trimap == 128)
            if boundary.any():
                dist_in = ndimage.distance_transform_edt(eroded)
                dist_out = ndimage.distance_transform_edt(~mask)
                dist_total = dist_in + dist_out
                dist_total = np.clip(dist_total, 1e-6, None)
                alpha[boundary] = (dist_in[boundary] / dist_total[boundary]) * 255

            alpha = gaussian_filter(alpha, sigma=0.8).clip(0, 255).astype(np.uint8)

            # 合成 RGBA
            result = np.dstack([img_np, alpha])
            result_img = Image.fromarray(result, mode="RGBA")

            # 全透明检查
            if fallback and alpha.mean() < 5:
                logger.warning(f"[抠图-SAM2] {p.name} 几乎全透明，回退原图")
                result_img = img.convert("RGBA")

            out_path = out_dir / f"{Path(p).stem}{ext}"
            result_img.save(out_path)
            out.append(out_path)

        except Exception as e:
            logger.warning(f"[抠图-SAM2] {p.name} 失败：{e}")
            if fallback:
                try:
                    shutil.copy(p, out_dir / f"{Path(p).stem}{ext}")
                    out.append(out_dir / f"{Path(p).stem}{ext}")
                except Exception:
                    pass
        if task_id:
            _update_progress(task_id, 'matting', int(((i + 1) / max(1, total)) * 100), i + 1, total)
    return out


def _estimate_rotation_period(cap, video_fps: float, start_sec: float, end_sec: float) -> float:
    """（L4 预留）用相邻帧光流旋转量估算视频旋转一圈所需秒数。失败返回 0。"""
    try:
        import numpy as np
        cv2 = _cv2()
        # 每 0.5s 取一帧，统计帧间平均旋转角度，拟合一圈时长
        step = 0.5
        pts = []
        t = start_sec
        prev = None
        while t < end_sec:
            cap.set(int(_cv('CAP_PROP_POS_MSEC')), int(t * 1000))
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            if prev is not None:
                flow = cv2.calcOpticalFlowFarneback(prev, gray, None, 0.5, 3, 15, 3, 5, 1.2, 0)
                ang = np.arctan2(flow[..., 1], flow[..., 0])
                pts.append(float(np.abs(ang).mean()))
            prev = gray
            t += step
        if len(pts) < 4:
            return 0.0
        avg_per_step = float(np.mean(pts))
        if avg_per_step <= 1e-6:
            return 0.0
        # 每步代表 step 秒，转一圈(2π)需要 2*PI/avg_per_step 步
        period = (2.0 * np.pi / avg_per_step) * step
        return float(min(120.0, max(2.0, period)))
    except Exception as e:
        logger.warning(f"[auto_period] 估算失败：{e}")
        return 0.0


# ─── API 端点 ───

@router.post("/extract-frames")
async def extract_frames(
    background_tasks: BackgroundTasks,
    files: UploadFile = File(None),
    url: str = Form(""),
    output_format: str = Form("jpg"),
    frame_rate: float = Form(5),
    time_start: str = Form("00:00.00"),
    time_end: str = Form(""),
    max_frames: int = Form(40),
    name_prefix: str = Form("img"),
    name_suffix_mode: str = Form("_00001"),
    # ── 新增参数（全部有默认值，旧调用方不传也能跑） ──
    mode: str = Form("time"),
    angle_step: float = Form(20.0),
    rotation_period: float = Form(8.0),
    auto_period: bool = Form(False),
    blur_threshold: float = Form(100.0),
    ssim_threshold: float = Form(0.92),
    min_frames: int = Form(8),
    min_overlap: float = Form(0.0),
    auto_matting: bool = Form(False),
    matting_model: str = Form("u2net"),
    matting_only_object: bool = Form(True),
    matting_fallback: bool = Form(True),
    naming: str = Form("seq"),
    keep_video_local: bool = Form(True),
):
    """
    提交抽帧任务（异步）。
    返回 task_id，前端用 GET /api/v1/media/tasks/{task_id} 轮询进度和结果。
    """
    # OpenCV 预检
    if _cv2() is None:
        raise HTTPException(status_code=500, detail="后端未安装 opencv-python")

    fmt = (output_format or "jpg").lower()
    if fmt not in ("jpg", "png", "webp"):
        fmt = "jpg"
    ts = _parse_time(time_start)
    te = _parse_time(time_end)

    task_id = f"{int(time.time()*1000)}-{os.getpid()}"
    out_dir = FRAMES_ROOT / task_id

    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"创建临时目录失败：{e}")

    # 准备输入视频
    video_path = None
    if files is not None and files.filename:
        suffix = Path(files.filename).suffix.lower()
        if suffix not in VIDEO_EXTS:
            raise HTTPException(status_code=400, detail=f"不支持的视频格式：{suffix}")
        video_path = out_dir / f"input{suffix}"
        content = await files.read()
        with open(video_path, 'wb') as f:
            f.write(content)
    elif url and url.strip():
        try:
            import httpx
            async with httpx.AsyncClient(timeout=120, follow_redirects=True) as client:
                resp = await client.get(url.strip())
                resp.raise_for_status()
                video_path = out_dir / "input.mp4"
                with open(video_path, 'wb') as f:
                    f.write(resp.content)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"下载视频失败：{e}")
    else:
        raise HTTPException(status_code=400, detail="请上传视频或提供视频 URL")

    # 注册任务状态
    _tasks[task_id] = {
        "task_id": task_id,
        "format": fmt,
        "status": "processing",
        "phase": "extract",
        "percent": 0,
        "current_frame": 0,
        "total_frames": 0,
        "count": 0,
        "frames": [],
        "zip_url": None,
        "error": None,
        "created_at": time.time(),
        "contract_version": "1.0",   # D4：v1.2↔2.0 字段契约版本，改动 P1~P8 须 bump
    }

    # 后台执行抽帧
    _executor.submit(
        _extract_core,
        task_id, video_path, out_dir,
        fmt=fmt, frame_rate=frame_rate, time_start=ts,
        time_end=te, max_frames=max(1, min(200, int(max_frames))),
        name_prefix=name_prefix or "img",
        name_suffix_mode=name_suffix_mode or "_00001",
        mode=mode, angle_step=angle_step, rotation_period=rotation_period,
        auto_period=auto_period, blur_threshold=blur_threshold,
        ssim_threshold=ssim_threshold, min_frames=min_frames,
        min_overlap=min_overlap, auto_matting=auto_matting,
        matting_model=matting_model, matting_only_object=matting_only_object,
        matting_fallback=matting_fallback, naming=naming,
        keep_video_local=keep_video_local,
    )

    return {"task_id": task_id, "status": "processing"}


@router.get("/tasks/{task_id}")
async def get_task_status(task_id: str):
    """查询抽帧任务进度/结果（轮询接口）。"""
    if "/" in task_id or ".." in task_id:
        raise HTTPException(status_code=400, detail="非法路径")
    if task_id not in _tasks:
        raise HTTPException(status_code=404, detail="任务不存在或已过期")
    return _tasks[task_id]


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: str):
    """删除任务及其临时文件。"""
    if "/" in task_id or ".." in task_id:
        raise HTTPException(status_code=400, detail="非法路径")
    if task_id in _tasks:
        del _tasks[task_id]
    out_dir = FRAMES_ROOT / task_id
    if out_dir.exists():
        shutil.rmtree(out_dir, ignore_errors=True)
    return {"ok": True}


@router.get("/frames/{task_id}/archive.zip")
async def get_frame_zip(task_id: str):
    """打包下载所有帧为 ZIP（必须在 {filename} 路由之前注册，否则会被通配符抢先匹配）。"""
    if "/" in task_id or ".." in task_id:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id

    if not base.exists():
        existing = [d.name for d in FRAMES_ROOT.iterdir() if d.is_dir()] if FRAMES_ROOT.exists() else []
        logger.warning(f"[archive.zip] 目录不存在: {base.resolve()}, 已有: {existing[:10]}")
        raise HTTPException(status_code=404, detail=f"任务目录不存在（task_id={task_id}）")

    # 收集所有图片文件
    exts = {'.jpg', '.jpeg', '.png', '.webp'}
    files = sorted([p for p in base.iterdir() if p.is_file() and p.suffix.lower() in exts])

    if not files:
        raise HTTPException(status_code=404, detail="该任务没有可下载的帧图片")

    import io
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for p in files:
            try:
                zf.write(str(p), arcname=p.name)
            except Exception as e:
                logger.warning(f"ZIP 写入失败 {p.name}: {e}")
    buf.seek(0)

    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="frames_{task_id}.zip"',
            "Content-Length": str(buf.getbuffer().nbytes),
        },
    )


@router.get("/frames/{task_id}/matted/archive.zip")
async def get_matted_zip(task_id: str):
    """打包下载抠图结果（matted 子目录）为 ZIP。"""
    if "/" in task_id or ".." in task_id:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id / "matted"
    if not base.exists():
        raise HTTPException(status_code=404, detail="抠图结果不存在")
    exts = {'.png', '.jpg', '.jpeg', '.webp'}
    files = sorted([p for p in base.iterdir() if p.is_file() and p.suffix.lower() in exts])
    if not files:
        raise HTTPException(status_code=404, detail="该任务没有可下载的抠图图片")
    import io
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for p in files:
            try:
                zf.write(str(p), arcname=p.name)
            except Exception as e:
                logger.warning(f"ZIP 写入失败 {p.name}: {e}")
    buf.seek(0)
    return StreamingResponse(
        buf, media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="matted_{task_id}.zip"',
            "Content-Length": str(buf.getbuffer().nbytes),
        },
    )


@router.get("/frames/{task_id}/matted/{filename}")
async def get_matted_frame(task_id: str, filename: str):
    """服务抠图结果（matted 子目录）单张图片。"""
    if "/" in task_id or "/" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id / "matted"
    if not base.exists():
        raise HTTPException(status_code=404, detail="任务不存在或已过期")
    file_path = base / filename
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    return FileResponse(str(file_path))


@router.get("/frames/{task_id}/list")
async def list_task_frames(task_id: str):
    """列出任务目录下所有帧文件（含 matted 抠图关联），用于前端 fallback 恢复。
    ★ 必须在通配符 /{filename} 之前注册，否则被拦截返回"文件不存在"！
    
    返回格式：
    - frames: 原图列表（name/url/matted_url/size）
    - total_raw: 原图数量
    - total_matted: 抠图数量
    
    抠图命名规则：matted/{原文件名.stem}.png（见 _auto_matting_rembg）
    三种用户命名格式均适用：
      VideoName_at_1m02s.png → matted/VideoName_at_1m02s.png
      frame_00007.png       → matted/frame_00007.png
      img_00001.png         → matted/img_00001.png
    """
    if "/" in task_id or ".." in task_id:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=404, detail="任务目录不存在")
    exts = {'.png', '.jpg', '.jpeg', '.webp'}

    # ── 1. 原图列表 ──
    raw_files = sorted(
        [p for p in base.iterdir()
         if p.is_file() and p.suffix.lower() in exts and p.name != 'input.mp4'],
        key=lambda p: p.name,
    )

    # ── 2. 抠图列表（matted/ 子目录） ──
    matted_dir = base / "matted"
    matted_map: dict[str, str] = {}  # stem -> 完整文件名
    if matted_dir.exists() and matted_dir.is_dir():
        for mf in matted_dir.iterdir():
            if mf.is_file() and mf.suffix.lower() in exts:
                matted_map[mf.stem] = mf.name

    # ── 3. 组装：每张原图关联抠图 ──
    frames = []
    for f in raw_files:
        entry = {
            "name": f.name,
            "url": f"/api/v1/media/frames/{task_id}/{f.name}",
            "size": f.stat().st_size,
        }
        # 抠图文件与原图同名（stem 相同）
        matted_name = matted_map.get(f.stem)
        if matted_name:
            entry["matted_url"] = f"/api/v1/media/frames/{task_id}/matted/{matted_name}"
        frames.append(entry)

    return {
        "task_id": task_id,
        "total_raw": len(raw_files),
        "total_matted": len(matted_map),
        "frames": frames,
    }


@router.get("/frames/{task_id}/matted/{filename}")
async def get_matted_frame(task_id: str, filename: str):
    """获取抠图文件（matted/ 子目录）。"""
    if "/" in task_id or ".." in task_id or "/" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id / "matted"
    if not base.exists():
        raise HTTPException(status_code=404, detail="任务不存在或无抠图结果")
    file_path = base / filename
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="抠图文件不存在")
    return FileResponse(str(file_path))


@router.get("/frames/{task_id}/{filename}")
async def get_frame(task_id: str, filename: str):
    if "/" in task_id or "/" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id
    if not base.exists():
        raise HTTPException(status_code=404, detail="任务不存在或已过期")
    file_path = base / filename
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    return FileResponse(str(file_path))


@router.post("/matting/interactive")
async def matting_interactive(
    task_id: str = Form(...),
    frame_name: str = Form(...),
    # 用户框选的主体区域（归一化坐标 0~1）：x, y, w, h
    box_x: float = Form(...),
    box_y: float = Form(...),
    box_w: float = Form(...),
    box_h: float = Form(...),
    model: str = Form("sam2_hq"),
    engine: str = Form("sam2"),   # sam2 / u2net（交互模式默认用 SAM2 精准分割）
    # 多边形顶点（归一化坐标 0~1，JSON 数组 [{x,y}, ...]，≥3 点）；与 box 二选一
    polygon_points: str | None = Form(None),
    # 色调引导精修：用户框选一块「同色调区域」，后端提取主色调 → 在该色调相似区采样前景点 → SAM2 精准抠
    color_region: str | None = Form(None),
    # ── 阶段 B 新增（SAM2 候选 / 负样本 / 精修）──
    # neg_points: JSON 数组 [{x,y}, ...]（归一化 0~1），label=0 背景点，用于分离粘连主体
    neg_points: str | None = Form(None),
    # candidate: 0/1/2 选择紧/中/松候选（默认 1=中）；仅当走候选分支时生效
    candidate: int = Form(1),
    # mask_input: 上一轮选中的 256×256 低分辨率 mask（base64 PNG），回传做迭代精修
    mask_input: str | None = Form(None),
):
    """交互式精准抠图：用户在前端框选主体，后端用 SAM2 box prompt 精准分割单帧。

    阶段 B 增强：
      - 返回 3 个候选（紧/中/松），每项带 mask_input_b64（供前端切换候选/迭代精修）
      - 支持 neg_points（背景点，label=0）分离粘连主体
      - 支持 mask_input 回传做 1~3 轮迭代精修（selected 候选写回）
    """
    if "/" in task_id or ".." in task_id or "/" in frame_name or ".." in frame_name:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=404, detail="任务不存在或已过期")

    # 优先用原图（未抠图的），其次用已抠图结果作为输入重抠
    src = base / frame_name
    if not src.exists():
        raise HTTPException(status_code=404, detail=f"帧文件不存在：{frame_name}")

    try:
        from PIL import Image
        import numpy as np
    except ImportError:
        raise HTTPException(status_code=500, detail="后端未安装 PIL/numpy")

    # 解析多边形（归一化坐标 0~1）
    polygon = None
    if polygon_points:
        try:
            _raw = json.loads(polygon_points)
            if isinstance(_raw, list) and len(_raw) >= 3:
                polygon = [
                    {"x": float(p["x"]), "y": float(p["y"])}
                    for p in _raw if isinstance(p, dict) and "x" in p and "y" in p
                ]
                if len(polygon) < 3:
                    polygon = None
        except Exception:
            polygon = None

    # 解析色调引导区域（归一化坐标 0~1）
    color_region = None
    if color_region:
        try:
            _cr = json.loads(color_region)
            if isinstance(_cr, list) and len(_cr) == 4:
                color_region = tuple(float(v) for v in _cr)
        except Exception:
            color_region = None

    # 解析负样本点（背景点，label=0）
    neg_pts = None
    if neg_points:
        try:
            _np = json.loads(neg_points)
            if isinstance(_np, list) and len(_np) >= 1:
                neg_pts = [
                    {"x": float(p["x"]), "y": float(p["y"])}
                    for p in _np if isinstance(p, dict) and "x" in p and "y" in p
                ]
        except Exception:
            neg_pts = None

    # 归一化坐标合法性校验（仅当未使用多边形/色调时校验 box）
    box = (
        max(0.0, min(1.0, float(box_x))),
        max(0.0, min(1.0, float(box_y))),
        max(0.0, min(1.0, float(box_w))),
        max(0.0, min(1.0, float(box_h))),
    )
    # 优先级：polygon > color_region > box。有前两者之一则不强制要求 box
    use_box = polygon is None and color_region is None
    logger.info(f"[DEBUG] polygon={polygon is not None} color_region={color_region is not None} use_box={use_box} box={box}")
    if use_box and (box[2] <= 0.01 or box[3] <= 0.01):
        raise HTTPException(status_code=400, detail="请框选主体/多边形/色调区域，或圈出完整抠图主体")

    out_dir = base / "matted"
    out_dir.mkdir(parents=True, exist_ok=True)

    if engine.startswith("sam2"):
        # ── 阶段 B：候选 / 负样本 / 精修分支 ──
        # 触发条件：显式传入 neg_points / mask_input 或候选切换（candidate 参数被前端显式使用）。
        # 默认旧流程（直接出图）保持不变以兼容现有前端框选调用（行为完全等价）。
        use_candidate_branch = bool(neg_pts) or bool(mask_input) or candidate != 1
        if use_candidate_branch:
            out = _sam2_interactive_candidates(
                src, out_dir, model=model, box=box, polygon=polygon,
                color_region=color_region, neg_pts=neg_pts,
                mask_input_b64=mask_input, candidate=candidate,
            )
            if not out:
                raise HTTPException(status_code=500, detail="抠图失败")
            out_name = Path(out["matted_path"]).name
            return {
                "task_id": task_id,
                "frame_name": frame_name,
                "matted_name": out_name,
                "matted_url": f"/api/v1/media/frames/{task_id}/matted/{out_name}",
                "engine": engine,
                "box": box,
                "candidates": out["candidates"],
                "mask_input_b64": out["mask_input_b64"],
                "selected_candidate": candidate,
                "refined": bool(mask_input),
            }
        # 旧流程（保留以兼容未传候选参数的历史调用）
        out = _auto_matting_sam2(
            [src], out_dir, ".png", model=model, fallback=True,
            task_id=None, box=box, polygon=polygon, color_region=color_region,
        )
    else:
        out = _auto_matting_rembg(
            [src], out_dir, ".png", model=engine if engine != "u2net" else "u2net",
            fallback=True, task_id=None,
        )

    if not out:
        raise HTTPException(status_code=500, detail="抠图失败")

    out_name = Path(out[0]).name
    return {
        "task_id": task_id,
        "frame_name": frame_name,
        "matted_name": out_name,
        "matted_url": f"/api/v1/media/frames/{task_id}/matted/{out_name}",
        "engine": engine,
        "box": box,
    }


@router.post("/matting/batch")
async def matting_batch(
    task_id: str = Form(...),
    # 用户在首图上框选的主体区域（归一化坐标 0~1）：x, y, w, h；与 polygon 二选一
    box_x: float | None = Form(None),
    box_y: float | None = Form(None),
    box_w: float | None = Form(None),
    box_h: float | None = Form(None),
    model: str = Form("sam2_hq"),
    # 多边形顶点（归一化坐标 0~1，JSON 数组 [{x,y}, ...]，≥3 点）；与 box 二选一
    polygon_points: str | None = Form(None),
):
    """首图框选 → 一键抠图全部帧。

    工作流程：
      1. 用户在第一张图上框选主体区域（归一化坐标）
      2. 后端用 SAM2 + 同一个 box prompt 对所有保留帧做精准分割
      3. 返回所有帧的抠图结果 URL 列表

    相比逐帧手动框选，此接口只需一次操作即可完成全量抠图。
    """
    if "/" in task_id or ".." in task_id:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=404, detail="任务不存在或已过期")

    # 收集所有待处理的原图（排除已存在的 matted 目录）
    exts = {'.png', '.jpg', '.jpeg', '.webp'}
    frames = sorted(
        [p for p in base.iterdir()
         if p.is_file() and p.suffix.lower() in exts and p.name != 'input.mp4'],
        key=lambda p: p.name,
    )
    if not frames:
        raise HTTPException(status_code=400, detail="没有找到可处理的帧文件")

    # 解析多边形（归一化坐标 0~1）
    polygon = None
    if polygon_points:
        try:
            _raw = json.loads(polygon_points)
            if isinstance(_raw, list) and len(_raw) >= 3:
                polygon = [
                    {"x": float(p["x"]), "y": float(p["y"])}
                    for p in _raw if isinstance(p, dict) and "x" in p and "y" in p
                ]
                if len(polygon) < 3:
                    polygon = None
        except Exception:
            polygon = None

    # 归一化坐标校验（box 和 polygon 二选一）
    box = None
    if box_x is not None and box_y is not None and box_w is not None and box_h is not None:
        box = (
            max(0.0, min(1.0, float(box_x))),
            max(0.0, min(1.0, float(box_y))),
            max(0.0, min(1.0, float(box_w))),
            max(0.0, min(1.0, float(box_h))),
        )
    if polygon is None and (box is None or (box[2] <= 0.01 or box[3] <= 0.01)):
        raise HTTPException(status_code=400, detail="请框选或用多边形圈出完整的抠图主体")

    matted_dir = base / "matted"
    matted_dir.mkdir(parents=True, exist_ok=True)

    # 用 SAM2 批量处理（传入同一个 polygon/box 给所有帧）
    logger.info(f"[批量抠图] 开始处理 {len(frames)} 帧，polygon={'%d点' % len(polygon) if polygon else None} box={box}")
    _update_progress(task_id, 'matting', 0, 0, len(frames))
    matted = _auto_matting_sam2(
        frames, matted_dir, ".png", model=model, fallback=True,
        task_id=task_id, box=box, polygon=polygon,
    )
    _update_progress(task_id, 'matting', 100, len(matted), len(frames))
    logger.info(f"[批量抠图] 完成 {len(matted)}/{len(frames)} 张")

    # 构建返回结果
    matted_map = {p.stem: p for p in matted}
    results = []
    for f in frames:
        entry = {"name": f.name, "url": f"/api/v1/media/frames/{task_id}/{f.name}"}
        if f.stem in matted_map:
            entry["matted_url"] = f"/api/v1/media/frames/{task_id}/matted/{matted_map[f.stem].name}"
        else:
            entry["matted_url"] = None
            entry["error"] = "抠图失败"
        results.append(entry)

    return {
        "task_id": task_id,
        "total": len(frames),
        "success": len(matted),
        "failed": len(frames) - len(matted),
        "box": box,
        "model": model,
        "frames": results,
    }


# ─────────────────────────────────────────────────────────────────────────────
# 阶段 B：视频传播 / 单帧精修 端点
# ─────────────────────────────────────────────────────────────────────────────

def _prepare_sam2_frame_dir(base: Path, frame_files: list) -> "Path | None":
    """构建 SAM2 init_state 兼容的帧目录。

    SAM2 的 load_video_frames_from_jpg_images 硬性要求目录内文件为「纯数字命名 + .jpg」
    扩展名（按 int(stem) 升序作为 frame_idx）。项目实际帧名（frame_00001.png 等）不符，
    此处将其复制/软链为 {idx:05d}.jpg，保持与传入 frame_files 顺序一致后返回该目录；
    失败则返回 None（交由调用方回退）。
    """
    if not frame_files:
        return None
    out_dir = base / "sam2_frames"
    try:
        if out_dir.exists():
            shutil.rmtree(out_dir, ignore_errors=True)
        out_dir.mkdir(parents=True, exist_ok=True)
        from PIL import Image as _PILImage
        for i, src in enumerate(frame_files):
            dst = out_dir / f"{i:05d}.jpg"
            try:
                # 用 Pillow 统一转成 .jpg，避免原图是 png/webp 导致扩展名不符
                with _PILImage.open(src) as im:
                    rgb = im.convert("RGB")
                    rgb.save(dst, format="JPEG", quality=95)
            except Exception:
                # 转码失败则退化为软链接（保持 .jpg 名但内容未必 JPG，SAM2 仍可尝试）
                try:
                    os.symlink(src, dst)
                except Exception:
                    dst.write_bytes(src.read_bytes())
        if not list(out_dir.glob("*.jpg")):
            return None
        return out_dir
    except Exception as e:
        logger.error(f"[传播] 构建 SAM2 帧目录失败：{e}")
        return None


def _auto_matting_video_prop(
    task_id: str,
    base: Path,
    *,
    model: str = "sam2_hq",
    first_prompt: dict | None = None,      # {"type":"box"|"polygon"|"color_region", "data":...}
    prompt_type: str = "box",
    neg_points: list[dict] | None = None,  # 首帧背景点（归一化 0~1）
) -> dict:
    """SAM2 视频传播：首帧提示 → propagate_in_video 光流跟踪全帧（阶段 B 核心）。

    返回：
      {
        "frames": [{"name","matted_url","angle_deg","track_ok","mask_input_b64"}],
        "track_failed_count": int,
      }
    """
    import numpy as np
    from PIL import Image

    predictor = _sam2_load_video_predictor(model)
    if predictor is None:
        # 回退：逐帧用单图 SAM2（无传播，但至少能出图）
        logger.warning("[传播] 视频 predictor 不可用，回退逐帧单图 SAM2")
        return _auto_matting_video_prop_fallback(task_id, base, model=model,
                                                  first_prompt=first_prompt,
                                                  prompt_type=prompt_type,
                                                  neg_points=neg_points)

    exts = {'.png', '.jpg', '.jpeg', '.webp'}
    frame_files = sorted(
        [p for p in base.iterdir()
         if p.is_file() and p.suffix.lower() in exts and p.name != 'input.mp4'],
        key=lambda p: p.name,
    )
    if len(frame_files) < 2:
        raise HTTPException(status_code=400, detail="视频传播需要至少 2 帧")

    matted_dir = base / "matted"
    matted_dir.mkdir(parents=True, exist_ok=True)

    # SAM2 的 load_video_frames_from_jpg_images 要求帧目录内文件为「纯数字命名 + .jpg」
    # （按 int(stem) 排序），项目实际帧名（如 frame_00001.png）不符合，需转成兼容目录。
    sam2_frame_dir = _prepare_sam2_frame_dir(base, frame_files)
    if sam2_frame_dir is None:
        logger.warning("[传播] 无法构建 SAM2 兼容帧目录，回退逐帧单图 SAM2")
        return _auto_matting_video_prop_fallback(task_id, base, model=model,
                                                  first_prompt=first_prompt,
                                                  prompt_type=prompt_type,
                                                  neg_points=neg_points)

    # SAM2 内部仅用 frame_idx（0-based）索引，frame_files 顺序必须与 sam2_frame_dir 一致
    try:
        inference_state = predictor.init_state(video_path=str(sam2_frame_dir))
    except Exception as e:
        logger.error(f"[传播] init_state 失败：{e}")
        return _auto_matting_video_prop_fallback(task_id, base, model=model,
                                                  first_prompt=first_prompt,
                                                  prompt_type=prompt_type,
                                                  neg_points=neg_points)

    # 解析首帧 prompt
    first_img = np.array(Image.open(frame_files[0]).convert("RGB"))
    h, w = first_img.shape[:2]
    pts: list[list[float]] = []
    labels: list[int] = []
    box_px = None
    if first_prompt:
        if prompt_type == "box" and "data" in first_prompt:
            bx, by, bw, bh = first_prompt["data"]
            x1 = max(0, int(bx * w)); y1 = max(0, int(by * h))
            x2 = min(w, int((bx + bw) * w)); y2 = min(h, int((by + bh) * h))
            box_px = np.array([x1, y1, x2, y2], dtype=np.float32)
            pts.append([(x1 + x2) / 2, (y1 + y2) / 2]); labels.append(1)
        elif prompt_type == "polygon" and "data" in first_prompt:
            for p in first_prompt["data"]:
                pts.append([max(0, min(1, p["x"])) * w, max(0, min(1, p["y"])) * h])
                labels.append(1)
            xs = [p["x"] for p in first_prompt["data"]]
            ys = [p["y"] for p in first_prompt["data"]]
            box_px = np.array([min(xs) * w, min(ys) * h, max(xs) * w, max(ys) * h], dtype=np.float32)
    if neg_points:
        for p in neg_points:
            pts.append([max(0, min(1, p["x"])) * w, max(0, min(1, p["y"])) * h])
            labels.append(0)

    pc = np.array(pts, dtype=np.float32) if pts else None
    pl = np.array(labels, dtype=np.int32) if pts else None

    _update_progress(task_id, 'matting', 0, 0, len(frame_files))
    try:
        if box_px is not None:
            _, _, _, out_mask = predictor.add_new_points_or_box(
                inference_state=inference_state, frame_idx=0, obj_id=1,
                points=pc, labels=pl, box=box_px[None, :])
        else:
            _, _, _, out_mask = predictor.add_new_points_or_box(
                inference_state=inference_state, frame_idx=0, obj_id=1,
                points=pc, labels=pl)

        frames_out = []
        track_failed = 0
        for out_frame_idx, out_obj_ids, out_mask_logits in predictor.propagate_in_video(inference_state):
            if out_frame_idx >= len(frame_files):
                continue
            mask = (out_mask_logits[0] > 0).astype(np.uint8)  # 取 obj_id=1
            area_ratio = float(mask.mean())
            track_ok = area_ratio > 0.005  # 面积占比阈值，过小视为跟踪失败
            if not track_ok:
                track_failed += 1
            # 写图（边缘羽化）
            img_np = np.array(Image.open(frame_files[out_frame_idx]).convert("RGB"))
            result = _apply_alpha_trimap(img_np, mask)
            out_name = frame_files[out_frame_idx].stem + ".png"
            result.save(matted_dir / out_name)
            # 编码 mask_input 供单帧精修回传
            low_res = out_mask_logits[0]
            if low_res.ndim == 3:
                low_res = low_res[0]
            mask_input_b64 = _encode_mask_input(low_res)
            frames_out.append({
                "name": frame_files[out_frame_idx].name,
                "matted_url": f"/api/v1/media/frames/{task_id}/matted/{out_name}",
                "angle_deg": round(out_frame_idx / max(1, len(frame_files) - 1) * 360, 1),
                "track_ok": track_ok,
                "mask_input_b64": mask_input_b64,
                "mask_coverage": round(area_ratio, 4),   # D2：预存覆盖率，2.0 G4 闸门直接读，免重新解码
            })
            _update_progress(task_id, 'matting', int(((out_frame_idx + 1) / len(frame_files)) * 100),
                             out_frame_idx + 1, len(frame_files))
        return {"frames": frames_out, "track_failed_count": track_failed}
    except Exception as e:
        logger.error(f"[传播] propagate 失败：{e}")
        return _auto_matting_video_prop_fallback(task_id, base, model=model,
                                                  first_prompt=first_prompt,
                                                  prompt_type=prompt_type,
                                                  neg_points=neg_points)


def _auto_matting_video_prop_fallback(
    task_id: str, base: Path, *,
    model: str = "sam2_hq",
    first_prompt: dict | None = None,
    prompt_type: str = "box",
    neg_points: list[dict] | None = None,
) -> dict:
    """视频 predictor 不可用时的回退：逐帧用单图 SAM2（box/polygon 同提示）。"""
    import numpy as np
    exts = {'.png', '.jpg', '.jpeg', '.webp'}
    frame_files = sorted(
        [p for p in base.iterdir()
         if p.is_file() and p.suffix.lower() in exts and p.name != 'input.mp4'],
        key=lambda p: p.name,
    )
    matted_dir = base / "matted"
    matted_dir.mkdir(parents=True, exist_ok=True)
    box = None
    polygon = None
    if first_prompt and "data" in first_prompt:
        if prompt_type == "box":
            box = tuple(float(v) for v in first_prompt["data"])
        elif prompt_type == "polygon":
            polygon = [{"x": float(p["x"]), "y": float(p["y"])} for p in first_prompt["data"]]
    out = _auto_matting_sam2(
        frame_files, matted_dir, ".png", model=model, fallback=True,
        task_id=task_id, box=box, polygon=polygon,
    )
    matted_map = {p.stem: p for p in out}
    frames_out = []
    for f in frame_files:
        entry = {
            "name": f.name,
            "matted_url": None,
            "angle_deg": round(list(frame_files).index(f) / max(1, len(frame_files) - 1) * 360, 1),
            "track_ok": True,
            "mask_input_b64": None,
            "mask_coverage": None,   # fallback 路径无 area_ratio，2.0 G4 遇 None 降级处理
        }
        if f.stem in matted_map:
            entry["matted_url"] = f"/api/v1/media/frames/{task_id}/matted/{matted_map[f.stem].name}"
        frames_out.append(entry)
    return {"frames": frames_out, "track_failed_count": 0}


@router.post("/matting/propagate")
async def matting_propagate(
    task_id: str = Form(...),
    model: str = Form("sam2_hq"),
    # 首帧提示：first_prompt 为 JSON：{"type":"box","data":[x,y,w,h]} 或 {"type":"polygon","data":[[x,y],...]}
    first_prompt: str = Form(...),
    prompt_type: str = Form("box"),   # box / polygon
    # 首帧背景点（负样本）JSON 数组 [[x,y], ...]（归一化 0~1），可选
    neg_points: str | None = Form(None),
):
    """视频传播抠图（阶段 B 新增）：首帧提示 → propagate_in_video 光流跟踪全帧。

    - angle + time 模式都开放（见技术方案 1.6：propagate 靠帧间光流，与是否匀速无关）
    - frames>=2 即开放传播入口
    - 返回每帧 matted_url + track_ok（跟踪失败帧红标）+ mask_input_b64（供精修回传）
    """
    if "/" in task_id or ".." in task_id:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=404, detail="任务不存在或已过期")

    # 解析首帧提示
    try:
        fp = json.loads(first_prompt)
    except Exception:
        raise HTTPException(status_code=400, detail="first_prompt 格式错误（需 JSON）")
    if not isinstance(fp, dict) or "data" not in fp:
        raise HTTPException(status_code=400, detail="first_prompt 需含 data 字段")

    neg_pts = None
    if neg_points:
        try:
            _np = json.loads(neg_points)
            if isinstance(_np, list):
                neg_pts = [{"x": float(p[0]), "y": float(p[1])} for p in _np if isinstance(p, (list, tuple)) and len(p) >= 2]
        except Exception:
            neg_pts = None

    try:
        result = _auto_matting_video_prop(
            task_id, base, model=model,
            first_prompt=fp, prompt_type=prompt_type, neg_points=neg_pts,
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[传播] 失败：{e}")
        raise HTTPException(status_code=500, detail=f"传播失败：{e}")

    return {
        "task_id": task_id,
        "model": model,
        "prompt_type": prompt_type,
        "total": len(result["frames"]),
        "track_failed_count": result["track_failed_count"],
        "frames": result["frames"],
    }


@router.post("/matting/refine")
async def matting_refine(
    task_id: str = Form(...),
    frame_name: str = Form(...),
    # 上一轮选中的 256×256 低分辨率 mask（base64 PNG），回传做迭代精修
    mask_input: str = Form(...),
    model: str = Form("sam2_hq"),
):
    """单帧 mask_input 迭代精修（阶段 B 新增）。

    把上一轮选中的 mask_input_b64 回传，SAM2 在该 prompt 基础上重新预测，
    1~3 轮递进精修，返回 refined=true 的最终抠图与新的 mask_input_b64。
    """
    if "/" in task_id or ".." in task_id or "/" in frame_name or ".." in frame_name:
        raise HTTPException(status_code=400, detail="非法路径")
    base = FRAMES_ROOT / task_id
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=404, detail="任务不存在或已过期")

    src = base / frame_name
    if not src.exists():
        raise HTTPException(status_code=404, detail=f"帧文件不存在：{frame_name}")
    out_dir = base / "matted"
    out_dir.mkdir(parents=True, exist_ok=True)

    # 复用候选分支：用原图 + mask_input 回传精修（candidate=1 默认中）
    out = _sam2_interactive_candidates(
        src, out_dir, model=model, box=(0, 0, 0, 0),
        mask_input_b64=mask_input, candidate=1,
    )
    if not out:
        raise HTTPException(status_code=500, detail="精修失败")
    out_name = Path(out["matted_path"]).name
    return {
        "task_id": task_id,
        "frame_name": frame_name,
        "matted_url": f"/api/v1/media/frames/{task_id}/matted/{out_name}",
        "refined": True,
        "mask_input_b64": out["mask_input_b64"],
        "candidates": out["candidates"],
    }

