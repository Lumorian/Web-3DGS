"""模型静态资源路径工具。

问题背景：
    models/ 下模型文件可能位于子目录（如 models/ztx/香港科技大学.sog），
    但 DB 的 models_3d.model_url 可能漏写子目录（如 /static-models/香港科技大学.sog），
    导致 /static-models/ 静态服务 404（大佛寺因 URL 带 ztx/ 才正常）。

本模块提供：
    - get_models_root()          项目 models/ 绝对路径
    - resolve_static_model_url() 自愈：URL 命中不到文件时，按文件名在 models/ 递归查找并修正
    - repair_model_urls()        启动时扫描全表，把所有错位的 model_url 写回正确路径（持久自愈）
"""
import os
import urllib.parse
from pathlib import Path

from sqlalchemy import select

from app.database import async_session_maker
from app.models.model import Model3D


def get_project_root() -> Path:
    """项目根目录权威入口。

    ★ 2026-08-24 统一收敛：全项目此前各模块手工数 parent/dirname 层数，
      models.py 曾因误数 5 层把文件写到 D:/HBuilderProjects/models/ 造成 404。
      今后所有模块统一 import 本函数，禁止再手写层数。

    容器/离线包适配：开发环境项目根为 backend 的上两级（web3D/），
      但离线镜像里 backend/app 被复制到 /app，少了一级 backend/，
      导致“上溯 4 层”在容器内算成 /（而实际挂载卷在 /app/models）。
      因此容器侧通过环境变量 PROJECT_ROOT 显式声明项目根（=/app），
      开发侧不设置则沿用原 4 层逻辑（=web3D/）。
    """
    env = os.environ.get("PROJECT_ROOT")
    if env:
        return Path(env)
    # 与 config.py 保持一致：Docker 容器内自动识别 /.dockerenv
    if Path("/.dockerenv").exists():
        return Path("/app")
    current_file = Path(__file__).resolve()
    # backend/app/utils/model_path.py -> 上溯 4 层到项目根
    return current_file.parent.parent.parent.parent


def get_models_root() -> Path:
    """项目 models/ 绝对路径（/static-models/ 挂载目录的权威映射）。"""
    return get_project_root() / "models"


def resolve_static_model_url(stored_url: str) -> str:
    """返回能真实命中磁盘文件的 /static-models/ URL。

    - stored_url 指向的文件存在 -> 原样返回；
    - 否则在 models/ 下按文件名递归查找同名文件 -> 返回修正后的 URL（自愈）；
    - 都找不到 -> 退回原值（尽力而为）。
    """
    if not stored_url or not stored_url.startswith("/static-models/"):
        return stored_url
    root = get_models_root()
    rel = urllib.parse.unquote(stored_url[len("/static-models/"):])
    if (root / rel).exists():
        return stored_url
    base = os.path.basename(rel)
    if not base:
        return stored_url
    for dirpath, _dirs, filenames in os.walk(root):
        if base in filenames:
            found_rel = os.path.relpath(os.path.join(dirpath, base), root).replace("\\", "/")
            return f"/static-models/{urllib.parse.quote(found_rel)}"
    return stored_url


async def repair_model_urls() -> int:
    """启动时自愈：扫描 models_3d，把所有指向不存在文件的 model_url 按文件名重新定位并写回。返回修复条数。"""
    root = get_models_root()
    fixed = 0
    async with async_session_maker() as session:
        result = await session.execute(select(Model3D))
        models = result.scalars().all()
        for m in models:
            raw = m.model_url or ""
            if not raw.startswith("/static-models/"):
                continue
            # 已能命中则跳过
            rel = urllib.parse.unquote(raw[len("/static-models/"):])
            if (root / rel).exists():
                continue
            corrected = resolve_static_model_url(raw)
            if corrected != raw:
                m.model_url = corrected
                fixed += 1
        if fixed:
            await session.commit()
    return fixed
