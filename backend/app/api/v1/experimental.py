"""
实验性AI 3D生成功能 - 后台管理专用
TODO: 需要实施完整的TripoSR和HuggingFace服务

============================================================================
🔴 路径层级记忆注释（2026-08-10 建立，每次代码审查必读）
============================================================================

【文件位置】backend/app/api/v1/experimental.py
【__file__】  = backend/app/api/v1/experimental.py

【project_root 计算规则】
  Path(__file__).resolve().parents[4] = web3D/ （项目根目录）
  └── parents[0] = backend/app/api/v1/
  ├── parents[1] = backend/app/api/
  ├── parents[2] = backend/app/
  ├── parents[3] = backend/
  └── parents[4] = web3D/          ← ★ 项目根目录（project_root）

【关键目录映射表】
| 变量名              | 路径                          | 用途                    |
|:---|:---|:---|
| project_root        | web3D/                        | 项目根                  |
| opensplat_dir       | project_root/models/opensplat | OpenSplat 主产物目录    |
| supersplat_dir      | project_root/models/supersplat| SuperSplat 模型目录     |
| converted_dir       | project_root/models/converted | SOG 流式渲染模型       |
| generation_dir      | project_root/backend/uploads/generation | AI 生成上传 |

⚠️ 高频踩坑（已犯过多次，必须规避）：
1. ❌ parents[3] = backend/ — 错误！会指向 backend/models/opensplat/（空/残留）
2. ✅ 必须用 parents[4] 才能到达 models/opensplat/（真实产物：82个PLY + 39个log + _work_*）
3. ❌ uid 双前缀：task_id=opensplat_751a5b05 → removeprefix('opensplat_') 得到 751a5b05
   否则 glob 会搜 _work_opensplat_opensplat_751a5b05* → 找不到！

【OpenSplat 资源目录结构】
models/opensplat/
├── {uid}.ply                          # 最终训练产出
├── {uid}_NNNN.ply                     # 精修中间检查点
├── final_{uid}_*.ply                  # 精修最终产出
├── {uid}.ply.meta.json                # 训练元数据（source_work_dir, train_iters）
├── _work_opensplat_{uid}*/            # COLMAP 工作目录（原图+中间产物）
│   └── nerf_project/
│       ├── database.db                # COLMAP 数据库（>1MB 视为有效）
│       ├── images/                    # 原图
│       └── sparse/                    # 稀疏重建结果
├── _logs/{uid}.log                    # 训练日志
├── _stop_{uid}.flag                   # 早停哨兵文件
└── *.log                              # 其他日志文件

【续训判断逻辑】
- PLY 续训 (Checkpoint-Resume): 存在 {uid}*.ply → 从最近检查点继续训练
- COLMAP 续训 (COLMAP-Resume): database.db > 1MB 且 images/matches > 0 → 跳过 COLMAP 阶段
- 无资源: 以上都不满足 → 不显示在续训选择器中
============================================================================
"""
from fastapi import APIRouter, UploadFile, File, BackgroundTasks, HTTPException, Form, Depends, Request
from fastapi.responses import JSONResponse, FileResponse
import uuid
import asyncio
from pathlib import Path
import logging
import base64
from typing import Optional, Dict
from dotenv import load_dotenv
import os
import time
import json
import sys
import shutil
import math
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.services.model_versions import model_versions
from app.core.task_store import get_task_store
from app.config import settings

# OpenSplat 日志唯一真源：backend/logs/opensplat/（2026-08-10 迁移自 models/opensplat/_logs/）
OPENSLAT_LOGS_DIR = Path(settings.OPENSLAT_LOGS_DIR)

logger = logging.getLogger(__name__)

# 加载.env文件（优先使用项目根目录的.env）
project_root = Path(__file__).parent.parent.parent.parent.parent
env_path = project_root / '.env'
if not env_path.exists():
    env_path = Path(__file__).parent.parent.parent / '.env'  # 备用：backend/.env

load_dotenv(env_path, override=True)
logger.info(f"[EXPERIMENTAL] Loaded .env from: {env_path}")
logger.info(f"[EXPERIMENTAL] HUNYUAN3D_MODE={os.getenv('HUNYUAN3D_MODE', 'NOT SET')}")

router = APIRouter(prefix="/experimental", tags=["experimental"])

# ====== 运行中训练进程注册表（用于暂停/取消 API） ======
#   generation.py 启动 opensplat 子进程时调用 register_process(task_id, proc)；
#   /experimental/task/{id}/cancel 调用 terminate_running(task_id)。
#   注意：进程句柄引用的是 Popen 对象，必须在 to_thread 内的线程里 terminate，
#   否则跨线程 kill 可能无效（Windows 限制）。
_RUNNING_PROCS: dict = {}  # type: dict[str, "subprocess.Popen"]
_RUNNING_LOCK = None  # 延迟创建（asyncio.Lock 需在事件循环里）


def _get_running_lock():
    """延迟创建 asyncio.Lock（模块级创建时无事件循环会报错）。"""
    global _RUNNING_LOCK
    if _RUNNING_LOCK is None:
        import asyncio as _aio
        try:
            _RUNNING_LOCK = _aio.Lock()
        except RuntimeError:
            # 尝试获取当前循环
            _RUNNING_LOCK = _aio.Lock()
    return _RUNNING_LOCK


def register_process(task_id: str, proc) -> None:
    """generation.py 启动训练子进程后调用此函数注册句柄。"""
    _RUNNING_PROCS[task_id] = proc
    logger.info(f"[EXPERIMENTAL] 注册训练进程 task_id={task_id} pid={getattr(proc, 'pid', None)}")


def unregister_process(task_id: str) -> None:
    """训练结束（无论正常/异常）时清理注册表。"""
    _RUNNING_PROCS.pop(task_id, None)


def terminate_running(task_id: str) -> bool:
    """终止指定任务的训练子进程（Windows 友好：先 terminate 再 kill）。"""
    proc = _RUNNING_PROCS.get(task_id)
    if not proc:
        return False
    try:
        if proc.poll() is None:
            # 进程还活着
            try:
                proc.terminate()
                logger.info(f"[EXPERIMENTAL] 已发送 terminate task_id={task_id}")
            except Exception as e:
                logger.warning(f"[EXPERIMENTAL] terminate 失败: {e}")
            # Windows 上 terminate 可能不立即生效，等 1 秒再 kill
            import threading as _t
            def _force_kill():
                try:
                    if proc.poll() is None:
                        proc.kill()
                        logger.warning(f"[EXPERIMENTAL] 已强制 kill task_id={task_id}")
                except Exception as e:
                    logger.warning(f"[EXPERIMENTAL] kill 失败: {e}")
            _t.Timer(1.0, _force_kill).start()
        return True
    except Exception as e:
        logger.error(f"[EXPERIMENTAL] terminate 异常 task_id={task_id}: {e}")
        return False

# ============================================================
# ★ v2.53 Docker 僵尸容器清理
#   问题：docker run --rm opensplat:cpu 在异常退出时容器不自动删除，
#   导致 6+ 个僵尸容器空转吃 CPU（每个 51-66%）。
#   解决：按 task_uid 关联并清理对应容器。
# ============================================================
import subprocess as _sp_cmd


def _cleanup_opensplat_docker_containers(task_uid: str) -> int:
    """清理与指定 task_uid 相关的 opensplat:cpu Docker 容器。

    匹配策略：
      1. 容器镜像为 opensplat:cpu
      2. 容器启动命令中包含该 task_uid（兼容带/不带 opensplat_ 前缀）
    返回清理的容器数量。
    """
    try:
        # 列出所有运行中的 opensplat:cpu 容器
        result = _sp_cmd.run(
            ['docker', 'ps', '--filter', 'ancestor=opensplat:cpu',
             '--format', '{{.ID}}\t{{.Names}}'],
            capture_output=True, text=True, timeout=10,
        )
        if result.returncode != 0 or not result.stdout.strip():
            return 0

        cleaned = 0
        # ★ v2.59 双格式匹配：同时用原始 uid 和去掉/加上前缀的变体匹配
        #   原因：旧版 train_pipeline 可能用纯 uid 作为 -o 参数，
        #         新版用带前缀 uid，清理时必须两者都试
        _uid_variants = {task_uid}
        if task_uid.startswith('opensplat_'):
            _uid_variants.add(task_uid[len('opensplat_'):])  # 去前缀
        else:
            _uid_variants.add(f'opensplat_{task_uid}')       # 加前缀

        for line in result.stdout.strip().splitlines():
            parts = line.split('\t', 1)
            if len(parts) < 2:
                continue
            cid, cname = parts[0].strip(), parts[1].strip()

            # 检查容器命令是否包含 task_uid（任一变体）
            inspect = _sp_cmd.run(
                ['docker', 'inspect', '--format', '{{.Args}}', cid],
                capture_output=True, text=True, timeout=5,
            )
            if inspect.returncode == 0:
                args_str = inspect.stdout
                if any(v in args_str for v in _uid_variants):
                    # 找到匹配容器 → 停止它（--rm 会自动删除）
                    stop = _sp_cmd.run(['docker', 'stop', cid], capture_output=True,
                                       text=True, timeout=15)
                    if stop.returncode == 0:
                        cleaned += 1
                        logger.info(f"[DOCKER-CLEAN] 已停止僵尸容器 {cname}({cid}) "
                                    f"关联任务={task_uid}")
                    else:
                        logger.warning(f"[DOCKER-CLEAN] 停止容器失败 {cname}: {stop.stderr.strip()}")
        return cleaned
    except Exception as e:
        logger.warning(f"[DOCKER-CLEAN] 清理容器异常 task_uid={task_uid}: {e}")
        return 0


def _is_training_alive_on_disk(task_uid: str) -> bool:
    """★ v2.60 兜底探测：判断训练是否仍在运行（用于后端重启后内存注册表清空的情形）。

    判定依据（任一为真即认为"在跑"）：
      1. 最新训练日志 (OPENSLAT_LOGS_DIR/{task_uid}*.log) 的 mtime 在 LIVE_WINDOW 秒内
         —— 训练子进程仍在持续写入日志（pipe 缓冲偶尔延迟，所以窗口放宽到 120s）。
      2. Docker 存在 opensplat:cpu 容器且其启动命令包含该 task_uid（兼容带/不带前缀变体）
         —— 子进程是 Docker 容器时，日志 mtime 可能因缓冲超时，但容器本身还在跑。

    返回 True = 训练大概率仍在跑（应允许写哨兵优雅终止）；False = 未发现存活迹象。
    """
    try:
        import time as _t
        # ---- 1) 日志活跃度 ----
        try:
            LIVE_WINDOW = 120  # 2 分钟内 mtime 视为在跑（比列表页 300s 更敏感）
            _log_dir = OPENSLAT_LOGS_DIR
            if _log_dir.exists():
                candidates = sorted(
                    list(_log_dir.glob(f"{task_uid}*.log")),
                    key=lambda f: f.stat().st_mtime if f.exists() else 0,
                    reverse=True,
                )
                if candidates:
                    age = _t.time() - candidates[0].stat().st_mtime
                    if age <= LIVE_WINDOW:
                        logger.info(f"[ALIVE-CHECK] 日志 mtime 活跃({age:.0f}s<"
                                    f"{LIVE_WINDOW}s) task_uid={task_uid} → 判定在跑")
                        return True
        except Exception as _le:
            logger.warning(f"[ALIVE-CHECK] 日志探测异常 task_uid={task_uid}: {_le}")

        # ---- 2) Docker 容器存活 ----
        try:
            _res = _sp_cmd.run(
                ['docker', 'ps', '--filter', 'ancestor=opensplat:cpu',
                 '--format', '{{.ID}}'],
                capture_output=True, text=True, timeout=5,
            )
            if _res.returncode == 0 and _res.stdout.strip():
                _variants = {task_uid}
                if task_uid.startswith('opensplat_'):
                    _variants.add(task_uid[len('opensplat_'):])
                else:
                    _variants.add(f'opensplat_{task_uid}')
                for _cid in _res.stdout.strip().splitlines():
                    _inspect = _sp_cmd.run(
                        ['docker', 'inspect', '--format', '{{.Args}}', _cid.strip()],
                        capture_output=True, text=True, timeout=5,
                    )
                    if _inspect.returncode == 0 and any(v in _inspect.stdout for v in _variants):
                        logger.info(f"[ALIVE-CHECK] Docker 容器 {_cid} 仍在运行 "
                                    f"task_uid={task_uid} → 判定在跑")
                        return True
        except Exception as _de:
            logger.warning(f"[ALIVE-CHECK] Docker 探测异常 task_uid={task_uid}: {_de}")

        logger.info(f"[ALIVE-CHECK] 日志与 Docker 均未发现存活迹象 task_uid={task_uid} → 判定已结束")
        return False
    except Exception as _e:
        logger.warning(f"[ALIVE-CHECK] 兜底探测异常 task_uid={task_uid}: {_e}")
        return False


def cleanup_docker_and_terminate(task_id: str) -> dict:
    """终止训练进程 + 清理关联的 Docker 容器（统一入口）。"""
    result = {'terminated': False, 'containers_cleaned': 0}
    # 1. 终止子进程
    result['terminated'] = terminate_running(task_id)
    # 2. 清理 Docker 容器（同时尝试 task_id 和 refine_{task_id} 两种 uid 格式）
    result['containers_cleaned'] = _cleanup_opensplat_docker_containers(task_id)
    if task_id.startswith('refine_'):
        source_uid = task_id[len('refine_'):]
        result['containers_cleaned'] += _cleanup_opensplat_docker_containers(source_uid)
    else:
        result['containers_cleaned'] += _cleanup_opensplat_docker_containers(f'refine_{task_id}')
    return result


@router.post("/image-to-stl/upload")
async def upload_image_to_stl(
    file: UploadFile = File(...),
    background_tasks: BackgroundTasks = None
):
    """
    ImageToSTL 图像浮雕转换（模块2：真实可用）
    
    技术原理：图片亮度 -> 高度图 -> 3D浮雕网格
    生成效果：真实的3D浮雕模型（从左侧打光可以看到原始图片）
    """
    task_id = f"imagetostl_{uuid.uuid4().hex[:8]}"
    
    # 保存上传文件
    upload_dir = Path('uploads/experimental')
    upload_dir.mkdir(parents=True, exist_ok=True)
    
    image_path = upload_dir / f"{task_id}_input.png"
    with open(image_path, 'wb') as f:
        f.write(await file.read())
    
    logger.info(f"[EXPERIMENTAL] Received image for ImageToSTL: {image_path}")
    
    # 初始化任务状态
    store = get_task_store()
    await store.set_task(task_id, {
        'status': 'processing',
        'progress': 0,
        'message': '正在启动生成...'
    })
    
    async def imagetostl_process():
        try:
            from app.services.generation.image_to_stl_service import ImageToSTLService
            store = get_task_store()
            
            await store.update_task(task_id, {
                'progress': 10,
                'message': '正在加载图片...'
            })
            
            # 创建服务实例
            service = ImageToSTLService(
                base_height=5.0,
                max_depth=2.0,
                resolution=256
            )
            
            await store.update_task(task_id, {
                'progress': 30,
                'message': '正在生成高度图...'
            })
            
            # 生成3D浮雕模型
            output_path = upload_dir / f"{task_id}_model.glb"
            result = await service.convert(
                image_path=str(image_path),
                output_path=str(output_path),
                output_format='glb'
            )
            
            await store.update_task(task_id, {
                'progress': 90,
                'message': '正在优化模型...'
            })
            
            if result['status'] == 'completed':
                await store.update_task(task_id, {
                    'progress': 100,
                    'status': 'completed',
                    'message': '生成完成！',
                    'glb_path': result['file_path'],
                    'generation_time': result['elapsed_time'],
                    'vertices': result['vertices'],
                    'faces': result['faces'],
                    'file_size': result['file_size']
                })
                logger.info(
                    f"[ImageToSTL] 生成成功: {result['file_path']}, "
                    f"vertices={result['vertices']}, faces={result['faces']}, "
                    f"time={result['elapsed_time']}"
                )
            else:
                await store.update_task(task_id, {
                    'status': 'failed',
                    'message': '生成失败'
                })
                logger.error(f"[ImageToSTL] 生成失败")
                
        except Exception as e:
            logger.error(f"[ImageToSTL] 处理异常: {e}", exc_info=True)
            store = get_task_store()
            await store.update_task(task_id, {
                'status': 'failed',
                'message': f"异常: {str(e)}"
            })
    
    if background_tasks:
        background_tasks.add_task(imagetostl_process)
    else:
        await imagetostl_process()
    
    return JSONResponse({
        'success': True,
        'task_id': task_id,
        'message': '任务已创建，正在生成中...'
    })

@router.post("/triposr/cpu/upload")
async def upload_triposr_cpu(
    file: UploadFile = File(...),
    background_tasks: BackgroundTasks = None
):
    """
    TripoSR CPU版本生成（需要登录）
    
    支持两种模式：
    1. CPU模式 - 使用本地CPU运行TripoSR模型（当前）
    2. Mock模式 - 用于UI测试
    """
    import os
    mode = os.getenv('GENERATION_MODE', 'mock')
    logger.info(f"[EXPERIMENTAL] TripoSR CPU mode: {mode} (from .env)")
    
    task_id = f"triposr_cpu_{uuid.uuid4().hex[:8]}"
    
    # 保存上传文件
    upload_dir = Path('uploads/experimental')
    upload_dir.mkdir(parents=True, exist_ok=True)
    
    image_path = upload_dir / f"{task_id}_input.png"
    with open(image_path, 'wb') as f:
        f.write(await file.read())
    
    logger.info(f"[EXPERIMENTAL] Received image for TripoSR CPU: {image_path}, mode={mode}")
    
    # 初始化任务状态
    store = get_task_store()
    await store.set_task(task_id, {
        'status': 'processing',
        'progress': 0,
        'message': '正在启动生成...'
    })
    
    if mode == 'cpu':
        # CPU模式：使用真实TripoSR模型
        async def cpu_process():
            try:
                from app.services.generation.triposr_cpu_service import get_triposr_cpu
                store = get_task_store()
                
                await store.update_task(task_id, {
                    'progress': 10,
                    'message': '正在加载模型...'
                })
                
                # 获取CPU引擎
                engine = get_triposr_cpu()
                
                await store.update_task(task_id, {
                    'progress': 30,
                    'message': '正在预处理图片...'
                })
                
                # 生成3D模型
                output_path = upload_dir / f"{task_id}_model.glb"
                result = await engine.generate(
                    image_path=str(image_path),
                    output_path=str(output_path)
                )
                
                await store.update_task(task_id, {
                    'progress': 90,
                    'message': '正在优化模型...'
                })
                
                if result['success']:
                    await store.update_task(task_id, {
                        'progress': 100,
                        'status': 'completed',
                        'message': '生成完成！',
                        'glb_path': result['output_path'],
                        'generation_time': result['generation_time']
                    })
                    logger.info(f"[CPU] TripoSR生成成功: {result['output_path']}, 耗时: {result['generation_time']:.2f}秒")
                else:
                    await store.update_task(task_id, {
                        'status': 'failed',
                        'message': f"生成失败: {result.get('error', '未知错误')}"
                    })
                    logger.error(f"[CPU] TripoSR生成失败: {result.get('error')}")
                    
            except Exception as e:
                logger.error(f"[CPU] TripoSR处理异常: {e}")
                store = get_task_store()
                await store.update_task(task_id, {
                    'status': 'failed',
                    'message': f"异常: {str(e)}"
                })
        
        if background_tasks:
            background_tasks.add_task(cpu_process)
        else:
            await cpu_process()
    else:
        # Mock模式：模拟进度（保持原有逻辑）
        async def mock_process():
            import time
            store = get_task_store()
            await asyncio.sleep(1)
            await store.update_task(task_id, {
                'progress': 20,
                'message': '正在预处理图片...'
            })
            
            await asyncio.sleep(1)
            await store.update_task(task_id, {
                'progress': 40,
                'message': '正在进行3D重建...'
            })
            
            await asyncio.sleep(1)
            await store.update_task(task_id, {
                'progress': 70,
                'message': '正在生成网格...'
            })
            
            await asyncio.sleep(1)
            await store.update_task(task_id, {
                'progress': 90,
                'message': '正在优化模型...'
            })
            
            await asyncio.sleep(1)
            await store.update_task(task_id, {
                'progress': 100,
                'status': 'completed',
                'message': '生成完成！'
            })
            
            # 复制示例GLB文件
            possible_paths = [
                Path(__file__).parent.parent.parent.parent.parent / 'src' / 'hunyuan3d' / 'assets' / '1.glb',
                Path('backend/assets/example.glb'),
                Path('assets/example.glb'),
                Path(__file__).parent.parent.parent.parent / 'assets' / 'example.glb',
                Path('backend/uploads/generation/mock_1776604333/white_mesh.glb'),
            ]
            
            example_glb = None
            for path in possible_paths:
                if path.exists():
                    example_glb = path
                    logger.info(f"[EXPERIMENTAL] Found example GLB at: {path} (size: {path.stat().st_size} bytes)")
                    break
            
            if example_glb:
                output_glb = upload_dir / f"{task_id}_model.glb"
                import shutil
                shutil.copy2(example_glb, output_glb)
                await store.update_task(task_id, {'glb_path': str(output_glb)})
                logger.info(f"[EXPERIMENTAL] Copied example GLB to: {output_glb}")
            else:
                logger.warning("[EXPERIMENTAL] No example GLB found, creating valid minimal GLB")
                import struct
                import json
                output_glb = upload_dir / f"{task_id}_model.glb"
                        
                # 创建有效的最小GLB（包含一个简单的立方体几何）
                vertices = [
                    -0.5, -0.5, -0.5,   0.5, -0.5, -0.5,   0.5,  0.5, -0.5,  -0.5,  0.5, -0.5,
                    -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,   0.5,  0.5,  0.5,  -0.5,  0.5,  0.5,
                ]
                normals = [0.0, 0.0, 1.0] * 8
                indices = [
                    0, 1, 2,  0, 2, 3,  4, 6, 5,  4, 7, 6,
                    3, 2, 6,  3, 6, 7,  0, 5, 1,  0, 4, 5,
                    1, 5, 6,  1, 6, 2,  0, 3, 7,  0, 7, 4,
                ]
                        
                indices_bytes = struct.pack('<' + 'I' * len(indices), *indices)
                vertices_bytes = struct.pack('<' + 'f' * len(vertices), *vertices)
                normals_bytes = struct.pack('<' + 'f' * len(normals), *normals)
                        
                bin_padding = (4 - (len(indices_bytes) + len(vertices_bytes) + len(normals_bytes)) % 4) % 4
                        
                gltf_json = {
                    "asset": {"version": "2.0"},
                    "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
                    "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "mode": 4}]}],
                    "accessors": [
                        {"bufferView": 0, "componentType": 5126, "count": 8, "type": "VEC3", "max": [0.5, 0.5, 0.5], "min": [-0.5, -0.5, -0.5]},
                        {"bufferView": 1, "componentType": 5126, "count": 8, "type": "VEC3"},
                        {"bufferView": 2, "componentType": 5123, "count": 36, "type": "SCALAR"}
                    ],
                    "bufferViews": [
                        {"buffer": 0, "byteOffset": 0, "byteLength": len(vertices_bytes)},
                        {"buffer": 0, "byteOffset": len(vertices_bytes), "byteLength": len(normals_bytes)},
                        {"buffer": 0, "byteOffset": len(vertices_bytes) + len(normals_bytes), "byteLength": len(indices_bytes)},
                    ],
                    "buffers": [{"byteLength": len(vertices_bytes) + len(normals_bytes) + len(indices_bytes) + bin_padding}]
                }
                        
                json_bytes = json.dumps(gltf_json, separators=(',', ':')).encode('utf-8')
                json_padding = (4 - len(json_bytes) % 4) % 4
                json_bytes_padded = json_bytes + b' ' * json_padding
                bin_data = vertices_bytes + normals_bytes + indices_bytes + b'\x00' * bin_padding
                total_length = 12 + (8 + len(json_bytes_padded)) + (8 + len(bin_data))
                        
                minimal_glb = bytearray()
                minimal_glb.extend(b'glTF')
                minimal_glb.extend(struct.pack('<I', 2))
                minimal_glb.extend(struct.pack('<I', total_length))
                minimal_glb.extend(struct.pack('<I', len(json_bytes_padded)))
                minimal_glb.extend(b'JSON')
                minimal_glb.extend(json_bytes_padded)
                minimal_glb.extend(struct.pack('<I', len(bin_data)))
                minimal_glb.extend(b'BIN\x00')
                minimal_glb.extend(bin_data)
                        
                output_glb.write_bytes(bytes(minimal_glb))
                await store.update_task(task_id, {'glb_path': str(output_glb)})
                logger.info(f"[EXPERIMENTAL] Created valid minimal GLB at: {output_glb} ({len(minimal_glb)} bytes)")
        
        if background_tasks:
            background_tasks.add_task(mock_process)
        else:
            await mock_process()
    
    return {
        'task_id': task_id,
        'status': 'processing',
        'message': '生成任务已提交，请在后台查看进度'
    }


@router.post("/huggingface/upload")
async def upload_huggingface(
    file: UploadFile = File(...),
    version: str = Form(default="hy-3d-3.0", alias="model_version"),
    # ---- 多视角图片支持（仅专业版3.1） ----
    multi_view_left: Optional[UploadFile] = File(None, alias="multi_view_images[left]"),
    multi_view_right: Optional[UploadFile] = File(None, alias="multi_view_images[right]"),
    multi_view_back: Optional[UploadFile] = File(None, alias="multi_view_images[back]"),
    multi_view_top: Optional[UploadFile] = File(None, alias="multi_view_images[top]"),
    multi_view_bottom: Optional[UploadFile] = File(None, alias="multi_view_images[bottom]"),
    multi_view_left_front: Optional[UploadFile] = File(None, alias="multi_view_images[left_front]"),
    multi_view_right_front: Optional[UploadFile] = File(None, alias="multi_view_images[right_front]"),
    enable_pbr: Optional[bool] = Form(None),
    background_tasks: BackgroundTasks = None,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user)
):
    """
    HuggingFace API生成 - 对接腾讯混元3D云端API（需要登录）
    
    技术文档：https://cloud.tencent.com.cn/document/product/1823/130082
    支持模型：
    - hy-3d-3.0: 标准版（默认）
    - hy-3d-3.1: 专业版  
    - HY-3D-Express: 极速版（即将开放）
    
    特点：云端GPU推理，无需本地GPU，按量付费
    
    多视角图片支持（hy-3d-3.1专业版）：
    - front（主图）：通过 file 参数上传
    - left/right/back/top/bottom/left_front/right_front（多视角）：通过 multi_view_images[view_key] 参数上传
    - 需设置 enable_pbr=true 开启PBR材质
    - top/bottom/left_front/right_front 仅专业版3.1支持
    """
    import os
    from app.services.generation.hunyuan3d_cloud_service import get_hunyuan3d_cloud
    from app.services.quota_service import QuotaService
    
    task_id = f"hunyuan_cloud_{uuid.uuid4().hex[:8]}"
    
    # 收集多视角图片（支持8个视角）
    multi_view_files = {}
    if multi_view_left:
        multi_view_files['left'] = multi_view_left
    if multi_view_right:
        multi_view_files['right'] = multi_view_right
    if multi_view_back:
        multi_view_files['back'] = multi_view_back
    if multi_view_top:
        multi_view_files['top'] = multi_view_top
    if multi_view_bottom:
        multi_view_files['bottom'] = multi_view_bottom
    if multi_view_left_front:
        multi_view_files['left_front'] = multi_view_left_front
    if multi_view_right_front:
        multi_view_files['right_front'] = multi_view_right_front
    
    if multi_view_files:
        logger.info(f"[EXPERIMENTAL] 检测到多视角图片: {list(multi_view_files.keys())}")
    
    # 从配置驱动模块读取版本模式（支持逐版本覆盖）
    generation_mode = model_versions.get_mode(version)
    logger.info(f"[EXPERIMENTAL] Hunyuan3D mode: {generation_mode} (version={version})")
    
    # Mock模式：直接返回示例模型，不调用腾讯API
    if generation_mode == 'mock':
        return await _handle_mock_generation(task_id, file, version, current_user, db)
    
    # Cloud模式：调用腾讯混元3D API
    return await _handle_cloud_generation(
        task_id, file, version, current_user, db, background_tasks,
        multi_view_files=multi_view_files,
        enable_pbr=enable_pbr
    )


@router.get("/task/{task_id}")
async def get_task_status(task_id: str):
    """查询任务状态。

    v1.4.1 增强：内存中找不到任务时（后端重启导致），自动检查磁盘是否有 OpenSplat 检查点。
    - 有检查点 → 返回 status='resumable' + checkpoint 信息（前端可展示续训按钮）
    - 无检查点 → 返回 404（真正的任务不存在）

    v1.5 增强：processing 状态的任务实时 tail 日志解析 PROGRESS 行，
    返回最新的 step_info 和 progress（解决续训/初训进度条不更新问题）。

    v2.57 修复：store key 双格式兼容。初训用 opensplat_{uid}，resume 某版本用纯 uid，
    前端无法预知该用哪种格式。本端点在主 key 未命中时自动尝试 alternate key（去/加前缀），
    彻底消除「Docker 在跑、日志在写、但前端轮询 404 → 显示失败」的断链问题。
    """
    store = get_task_store()

    # ★ v2.57 双格式尝试：先查原始 task_id，再查 alternate（去/加 opensplat_ 前缀）
    _alt_id = None
    if task_id.startswith('opensplat_'):
        _alt_id = task_id[len('opensplat_'):]  # opensplat_xxx → xxx
    elif not task_id.startswith('opensplat_'):
        _alt_id = f'opensplat_{task_id}'       # xxx → opensplat_xxx

    task_data = await store.get_task(task_id)
    if task_data is None and _alt_id:
        task_data = await store.get_task(_alt_id)
        if task_data is not None:
            logger.info(f"[EXPERIMENTAL] Task {task_id} 未命中，alternate {_alt_id} 命中")
            task_id = _alt_id  # 后续 tail 日志等用实际命中的 key

    logger.info(f"[EXPERIMENTAL] Query task: {task_id}, exists={task_data is not None}")
    # ★ v2.58 规范统一：新任务统一用带 opensplat_ 前缀的 uid（store/日志/checkpoint/Docker 一致）。
    #   但历史任务（旧代码生成的）可能用纯 uid 磁盘文件，需兼容。
    #   策略：_disk_uid 优先用传入原样（前端用后端返回的 task_id，新代码带前缀、旧任务若内存有则原样），
    #   _tail / _find_resume_checkpoint 的 glob 对两种格式都兼容（opensplat_xxx*.log 和 xxx*.log）。
    #   同时构造 _alt_disk_uid 用于兜底：若原样查不到日志/checkpoint，再试另一种格式。
    _disk_uid = task_id
    _alt_disk_uid = f'opensplat_{task_id}' if not task_id.startswith('opensplat_') else task_id[len('opensplat_'):]

    if task_data is not None:
        # ★ v1.5：processing 状态时，实时 tail 日志获取最新进度
        if task_data.get('status') == 'processing' and task_data.get('engine') == 'opensplat':
            _enriched = _tail_opensplat_progress(_disk_uid, task_data)
            if _enriched is not None:
                # ★ 单一真源：DB 若已有终态（completed/failed），以 DB 为准，不用 tail 覆盖
                try:
                    from app.services.opensplat_db import get_task as db_get_task
                    _db_row = await db_get_task(_disk_uid)
                    if _db_row and _db_row.get('status') in ('completed', 'failed', 'cancelled'):
                        return _db_row
                except Exception:
                    pass
                return _enriched
        # ★ 单一真源：内存有任务，但 DB 有终态时优先 DB（防止快照残留 processing）
        try:
            from app.services.opensplat_db import get_task as db_get_task
            _db_row = await db_get_task(_disk_uid)
            if _db_row and _db_row.get('status') in ('completed', 'failed', 'cancelled'):
                return _db_row
        except Exception:
            pass
        return task_data

    # ★ 单一真源：内存无任务 → 先查 DB（opensplat_tasks 表），
    #   避免重启/断网后只靠 .runtime.json 快照（可能被 cleanup 删除/停留陈旧状态）
    try:
        from app.services.opensplat_db import get_task as db_get_task
        _db_row = await db_get_task(_disk_uid)
        if _db_row is not None:
            logger.info(f"[EXPERIMENTAL] Task {task_id} 从 DB 恢复: status={_db_row.get('status')} progress={_db_row.get('progress')}")
            # DB 是终态（completed/failed/cancelled）→ 直接返回，不再 tail 日志
            if _db_row.get('status') in ('completed', 'failed', 'cancelled'):
                return _db_row
            # DB 是 processing → 仍 tail 日志拿最新实时进度（DB 每秒 upsert，但 tail 可更及时）
            _enriched = _tail_opensplat_progress(_disk_uid, _db_row)
            return _enriched if _enriched else _db_row
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] DB 恢复失败 {task_id}: {e}")

    # ★ 内存无任务 → 可能是后端重启丢失，但训练进程（独立子进程）可能仍在跑
    # ★ v2.58 双格式磁盘恢复：依次尝试 [_disk_uid, _alt_disk_uid]（带前缀 / 纯 uid 各试一次）
    if task_id.startswith('opensplat_') or True:  # ★ v2.57: 两种格式都走恢复逻辑（store 可能因重启丢失）
        _tried_ids = [_disk_uid, _alt_disk_uid] if _alt_disk_uid != _disk_uid else [_disk_uid]
        for _lookup_id in _tried_ids:
            # ★ v1.8 优先级1：尝试从运行时快照 .runtime.json 恢复（含 progress/step_info/phase）
            try:
                from backend.app.core.task_store import load_runtime_snapshot
                rt = load_runtime_snapshot(_lookup_id)
                if rt is not None:
                    logger.info(f"[EXPERIMENTAL] Task {task_id} 从运行时快照恢复: status={rt.get('status')} progress={rt.get('progress')}")
                    # 若快照状态为 processing，继续 tail 日志获取最新实时进度
                    if rt.get('status') == 'processing':
                        _enriched = _tail_opensplat_progress(_lookup_id, rt)
                        return _enriched if _enriched else rt
                    return rt
            except Exception as e:
                logger.warning(f"[EXPERIMENTAL] 运行时快照读取失败 {_lookup_id}: {e}")

            # ★ v1.6：优先级2 — 即使内存无任务，也先尝试实时 tail 日志。
            _tail_task = {
                'status': 'processing',
                'engine': 'opensplat',
                'task_type': 'train',
            }
            _live = _tail_opensplat_progress(_lookup_id, _tail_task)
            if _live is not None:
                return _live
            ckpt_path, ckpt_step = _find_resume_checkpoint(_lookup_id)
            if ckpt_path:
                logger.info(f"[EXPERIMENTAL] Task {task_id} not in memory but checkpoint found: {ckpt_path} (step={ckpt_step})")
                # 从 meta.json 读取原始训练参数
                repo_root = project_root
                meta_path = repo_root / 'models' / 'opensplat' / f'{_lookup_id}.meta.json'
                meta = {}
                if meta_path.exists():
                    try:
                        meta = json.loads(meta_path.read_text('utf-8'))
                    except Exception:
                        pass
                total_iters = meta.get('total_iters', 7000)
                approx_pct = min(99, int((ckpt_step or 0) / max(1, total_iters) * 100)) if ckpt_step else 0
                return {
                    'status': 'resumable',
                    'progress': approx_pct,
                    'message': f'训练中断（后端可能重启），已训练至 step={ckpt_step}/{total_iters}，可断点续训',
                    'task_type': meta.get('task_type', 'train'),
                    'engine': 'opensplat',
                    'device': meta.get('device', 'cpu'),
                    'checkpoint_path': ckpt_path,
                    'checkpoint_step': ckpt_step,
                    'total_iters': total_iters,
                    'step_info': f'{ckpt_step}/{total_iters}',
                }
        # ★ 两种格式都未找到 checkpoint → 继续走 Docker 兜底检测（下方）

    # ★ v2.53 兜底3：Docker 容器存活检测（后端重启 + pipe 缓冲导致日志不更新时）
    #   task_store 无、runtime.json 无、日志 tail 也失败 → 最后检查 Docker
    try:
        _docker_check = _sp_cmd.run(
            ['docker', 'ps', '--filter', 'ancestor=opensplat:cpu',
             '--format', '{{.ID}}\t{{.CreatedAt}}'],
            capture_output=True, text=True, timeout=5,
        )
        if _docker_check.returncode == 0 and _docker_check.stdout.strip():
            for _line in _docker_check.stdout.strip().splitlines():
                _parts = _line.split('\t', 1)
                if len(_parts) < 2:
                    continue
                _cid, _created = _parts[0].strip(), _parts[1].strip()
                _inspect = _sp_cmd.run(
                    ['docker', 'inspect', '--format', '{{.Args}}', _cid],
                    capture_output=True, text=True, timeout=5,
                )
                if (_inspect.returncode == 0 and (task_id in _inspect.stdout
                        or _disk_uid in _inspect.stdout or _alt_disk_uid in _inspect.stdout)):
                    # 找到运行中的容器 → 从 docker logs 提取最新进度
                    _progress_data = {'status': 'processing', 'engine': 'opensplat',
                                      'task_type': 'refine' if task_id.startswith('refine_') else 'train',
                                      '_source': 'docker_fallback'}
                    # 尝试从 docker logs 获取最新 step
                    try:
                        _logs_result = _sp_cmd.run(
                            ['docker', 'logs', '--tail', '5', _cid],
                            capture_output=True, text=True, timeout=10,
                        )
                        if _logs_result.returncode == 0:
                            for _logline in reversed(_logs_result.stdout.strip().splitlines()):
                                _sm = _re.search(r'step[=\s]+(\d+)\s*/\s*(\d+)', _logline, _re.IGNORECASE)
                                if _sm:
                                    _cur_s, _tot_s = int(_sm.group(1)), int(_sm.group(2))
                                    _progress_data['step_info'] = f'{_cur_s}/{_tot_s}'
                                    _progress_data['progress'] = min(99, int(_cur_s / max(1, _tot_s) * 100))
                                    _progress_data['total_iters'] = _tot_s
                                    break
                    except Exception:
                        pass
                    logger.info(f"[EXPERIMENTAL] Task {task_id} 从 Docker 容器 {_cid} 恢复: "
                                f"status=processing step={_progress_data.get('step_info','?')}")
                    return _progress_data
    except Exception:
        pass

    # 真正找不到
    logger.warning(f"[EXPERIMENTAL] Task not found (no checkpoint/docker either): {task_id}")
    raise HTTPException(status_code=404, detail='Task not found')


# ==================== v1.4：后端重启后「断点续训」 ====================
# 场景：OpenSplat 是本地训练进程，状态存内存 task_store。后端进程重启后内存任务丢失，
# 前端轮询 /task/{id} 返回 404 → 判定任务失效。但训练产物（检查点 PLY）持久化在磁盘
# （models/opensplat/opensplat_<uid>_<step>.ply + _work_<uid>/nerf_project 监督信号），
# 因此可从最近检查点以 openSplat --resume 模式续训，无需重新上传图片。
#
# 本接口复用原 task_id，在内存重建任务并后台启动 resume 训练，前端 startPolling(taskId)
# 即可继续跟踪进度（与初训轮询逻辑完全一致）。
import re as _re_mod
_CHECKPOINT_RE = _re_mod.compile(r'^(opensplat_[0-9a-f]{8})_(\d+)\.ply$')


def _tail_opensplat_progress(uid: str, task_data: dict) -> dict | None:
    """实时 tail OpenSplat 日志，解析最新 PROGRESS 行，更新 step_info 和 progress。

    返回 enriched task_data（副本），若无法解析则返回 None（调用方用原数据）。
    日志格式：[2026-xx-xx xx:xx:xx]PROGRESS=15  step=4700/30000
    """
    try:
        # ★ project_root 就是项目根（web3D/），无需再 .parent
        repo_root = project_root
        # ★ 日志统一存储在 backend/logs/opensplat/（settings.OPENSLAT_LOGS_DIR）
        log_dirs = [
            OPENSLAT_LOGS_DIR,
        ]
        log_path = None
        for ld in log_dirs:
            if ld.exists():
                candidates = sorted(
                    list(ld.glob(f"train_{uid}*.log")) + list(ld.glob(f"{uid}*.log")),
                    key=lambda f: f.stat().st_mtime if f.exists() else 0,
                    reverse=True,
                )
                if candidates:
                    log_path = candidates[0]
                    break
        if not log_path:
            return None

        # ★ v2.9 用户反馈：docker 镜像关闭后日志仍显示"训练中"
        #   根因：之前只 tail 日志找最新 step，没检查 mtime。日志可能是历史残留（子进程死了但磁盘还在）。
        #   修复：mtime 超过 LIVE_WINDOW 时，认为子进程已结束，标记为 failed 而不是 processing。
        import time as _time
        import subprocess as _sp
        # ★ v2.56 修复：LIVE_WINDOW 按阶段动态调整。
        #   COLMAP SfM 阶段（feature_extractor/matcher/mapper）是独立子进程，
        #   大图集可能 >5 分钟无新日志（CPU 训练尤其明显），固定 300s 会误判 failed。
        #   - COLMAP 阶段：1800s（30分钟）
        #   - OpenSplat 训练阶段：600s（10分钟无新 step 才判停止）
        _LIVE_WINDOW = 300  # 默认 5 分钟（兜底）
        try:
            _head = _sp.run(['tail', '-n', '50', str(log_path)], capture_output=True, text=True, timeout=3)
            _phase_hint = ''
            for _hl in reversed(_head.stdout.strip().split('\n')):
                _cm = _re_mod.search(r'colmap=(\S+)', _hl)
                if _cm:
                    _phase_hint = _cm.group(1)
                    break
            if _phase_hint:
                _LIVE_WINDOW = 1800  # COLMAP 阶段给足 30 分钟
            else:
                _LIVE_WINDOW = 600  # OpenSplat 训练阶段 10 分钟
        except Exception:
            pass
        _log_mtime = log_path.stat().st_mtime
        _age = _time.time() - _log_mtime
        if _age > _LIVE_WINDOW:
            # 日志已陈旧，子进程早就结束了（docker 镜像被关、OOM 等）。
            # tail 一次拿到最后进度信息，再标 failed（避免误显示"训练中"）
            try:
                _res2 = _sp.run(['tail', '-n', '20', str(log_path)], capture_output=True, text=True, timeout=3)
                _last_step, _last_total = 0, 0
                for _line in reversed(_res2.stdout.strip().split('\n')):
                    _mm = _re_mod.search(r'step=(\d+)/(\d+)', _line)
                    if _mm:
                        _last_step = int(_mm.group(1))
                        _last_total = int(_mm.group(2))
                        break
            except Exception:
                _last_step, _last_total = 0, 0
            enriched = {**task_data}
            enriched['status'] = 'failed'
            enriched['message'] = f'训练子进程已停止（日志最后写入于 {int(_age)} 秒前，无新输出）。可能原因：docker 镜像关闭 / 进程 OOM / 系统重启。'
            enriched['step_info'] = f'{_last_step}/{_last_total}' if _last_total > 0 else ''
            enriched['finished_at'] = _time.strftime('%Y-%m-%d %H:%M:%S', _time.localtime(_log_mtime))
            return enriched
        # tail 最后 50 行找 PROGRESS
        result = _sp.run(['tail', '-n', '50', str(log_path)], capture_output=True, text=True, timeout=3)
        if result.returncode != 0 or not result.stdout.strip():
            return None

        latest_step = 0
        total_iters = 0
        latest_progress = -1
        phase = 'opensplat:train'  # 默认训练阶段（检测到 step= 时即为此阶段）
        for line in reversed(result.stdout.strip().split('\n')):
            if latest_step <= 0 or total_iters <= 0:
                m = _re_mod.search(r'step=(\d+)/(\d+)', line)
                if m:
                    latest_step = int(m.group(1))
                    total_iters = int(m.group(2))
            # ★ 解析 PROGRESS=12 colmap=exhaustive_matcher（COLMAP SfM 阶段，无 step=）
            if latest_progress < 0:
                pm = _re_mod.search(r'PROGRESS=(\d+)', line)
                if pm:
                    latest_progress = int(pm.group(1))
                    cm = _re_mod.search(r'colmap=(\S+)', line)
                    if cm:
                        phase = f'colmap:{cm.group(1)}'
                    else:
                        phase = 'colmap'

        if latest_step <= 0 or total_iters <= 0:
            # ★ COLMAP SfM 阶段：有 PROGRESS 但无 step=，返回 processing + 阶段信息（不返回 None）
            if latest_progress >= 0:
                enriched = {**task_data}
                enriched['status'] = 'processing'
                enriched['phase'] = phase
                enriched['progress'] = latest_progress
                enriched['step_info'] = ''
                enriched['message'] = f'COLMAP 重建中（{phase}）…'
                return enriched
            return None

        # 计算百分比进度 (0~100)
        # ★ 单一真源口径：统一 floor（与前端抽屉/列表一致），避免 round 造成 1% 漂移
        pct = min(100, int(latest_step / total_iters * 100))

        # ★ 统计磁盘上该任务已落盘的周期检查点数量（<uid>_<step>.ply），
        #   供前端阶段进度条显示「各阶段已存 N 个可恢复资源」，用户据此判断是否回退、避免重训损失。
        try:
            _opensplat_dir = repo_root / 'models' / 'opensplat'
            # ★ v2.60 修复：统一用 opensplat_ 前缀 glob（磁盘文件名固定带前缀）
            #   旧版纯 uid 分支用 `{uid}_*.ply` 查不到 `opensplat_{uid}_*.ply` → ckpt_count=0
            if uid.startswith('opensplat_'):
                _ckpt_files = [f for f in _opensplat_dir.glob('*') if _CHECKPOINT_RE.match(f.name) and _CHECKPOINT_RE.match(f.name).group(1) == uid]
            else:
                # 纯 uid → 补上前缀再查（与 store key / API 返回值统一）
                _ckpt_files = [f for f in _opensplat_dir.glob(f'opensplat_{uid}_*.ply') if f.is_file()]
            _ckpt_count = len(_ckpt_files)
        except Exception:
            _ckpt_count = 0

        # 返回 enriched 副本（不修改原内存数据）
        enriched = {**task_data}
        enriched['step_info'] = f'{latest_step}/{total_iters}'
        enriched['progress'] = pct
        enriched['total_iters'] = total_iters
        enriched['current_step'] = latest_step
        enriched['ckpt_count'] = _ckpt_count
        # ★ v2.58 修复：优先使用本函数从日志解析出的 phase（L964/L978），
        #   不再用原始 task_data 的空 phase 覆盖它（原 bug：task_data.phase=""
        #   导致 COLMAP 阶段被误判为 opensplat:train，进度条卡住不动）。
        #   仅当本地变量 phase 仍为默认值 'train' 且原始数据有更精确的 mode 信息时才覆盖。
        if phase == 'train' and task_data.get('mode') == 'resume':
            phase = 'opensplat:resume'
        enriched['phase'] = phase
        enriched['mode'] = task_data.get('mode', 'train')
        return enriched
    except Exception as e:
        logger.debug(f"[Progress] tail 日志解析失败 {uid}: {e}")
        return None


def _find_resume_checkpoint(uid: str):
    """在 models/opensplat/ 下找该 uid 的最新检查点 PLY（文件名 opensplat_<uid>_<step>.ply）。"""
    # ★ project_root 就是项目根（web3D/），无需再 .parent
    repo_root = project_root
    opensplat_dir = repo_root / 'models' / 'opensplat'
    if not opensplat_dir.exists():
        return None, None
    cands = []
    for f in opensplat_dir.glob("*.ply"):
        m = _CHECKPOINT_RE.match(f.name)
        # ★ v2.58 规范统一：uid 现在统一为带 opensplat_ 前缀（如 opensplat_1ca090cd）。
        #   m.group(1) 也是带前缀格式（正则 ^(opensplat_[0-9a-f]{8})_...），
        #   直接比对 m.group(1) == uid 即可，避免双重前缀 bug。
        if m and m.group(1) == uid:
            try:
                step = int(m.group(2))
            except Exception:
                step = -1
            cands.append((step, str(f)))
    if not cands:
        return None, None
    cands.sort(key=lambda x: x[0], reverse=True)
    return cands[0][1], cands[0][0]


@router.post("/task/{task_id}/resume")
async def resume_experimental_task(task_id: str):
    """
    后端重启后，从磁盘检查点断点续训 OpenSplat 训练。

    行为：
      - 若内存中仍有该任务（非重启丢失）→ 直接返回现状（already_running）
      - 若磁盘无检查点 → 返回 status=no_checkpoint（前端提示重新提交）
      - 否则：复用原 task_id，在内存重建 processing 任务，后台启动 openSplat --resume 续训
    返回 200；异常 500。
    """
    logger.info(f"[Resume] === 开始处理续训请求: task_id={task_id} ===")
    store = get_task_store()
    # 1) 内存已有 → 检查是否可续训（仅 processing 状态拒绝续训）
    try:
        existing = await store.get_task(task_id)
    except Exception:
        existing = None
    if existing:
        existing_status = existing.get("status")
        if existing_status == "processing":
            return {
                "status": existing_status,
                "task_id": task_id,  # ★ processing 状态时返回原始 key（与 store 一致）
                "already_running": True,
                "message": "任务仍在运行中，无需续接",
            }
        # ★ v2.19 failed/cancelled/lost 状态允许续训：继续往下走找检查点
        logger.info(f"[Resume] 任务 {task_id} 当前状态={existing_status}，允许重新续训")

    # 2) 仅支持 opensplat 初训任务的续接（uid 形如 opensplat_xxxxxxxx 或 xxxxxxxx）
    # ★ v2.27 修复：task_id 可能是完整 uid（如 'opensplat_751a5b05'）或纯 uid（如 '751a5b05'）
    #   去掉 'opensplat_' 前缀确保 glob 模式不会重复前缀
    # ★ v2.63 防御：续训基于源训练 work_dir，精修产物(refine_xxx)无可续训 COLMAP，先去 refine_ 前缀
    _raw = task_id.removeprefix('refine_') if task_id.startswith('refine_') else task_id
    uid = _raw.removeprefix('opensplat_') if _raw.startswith('opensplat_') else _raw
    # ★ v2.59 修复（致命）：store_uid 必须在所有使用点之前定义！
    #   之前 v2.58 把所有引用改为 store_uid 但定义放在 :1187（函数尾部），
    #   导致 NameError 被 uvicorn 静默吞掉，API 返回纯 uid 而非带前缀 uid。
    store_uid = f'opensplat_{uid}'
    print(f"[Resume] task_id={task_id}, extracted_uid={uid}, store_uid={store_uid}", flush=True)
    # 校验：uid 必须是 8 位十六进制字符串
    import re as _re_uid
    if not _re_uid.match(r'^[0-9a-f]{8}$', uid):
        raise HTTPException(status_code=400, detail=f"无效的 OpenSplat 任务 ID 格式: {task_id}")

    # 3) 找最近检查点（或 COLMAP 中间产物）
    # ★ v2.58 规范统一：_find_resume_checkpoint 现在接收带前缀 store_uid
    ckpt, ckpt_step = _find_resume_checkpoint(store_uid)
    logger.info(f"[Resume] PLY checkpoint: {ckpt}, step={ckpt_step}")

    # ★ v2.19 无检查点 PLY 时，检测是否有 COLMAP 中间产物（database.db）：
    #   若有 → 走「无 resume 重新跑」模式（_skip_sfm 自动跳过 feature/matcher）
    #   若无 → 真正无法续训
    _is_colmap_resume = False
    if not ckpt:
        repo_root = project_root
        opensplat_dir = repo_root / 'models' / 'opensplat'
        work_dirs = list(opensplat_dir.glob(f"_work_opensplat_{store_uid}*/nerf_project/database.db"))
        # ★ v2.27 兜底：glob 无结果时用 subprocess 子进程扫描（解决 Windows 下 uvicorn glob 偶发失效）
        if not work_dirs:
            import subprocess as _sp
            _scan_code = f'''import os, json
from pathlib import Path
d = Path(r"{opensplat_dir}")
r = list(d.glob("_work_opensplat_{store_uid}*/nerf_project/database.db"))
if not r:
for root, dirs, files in os.walk(str(d)):
if "_work_opensplat_{store_uid}" in root and "database.db" in files:
            r.append(str(Path(root) / "database.db"))
            break
print(json.dumps(r))'''
            try:
                _sp_result = _sp.run(
                    [sys.executable, '-c', _scan_code],
                    capture_output=True, text=True, timeout=10,
                )
                if _sp_result.stdout.strip():
                    _sp_paths = json.loads(_sp_result.stdout.strip())
                    if _sp_paths:
                        work_dirs = [Path(p) for p in _sp_paths]
            except Exception as _sp_err:
                logger.warning(f"[Resume] subprocess scan error: {_sp_err}")
        if work_dirs:
            import sqlite3 as _sqlite3
            try:
                _db_size = os.path.getsize(work_dirs[0])
                logger.info(f"[Resume] COLMAP db found: {work_dirs[0]}, size={_db_size}")
                if _db_size > 1024 * 1024:  # > 1MB 说明 feature+matcher 已完成
                    _conn = _sqlite3.connect(str(work_dirs[0]))
                    _n_img = _conn.execute("SELECT COUNT(*) FROM images").fetchone()[0]
                    _n_pair = _conn.execute("SELECT COUNT(*) FROM matches").fetchone()[0]
                    _conn.close()
                    logger.info(f"[Resume] COLMAP stats: {_n_img} images, {_n_pair} matches")
                    if _n_img > 0 and _n_pair > 0:
                        _is_colmap_resume = True
                        logger.info(f"[Resume] 检测到 COLMAP 中间产物 ({_n_img}图/{_n_pair}对匹配)，走 COLMAP-Resume 模式")
            except Exception as _colmap_err:
                logger.warning(f"[Resume] COLMAP db 检测异常（跳过）: {_colmap_err}")

    if not _is_colmap_resume and not ckpt:
        return {
            "status": "no_checkpoint",
            "task_id": store_uid,  # ★ v2.59 修复：返回带前缀的 uid，与前端轮询 key 一致
            "message": "磁盘无训练检查点或 COLMAP 中间产物，无法续训，请重新提交生成任务",
        }

    # 4) 重建任务 + 后台 resume 训练
    # ★ project_root 就是项目根（web3D/），无需再 .parent
    repo_root = project_root
    opensplat_dir = repo_root / 'models' / 'opensplat'
    script = repo_root / 'vendors' / 'openSplat' / 'train_pipeline.py'
    if not script.exists():
        raise HTTPException(status_code=500, detail="train_pipeline.py 不存在")

    # 读取原任务参数（从 <uid>.meta.json 或兜底默认）
    device = 'cpu'
    num_threads = 4
    max_image_size = 2000
    iters = 7000  # ★ 默认 7000（与前端初训默认一致），不再用 30000
    # ★ v2.58 规范统一：磁盘文件（meta.json / work_dir / checkpoint）全部用带前缀 store_uid，
    #   与初训 generation.py 传 --uid opensplat_xxx 保持一致
    meta_path = opensplat_dir / f"{store_uid}.meta.json"
    if meta_path.exists():
        try:
            with open(meta_path, 'r', encoding='utf-8') as mf:
                _meta = json.load(mf)
            device = _meta.get('device', device)
            num_threads = _meta.get('num_threads', num_threads)
            max_image_size = _meta.get('max_image_size', max_image_size)
            iters = int(_meta.get('total_iters', iters) or iters)
        except Exception as _e:
            logger.warning(f"[Resume] 读取 meta 失败，用默认参数: {_e}")
    else:
        # ★ 无 meta.json 时，从检查点步数反推原始总步数：
        #   初训通常 7000 步，若 ckpt_step > 7000 说明之前可能已续训过或用了更大值
        #   策略：ckpt_step * 1.5 向上取整到 1000 的倍数（给续训留余量）
        if ckpt_step and ckpt_step > 5000:
            inferred_iters = math.ceil(ckpt_step * 1.5 / 1000) * 1000
            # 上限 30000，下限至少比当前步数多 1000
            iters = max(ckpt_step + 1000, min(inferred_iters, 30000))
            logger.warning(f"[Resume] 无 meta.json，从检查点步数 {ckpt_step} 推断总步数 ≈ {iters}")

    # ★ v2.19 双模式续训：
    #   A) 有 PLY 检查点 → --resume <ckpt> 从断点续训
    #   B) 无 PLY 但有 COLMAP database.db → 不传 --resume，走 _skip_sfm 短路跳过 feature/matcher
    import sys as _sys
    if _is_colmap_resume:
        # 模式 B：COLMAP 中间产物续训 — 找到原 work 目录的 images 文件夹
        work_dir = list(opensplat_dir.glob(f"_work_opensplat_{store_uid}*"))[0]
        images_dir = str(work_dir / "nerf_project" / "images")
        resume_iters = iters  # 完整重跑 openSplat 训练步数
        cmd = [
            _sys.executable, str(script),
            '--images_dir', images_dir,
            '--uid', store_uid,
            '--output_dir', str(opensplat_dir),
            '--iters', str(resume_iters),
            '--device', device,
            '--num_threads', str(num_threads),
            '--max_image_size', str(max_image_size),
            '--ai_enabled', '1',
            '--ai_early_stop', '1',
            '--ai_image_filter', '1',
            '--keep_checkpoints', '8',
        ]
        mode_label = f'COLMAP-Resume (work_dir={work_dir.name})'
        step_label = f'0/{resume_iters}'
    else:
        # 模式 A：PLY 检查点续训
        if ckpt_step and ckpt_step < iters:
            resume_iters = iters - ckpt_step
        else:
            resume_iters = (ckpt_step or 0) + 3000

        cmd = [
            _sys.executable, str(script),
            '--resume', ckpt,
            '--uid', store_uid,
            '--output_dir', str(opensplat_dir),
            '--iters', str(resume_iters),
            '--device', device,
            '--num_threads', str(num_threads),
            '--max_image_size', str(max_image_size),
            '--ai_enabled', '1',
            '--ai_early_stop', '1',
            '--ai_image_filter', '1',
            '--keep_checkpoints', '8',
        ]
        mode_label = f'Checkpoint-Resume (ckpt={Path(ckpt).name})'
        step_label = f'{ckpt_step}/{iters}'

    # ★ v2.55 续训前清理僵尸 Docker 容器（避免 CPU 资源争抢 + 端口冲突）
    # ★ v2.58 规范统一：用带前缀 store_uid 精确匹配容器启动命令
    _cleaned = _cleanup_opensplat_docker_containers(store_uid)
    if _cleaned > 0:
        logger.warning(f"[Resume] 续训前清理了 {_cleaned} 个僵尸 Docker 容器 (uid={uid})")

    # 在内存重建任务记录（status=processing），前端轮询即可继续
    # ★ v2.55 修复：store key 必须与初训一致（opensplat_{uid} 格式），
    #   否则前端用 opensplat_{uid} 轮询但后端存的是纯 uid → 404 → TASK_LOST。
    # ★ v2.58 规范统一：store_uid（带 opensplat_ 前缀）是 OpenSplat 任务的唯一真源标识。
    #   所有写入（store / 日志 / runtime.json / 磁盘 checkpoint / Docker label）均用 store_uid，
    #   读侧（_tail / _find_resume_checkpoint / get_task_status）也用 store_uid，
    #   彻底消除「写是带前缀、读是纯 uid」的错配。纯 uid 仅在 resume 入口解析参数时使用。
    import time as _t
    # ★ v2.59 修复：store_uid 定义已移到 :1023（uid 提取后立即定义），此处删除旧定义避免重复
    # store_uid = f'opensplat_{uid}'  ← 已上移
    # ★ v2.56 修复：续训 progress 初始值应为 ckpt_step/iters%，避免轮询首屏显示 0% 假象
    #   真续训(Checkpoint)：从 ckpt_step+1 继续，progress = ckpt_step/iters*100
    #   复用SfM(COLMAP)：从 step=1 开始，progress ≈ 0
    _init_progress = 0
    if ckpt_step and iters:
        try:
            _init_progress = min(99, round(ckpt_step / iters * 100))
        except Exception:
            _init_progress = 0
    # phase 字段：续训跳过 COLMAP，直接进入 opensplat 训练阶段
    _init_phase = 'opensplat:resume' if ckpt_step else 'opensplat:train'
    await store.set_task(store_uid, {
        'status': 'processing',
        'progress': _init_progress,
        'phase': _init_phase,
        'task_type': 'train',
        'mode': 'resume',
        # ★ v2.57 修复：原代码引用未定义的变量 `mode` → 续训 API 必抛 NameError(500)。
        #   改为与 resume-resources 一致的 resume_mode（'Checkpoint-Resume' | 'COLMAP-Resume'），
        #   前端用 .toLowerCase().includes('checkpoint') 判定真续训，世界统一。
        'resume_mode': mode_label.split(' ')[0],  # 'Checkpoint-Resume' | 'COLMAP-Resume'
        'resumed_from': mode_label,
        'resumed_step': ckpt_step or 0,
        'total_iters': iters,
        'step_info': step_label,
        'message': f'[OpenSplat/Resume] {mode_label} ({step_label})',
        'engine': 'opensplat',
        'device': device,
        'created_at': _t.strftime('%Y-%m-%d %H:%M:%S', _t.localtime()),
    })

    def _run_resume():
        _env = dict(os.environ)
        _env['PYTHONIOENCODING'] = 'utf-8'
        _env['PYTHONUTF8'] = '1'
        log_dir = OPENSLAT_LOGS_DIR
        log_dir.mkdir(parents=True, exist_ok=True)
        # ★ v2.58 统一：日志文件名用 store_uid（带前缀），与 _tail / checkpoint 命名一致
        log_file = log_dir / f"{store_uid}.log"
        import subprocess as _sp
        try:
            with open(log_file, 'a', encoding='utf-8') as lf:
                proc = _sp.Popen(cmd, stdout=lf, stderr=_sp.STDOUT, text=True,
                                 encoding='utf-8', errors='replace', env=_env)
                rc = proc.wait(timeout=60 * 60 * 12)
            if rc != 0:
                raise RuntimeError(f"断点续训失败 (exit={rc})")
            import asyncio as _async
            _async.run(store.update_task(store_uid, {
                'status': 'completed',
                'progress': 100,
                'result_url': f'/static-models/opensplat/{store_uid}.ply',
                'message': '[OpenSplat/Resume] 断点续训完成',
            }))
        except Exception as _e:
            logger.error(f"[Resume] 续训失败: {_e}")
            try:
                import asyncio as _async2
                _async2.run(store.update_task(store_uid, {
                    'status': 'failed',
                    'progress': 0,
                    'message': f'[OpenSplat/Resume] 续训失败: {_e}',
                }))
            except Exception:
                pass

    asyncio.create_task(asyncio.to_thread(_run_resume))

    return {
        "status": "processing",
        "task_id": store_uid,  # ★ v2.55 返回带前缀的 uid，与初训一致，前端轮询 key 匹配
        "resumed_from": mode_label,
        "resumed_step": ckpt_step or 0,
        "message": f"已启动续训：{mode_label}",
    }


def _load_history_tasks() -> list:
    """从 OPENSLAT_LOGS_DIR/tasks_meta.json 加载历史任务元数据（持久化，重启不丢）。

    委托给 app.core.task_store.load_history_tasks 统一实现。
    """
    try:
        from app.core.task_store import load_history_tasks
        return load_history_tasks()
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] 读取历史任务元数据失败: {e}")
        return []


@router.get("/tasks")
async def list_tasks(limit: int = 100, offset: int = 0, engine: str = ''):
    """列出所有任务（按创建时间倒序），可按 engine 过滤。

    合并三类来源（优先级从高到低，后者补充前者）：
      1. task_store 实时任务（内存/Redis）
      2. 历史任务元数据（OPENSLAT_LOGS_DIR/tasks_meta.json，持久化）
      3. 磁盘 *.log 兜底：若某日志文件无对应任务元数据，自动生成兜底任务，
         保证「日志列表」总能显示磁盘上真实存在的训练日志（根因修复：
         原仅依赖内存/历史，未持久化的任务重启后日志页查不到）。
    engine: 可选过滤，如 'opensplat' / 'hunyuan3d'；空则返回全部。
    """
    # ★ v3.0 带 3s 缓存的构建（磁盘扫描 + 日志进度解析约 4.6s/次，高频轮询必须缓存，否则前端 fetch 超时 → 列表为空）
    # ★ 修复 (2026-08-17)：构建失败时兜底返回空列表，避免接口 500 导致前端「加载不出数据」
    try:
        live_tasks = await _build_live_tasks_cached(engine)
    except Exception as _e:
        logger.error(f"[EXPERIMENTAL] 构建任务列表失败（兜底返回空）: {_e}")
        live_tasks = []

    if engine:
        live_tasks = [t for t in live_tasks if str(t.get('engine', '')) == engine]
    # ★ v1.7 兜底修正：根据进程注册表 + 磁盘 mtime，把所有"实际仍在跑"的任务标记为 processing
    #   即使后端重启过（内存丢失 task_store），只要进程还活着 → 状态必须是 processing
    #   _RUNNING_PROCS 是当前进程内注册表，磁盘 mtime 5 分钟内也视为在跑
    for t in live_tasks:
        tid = t.get('task_id') or t.get('uid') or ''
        if tid in _RUNNING_PROCS:
            t['status'] = 'processing'
            t['_is_live'] = True
            if not t.get('message') or '检测到磁盘' in (t.get('message') or ''):
                t['message'] = '训练子进程正在运行（实时进度请查看训练面板）'
    # ★ v1.7 排序：正在跑（processing / _is_live）排前面 → 关闭/失败/历史排后面
    #   用户原话："后端把关闭的自动排到后面就行，至少展示出来别隐藏"
    #   实现要点：rank 用 0/1（活跃=0，靠前），时间用负数让 reverse 保持倒序
    import time as _t
    now_ts = _t.time()
    def _sort_key(t: dict):
        is_active = (t.get('status') == 'processing') or t.get('_is_live', False)
        rank = 0 if is_active else 1
        ts_str = t.get('created_at') or t.get('_log_mtime') or ''
        # 把时间字符串转为负数 epoch，让 reverse=True 后仍是"新的在前"
        try:
            ts_val = -_t.mktime(_t.strptime(ts_str, '%Y-%m-%d %H:%M:%S'))
        except Exception:
            ts_val = 0.0
        return (rank, ts_val)
    live_tasks.sort(key=_sort_key)  # 不加 reverse：rank 小的在前，rank 内时间用负数确保新任务在前
    return {"total": len(live_tasks), "tasks": live_tasks[offset: offset + limit]}


def _scan_disk_log_tasks() -> list:
    """扫描 models/opensplat/_logs/*.log，为没有任务元数据的日志生成兜底任务。

    兜底任务字段：uid/task_id、engine=opensplat、status=unknown（仅表示日志存在，
    状态未知，前端可显示日志但无进度）、created_at 用日志 mtime 兜底。
    这样即便任务从未持久化，重启后日志列表也能显示磁盘上的真实日志。
    """
    root = Path(__file__).resolve().parents[4]
    log_dir = OPENSLAT_LOGS_DIR
    if not log_dir.exists():
        return []
    import time as _time
    import re as _re
    tasks = []
    for log_file in log_dir.glob('*.log'):
        uid = log_file.stem
        if uid in ('tasks_meta',):
            continue
        mtime = log_file.stat().st_mtime
        # ★ v1.7 started_at：取所有相关文件（log/ply/meta.json）的最早 mtime
        #   这是「最初启动时间」，重启服务不会变。
        #   finished_at 仅在 is_live=False 时用日志 mtime（最近一次训练结束时间）。
        #   这样前端可计算 "训练总时长 = finished_at - started_at"。
        earliest_mtime = mtime
        try:
            # 检查模型目录里相关的 ply / meta.json 文件（命名约定：<uid>*.ply、<uid>.meta.json）
            models_root = root / 'models' / 'opensplat'
            for sibling in list(models_root.glob(f'{uid}*.ply')) + list(models_root.glob(f'{uid}.meta.json')):
                st = sibling.stat()
                if st.st_mtime < earliest_mtime:
                    earliest_mtime = st.st_mtime
            # 同目录内的 .run.log / 中间日志（colmap 相关），最旧文件也是 started_at 的参照
            for sibling in list(log_dir.glob(f'{uid}*')):
                if sibling == log_file:
                    continue
                st = sibling.stat()
                if st.st_mtime < earliest_mtime:
                    earliest_mtime = st.st_mtime
        except Exception:
            pass
        started_at_str = _time.strftime('%Y-%m-%d %H:%M:%S', _time.localtime(earliest_mtime))
        # 尝试从日志头部解析设备与迭代数，避免兜底任务信息全空
        device = None
        iters = None
        try:
            with open(log_file, encoding='utf-8', errors='replace') as _lf:
                head = ''.join([_lf.readline() for _ in range(40)])
            _dm = _re.search(r'(CPU|GPU|CUDA|device[=:\s]+(\w+))', head, _re.IGNORECASE)
            if _dm:
                device = (_dm.group(2) or _dm.group(1)).upper()
            _im = _re.search(r'(?:iters|迭代|steps?)\D{0,10}(\d+)', head, _re.IGNORECASE)
            if _im:
                iters = int(_im.group(1))
            else:
                # 兜底：从日志尾部找最近一条 step=X/Y 提取 Y 作为 iters
                try:
                    with open(log_file, encoding='utf-8', errors='replace') as _lt:
                        tail_lines = _lt.readlines()[-200:]
                    _sm = None
                    for _line in reversed(tail_lines):
                        _sm = _re.search(r'step[=\s]+(\d+)\s*/\s*(\d+)', _line, _re.IGNORECASE)
                        if _sm:
                            break
                    if _sm:
                        iters = int(_sm.group(2))
                except Exception:
                    pass
        except Exception:
            pass
        # ★ v1.7 智能判断状态：
        #   - 若日志 mtime 在 LIVE_WINDOW 秒内（仍被训练子进程写入）→ 状态为 "processing"
        #   - 否则视为"已结束的历史任务"，状态保持 "unknown"，并把 mtime 当作 finished_at
        # 这样列表能直观区分"正在训练"和"已完成/失败"的任务（不再全部 unknown）。
        LIVE_WINDOW = 300  # 5 分钟内 mtime 视为在跑
        now_ts = _time.time()
        age = now_ts - mtime
        is_live = age <= LIVE_WINDOW

        # ★ v2.53 Docker 容器存活检测：后端重启后 _RUNNING_PROCS/task_store 清空，
        #   但 Docker 容器不受影响继续跑。当日志 mtime 超时（pipe 缓冲导致）时，
        #   检查是否有 opensplat:cpu 容器正在运行此 uid 的任务。
        if not is_live:
            try:
                _docker_check = _sp_cmd.run(
                    ['docker', 'ps', '--filter', 'ancestor=opensplat:cpu',
                     '--format', '{{.ID}}'],
                    capture_output=True, text=True, timeout=5,
                )
                if _docker_check.returncode == 0 and _docker_check.stdout.strip():
                    for _cid in _docker_check.stdout.strip().splitlines():
                        _inspect = _sp_cmd.run(
                            ['docker', 'inspect', '--format', '{{.Args}}', _cid.strip()],
                            capture_output=True, text=True, timeout=5,
                        )
                        if (_inspect.returncode == 0
                                and uid in _inspect.stdout):
                            is_live = True
                            logger.info(f"[DOCKER-LIVE] 日志 mtime 超时但容器 {_cid} "
                                        f"仍在运行 uid={uid}，强制标记为 processing")
                            break
            except Exception:
                pass

        # ★ v1.8 运行时快照合并：若存在 .runtime.json，用其 progress/step_info/phase 覆盖默认值
        rt_snapshot = None
        try:
            from backend.app.core.task_store import load_runtime_snapshot
            rt_snapshot = load_runtime_snapshot(uid)
        except Exception:
            pass

        task_entry = {
            'task_id': uid,
            'uid': uid,
            'engine': 'opensplat',
            'status': (rt_snapshot.get('status', 'processing') if rt_snapshot else None) or ('processing' if is_live else 'unknown'),
            'message': (rt_snapshot.get('message', '') if rt_snapshot else None) or (
                '训练子进程仍在写入日志，实时进度请查看训练面板'
                        if is_live else '检测到磁盘日志文件（历史/未持久化任务），仅展示日志'),
            'started_at': started_at_str,  # ★ 最早文件 mtime（持久不变 → 最初启动时间）
            'finished_at': None if is_live else _time.strftime('%Y-%m-%d %H:%M:%S', _time.localtime(mtime)),
            'created_at': started_at_str,
            '_log_mtime': _time.strftime('%Y-%m-%d %H:%M:%S', _time.localtime(mtime)),
            '_is_live': is_live,
            '_earliest_mtime': started_at_str,
            'has_log': True,
            'log_size': log_file.stat().st_size,
            'device': device or (rt_snapshot.get('device') if rt_snapshot else None),
            'iters': iters or (rt_snapshot.get('total_iters') if rt_snapshot else None),
        }
        # ★ 合并运行时快照的进度字段（优先级最高）
        if rt_snapshot:
            for _field in ('progress', 'step_info', 'phase', 'total_iters', 'checkpoint_step'):
                if _field in rt_snapshot and rt_snapshot[_field] is not None:
                    task_entry[_field] = rt_snapshot[_field]
        tasks.append(task_entry)
    return tasks


def _enrich_opensplat_progress_from_log(task: dict) -> dict:
    """★ v3.0 统一训练进度真源：扫描任务最新日志，提取 step=X/Y 覆盖 stale 的 progress/step_info。

    仅当日志中确实存在 step 时才覆盖；否则保留元数据 progress（回退）。
    这样模型日志列表的百分比与日志抽屉(实时解析日志)完全一致。
    """
    import re as _re
    uid = task.get('uid') or task.get('task_id') or ''
    if not uid:
        return task
    log_dir = OPENSLAT_LOGS_DIR
    log_file = log_dir / f'{uid}.log'
    if not log_file.exists():
        return task
    try:
        total_iters = task.get('total_iters') or task.get('iters')
        last_step = None
        last_progress = None
        # ★ v3.0 优先级：日志尾部「PROGRESS=N step=X/Y」(与前端抽屉解析口径一致) > runtime.json 快照 > 元数据 progress
        #   必须锚定 PROGRESS 行，否则会误匹配 step=1/1 / step=6311/4666 等假阳性。
        try:
            _size = log_file.stat().st_size
            with open(log_file, 'rb') as _lf:
                _lf.seek(max(0, _size - 65536))
                _tail = _lf.read().decode('utf-8', errors='replace')
            _m = None
            for _line in reversed(_tail.splitlines()):
                _mm = _re.search(r'PROGRESS[=\s:]+(\d+)\D+step[=\s:]+(\d+)\s*/\s*(\d+)', _line, _re.IGNORECASE)
                if _mm:
                    _m = _mm
                    break
            if _m:
                last_progress = int(_m.group(1))
                last_step = int(_m.group(2))
                total_iters = int(_m.group(3))
        except Exception:
            pass
        # 2) 日志里没解析到 PROGRESS 行，再回退 runtime.json 的 last_step
        if last_step is None:
            rt_path = log_dir / f'{uid}.runtime.json'
            if rt_path.exists():
                try:
                    with open(rt_path, encoding='utf-8') as _rf:
                        _rt = json.load(_rf)
                    last_step = _rt.get('last_step') or _rt.get('step')
                    if not total_iters:
                        total_iters = _rt.get('total_iters')
                    if _rt.get('progress') is not None and last_progress is None:
                        last_progress = int(_rt.get('progress'))
                except Exception:
                    pass
        if last_step is not None and total_iters:
            total_iters = int(total_iters)
            if total_iters > 0:
                task['step_info'] = f'{last_step}/{total_iters}'
                task['total_iters'] = total_iters
                # ★ 单一真源口径：统一 floor（与前端抽屉/面板一致），避免 round 造成 1% 漂移
                task['progress'] = min(100, int(last_step / total_iters * 100))
                task['has_log'] = True
    except Exception as _e:
        logger.warning(f"[EXPERIMENTAL] 日志进度解析失败 uid={uid}: {_e}")
    return task


# ★ v3.0 缓存：磁盘扫描 + 日志进度解析约 4.6s/次，高频轮询必须缓存，否则前端 fetch 超时 → 列表为空。
#   仅 2 个 key（engine='' 与 engine='opensplat'），TTL 3s；训练进度 3s 粒度对日志列表完全足够。
_TASKS_BUILD_CACHE: dict = {}
_TASKS_BUILD_CACHE_TTL = 3.0


async def _build_live_tasks(engine: str) -> list:
    """合并三类来源（store + 历史 + 磁盘兜底）并统一日志进度真源。
    返回的对象会被 list_tasks 后续原地修改（status/_is_live 等），故调用方需自行浅拷贝。
    """
    store = get_task_store()
    try:
        live_tasks = await store.list_tasks(limit=1000, offset=0)
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] list_tasks 不支持，降级返回空: {e}")
        live_tasks = []
    # ★ 单一真源：DB（opensplat_tasks 表）任务作为最高优先级合并。
    #   覆盖 store/历史/磁盘兜底中的同名任务（避免快照残留 processing / 日志 round 漂移）。
    #   注意：DB 是权威真源，但 store 中在跑任务的实时 phase 仍可能比 DB 每秒 upsert 更新，
    #   因此仅当 DB 有终态（completed/failed/cancelled）时以 DB 覆盖。
    try:
        from app.services.opensplat_db import list_tasks as db_list_tasks
        db_tasks = await db_list_tasks(limit=500)
        db_idx = {t['uid']: t for t in db_tasks if t.get('uid')}
        for _i, _t in enumerate(live_tasks):
            _tid = _t.get('uid') or _t.get('task_id') or ''
            if _tid in db_idx and db_idx[_tid].get('status') in ('completed', 'failed', 'cancelled'):
                live_tasks[_i] = {**live_tasks[_i], **db_idx[_tid]}
        # DB 独有任务（store 无、历史无、磁盘日志无）→ 追加
        _seen_db = {t.get('uid') or t.get('task_id') for t in live_tasks}
        for _uid, _t in db_idx.items():
            if _uid not in _seen_db:
                live_tasks.append(dict(_t))
                _seen_db.add(_uid)
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] DB 任务合并失败: {e}")
    # 合并历史任务（避免重复：task_id 已存在的跳过）
    history = _load_history_tasks()
    seen = {t.get('task_id') or t.get('uid') for t in live_tasks}
    for h in history:
        tid = h.get('task_id') or h.get('uid')
        if tid and tid not in seen:
            live_tasks.append(h)
            seen.add(tid)
    # 兜底：扫描磁盘 OPENSLAT_LOGS_DIR/*.log，生成缺失的兜底任务，保证日志列表不漏显示
    if engine in ('', 'opensplat'):
        for log_task in _scan_disk_log_tasks():
            tid = log_task.get('task_id') or log_task.get('uid')
            if tid and tid not in seen:
                live_tasks.append(log_task)
                seen.add(tid)
    # ★ v3.0 统一训练进度真源：扫描每个 opensplat 任务的最新日志，覆盖 stale 的 progress/step_info。
    #   保证「模型日志列表」的百分比与「日志抽屉」(实时解析 step=X/Y) 完全一致。
    #   但 DB 终态任务（completed/failed/cancelled）不再用日志覆盖（终态以 DB 为准）。
    for _t in live_tasks:
        _uid = _t.get('uid') or _t.get('task_id') or ''
        if str(_t.get('status', '')) in ('completed', 'failed', 'cancelled'):
            continue
        _log = OPENSLAT_LOGS_DIR / f'{_uid}.log'
        if str(_t.get('engine', '')) == 'opensplat' or _log.exists():
            _enrich_opensplat_progress_from_log(_t)
    return live_tasks


async def _build_live_tasks_cached(engine: str) -> list:
    """带 3s TTL 的缓存版构建；命中缓存时返回每个任务 dict 的浅拷贝，避免后续原地修改污染缓存。"""
    import time as _tmod
    now = _tmod.time()
    cached = _TASKS_BUILD_CACHE.get(engine)
    if cached and (now - cached[0]) < _TASKS_BUILD_CACHE_TTL:
        return [dict(t) for t in cached[1]]
    live_tasks = await _build_live_tasks(engine)
    # ★ 用构建完成后的时间作为缓存时间戳，否则 ~4s 的构建耗时本身就会抵消 TTL → 永远 MISS
    _TASKS_BUILD_CACHE[engine] = (_tmod.time(), live_tasks)
    return [dict(t) for t in live_tasks]


def _read_log_file(log_file: Path, offset_lines: int = 0, max_chars: int = 40000) -> dict:
    """读取日志文件，支持从指定行偏移开始、限制返回字符数。返回结构化结果。"""
    if not log_file.exists():
        return {'found': False}
    try:
        total_lines = None
        truncated = False
        content = ''
        # ★ 修复 (2026-08-17)：大文件且从头读取（offset==0）时，直接 seek 尾部读最后 max_chars 字节，
        #   避免 readlines() 把几十 MB 日志全量读入内存导致「点开日志卡顿数秒」
        _size = log_file.stat().st_size
        if offset_lines == 0 and _size > max_chars * 4:
            with open(log_file, 'rb') as _f:
                _f.seek(max(0, _size - max_chars))
                _raw = _f.read()
            _text = _raw.decode('utf-8', errors='replace')
            _nl = _text.find('\n')
            content = _text[_nl + 1:] if _nl >= 0 else _text
            total_lines = None
        else:
            with open(log_file, encoding='utf-8', errors='replace') as f:
                all_lines = f.readlines()
            total_lines = len(all_lines)
            # 从 offset_lines 开始
            lines = all_lines[offset_lines:]
            content = ''.join(lines)
            # 截断到 max_chars
            truncated = len(content) > max_chars
            content = content[-max_chars:]
        # 结构化提炼关键指标（ai 模块在 vendors/openSplat/ai/，需加入 sys.path）
        try:
            import sys as _sys
            opensplat_dir = Path(__file__).resolve().parents[4] / 'vendors' / 'openSplat'
            if str(opensplat_dir) not in _sys.path:
                _sys.path.insert(0, str(opensplat_dir))
            from ai.log_parser import analyze_training_log
            metrics = analyze_training_log(content)
        except Exception as _pe:
            logger.warning(f"[EXPERIMENTAL] 日志提炼失败: {_pe}")
            metrics = {}
        return {
            'found': True,
            'log': content,
            'size': len(content),
            'total_lines': total_lines,
            'offset_lines': offset_lines,
            'truncated': truncated,
            'metrics': metrics,
        }
    except Exception as e:
        logger.error(f"[EXPERIMENTAL] 读取日志失败: {e}")
        return {'found': False, 'error': str(e)}


@router.get("/task/{task_id}/log")
async def get_task_log(task_id: str, offset: int = 0, limit: int = 2000):
    """读取指定任务的训练日志（若存在）。

    - offset: 跳过多少行（分页加载）
    - limit: 返回的最大字符数（防超长日志一次传输过大）
    返回结构化提炼指标（metrics），供前端展示关键数据。
    """
    # 日志文件约定：backend/logs/opensplat/<task_id>.log
    log_dir = OPENSLAT_LOGS_DIR
    log_file = log_dir / f"{task_id}.log"
    res = _read_log_file(log_file, offset_lines=offset, max_chars=limit)
    if res.get('found'):
        res['task_id'] = task_id
        return res
    # 也检查上传目录下的日志
    alt = root / 'models' / 'opensplat' / f"{task_id}.log"
    res2 = _read_log_file(alt, offset_lines=offset, max_chars=limit)
    if res2.get('found'):
        res2['task_id'] = task_id
        return res2
    return {"task_id": task_id, "found": False, "log": "", "size": 0,
            "total_lines": 0, "metrics": {}, "error": "no log file"}


def _enforce_log_retention(max_logs: int = 50):
    """日志保留策略：OPENSLAT_LOGS_DIR 下日志文件超过 max_logs 时，删除最旧的。

    保留 tasks_meta.json 等非 .log 文件。
    """
    try:
        log_dir = OPENSLAT_LOGS_DIR
        if not log_dir.exists():
            return
        logs = sorted(log_dir.glob('*.log'), key=lambda f: f.stat().st_mtime)
        if len(logs) > max_logs:
            for old in logs[: len(logs) - max_logs]:
                try:
                    old.unlink()
                    logger.info(f"[EXPERIMENTAL] 日志保留策略：清理旧日志 {old.name}")
                except Exception as e:
                    logger.warning(f"[EXPERIMENTAL] 清理日志 {old.name} 失败: {e}")
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] 日志保留策略执行失败: {e}")


@router.get("/opensplat/models")
async def list_opensplat_models(limit: int = 100, offset: int = 0, show_checkpoints: bool = False):
    """列出所有已生成的 OpenSplat 模型（扫描 models/opensplat/*.ply）。

    每个模型含：文件名、大小、修改时间（视为生成完成时间）、预览 URL。
    若任务元数据存在（task_store 实时 或 tasks_meta.json 历史），会附带开始/结束时间。
    过滤规则：
      - 排除占位模型（大小接近 987088 字节 = mock 占位）
      - 默认排除精修中间检查点（文件名含步数后缀 _NNNN），需 show_checkpoints=True 才显示
    """
    root = Path(__file__).resolve().parents[4]
    opensplat_dir = root / 'models' / 'opensplat'
    import time as _time
    import re
    # 加载历史任务元数据（持久化）
    history_tasks = {t.get('uid') or t.get('task_id'): t for t in _load_history_tasks()}
    store = get_task_store()
    models = []
    if opensplat_dir.exists():
        for f in opensplat_dir.glob('*.ply'):
            # 跳过临时文件
            if f.name.startswith('_') or f.name.startswith('.'):
                continue
            try:
                mtime = f.stat().st_mtime
                size = f.stat().st_size
                uid = f.stem
                # 过滤占位模型（mock 占位大小 987088 字节 ± 5%）
                if abs(size - 987088) / 987088 < 0.05:
                    continue

                # ★ 默认过滤精修中间检查点（文件名模式：xxx_NNNN，NNNN 为纯数字步数）
                #   例如：opensplat_1ca090cd_700.ply, opensplat_1ca090cd_1400.ply 等
                #   这些是训练过程的中间产物，不应污染主列表
                is_checkpoint = bool(re.match(r'.+_\d{3,}$', f.stem))
                if is_checkpoint and not show_checkpoints:
                    continue

                item = {
                    'uid': uid,
                    'name': f.name,
                    'size': size,
                    'size_mb': round(size / 1048576, 2),
                    'modified_at': _time.strftime('%Y-%m-%d %H:%M:%S', _time.localtime(mtime)),
                    'modified_ts': int(mtime),
                    'result_url': f'/static-models/opensplat/{f.name}',
                    'is_checkpoint': is_checkpoint,  # ★ 标记是否为中间检查点
                }
                # ★ v1.3：检测该模型是否具备精修条件（meta.json 指向原图/COLMAP，且 work_dir 仍存）
                #   条件：meta.json 存在 且 meta.source_work_dir 指向的 _work_<...>/nerf_project/sparse/0/cameras.bin 存在
                meta_json_path = opensplat_dir / f'{uid}.meta.json'
                _can_refine = False
                _refine_reason = '原图/COLMAP 不可用'
                _meta = {}
                if meta_json_path.exists():
                    try:
                        with open(meta_json_path, 'r', encoding='utf-8') as _mf:
                            _meta = json.load(_mf)
                        _src_work = _meta.get('source_work_dir') or ''
                        if _src_work:
                            _cam_file = opensplat_dir / _src_work / 'nerf_project' / 'sparse' / '0' / 'cameras.bin'
                            if _cam_file.exists():
                                _can_refine = True
                                _refine_reason = '可精修（原图已保留）'
                            else:
                                _refine_reason = f'source_work_dir={_src_work} 但 cameras.bin 已丢失'
                        else:
                            _refine_reason = 'meta.json 缺少 source_work_dir'
                    except Exception as _e:
                        _refine_reason = f'meta.json 解析失败: {_e}'
                else:
                    # ★ v2.3 降级方案：meta.json 缺失时尝试扫描 _work_<uid> 目录
                    #   实际场景：用户取消训练或初训失败时也保留了 _work_ 目录，
                    #   cameras.bin 完整，可以精修。
                    # ★ v2.4 关键：从 uid 推断基础 task_id 时要剥离步数后缀 `_NNNN`
                    #   例：opensplat_29a48ea8_4666_1 → _work_opensplat_29a48ea8
                    #   例：final_opensplat_29a48ea8_4666_1 → _work_opensplat_29a48ea8
                    import re as _re_uid
                    _base_uid = uid
                    # 先去掉 final_ 前缀（cancel 生成的最终模型）
                    if _base_uid.startswith('final_'):
                        _base_uid = _base_uid[len('final_'):]
                    # 反复剥离末尾的 _NNNN 或 _NNNN_NNNN 段
                    while True:
                        _m = _re_uid.search(r'_\d+(?:_\d+)*$', _base_uid)
                        if not _m:
                            break
                        _base_uid = _base_uid[:_m.start()]
                        if not _base_uid:
                            break
                    candidate_work_dirs = [
                        opensplat_dir / f'_work_{uid}',
                        opensplat_dir / f'_work_{_base_uid}',
                        opensplat_dir / f'_work_train_{_base_uid}',
                        opensplat_dir / f'_work_refine_{_base_uid}',
                    ]
                    _located_work = None
                    for _wdir in candidate_work_dirs:
                        _cam_file = _wdir / 'nerf_project' / 'sparse' / '0' / 'cameras.bin'
                        if _cam_file.exists():
                            _located_work = _wdir.relative_to(opensplat_dir).as_posix()
                            break
                    if _located_work:
                        _can_refine = True
                        _refine_reason = f'可精修（meta.json 缺失，但 _work_ 目录存在：{_located_work}）'
                        # 兜底补写 meta.json，便于下次精修时直接命中
                        _meta = {
                            'source_work_dir': _located_work,
                            'train_iters': None,
                            'final_step': None,
                            '_auto_recovered': True,
                            '_recovered_at': _now_iso() if '_now_iso' in dir() else None,
                        }
                        try:
                            with open(meta_json_path, 'w', encoding='utf-8') as _mf2:
                                json.dump(_meta, _mf2, ensure_ascii=False, indent=2)
                            logger.info(f"[EXPERIMENTAL] 兜底写入 meta.json: {meta_json_path}")
                        except Exception as _werr:
                            logger.warning(f"[EXPERIMENTAL] 兜底写 meta.json 失败: {_werr}")
                    else:
                        _refine_reason = 'meta.json 缺失且未找到 _work_<uid>/cameras.bin，原图/COLMAP 不可定位'
                item['can_refine'] = _can_refine
                item['refine_reason'] = _refine_reason
                # v1.3：附带 meta 历程信息（来源/步数），供前端展示"模型整个历程"
                item['meta'] = {
                    'source_work_dir': _meta.get('source_work_dir') or '',
                    'refine_source_ply': _meta.get('refine_source_ply') or '',
                    'source_step': _meta.get('source_step'),
                    'refine_iters': _meta.get('refine_iters'),
                    'final_step': _meta.get('final_step'),
                    'train_iters': _meta.get('train_iters'),
                }
                # 关联任务元数据：优先历史持久化，其次 task_store 实时
                task = history_tasks.get(uid) or history_tasks.get(f"opensplat_{uid}")
                if not task:
                    try:
                        task = await store.get_task(f"opensplat_{uid}") or await store.get_task(uid)
                    except Exception:
                        task = None
                if task:
                    item['task'] = {
                        'status': task.get('status'),
                        'task_type': task.get('task_type') or ('refine' if task.get('refine') else 'train'),
                        'created_at': task.get('created_at'),
                        'started_at': task.get('started_at'),
                        'finished_at': task.get('finished_at'),
                        'message': task.get('message'),
                        'device': task.get('device'),
                        'iters': task.get('iters') or task.get('refine_iters'),
                        'ai': task.get('ai'),
                        'source_ply': task.get('source_ply'),
                        # v1.3：精修质量门禁指标（SSIM/高斯 before→after / effective），供列表/历程展示
                        'metrics': task.get('metrics'),
                    }
                else:
                    # ★ 无关联任务时，按文件名模式推断类型（精修中间产物/检查点）
                    _fname = f.stem.lower()
                    _inferred = 'train'
                    if _fname.startswith('refine') or _fname.startswith('refined'):
                        _inferred = 'refine'
                    elif '_' in _fname and any(c.isdigit() for c in _fname.rsplit('_', 1)[-1]):
                        # opensplat_xxx_7000 / opensplat_xxx_6650 等带步数后缀 → 精修检查点
                        _inferred = 'refine'
                    item['task'] = {
                        'status': None,
                        'task_type': _inferred,
                        'device': None,
                        'iters': None,
                        'ai': None,
                    }
                models.append(item)
            except Exception as e:
                logger.warning(f"[EXPERIMENTAL] 读取模型 {f.name} 失败: {e}")
    models.sort(key=lambda m: m.get('modified_ts', 0), reverse=True)
    return {"total": len(models), "models": models[offset: offset + limit]}

@router.post("/opensplat/models/import")
async def import_opensplat_model(
    request: Request,
):
    """将精修/生成的 PLY 模型一键导入模型库（官网绑定用）。

    接收 JSON：
      - name: 目标文件名（如 refined_1234567890.ply）
      - source_url: 源 PLY 的 URL 或相对路径
      - refine_rounds: 精修轮数（可选，用于标记）

    逻辑：从 static-models/opensplat/ 复制一份到 models/opensplat/ 作为正式入库模型，
          返回入库后的模型信息。若源文件不存在则返回 400。
    """
    try:
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError("请求体必须是 JSON 对象")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"请求体必须是 JSON: {e}")

    name = data.get('name', '')
    source_url = data.get('source_url', '')

    if not source_url:
        raise HTTPException(status_code=400, detail="缺少 source_url")

    # 解析源文件路径
    root = Path(__file__).resolve().parents[4]
    opensplat_dir = root / 'models' / 'opensplat'
    # ★ v2.60 修复：static_dir 指向真实挂载目录（与 main.py 静态挂载一致）
    #   旧版指向 backend/static/static-models/opensplat（不存在的死路径），
    #   导致 /static-models/opensplat/* 的导入在第一步 candidate.exists() 永远 False。
    #   真实挂载见 main.py: /static-models/** → web3D/models/（项目根），即 opensplat_dir 本身。
    static_dir = opensplat_dir

    # source_url 可能是完整 URL 或相对路径
    src_path = None
    if source_url.startswith('/static-models/opensplat/'):
        fname = source_url.replace('/static-models/opensplat/', '')
        candidate = static_dir / fname
        if candidate.exists():
            src_path = candidate
    if not src_path and source_url.startswith('http'):
        # 从 URL 提取文件名
        fname = source_url.rsplit('/', 1)[-1]
        candidate = opensplat_dir / fname
        if candidate.exists():
            src_path = candidate
    if not src_path:
        # 直接当文件名在 opensplat_dir 中查找
        fname = source_url.rsplit('/', 1)[-1]
        for d in [static_dir, opensplat_dir]:
            c = d / fname
            if c.exists():
                src_path = c
                break

    if not src_path or not src_path.exists():
        raise HTTPException(status_code=404, detail=f"源模型文件不存在: {source_url}")

    # 确定目标名称
    target_name = name or f"library_{src_path.stem}.ply"
    target_path = opensplat_dir / target_name

    # 避免覆盖已有文件
    if target_path.exists():
        base, ext = os.path.splitext(target_name)
        counter = 1
        while target_path.exists():
            target_name = f"{base}_{counter}{ext}"
            target_path = opensplat_dir / target_name
            counter += 1

    # 复制到模型库
    shutil.copy2(src_path, target_path)
    size = target_path.stat().st_size

    logger.info(f"[EXPERIMENTAL] 模型导入: {src_path} → {target_path} ({size} bytes)")

    # ★ v2.0 写数据库（status=pending 待审核），让用户在「模型列表」里能看到导入记录
    #   之前的版本只复制文件不写库，导入后用户无法在管理列表看到，必须到官网首页才看到。
    db_model_id = None
    try:
        from app.models.model import Model3D
        from app.database import async_session_maker
        from app.models.user import User
        from sqlalchemy import select as _sel

        async with async_session_maker() as db_session:
            # ★ created_by 是 NOT NULL，必须找一个有效 user id。
            #   优先取第一个管理员用户的 id，没有就用第一个用户。
            _u = (await db_session.execute(
                _sel(User.id).where(User.role == 'admin').order_by(User.id).limit(1)
            )).scalars().first()
            if not _u:
                _u = (await db_session.execute(
                    _sel(User.id).order_by(User.id).limit(1)
                )).scalars().first()
            if not _u:
                # 数据库里没有用户，无法创建 Model3D 记录（外键约束）
                raise RuntimeError('数据库中没有用户，无法创建 Model3D 记录')

            model = Model3D(
                name=f"opensplat_imported_{target_path.stem}",
                description=f"OpenSplat 训练导入模型（原文件：{src_path.name}，精修轮数：{data.get('refine_rounds', 0)}）",
                category='other',
                status='pending',  # ★ 用户原话："应该导入到模型库当中，待审核状态的模型库"
                model_url=f"/static-models/opensplat/{target_name}",
                format='ply',
                file_size=size,
                created_by=_u,  # 使用第一个管理员（或任意用户）的 id
                metadata_json={
                    'source': 'opensplat_train_import',
                    'refine_rounds': data.get('refine_rounds', 0),
                    'original_filename': src_path.name,
                },
            )
            db_session.add(model)
            await db_session.commit()
            await db_session.refresh(model)
            db_model_id = str(model.id)
            logger.info(f"[EXPERIMENTAL] 模型导入已写入数据库 model_id={db_model_id} status=pending")
    except Exception as db_err:
        logger.warning(f"[EXPERIMENTAL] 导入时写数据库失败（不影响文件复制）: {db_err}", exc_info=True)

    # ★ v2.13 修复：导入精修时自动生成 meta.json（否则后续精修找不到源工作目录）
    #    尝试匹配已有的 _work_opensplat_* 初训目录作为 source_work_dir
    _import_meta = None
    _opensplat_dir = Path(OPENSLAT_DIR) if 'OPENSLAT_DIR' in dir() else (Path(__file__).resolve().parents[4] / 'models' / 'opensplat')
    # 查找是否有可用的初训工作目录（含 cameras.bin 的 nerf_project）
    _best_src_work = None
    if _opensplat_dir.is_dir():
        for _entry in sorted(_opensplat_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if _entry.name.startswith('_work_opensplat_') and _entry.is_dir():
                _candidate_cam = _entry / 'nerf_project' / 'sparse' / '0' / 'cameras.bin'
                if _candidate_cam.exists():
                    _best_src_work = _entry.name
                    break
    _import_meta = {
        "uid": target_path.stem,
        "source_work_dir": _best_src_work or f"_work_{target_path.stem}",
        "imported": True,
        "original_filename": src_path.name,
        "imported_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "device": "cpu",
    }
    try:
        _meta_path = target_path.with_suffix(target_path.suffix + '.meta.json')
        with open(_meta_path, "w", encoding="utf-8") as _mf:
            json.dump(_import_meta, _mf, ensure_ascii=False, indent=2)
        logger.info(f"[EXPERIMENTAL] ✅ 导入精修已写入 meta.json: source_work_dir={_import_meta['source_work_dir']}")
    except Exception as meta_err:
        logger.warning(f"[EXPERIMENTAL] ⚠️ 导入精修写 meta.json 失败（不影响产物）: {meta_err}")

    return {
        "success": True,
        "name": target_name,
        "uid": target_path.stem,
        "model_id": db_model_id,
        "status": "pending",
        "size_mb": round(size / 1048576, 2),
        "result_url": f"/static-models/opensplat/{target_name}",
        "refine_rounds": data.get('refine_rounds', 0),
        "message": "已导入模型库（待审核状态，可在「模型列表」中查看）",
    }


@router.delete("/opensplat/models/{uid}")
async def delete_opensplat_model(uid: str):
    """删除单个 OpenSplat 模型文件（.ply）。

    同时清理关联的元数据（如果存在）。
    """
    import re
    root = Path(__file__).resolve().parents[4]
    opensplat_dir = root / 'models' / 'opensplat'

    # 安全检查：防止路径穿越
    safe_uid = Path(uid).stem if uid else ''
    if not safe_uid or safe_uid != uid or '/' in uid or '\\' in uid:
        raise HTTPException(status_code=400, detail="无效的模型标识")
    # ★ v2.58 规范统一：磁盘文件（.ply / work_dir / meta.json）用带前缀 uid。
    #   若传入纯 uid（如 e4f2440c），自动补 opensplat_ 前缀匹配磁盘实际命名。
    _norm_uid = safe_uid if safe_uid.startswith('opensplat_') else f'opensplat_{safe_uid}'

    # 查找匹配的 .ply 文件（精确匹配 stem 或完整文件名）
    target_file = None
    if opensplat_dir.exists():
        for f in opensplat_dir.glob('*.ply'):
            if f.stem == _norm_uid or f.name == uid:
                target_file = f
                break

    if not target_file or not target_file.exists():
        raise HTTPException(status_code=404, detail=f"模型文件不存在: {uid}")

    try:
        size_mb = round(target_file.stat().st_size / 1048576, 2)
        target_file.unlink()
        logger.info(f"[EXPERIMENTAL] 删除模型: {target_file.name} ({size_mb} MB)")
        return {"success": True, "deleted": target_file.name, "size_mb": size_mb}
    except Exception as e:
        logger.error(f"[EXPERIMENTAL] 删除模型失败: {uid} - {e}")
        raise HTTPException(status_code=500, detail=f"删除失败: {e}")


@router.post("/opensplat/models/cleanup-checkpoints")
async def cleanup_old_checkpoints(
    request: Request,
    days: int = 7,
):
    """批量清理 N 天前的精修中间检查点文件。

    只删除文件名匹配 `*_NNNN.ply`（步数后缀）且修改时间超过指定天数的文件。
    默认保留 7 天内的检查点。
    """
    import re, time as _time
    try:
        data = await request.json()
        if isinstance(data, dict) and 'days' in data:
            days = int(data.get('days', 7))
    except Exception:
        pass

    if days < 1:
        days = 1

    root = Path(__file__).resolve().parents[4]
    opensplat_dir = root / 'models' / 'opensplat'
    cutoff_ts = _time.time() - (days * 86400)

    deleted = []
    preserved = []

    if opensplat_dir.exists():
        for f in opensplat_dir.glob('*.ply'):
            # 只处理检查点文件（*_NNNN.ply 模式）
            if not re.match(r'.+_\d{3,}\.ply$', f.name):
                continue
            try:
                mtime = f.stat().st_mtime
                if mtime < cutoff_ts:
                    size = f.stat().st_size
                    f.unlink()
                    deleted.append({"name": f.name, "size_mb": round(size / 1048576, 2)})
                    logger.info(f"[EXPERIMENTAL] 清理旧检查点: {f.name}")
                else:
                    preserved.append(f.name)
            except Exception as e:
                logger.warning(f"[EXPERIMENTAL] 清理检查点失败 {f.name}: {e}")

    total_freed = sum(d.get('size_mb', 0) for d in deleted)
    logger.info(f"[EXPERIMENTAL] 检查点清理完成: 删除 {len(deleted)} 个, 释放 {total_freed:.1f} MB, 保留 {len(preserved)} 个")
    return {
        "success": True,
        "deleted_count": len(deleted),
        "preserved_count": len(preserved),
        "total_freed_mb": round(total_freed, 2),
        "days_threshold": days,
        "deleted": deleted[:20],  # 最多返回前 20 条详情
    }


@router.post("/llm/test")
async def test_llm_connection(provider: str = Form('auto'), db: AsyncSession = Depends(get_db)):
    """测试 LLM 大模型连通性（阿里百炼 / DeepSeek）。

    优先使用数据库动态配置（ApiKeyConfig），未配置时回退 .env。
    返回各供应商的测试结果与可用状态。用于前端「AI 模型训练」面板验证配置。
    """
    from app.config import settings
    from app.services.llm.llm_client import LLMClient
    from app.services.llm.config_loader import load_llm_config

    # 从 DB 动态加载配置（DB 优先，.env 兜底）
    cfg = await load_llm_config(db)
    results = {}
    candidates = []

    def _add(provider_name, api_key, base_url, model):
        if api_key and base_url and model:
            candidates.append((provider_name, LLMClient(
                api_key, base_url, model, provider=provider_name)))

    if provider in ('auto', 'aliyun'):
        _add('aliyun', cfg.aliyun_api_key, cfg.aliyun_base_url, cfg.aliyun_model)
    if provider in ('auto', 'deepseek'):
        _add('deepseek', cfg.deepseek_api_key, cfg.deepseek_base_url, cfg.deepseek_model)

    if not candidates:
        return {"ok": False, "message": "未配置任何 LLM 供应商（请在系统设置-API密钥中配置）", "results": {}}

    async def _probe(name, client):
        msg = [{'role': 'user', 'content': '回复 OK 两个字'}]
        content = await client.chat(msg, max_tokens=20, timeout=15)
        return content is not None

    for name, client in candidates:
        try:
            ok = await _probe(name, client)
            # 失败时透出真实原因（HTTP 状态 / 厂商错误码），不再笼统猜测
            if ok:
                detail = '连通正常'
            else:
                err = client.last_error
                if err:
                    if err.get('status') == 401 or err.get('code') in ('invalid_api_key', 'authentication_error'):
                        detail = f"鉴权失败：API Key 无效或已过期（{err.get('status')} {err.get('code')}）"
                    elif err.get('status') == 429:
                        detail = f"配额不足：请求被限流（429）"
                    elif err.get('status') == 'exception':
                        detail = f"网络/连接异常：{err.get('message')}"
                    else:
                        detail = f"调用失败（{err.get('status')} {err.get('code')}）：{err.get('message')}"
                else:
                    detail = '调用失败（无响应）'
            results[name] = {
                'ok': ok,
                'model': client.model,
                'base_url': client.base_url,
                'message': detail,
            }
        except Exception as e:
            results[name] = {'ok': False, 'model': client.model, 'message': str(e)}
        finally:
            await client.close()

    any_ok = any(r.get('ok') for r in results.values())
    return {"ok": any_ok, "message": "至少一个模型可用" if any_ok else "所有模型均不可用", "results": results}


async def _handle_mock_generation(
    task_id: str,
    file: UploadFile,
    version: str,
    current_user,
    db: AsyncSession
):
    """Mock模式：返回示例模型，用于开发测试"""
    from app.services.quota_service import QuotaService

    upload_dir = Path('uploads/experimental')
    upload_dir.mkdir(parents=True, exist_ok=True)

    # 保存上传文件（仅用于记录）
    image_path = upload_dir / f"{task_id}_input.png"
    with open(image_path, 'wb') as f:
        f.write(await file.read())

    logger.info(f"[EXPERIMENTAL] Mock mode: received image {image_path}")

    # 初始化任务状态
    store = get_task_store()
    await store.set_task(task_id, {
        'status': 'processing',
        'progress': 0,
        'message': f'[Mock] 正在生成3D模型... [模型: {version}]',
        'user_id': str(current_user.id)
    })
    logger.info(f"[EXPERIMENTAL] Task created: {task_id}")

    async def mock_process():
        try:
            store = get_task_store()
            # 模拟进度更新
            for progress in [10, 30, 50, 70, 90, 100]:
                await asyncio.sleep(1)  # 每秒更新一次
                msg = f'[Mock] 生成中... {progress}%' if progress < 100 else '[Mock] 生成完成！'
                await store.update_task(task_id, {
                    'progress': progress,
                    'message': msg
                })

            # 使用示例GLB文件
            example_glb = Path(__file__).parent.parent.parent.parent / 'assets' / 'example.glb'

            # 如果示例文件不存在，尝试其他可能的路径
            if not example_glb.exists():
                alternative_paths = [
                    Path('backend/assets/example.glb'),
                    Path('assets/example.glb'),
                    Path(__file__).parent.parent.parent.parent / 'assets' / 'example_model.glb',
                ]
                for alt_path in alternative_paths:
                    if alt_path.exists():
                        example_glb = alt_path
                        break

            # 如果还是找不到，创建一个简单的GLB
            if not example_glb.exists():
                logger.warning(f"[EXPERIMENTAL] Example GLB not found, creating placeholder")
                # 创建一个最小的有效GLB文件（空场景）
                output_path = upload_dir / f"{task_id}_model.glb"
                # GLB文件最小结构：12字节header + 空chunk
                minimal_glb = bytes([
                    0x67, 0x6C, 0x54, 0x46,  # magic: "glTF"
                    0x02, 0x00, 0x00, 0x00,  # version: 2
                    0x0C, 0x00, 0x00, 0x00,  # length: 12 bytes
                ])
                output_path.write_bytes(minimal_glb)
                await store.update_task(task_id, {'glb_path': str(output_path)})
                logger.info(f"[EXPERIMENTAL] Created minimal GLB placeholder: {output_path}")
            else:
                # 复制示例文件
                output_path = upload_dir / f"{task_id}_model.glb"
                import shutil
                shutil.copy2(example_glb, output_path)
                await store.update_task(task_id, {'glb_path': str(output_path)})
                logger.info(f"[EXPERIMENTAL] Copied example GLB: {example_glb} -> {output_path}")

            await store.update_task(task_id, {
                'status': 'completed',
                'generation_time': 6.0
            })

            # 记录API调用成功（仅统计）
            quota_service = QuotaService(db)
            await quota_service.record_api_call(current_user.id, success=True)

            logger.info(f"[EXPERIMENTAL] Mock generation completed: {output_path}")

        except Exception as e:
            logger.error(f"[EXPERIMENTAL] Mock process failed: {e}", exc_info=True)
            store = get_task_store()
            await store.update_task(task_id, {
                'status': 'failed',
                'message': f"异常: {str(e)}"
            })

    # 启动后台任务
    asyncio.create_task(mock_process())

    return {
        'task_id': task_id,
        'status': 'processing',
        'message': 'Mock模式：生成任务已提交',
        'mode': 'mock'
    }


async def _update_task_on_error(task_id: str, store, error_code: str, error_msg: str, user_id: str, db) -> None:
    """统一的生成失败错误分类与任务更新（避免 DRY 违规）。

    根据错误码和错误消息，分类判断失败原因并更新任务状态。
    供内层结果处理和外交异常捕获复用。

    Args:
        task_id: 生成任务ID
        store: TaskStore 实例（异步）
        error_code: 腾讯云SDK错误码（如 InvalidParameterValue.InvalidImageResolution）
        error_msg: 错误详情消息
        user_id: 当前用户ID
        db: 数据库异步会话
    """
    from app.services.quota_service import QuotaService

    error_lower = error_msg.lower()
    code_lower = error_code.lower()

    if error_code in ('ResourceInsufficient', 'FailedOperation.ResourcePackExhausted') \
            or 'resourceinsufficient' in error_lower \
            or 'resourcepackexhausted' in error_lower:
        await store.update_task(task_id, {
            'status': 'failed',
            'message': '❌ 腾讯混元3D资源包已用完！请前往腾讯云控制台购买更多资源包。',
            'resource_exhausted': True
        })
        logger.error(f"[Cloud] 资源包已耗尽: code={error_code}, msg={error_msg}")

    elif 'invalidimageresolution' in code_lower or 'invalidimageresolution' in error_lower:
        # 图片分辨率不符合要求（128-5000），应已被自动缩放处理兜底
        await store.update_task(task_id, {
            'status': 'failed',
            'message': '❌ 图片分辨率不符合要求！请上传单边分辨率在 128-5000 像素之间的图片。',
        })
        logger.error(f"[Cloud] 图片分辨率超限（缩放未兜底）: code={error_code}, msg={error_msg}")

    else:
        await store.update_task(task_id, {
            'status': 'failed',
            'message': f'生成失败: {error_msg} (code: {error_code})'
        })
        logger.error(f"[Cloud] API调用失败: code={error_code}, msg={error_msg}")

    # 记录API调用失败（统计用）—— 不能因统计失败而中断主流程
    try:
        quota_service = QuotaService(db)
        await quota_service.record_api_call(user_id, success=False)
    except Exception as stat_err:
        logger.warning(f"[Cloud] 统计记录失败（不影响主流程）: {stat_err}")


async def _handle_cloud_generation(
    task_id: str,
    file: UploadFile,
    version: str,
    current_user,
    db: AsyncSession,
    background_tasks: BackgroundTasks,
    multi_view_files: Optional[Dict[str, UploadFile]] = None,
    enable_pbr: Optional[bool] = None
):
    """Cloud模式：调用腾讯混元3D API（额度由腾讯云直接管理）
    
    Args:
        multi_view_files: 多视角图片文件字典，键为视角类型（left/right/back/top/bottom/left_front/right_front）
        enable_pbr: 是否开启PBR材质
    """
    from app.services.generation.hunyuan3d_cloud_service import get_hunyuan3d_cloud
    from app.services.quota_service import QuotaService

    # 从配置驱动模块读取版本映射
    # 所有版本的API参数在 .env 的 VERSION_* 中集中配置
    vc = model_versions.get(version)
    if not vc:
        logger.warning(f"[EXPERIMENTAL] 未知版本: {version}，使用默认标准版")
        vc = model_versions.get('hy-3d-3.0') or model_versions.get('rapid')
    api_version = vc.api_version if vc else 'rapid'

    # 不再本地预扣额度，额度由腾讯云API直接管理
    # 腾讯云API会在资源包耗尽时返回 ResourceInsufficient 错误

    upload_dir = Path('uploads/experimental')
    upload_dir.mkdir(parents=True, exist_ok=True)

    image_path = upload_dir / f"{task_id}_input.png"
    with open(image_path, 'wb') as f:
        f.write(await file.read())

    # 保存多视角图片
    multi_view_base64 = {}
    if multi_view_files:
        for view_type, view_file in multi_view_files.items():
            view_path = upload_dir / f"{task_id}_{view_type}.png"
            with open(view_path, 'wb') as f:
                f.write(await view_file.read())
            with open(view_path, 'rb') as f:
                multi_view_base64[view_type] = base64.b64encode(f.read()).decode('utf-8')
            logger.info(f"[EXPERIMENTAL] 保存多视角图片: {view_type} -> {view_path}")

    logger.info(f"[EXPERIMENTAL] Cloud mode: received image {image_path}")

    store = get_task_store()
    await store.set_task(task_id, {
        'status': 'processing',
        'progress': 0,
        'message': '正在上传图片到云端...',
        'user_id': str(current_user.id)
    })

    async def cloud_process():
        try:
            engine = get_hunyuan3d_cloud(version=api_version)
            store = get_task_store()

            await store.update_task(task_id, {
                'progress': 10,
                'message': '正在上传图片到云端...'
            })

            # 定义进度回调函数（从30%→90%区间更新）
            # 注意：此回调在同步上下文中被调用，需通过create_task调度异步更新
            def update_progress(progress_value: int):
                msg_map = {
                    30: '云端提交成功，正在等待GPU处理完成...',
                    50: 'GPU正在渲染3D模型纹理...',
                    70: '模型渲染中，正在生成最终网格...',
                    90: '即将完成，正在下载模型文件...',
                }
                updates = {'progress': progress_value}
                if progress_value in msg_map:
                    updates['message'] = msg_map[progress_value]
                asyncio.create_task(store.update_task(task_id, updates))

            # 从配置驱动模块读取版本信息
            display_name = vc.display if vc else '标准版'

            # 直接保存到 models/generated/{uuid}.glb（统一管理）
            gen_model_id = str(uuid.uuid4())
            static_filename = f"{gen_model_id}.glb"

            # experimental.py → api → app → backend → 项目根 → models/generated/
            current_dir = os.path.dirname(os.path.abspath(__file__))
            project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(current_dir))))
            static_models_dir = os.path.join(project_root, "models", "generated")
            os.makedirs(static_models_dir, exist_ok=True)

            output_path = Path(static_models_dir) / static_filename

            # 从配置驱动模块读取云端处理消息（支持逐版本配置）
            cloud_msg_template = model_versions.get_cloud_message(version)
            await store.update_task(task_id, {
                'message': cloud_msg_template.format(display=display_name)
            })

            await store.update_task(task_id, {'progress': 30})

            result = await engine.generate(
                image_path=str(image_path),
                output_path=str(output_path),
                progress_callback=update_progress,
                multi_view_images=multi_view_base64 if multi_view_base64 else None,
                enable_pbr=enable_pbr,
                face_count=model_versions.get_face_count(version),
            )

            if result['success']:
                # 检查是否有图片自动缩放，若有则生成友好提示
                success_message = '生成完成！'
                image_resize_info = result.get('image_resized')
                if image_resize_info:
                    orig = image_resize_info['original']
                    new = image_resize_info['resized']
                    success_message = (
                        f'生成完成！（检测到原图分辨率 {orig[0]}x{orig[1]} 超出上限 5000，'
                        f'已将图片等比缩放至 {new[0]}x{new[1]} 后处理，未影响生成质量）'
                    )

                await store.update_task(task_id, {
                    'progress': 100,
                    'status': 'completed',
                    'message': success_message,
                    'glb_path': str(output_path),
                    'generation_time': result['generation_time'],
                    'image_resized': image_resize_info,
                })

                # 记录API调用成功（仅统计）
                quota_service = QuotaService(db)
                await quota_service.record_api_call(current_user.id, success=True)

                # 模型已直接保存到 models/generated/
                logger.info(f"[Cloud] Model saved to: {output_path}")

                # 保存模型记录到数据库（自动保存到后台模型管理列表）
                try:
                    from app.models.model import Model3D
                    from app.database import async_session_maker

                    file_size = output_path.stat().st_size

                    # 使用统一的 /static-models/ 路径
                    model_url_path = f"/static-models/generated/{static_filename}"

                    async with async_session_maker() as db_session:
                        # 创建模型记录
                        model = Model3D(
                            name=f"混元3D生成_{display_name}_{task_id[:8]}",
                            description=f"通过腾讯混元3D云端API生成的3D模型",
                            category='other',
                            status='approved',  # 自动审核通过
                            model_url=model_url_path,
                            format='glb',
                            file_size=file_size,
                            created_by=current_user.id,
                            tags=["AI生成", "混元3D", "云端", display_name]
                        )
                        db_session.add(model)
                        await db_session.commit()
                        await db_session.refresh(model)

                        await store.update_task(task_id, {'model_id': str(model.id)})
                        logger.info(f"[Cloud] Model saved to database: {model.id} (URL: {model_url_path})")

                except Exception as db_error:
                    logger.error(f"[Cloud] 保存到数据库失败: {db_error}", exc_info=True)
                    # 不影响生成结果，仅记录错误

                logger.info(f"[Cloud] Generation success: {output_path}, time: {result['generation_time']:.2f}s")
            else:
                error_msg = result.get('error', '未知错误')
                error_code = result.get('error_code', '')
                await _update_task_on_error(task_id, store, error_code, error_msg, current_user.id, db)

        except Exception as e:
            error_str = str(e)
            error_code = getattr(e, 'code', 'Unknown')
            logger.error(f"[Cloud] Generation exception: {error_str}", exc_info=True)
            store = get_task_store()
            await _update_task_on_error(task_id, store, error_code, error_str, current_user.id, db)

    if background_tasks:
        background_tasks.add_task(cloud_process)
    else:
        await cloud_process()

    return {
        'task_id': task_id,
        'status': 'processing',
        'message': '生成任务已提交，请在后台查看进度',
        'mode': 'cloud'
    }


@router.get("/download/{task_id}")
async def download_result(task_id: str):
    """下载生成结果"""
    store = get_task_store()
    result = await store.get_task(task_id)
    if not result or result.get('status') != 'completed':
        raise HTTPException(status_code=404, detail='Result not ready')
    
    glb_path = result.get('glb_path')
    if not glb_path or not Path(glb_path).exists():
        raise HTTPException(status_code=404, detail='File not found')
    
    logger.info(f"[EXPERIMENTAL] Downloading model: {glb_path}")
    
    return FileResponse(
        path=glb_path,
        filename=f"model_{task_id}.glb",
        media_type="model/gltf-binary"
    )


@router.post("/task/{task_id}/early-stop")
async def early_stop_task(task_id: str):
    """手动早停：让正在训练的任务立刻收尾（保存 PLY + 生成 meta.json）。

    与 /cancel 的区别（关键，别混用）：
      | | /cancel | /early-stop（本接口） |
      |---|---|---|
      | 手段 | 直接 kill train_pipeline 父进程 | 写哨兵文件，让 train_pipeline **自己**优雅收尾 |
      | PLY | 后端事后扫检查点，复制成 final_xxx.ply | train_pipeline 走 `_finalize_from_intermediate`，产出标准 `<uid>.ply` |
      | meta.json | ❌ 不生成（进程已被杀，收尾代码没机会跑） | ✅ 生成 `<uid>.meta.json`，可直接用于后续精修 |
      | 任务状态 | cancelled | completed（正常走完 RESULT_URL 流程） |

    实现原理：
      train_pipeline.py 主循环阻塞在读 openSplat stdout，每读一行 Step 都会检查
      `models/opensplat/_stop_<uid>.flag` 是否存在（见 `_check_manual_stop`）。
      检测到就 terminate C++ → 取最新中间 PLY → 写 sidecar meta → 正常 return 0。
      不用信号是因为 Windows 无 SIGUSR1，且 openSplat C++ 不监听任何自定义信号。

    前置条件：训练必须已写过至少一个检查点（--save-every 周期，通常 1000 步），
    否则没有中间 PLY 可取，会收尾失败。本接口会返回 checkpoint_ready 供前端提示。
    """
    from pathlib import Path as _P

    store = get_task_store()
    try:
        task_data = await store.get_task(task_id)
    except Exception:
        task_data = None

    # 1) 进程必须还活着，否则早停无意义（没人会去读哨兵文件）
    proc = _RUNNING_PROCS.get(task_id)
    is_running = bool(proc and proc.poll() is None)
    if not is_running:
        # ★ v2.60 兜底探测：后端重启后 _RUNNING_PROCS / task_store 被清空，
        #   但训练子进程（独立 Popen）或 Docker 容器不受影响、仍在跑。
        #   此时内存注册表查不到进程 → 若直接拒绝，用户无法对"重启后仍在跑的训练"
        #   执行早停（只能等进程自己结束或断点续训）。这里增加磁盘+Docker 兜底探测，
        #   只要判定训练确实还在跑，就仍然写哨兵（真实子进程读到后会优雅收尾），
        #   避免"早停按钮重启后端后失效"这一隐性 bug。
        _fallback_alive = _is_training_alive_on_disk(task_id)
        if not _fallback_alive:
            # 进程不在了且兜底探测也未发现存活迹象，可能还有 Docker 僵尸容器，顺手清理
            _cleanup_opensplat_docker_containers(task_id)
            if task_id.startswith('refine_'):
                _cleanup_opensplat_docker_containers(task_id[len('refine_'):])
            return {
                'task_id': task_id,
                'requested': False,
                'running': False,
                'message': '该任务当前没有正在运行的训练进程，无法手动早停。'
                           '若任务已结束，产物与 meta.json 应已在收尾时自动生成；'
                           '若进程因后端重启丢失，请改用 /cancel 重置状态。',
            }
        # 兜底判定仍在跑：记日志，继续走下方写哨兵逻辑（让真实子进程优雅收尾）
        logger.warning(
            f"[EARLY-STOP] 内存注册表无进程，但磁盘/Docker 兜底探测表明训练仍在跑 "
            f"(task_id={task_id})，将继续写哨兵文件以优雅终止。")
        # 标记：非内存进程，下游写哨兵后仅提示"已触发，等待子进程收尾"
        _fallback_stop = True
    else:
        _fallback_stop = False

    # 2) 写哨兵文件到 PLY 输出目录（与 train_pipeline 的 out_dir 一致）
    #    路径映射见 MEMORY：/static-models → 项目根 models/（不是 backend/models/）
    root = _P(__file__).resolve().parents[4]
    opensplat_dir = root / 'models' / 'opensplat'
    opensplat_dir.mkdir(parents=True, exist_ok=True)
    flag_path = opensplat_dir / f"_stop_{task_id}.flag"
    try:
        flag_path.write_text(_now_iso(), encoding='utf-8')
    except Exception as e:
        logger.error(f"[EXPERIMENTAL] 写早停哨兵失败 task_id={task_id}: {e}")
        raise HTTPException(status_code=500, detail=f"写早停哨兵失败: {e}")

    # 3) 探测是否已有中间检查点（决定能否产出 PLY），仅用于提示，不阻断
    checkpoint_ready = False
    latest_step = None
    try:
        import re as _re
        pat = _re.compile(rf"^{_re.escape(task_id)}_(\d+)\.ply$")
        steps = [int(m.group(1)) for f in opensplat_dir.glob(f"{task_id}_*.ply")
                 if (m := pat.match(f.name))]
        if steps:
            checkpoint_ready = True
            latest_step = max(steps)
    except Exception:
        pass

    # 4) 标记任务消息（状态仍保持 processing，等 train_pipeline 自己走完收尾转 completed）
    try:
        await store.update_task(task_id, {
            'message': '已请求手动早停，训练将在下一个进度行收尾并保存 PLY + meta.json',
            'early_stop_requested_at': _now_iso(),
        })
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] 标记 early_stop_requested 失败: {e}")

    logger.info(f"[EXPERIMENTAL] 手动早停已请求 task_id={task_id} "
                f"flag={flag_path.name} checkpoint_ready={checkpoint_ready} latest_step={latest_step} "
                f"via_fallback={_fallback_stop}")
    _fallback_hint = (
        '（注：后端进程已重启，内存注册表无此进程，已通过磁盘/Docker 兜底探测确认训练仍在跑，'
        '哨兵文件已写入，真实子进程读到后会优雅收尾。）'
        if _fallback_stop else '')
    return {
        'task_id': task_id,
        'requested': True,
        'running': True,
        'via_fallback': _fallback_stop,
        'checkpoint_ready': checkpoint_ready,
        'latest_checkpoint_step': latest_step,
        'previous_status': (task_data or {}).get('status'),
        'message': (
            f'早停请求已发出。训练会在下一个 Step 输出时收尾，'
            f'保存 PLY（磁盘最新检查点 {latest_step} 步；日志实时步数可能更高，'
            f'最终产物基于最近的检查点）并生成 meta.json，随后可直接用于精修。'
            + _fallback_hint
            if checkpoint_ready else
            '早停请求已发出，但当前尚未写出任何检查点（通常需训练到约 1000 步）。'
            '若此时收尾将无 PLY 可保存，建议等出现第一个检查点后再早停。'
        ),
    }


@router.post("/task/{task_id}/cancel")
async def cancel_task(task_id: str):
    """取消正在运行的训练任务（终止 opensplat 子进程）。

    设计要点：
    - 同时支持「内存有任务 + 磁盘有检查点」两种场景
    - 通过 _RUNNING_PROCS 注册表找到对应子进程并 terminate
    - 若进程已在 _RUNNING_PROCS 找不到（如重启过、训练已结束），仍尝试清理磁盘日志标记
      让用户能"重置"卡死的状态
    """
    store = get_task_store()
    try:
        task_data = await store.get_task(task_id)
    except Exception:
        task_data = None

    # 1) 终止子进程 + 清理 Docker 僵尸容器（v2.53）
    clean_result = cleanup_docker_and_terminate(task_id)
    proc_killed = clean_result['terminated']
    if clean_result['containers_cleaned'] > 0:
        logger.info(f"[EXPERIMENTAL] cancel_task 已清理 {clean_result['containers_cleaned']} 个僵尸容器")
    # 2) 标记任务状态为 cancelled
    try:
        # ★ v2.1 必须保留 engine/task_type 字段，否则 list_tasks 用 engine=opensplat 过滤时找不到这个取消的任务
        await store.update_task(task_id, {
            'status': 'cancelled',
            'message': '用户取消训练',
            'cancelled_at': _now_iso(),
            'engine': (task_data or {}).get('engine') or 'opensplat',  # 保留原 engine 字段
            'task_type': (task_data or {}).get('task_type') or 'train',
        })
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] 标记 cancelled 失败: {e}")

    # 3) 清理注册表
    unregister_process(task_id)

    # ★ v2.0 取消训练时尝试生成最终 ply 模型（取当前最新检查点复制为可用模型）
    #   用户原话："取消训练 是否已经实现了这个功能，当取消训练 也就是把当前这个模型截止
    #   并生成好ply模型。待后续可以点击精修模型"
    ply_model_info = None
    try:
        from pathlib import Path as _P
        root = _P(__file__).resolve().parents[4]
        opensplat_dir = root / 'models' / 'opensplat'
        ckpt_step = (task_data or {}).get('checkpoint_step')
        if not ckpt_step:
            try:
                _ckpt_path, ckpt_step = _find_resume_checkpoint(task_id)
            except Exception:
                ckpt_step = None
        if ckpt_step:
            src_ply = opensplat_dir / f"{task_id}_{ckpt_step}.ply"
            if src_ply.exists():
                target_ply = opensplat_dir / f"final_{task_id}_{ckpt_step}.ply"
                counter = 1
                while target_ply.exists():
                    target_ply = opensplat_dir / f"final_{task_id}_{ckpt_step}_{counter}.ply"
                    counter += 1
                import shutil as _sh
                _sh.copy2(src_ply, target_ply)
                ply_model_info = {
                    'ply_name': target_ply.name,
                    'ply_url': f'/static-models/opensplat/{target_ply.name}',
                    'ckpt_step': ckpt_step,
                    'size_mb': round(target_ply.stat().st_size / 1048576, 2),
                }
                logger.info(f"[EXPERIMENTAL] 取消时生成最终 ply 模型: {target_ply.name}")
                try:
                    from app.models.model import Model3D
                    from app.database import async_session_maker
                    from app.models.user import User
                    from sqlalchemy import select as _sel
                    async with async_session_maker() as db_session:
                        _u = (await db_session.execute(
                            _sel(User.id).where(User.role == 'admin').order_by(User.id).limit(1)
                        )).scalars().first()
                        if not _u:
                            _u = (await db_session.execute(
                                _sel(User.id).order_by(User.id).limit(1)
                            )).scalars().first()
                        if _u:
                            model = Model3D(
                                name=f"opensplat_cancelled_{task_id}_{ckpt_step}",
                                description=f"OpenSplat 训练被取消（保留检查点：{ckpt_step}步）",
                                category='other',
                                status='pending',
                                model_url=f"/static-models/opensplat/{target_ply.name}",
                                format='ply',
                                file_size=target_ply.stat().st_size,
                                created_by=_u,
                                metadata_json={
                                    'source': 'opensplat_train_cancelled',
                                    'checkpoint_step': ckpt_step,
                                    'task_id': task_id,
                                },
                            )
                            db_session.add(model)
                            await db_session.commit()
                            await db_session.refresh(model)
                            ply_model_info['model_id'] = str(model.id)
                            logger.info(f"[EXPERIMENTAL] 取消生成的 ply 已写数据库 model_id={model.id} status=pending")
                except Exception as db_err:
                    logger.warning(f"[EXPERIMENTAL] 取消时写数据库失败: {db_err}")
    except Exception as e:
        logger.warning(f"[EXPERIMENTAL] 取消时生成 ply 失败: {e}")

    logger.info(f"[EXPERIMENTAL] 取消任务 task_id={task_id} proc_killed={proc_killed} ply={ply_model_info}")
    return {
        'task_id': task_id,
        'cancelled': True,
        'proc_killed': proc_killed,
        'previous_status': (task_data or {}).get('status'),
        'ply_model': ply_model_info,
        'message': (
            f"已取消训练并保留检查点模型（{ply_model_info['ckpt_step']} 步）"
            if ply_model_info else
            # ★ v2.1 明确说明：未生成 ply 是因为训练还没保存检查点，不是 bug
            "已取消训练子进程。当前训练尚未保存任何检查点（< 1000 步或未到首个保存点），所以无法生成 ply 模型。"
            "如需保留中间模型，请等训练到第一个保存点（约 1000 步）后再取消。"
        ),
    }


def _now_iso() -> str:
    """返回当前时间 ISO 格式字符串。"""
    import datetime as _dt
    return _dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S')


# ============================================================================
# 续训资源详情 API — 为前端续训选择器提供每个任务的阶段/大小/百分比
# ============================================================================

@router.get("/opensplat/resume-resources")
async def get_resume_resources(limit: int = 20, include_blocked: bool = False):
    """获取所有可续训任务的资源详情（阶段、大小、完成百分比）。

    ★ v2.31 判定标准以 openSplat C++ 源码为唯一依据（不再凭经验猜）：
      opensplat.cpp:114 inputDataFromX(projectRoot)  ← 先加载 COLMAP 项目
      opensplat.cpp:125 Model(inputData, ...)        ← 构造模型
      opensplat.cpp:139 model.loadPly(resume)        ← 最后才读 PLY
      ⇒ 「有 PLY」不等于能续训；COLMAP 项目残缺时两种模式都会 throw。

    | 模式 | 硬条件 | 起始 step |
    |:--|:--|:--|
    | Checkpoint-Resume | 合格 PLY + 完整 COLMAP | N+1 |
    | COLMAP-Resume     | 完整 COLMAP（跳过 SfM，非真续训） | 1 |

    完整 COLMAP = database.db>1MB + sparse/0/{cameras,images,points3D}.bin + images/ 非空
    合格 PLY   = 行1 "ply" / 行2 "format binary_little_endian 1.0"
                 / 行3 "comment Generated by opensplat at iteration N" 且 N>=1

    Args:
        limit: 返回条数上限
        include_blocked: True 时连同「有资源但不可续训」的任务一起返回（带 blockers
                         说明缺什么），用于诊断「为什么我的任务不在选择器里」。
                         默认 False，选择器只拿可续训任务。

    返回：tasks[].resumable / blockers[] / resume_from_step / resume_ply
    """
    from pathlib import Path as _P
    store = get_task_store()
    all_tasks = await store.list_tasks()

    # 阶段定义（与 OpenSplatPage.tsx PHASES 保持一致）
    PHASE_DEFS = [
        {'key': 'colmap_feature', 'label': 'COLMAP 特征提取', 'desc': 'SIFT 特征点检测'},
        {'key': 'colmap_match',   'label': 'COLMAP 特征匹配', 'desc': '图像配对'},
        {'key': 'colmap_mapper',  'label': 'COLMAP 稀疏重建', 'desc': 'SfM 三角化'},
        {'key': 'opensplat_train', 'label': 'openSplat 训练', 'desc': '3DGS 优化'},
    ]

    root = _P(__file__).resolve().parents[4]  # web3D/
    opensplat_dir = root / 'models' / 'opensplat'

    # ★ v2.32 修复：MemoryTaskStore 重启后内存清空，导致 resume-resources 返回空。
    #   改为「以磁盘目录为主、task_store 为辅」的双源扫描策略：
    #   1) 先扫 _work_opensplat_* 目录（磁盘持久化，重启不丢）
    #   2) 再从 task_store 取 opensplat_ 任务（内存，含正在跑的）
    #   3) 合并去重（以磁盘 uid 为准）
    import os as _os

    # --- 源 A：磁盘扫描 _work_opensplat_* 目录 ---
    disk_uids = set()
    if opensplat_dir.is_dir():
        for entry in opensplat_dir.iterdir():
            if entry.is_dir() and entry.name.startswith('_work_opensplat_'):
                # _work_opensplat_{uid} 或 _work_opensplat_{uid}_xxx
                name_core = entry.name.removeprefix('_work_opensplat_')
                uid = name_core.split('_')[0] if '_' in name_core else name_core
                if uid:
                    disk_uids.add(uid)

    # --- 源 B：task_store 内存记录 ---
    store_uids = set()
    for t in all_tasks:
        uid = t.get('uid', '')
        if uid.startswith('opensplat_'):
            store_uids.add(uid.removeprefix('opensplat_'))

    # 合并：磁盘为主 + store 补充（可能有些任务 work_dir 已删但 store 还有记录）
    all_uids = disk_uids | store_uids
    logger.info(f"[Resume-Resources] 磁盘扫描={len(disk_uids)}个, task_store={len(store_uids)}个, 合并去重={len(all_uids)}个")

    results = []
    for task_uid in all_uids:
        # ★ v2.32：从 task_store 查找对应记录（补充 created_at 等元数据）
        _task_rec = next((tt for tt in all_tasks if tt.get('uid', '') == f'opensplat_{task_uid}'), None)

        # ★ v2.31：跳过正在运行的任务（避免续训冲突）
        if _task_rec and _task_rec.get('status') == 'processing':
            continue

        phases_info = []
        has_resource = False
        total_size = 0

        # --- 检查 COLMAP 资源 ---
        # ★ v2.31 修复（openSplat C++ 源码实证）：
        #   续训时 opensplat.cpp:114 先 inputDataFromX(projectRoot) 构造 Model，
        #   :139 才 loadPly(resume)。所以「有 PLY」不足以续训，COLMAP 项目必须完整可解析。
        #
        #   input_data.cpp:19  → 有 sparse/ 或 cameras.bin 才走 COLMAP 分支，否则
        #                        throw "Invalid project folder"
        #   colmap.cpp:23-25   → cameras.bin / images.bin / points3D.bin 三件套缺一即 throw
        #   input_data.cpp:36-43 → cam.loadImage() 逐张真读原图，images/ 目录必须在且非空
        #
        #   旧版只校验 cameras.bin，漏了 images.bin / points3D.bin / 原图目录，
        #   会出现「选择器里能选、一跑就 throw」。此处补齐全部四项。
        colmap_work_dirs = list(opensplat_dir.glob(f'_work_opensplat_{task_uid}*/nerf_project'))
        colmap_done = False
        colmap_size = 0
        colmap_blockers = []   # 记录缺失项，回传前端用于提示「为什么不能续训」
        colmap_img_count = 0
        if colmap_work_dirs:
            work_dir = colmap_work_dirs[0].parent
            nerf_dir = work_dir / 'nerf_project'
            db_file = nerf_dir / 'database.db'
            sparse_dir = nerf_dir / 'sparse' / '0'
            img_dir = nerf_dir / 'images'

            # ★ v2.32：优先读 train_pipeline 写出的阶段快照索引 `_stage_{uid}.json`。
            #   该索引在 mapper 成功 / 首个 PLY / 训练完成 时由 _write_stage_marker 固化，
            #   是「刚好满足门槛即保存」机制的落盘点。读它可秒级判定、且规避 Windows glob 偶发失效。
            #   索引为「加速+声明层」，磁盘仍为「真校验层」——索引声明 sparse 达成时，
            #   仍需 points3D.bin 真实存在才采信（防索引过期/误写）。
            _stage_idx = opensplat_dir / f'_stage_{task_uid}.json'
            _idx_sparse_ok = False
            if _stage_idx.exists():
                try:
                    import json as _json
                    _idx = _json.loads(_stage_idx.read_text(encoding='utf-8'))
                    _idx_sparse_ok = 'sparse' in _idx.get('stages', {})
                except Exception:
                    _idx_sparse_ok = False

            if _idx_sparse_ok and (sparse_dir / 'points3D.bin').exists():
                # 索引声明 + 关键文件确认 → 直接采信，跳过逐文件详细 stat（性能）
                colmap_done = True
                db_size = db_file.stat().st_size if db_file.exists() else 0
                colmap_size += db_size
                for _sub in (img_dir, sparse_dir):
                    if _sub.exists():
                        for f in _sub.iterdir():
                            if f.is_file():
                                colmap_size += f.stat().st_size
                _match_dir = work_dir / 'matches'
                if _match_dir.exists():
                    for f in _match_dir.iterdir():
                        if f.is_file():
                            colmap_size += f.stat().st_size
                colmap_img_count = sum(1 for f in img_dir.iterdir() if f.is_file()) if img_dir.exists() else 0
                logger.info(f"[Resume-Resources] task={task_uid}: 命中阶段索引 sparse（磁盘确认 points3D.bin 存在），秒级判定可续训")
            elif not db_file.exists():
                colmap_blockers.append('database.db 不存在')
            else:
                db_size = db_file.stat().st_size
                if db_size <= 1 * 1024 * 1024:
                    colmap_blockers.append(f'database.db 过小({db_size/1048576:.1f}MB≤1MB)')
                else:
                    # ★ colmap.cpp:23-25 硬校验的三件套，缺一 openSplat 直接 throw
                    for _bin in ('cameras.bin', 'images.bin', 'points3D.bin'):
                        if not (sparse_dir / _bin).exists():
                            colmap_blockers.append(f'sparse/0/{_bin} 缺失')
                    # ★ input_data.cpp:36-43 cam.loadImage() 需要真实原图
                    if not img_dir.exists():
                        colmap_blockers.append('images/ 原图目录不存在')
                    else:
                        colmap_img_count = sum(1 for f in img_dir.iterdir() if f.is_file())
                        if colmap_img_count == 0:
                            colmap_blockers.append('images/ 原图目录为空')

                    if not colmap_blockers:
                        colmap_done = True
                        colmap_size += db_size
                        for f in img_dir.iterdir():
                            if f.is_file():
                                colmap_size += f.stat().st_size
                        # sparse/0 三件套体积
                        if sparse_dir.exists():
                            for f in sparse_dir.iterdir():
                                if f.is_file():
                                    colmap_size += f.stat().st_size
                        # matches 目录
                        match_dir = work_dir / 'matches'
                        if match_dir.exists():
                            for f in match_dir.iterdir():
                                if f.is_file():
                                    colmap_size += f.stat().st_size
        else:
            colmap_blockers.append('_work_opensplat_* 工作目录不存在')

        # ★ v2.32 抢救判定：COLMAP 项目不完整（colmap_done=False），但 work 目录在 +
        #   database.db 有效（>1MB 且含 images/matches 表）→ 仅 mapper 失败，可「仅重跑 mapper」
        #   抢救（跳过最耗时 feature+matcher，跑完即补三件套 → 立即可真续训/精修）。
        #   这是 13 个「db 76MB 但 sparse/0 三件套全缺」任务的精准归类，与「彻底残缺」区分。
        recoverable = False
        recover_reason = None
        if not colmap_done and colmap_work_dirs:
            _db = work_dir / 'nerf_project' / 'database.db'
            if _db.exists() and _db.stat().st_size > 1024 * 1024:
                recoverable = True
                recover_reason = 'database.db 已有效，仅 mapper 失败（sparse/0 三件套缺失）→ 可仅重跑 mapper 抢救'

        if colmap_blockers:
            logger.info(f"[Resume-Resources] task={task_uid}: COLMAP 项目不完整 → "
                        f"{'; '.join(colmap_blockers)}（openSplat --input 会 throw）")

        # COLMAP 前三个阶段
        for i, ph in enumerate(PHASE_DEFS[:3]):
            done = colmap_done if i < 3 else False  # COLMAP 三阶段一起判断
            size_mb = round(colmap_size / 1048576, 1) if (done and i == 2) else 0
            phases_info.append({
                'key': ph['key'],
                'label': ph['label'],
                'desc': ph['desc'],
                'done': done,
                'resource_size_mb': size_mb,
            })
        if colmap_done:
            has_resource = True
            total_size += colmap_size

        # --- 检查 PLY 检查点 ---
        # ★ v2.30 关键修复：磁盘真实文件名是 `opensplat_{uid}_{step}.ply`
        #   （train_pipeline.py 中 args.uid = opensplat_xxx，--save-every 写出 <uid>_<step>.ply）
        #   所以必须用 `opensplat_{task_uid}_*.ply` 前缀 glob，而非 `{task_uid}_*.ply`！
        #   旧写法查不到任何检查点 → Checkpoint-Resume 永远为空 → 续训选择器查不到任务。
        ply_files = []
        if opensplat_dir.exists():
            # 带 step 后缀的周期检查点（主要来源）
            for pf in opensplat_dir.glob(f'opensplat_{task_uid}_*.ply'):
                if pf.exists():
                    ply_files.append(pf)
            # 也检查 final_ 前缀的
            for pf in opensplat_dir.glob(f'final_opensplat_{task_uid}_*.ply'):
                if pf.exists():
                    ply_files.append(pf)
            # 兜底：无 step 后缀的基础 PLY（如 opensplat_xxx.ply，训练正常结束产物）
            if not ply_files:
                for pf in opensplat_dir.glob(f'opensplat_{task_uid}.ply'):
                    if pf.exists():
                        ply_files.append(pf)

        ply_done = len(ply_files) > 0
        ply_size = sum(pf.stat().st_size for pf in ply_files) if ply_files else 0
        ply_size_mb = round(ply_size / 1048576, 1)

        phases_info.append({
            'key': 'opensplat_train',
            'label': 'openSplat 训练',
            'desc': '3DGS 优化',
            'done': ply_done,
            'resource_size_mb': ply_size_mb,
        })
        if ply_done:
            has_resource = True
            total_size += ply_size

        # --- 无资源则跳过 ---
        if not has_resource:
            continue

        # --- 计算完成百分比 ---
        # ★ v2.29 优化：不再用简单阶段数除法，而是从 PLY 文件名提取 step 数
        #   例如 opensplat_xxx_5600.ply → 5600 步，假设总 iters=7000 → 80%
        max_step = 0
        if ply_files:
            for pf in ply_files:
                m = _CHECKPOINT_RE.match(pf.name)
                if m and m.group(2):
                    try:
                        s = int(m.group(2))
                        if s > max_step:
                            max_step = s
                    except ValueError:
                        pass

        # 默认总迭代数（与 train_pipeline.py --iters 默认值一致）
        DEFAULT_TOTAL_ITERS = 7000
        if max_step > 0:
            # 有精确 step 信息，用它计算百分比
            completion_pct = min(int(max_step / DEFAULT_TOTAL_ITERS * 100), 99)  # 上限99%，100%只有completed状态
        else:
            # 回退到阶段计数（粗糙但可用）
            done_count = sum(1 for p in phases_info if p['done'])
            completion_pct = int(done_count / len(phases_info) * 100)

        # --- 判断续训模式 ---
        # ★ v2.31（openSplat 源码实证）：Model 先构造（需完整 COLMAP）后 loadPly（需合格 PLY）。
        #   opensplat.cpp:114 inputDataFromX → :125 Model(...) → :139 loadPly(resume)
        #   因此 Checkpoint-Resume 的硬条件是「合格 PLY」AND「完整 COLMAP」，缺一不可。
        #   旧逻辑只要有 PLY 就标 Checkpoint-Resume → 虚假可用，一跑就 throw。
        blockers = list(colmap_blockers)

        # PLY header 校验（model.cpp:622-770 loadPly 逐行硬校验）
        #   行1 必须 "ply"；行2 必须 "format binary_little_endian 1.0"（ASCII PLY 不认）；
        #   行3 必须 "comment Generated by opensplat at iteration <N>" 且 N>=1
        valid_ply = None
        valid_ply_step = 0
        for pf in sorted(ply_files, key=lambda p: p.stat().st_size, reverse=True):
            try:
                with open(pf, 'rb') as _f:
                    l1 = _f.readline().strip()
                    l2 = _f.readline().strip()
                    l3 = _f.readline().strip()
                if l1 != b'ply':
                    continue
                if l2 != b'format binary_little_endian 1.0':
                    continue
                _pat = b'comment Generated by opensplat at iteration '
                if not l3.startswith(_pat):
                    continue
                _step = int(l3[len(_pat):].strip())
                if _step < 1:      # model.cpp:763 iteration 不能从 0 开始
                    continue
                valid_ply = pf
                valid_ply_step = _step
                break
            except Exception:
                continue

        if ply_done and valid_ply is None:
            blockers.append('PLY 缺少 openSplat 迭代注释或非 binary_little_endian（loadPly 会 throw）')

        if valid_ply is not None and colmap_done:
            resume_mode = 'Checkpoint-Resume'
            # ★ v2.32 术语明确：这是「真续训」——从 step=N+1 接着跑（opensplat.cpp:139）
            resume_mode_label = '真续训(Checkpoint)'
        elif colmap_done:
            resume_mode = 'COLMAP-Resume'
            # ★ v2.32 术语澄清：这**不是续训**，只是复用已算好的 SfM（database.db
            #   含 images/matches 表），跳过最耗时的 feature_extractor+exhaustive_matcher，
            #   但 mapper 要重跑、训练从 step=1 重来。前端必须如实标注，不可误导为「续训」。
            resume_mode_label = '复用SfM(非续训)'
        else:
            # COLMAP 项目残缺 → 两种模式都起不来（Model 构造阶段就 throw）
            resume_mode = None
            resume_mode_label = None

        # ★ v2.32：读阶段索引，回传已达阶段（前端可显示「本任务已保全到哪一级」）
        _stage_reached = []
        _stage_idx2 = opensplat_dir / f'_stage_{task_uid}.json'
        if _stage_idx2.exists():
            try:
                _idx2 = __import__('json').loads(_stage_idx2.read_text(encoding='utf-8'))
                _stage_reached = list(_idx2.get('stages', {}).keys())
            except Exception:
                _stage_reached = []

        # ★ v2.55 修复：后端重启后 task_store 内存清空 → _task_rec=None → 旧逻辑硬编码 'unknown'。
        #   改为从磁盘资源推断真实状态：
        #   - 有 PLY 检查点 + COLMAP 完成 → 'completed'(训练正常结束) 或 'interrupted'(有检查点但非正常结束)
        #   - 仅 COLMAP 完成 → 'colmap_done'(SfM 阶段完成，训练未开始或失败)
        #   - 有 PLY 但 COLMAP 不完整 → 'partial'(部分结果，不可续训但可抢救)
        #   - 无任何资源（理论上到不了这里，因为前面 has_resource=False 已 continue）
        if _task_rec:
            _inferred_status = _task_rec.get('status', 'unknown')
        elif valid_ply is not None and colmap_done:
            # 有合格 PLY + 完整 COLMAP：训练曾正常产出检查点
            _inferred_status = 'interrupted' if max_step < DEFAULT_TOTAL_ITERS else 'completed'
        elif colmap_done:
            _inferred_status = 'colmap_done'
        elif ply_done:
            _inferred_status = 'partial'
        else:
            _inferred_status = 'unknown'

        results.append({
            'uid': f'opensplat_{task_uid}',
            # ★ v2.60 修复：task_uid 统一带 opensplat_ 前缀，与 uid / store key / 前端轮询完全一致。
            #   旧版返回纯 uid（如 'e4f2440c'），与 uid 字段（'opensplat_e4f2440c'）不一致，
            #   若前端误用 task_uid 调 resume/get_task_status 会直接 404。
            'task_uid': f'opensplat_{task_uid}',
            'status': _inferred_status,
            'created_at': _task_rec.get('created_at') if _task_rec else None,
            'updated_at': (_task_rec.get('updated_at') or _task_rec.get('created_at')) if _task_rec else None,
            'phases': phases_info,
            'total_size_mb': round(total_size / 1048576, 1),
            'completion_pct': completion_pct,
            'resume_mode': resume_mode,
            'resume_mode_label': resume_mode_label,
            'stages_reached': _stage_reached,
            'ply_count': len(ply_files),
            # v2.31 新增：可续训判定 + 阻塞原因（前端据此禁用按钮并提示）
            'resumable': resume_mode is not None,
            'blockers': blockers,
            # ★ v2.32：抢救标识（仅 mapper 失败、db 有效）— 前端据此显示「仅重跑 mapper」按钮
            'recoverable': recoverable,
            'recover_reason': recover_reason,
            'resume_from_step': valid_ply_step,
            'resume_ply': valid_ply.name if valid_ply else None,
            'colmap_image_count': colmap_img_count,
        })

    # 按 updated_at 降序排列（最近修改的在前）
    # ★ v2.32 修复：updated_at 可能为 None（磁盘扫描无 task_store 记录），需处理
    results.sort(key=lambda x: x.get('updated_at') or '', reverse=True)

    # ★ v2.31：默认只回「可被操作」的任务（可续训 + 可抢救），避免用户选了却跑不起来；
    #   include_blocked=True 时全部返回（含彻底残缺 blocked），用于排查「为什么查不到」。
    #   ★ v2.32 修复：recoverable（仅 mapper 失败，可抢救）属于 blocked 组但带抢救入口，
    #     不应被 include_blocked=False 误过滤——否则「仅重跑 mapper」入口消失。
    resumable = [r for r in results if r['resumable']]
    recoverable = [r for r in results if r.get('recoverable')]
    actionable = resumable + recoverable
    blocked = [r for r in results if not r['resumable'] and not r.get('recoverable')]
    out = results if include_blocked else actionable

    return {
        'tasks': out[:limit],
        'total': len(out),
        'resumable_count': len(resumable),
        'blocked_count': len(blocked),
    }


# ============================================================================
# ★ v2.32 mapper-only 抢救接口：仅重跑 mapper（跳过 feature/matcher）
# ============================================================================

@router.post("/opensplat/rescue/mapper-only")
async def rescue_mapper_only(request: Request):
    """抢救「database.db 有效但 sparse/0 三件套缺失」的 mapper 失败任务。

    流程：
      1. 从 body 读 uid；
      2. 定位 _work_opensplat_{uid}* 工作目录；
      3. 调用 train_pipeline.colmap_sfm(force_skip_sfm=True) 仅重跑 mapper（省最耗时两步）；
      4. 成功后补 sparse 阶段标记 + 刷新阶段索引；
      5. 前端刷新 resume-resources 即可看到该任务变为「可真续训/精修」。

    不重新训练、不复制大文件，仅补齐 COLMAP 三件套（轻量、秒级~分钟级）。
    """
    try:
        body = await request.json()
    except Exception:
        body = {}
    uid = (body.get('uid') or '').strip()
    if not uid:
        raise HTTPException(status_code=400, detail="uid 必填")
    # ★ v2.58 规范统一：磁盘 work_dir 用带前缀 uid。纯 uid 自动补前缀。
    uid = uid if uid.startswith('opensplat_') else f'opensplat_{uid}'

    store = get_task_store()
    repo_root = Path(__file__).resolve().parents[4]
    opensplat_dir = repo_root / 'models' / 'opensplat'
    work_cands = list(opensplat_dir.glob(f"_work_opensplat_{uid}*"))
    if not work_cands:
        raise HTTPException(status_code=404, detail=f"未找到工作目录 _work_opensplat_{uid}*")
    work_dir = work_cands[0]
    nerf_dir = work_dir / 'nerf_project'
    db_file = nerf_dir / 'database.db'
    if not (db_file.exists() and db_file.stat().st_size > 1024 * 1024):
        raise HTTPException(status_code=400, detail="database.db 无效，无法仅重跑 mapper（需从完整 SfM 重来）")

    images_dir = nerf_dir / 'images'
    if not images_dir.exists() or not any(images_dir.iterdir()):
        raise HTTPException(status_code=400, detail="images/ 原图缺失，无法重跑 mapper")

    # 在内存建立「mapper 抢救」任务，前端轮询进度
    import time as _t
    task_id = f"mapper_{uid}"
    await store.set_task(task_id, {
        'status': 'processing',
        'progress': 0,
        'task_type': 'mapper_rescue',
        'mode': 'mapper_only',
        'uid': uid,
        'message': f'[OpenSplat/Rescue] 仅重跑 mapper（跳过 feature/matcher）：{uid}',
        'engine': 'opensplat',
        'created_at': _t.strftime('%Y-%m-%d %H:%M:%S', _t.localtime()),
    })

    def _run_mapper():
        import sys as _sys
        import subprocess as _sp
        _tp = repo_root / 'vendors' / 'openSplat'
        if str(_tp) not in _sys.path:
            _sys.path.insert(0, str(_tp))
        from train_pipeline import colmap_sfm, _write_stage_marker
        try:
            await_store_update(store, task_id, {'progress': 10, 'message': 'mapper 运行中（跳过 feature/matcher）'})
            sparse = colmap_sfm(
                str(work_dir), str(images_dir),
                num_threads=4, max_image_size=2000, device='cpu', force_skip_sfm=True,
            )
            # 验证三件套齐全
            if not (Path(sparse) / 'points3D.bin').exists():
                raise RuntimeError("mapper 重跑后仍未产出 points3D.bin")
            # 固化 sparse 阶段标记（与训练主流程一致）
            _write_stage_marker(uid, "sparse", str(opensplat_dir), str(work_dir),
                                extra={"sparse_dir": sparse, "rescued": True})
            await_store_update(store, task_id, {
                'status': 'completed', 'progress': 100,
                'message': f'[OpenSplat/Rescue] mapper 抢救成功，三件套已补齐 → 可真续训/精修：{uid}',
            })
        except Exception as _e:
            logger.error(f"[Rescue] mapper-only 失败 uid={uid}: {_e}", exc_info=True)
            await_store_update(store, task_id, {
                'status': 'failed', 'progress': 0,
                'message': f'[OpenSplat/Rescue] 抢救失败：{_e}',
            })

    # 后台线程跑（colmap_sfm 是同步阻塞调用）
    import threading as _th
    _th.Thread(target=_run_mapper, daemon=True).start()

    return {
        'task_id': task_id,
        'uid': uid,
        'status': 'processing',
        'message': 'mapper 抢救任务已启动（仅重跑 mapper，跳过 feature/matcher）',
    }


def await_store_update(store, task_id: str, patch: dict):
    """线程安全更新 task_store（兼容同步/异步 store）。"""
    try:
        import asyncio as _async
        loop = _async.new_event_loop()
        _async.set_event_loop(loop)
        loop.run_until_complete(store.update_task(task_id, patch))
        loop.close()
    except Exception as _e:
        logger.warning(f"[Rescue] store 更新失败（忽略）: {_e}")


# ============================================================================
# 批量删除模型 + 打开目录 API
# ============================================================================

@router.post("/opensplat/models/batch-delete")
async def batch_delete_opensplat_models(request: Request):
    """批量删除 OpenSplat 模型及其关联资源。

    Request body: { "uids": ["uid1", "uid2", ...], "delete_related": bool }
    - uids: 要删除的模型 uid 列表（ply 文件 stem）
    - delete_related: 是否同时删除关联资源（work_dir、log、meta.json）

    返回：{ "deleted": [...], "failed": [...], "total_freed_mb": float }
    """
    from pathlib import Path as _P
    import re, shutil as _sh
    try:
        data = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="无效的 JSON 请求体")

    uids = data.get('uids', [])
    delete_related = data.get('delete_related', True)

    if not isinstance(uids, list) or len(uids) == 0:
        raise HTTPException(status_code=400, detail="uids 必须是非空列表")

    # ★ v2.58 规范统一：磁盘文件用带前缀 uid。若传入纯 uid 自动补前缀。
    _norm_uids = [u if u.startswith('opensplat_') else f'opensplat_{u}' for u in uids]

    root = _P(__file__).resolve().parents[4]
    opensplat_dir = root / 'models' / 'opensplat'

    deleted = []
    failed = []
    total_freed = 0

    for uid in _norm_uids:
        safe_uid = Path(uid).stem if uid else ''
        if not safe_uid or safe_uid != uid or '/' in uid or '\\' in uid:
            failed.append({'uid': uid, 'reason': '无效的标识'})
            continue

        try:
            freed_mb = 0
            # ★ v2.30 稳健匹配：磁盘文件名为 `opensplat_{uid}_*.ply` / `opensplat_{uid}.ply`
            #   传入的 safe_uid 可能是 `opensplat_xxx`（纯 uid）或 `opensplat_xxx_NNNN`（检查点名）
            #   统一归一化：取首个下划线分段后两位 —— opensplat_<uid>
            import re as _re
            _m = _re.match(r'^(opensplat_[0-9a-f]+)', safe_uid)
            _base = _m.group(1) if _m else safe_uid
            # 1. 删除 PLY 文件（所有匹配的）
            if opensplat_dir.exists():
                for pattern in [f'{_base}.ply', f'{_base}_*.ply', f'final_{_base}_*.ply']:
                    for pf in opensplat_dir.glob(pattern):
                        if pf.exists():
                            freed_mb += round(pf.stat().st_size / 1048576, 2)
                            pf.unlink()
                            logger.info(f"[BATCH-DEL] 删除 PLY: {pf.name}")

            # 2. 删除 meta.json
            meta_file = opensplat_dir / f'{safe_uid}.ply.meta.json'
            if meta_file.exists():
                meta_file.unlink()
                logger.info(f"[BATCH-DEL] 删除 META: {meta_file.name}")

            # 3. 删除关联资源（work_dir、logs）
            if delete_related:
                # _work_opensplat_{uid}*/ 目录
                for wd in opensplat_dir.glob(f'_work_opensplat_{safe_uid}*/'):
                    if wd.exists():
                        freed_mb += _get_dir_size_mb(wd)
                        _sh.rmtree(wd, ignore_errors=True)
                        logger.info(f"[BATCH-DEL] 删除 WORK_DIR: {wd.name}")

                # 日志文件（统一 backend/logs/opensplat/，并清理旧目录残留）
                _log_search_dirs = [OPENSLAT_LOGS_DIR, opensplat_dir]
                for _ld in _log_search_dirs:
                    if not _ld.exists():
                        continue
                    for lf in _ld.glob(f'*{safe_uid}*.log'):
                        if lf.exists():
                            lf.unlink()
                            logger.info(f"[BATCH-DEL] 删除 LOG: {lf.name}")

                # 早停标志
                flag_file = opensplat_dir / f'_stop_{safe_uid}.flag'
                if flag_file.exists():
                    flag_file.unlink()

            deleted.append({'uid': safe_uid, 'freed_mb': round(freed_mb, 2)})
            total_freed += freed_mb

        except Exception as e:
            failed.append({'uid': uid, 'reason': str(e)})
            logger.error(f"[BATCH-DEL] 失败 {uid}: {e}")

    logger.info(f"[BATCH-DEL] 完成: 删除 {len(deleted)}, 失败 {len(failed)}, 释放 {total_freed:.1f}MB")
    return {
        'success': True,
        'deleted': deleted,
        'failed': failed,
        'total_freed_mb': round(total_freed, 2),
    }


@router.post("/opensplat/logs/batch-delete")
async def batch_delete_opensplat_logs(request: Request):
    """批量删除 OpenSplat 训练日志文件。

    Request body: { "uids": ["uid1", "uid2", ...] }
    只删除 .log 文件，不删除 PLY/work_dir。
    """
    from pathlib import Path as _P
    try:
        data = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="无效的 JSON 请求体")

    uids = data.get('uids', [])
    if not isinstance(uids, list) or len(uids) == 0:
        raise HTTPException(status_code=400, detail="uids 必须是非空列表")

    root = _P(__file__).resolve().parents[4]
    opensplat_dir = root / 'models' / 'opensplat'

    deleted = []
    failed = []

    for uid in _norm_uids:
        safe_uid = Path(uid).stem if uid else ''
        if not safe_uid:
            failed.append({'uid': uid, 'reason': '无效标识'})
            continue
        try:
            count = 0
            # 统一删除 backend/logs/opensplat/ 下日志，并清理旧目录残留
            if OPENSLAT_LOGS_DIR.exists():
                for lf in list(OPENSLAT_LOGS_DIR.glob(f'*{safe_uid}*.log')) + list(OPENSLAT_LOGS_DIR.glob(f'*{safe_uid}*.log.*')):
                    if lf.exists():
                        lf.unlink()
                        count += 1
            if opensplat_dir.exists():
                for lf in list(opensplat_dir.glob(f'*{safe_uid}*.log')) + list(opensplat_dir.glob(f'*{safe_uid}*.log.*')):
                    if lf.exists():
                        lf.unlink()
                        count += 1
            deleted.append({'uid': safe_uid, 'deleted_files': count})
        except Exception as e:
            failed.append({'uid': uid, 'reason': str(e)})

    return {'success': True, 'deleted': deleted, 'failed': failed}


@router.post("/opensplat/open-dir")
async def opensplat_open_dir(request: Request):
    """在系统文件管理器中打开指定目录。

    Request body: { "path": "models/opensplat" | "models/opensplat/{uid}" | "backend/logs/opensplat" | "backend/logs/opensplat/{uid}" }
    支持的路径：
    - "models/opensplat" — 打开 OpenSplat 主目录（模型产物）
    - "models/opensplat/{task_uid}" — 打开特定任务的 work_dir
    - "backend/logs/opensplat" — 打开 OpenSplat 日志目录（唯一真源）
    - "backend/logs/opensplat/{task_uid}" — 打开特定任务的日志文件所在目录

    ★ v2.40 扩展：新增 backend/logs/opensplat 日志目录白名单，
       与路径规范迁移（2026-08-10）保持一致，日志真源 = backend/logs/opensplat。
    """
    from pathlib import Path as _P
    import subprocess as _sp
    import platform as _pf
    try:
        data = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="无效的 JSON 请求体")

    rel_path = data.get('path', 'models/opensplat')
    root = _P(__file__).resolve().parents[4]
    target = (root / rel_path).resolve()

    # 安全检查：允许 models/opensplat 和 backend/logs/opensplat 两个白名单根
    _allowed_bases = [
        (root / 'models' / 'opensplat').resolve(),
        (root / 'backend' / 'logs' / 'opensplat').resolve(),
    ]
    _is_allowed = any(
        str(target).startswith(str(base) + os.sep) or str(target) == str(base)
        for base in _allowed_bases
    )
    if not _is_allowed:
        raise HTTPException(status_code=403, detail=f"不允许访问此目录: {rel_path}")

    # ★ v2.29 不再强制要求目录存在——explorer 可以处理不存在的路径
    # （Windows 会打开最近的父目录或显示友好提示）
    # if not target.exists():
    #     raise HTTPException(status_code=404, detail=f"目录不存在: {rel_path}")

    try:
        abs_target = str(target.resolve())
        if _pf.system() == 'Windows':
            _sp.Popen(['explorer', abs_target], stdout=_sp.DEVNULL, stderr=_sp.DEVNULL)
        elif _pf.system() == 'Darwin':
            _sp.Popen(['open', abs_target], stdout=_sp.DEVNULL, stderr=_sp.DEVNULL)
        else:
            _sp.Popen(['xdg-open', abs_target], stdout=_sp.DEVNULL, stderr=_sp.DEVNULL)
        return {'success': True, 'opened': abs_target, 'exists': target.exists()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"无法打开目录: {e}")


def _get_dir_size_mb(path) -> float:
    """递归计算目录大小（MB）。"""
    total = 0
    try:
        for p in path.rglob('*'):
            if p.is_file():
                try:
                    total += p.stat().st_size
                except Exception:
                    pass
    except Exception:
        pass
    return round(total / 1048576, 2)
