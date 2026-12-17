"""
一次性脚本：纠正已流式化模型的 file_size。

问题：流式化模型在转换生成 meta.json + .webp 之前，模型记录的 file_size 仍是
      原始 PLY/SPLAT 源文件大小（如 2.2GB），而不是 json+webp 流式包真实大小，
      导致前端/列表把源格式大小误当成流式包大小显示。

判定「已流式化模型」与后端 models.py 完全一致：
  model_url 以 "/static-models/" 开头，且磁盘 <project_root>/models/<rel_path>
  目录下存在 meta.json（json+webp 流式包）。

纠正逻辑（与 model_convert.py 三处流式路径保持一致）：
  file_size                  <- meta.json + 所有 .webp 的真实字节数（流式包真实大小）
  metadata_json.source_file_size <- 原来的 file_size（源文件大小，仅当为空时写入，避免覆盖）
  metadata_json.streaming_package_size <- 流式包真实字节数

注意：
  - 本脚本默认 DRY-RUN，不会写库。加 --apply 才真正 UPDATE。
  - 不会改变任何模型文件，也不新增/删除字段，不影响现有代码调用。
  - 全后端当前无任何代码读取 source_file_size / streaming_package_size，不会冲突。

用法：
  cd backend
  python scripts/fix_streaming_file_size.py            # 只打印，不修改
  python scripts/fix_streaming_file_size.py --apply    # 真正写入数据库
"""
import os
import sys
import asyncio
import argparse

# 让脚本能 import 到 app.*
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import select  # noqa: E402
from app.database import async_session_maker  # noqa: E402
from app.models.model import Model3D  # noqa: E402

# project_root: 本脚本位于 <project_root>/backend/scripts/，向上 3 级到项目根
#   scripts -> backend -> project_root
_CURRENT = os.path.abspath(__file__)
_PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(_CURRENT)))
# 后端 models.py 的 /static-models/<rel> 映射到 <project_root>/models/<rel>
_MODELS_DIR = os.path.join(_PROJECT_ROOT, "models")


def resolve_model_dir(model_url: str):
    """与后端 models.py 一致的 url -> 磁盘目录映射。

    后端判定：若 model_url 以 meta.json 结尾（流式化模型正是如此），
    则目录取其父目录再拼 meta.json；否则目录即 model_url 对应路径。
    这里统一返回「磁盘目录」，再由 streaming_package_bytes 检查 meta.json。
    """
    if not model_url or not model_url.startswith("/static-models/"):
        return None
    rel_path = model_url[len("/static-models/"):].lstrip("/")
    # 去掉可能的重载查询参数
    rel_path = rel_path.split("?")[0]
    # 统一路径分隔符（URL 可能为 / 或 \）
    rel_path = rel_path.replace("\\", "/")
    # 流式化模型 URL 直接指向 meta.json 文件 -> 目录取其父目录
    if rel_path.lower().endswith(".json"):
        rel_path = os.path.dirname(rel_path)
    return os.path.join(_MODELS_DIR, *rel_path.split("/"))


def streaming_package_bytes(model_dir: str):
    """返回 (meta.json 字节数 + 所有 .webp 字节数, 是否存在 meta.json)。"""
    meta_path = os.path.join(model_dir, "meta.json")
    if not os.path.isfile(meta_path):
        return 0, False
    total = os.path.getsize(meta_path)
    for name in os.listdir(model_dir):
        if name.lower().endswith(".webp"):
            p = os.path.join(model_dir, name)
            if os.path.isfile(p):
                total += os.path.getsize(p)
    return total, True


async def run(apply: bool):
    async with async_session_maker() as db:
        result = await db.execute(select(Model3D))
        rows = result.scalars().all()

    candidates = []
    for m in rows:
        model_url = getattr(m, "model_url", None) or ""
        model_dir = resolve_model_dir(model_url)
        if not model_dir or not os.path.isdir(model_dir):
            continue
        pkg_bytes, ok = streaming_package_bytes(model_dir)
        if not ok:
            # 没有 meta.json，不算流式化模型，跳过
            continue
        candidates.append((m, model_dir, pkg_bytes))

    print(f"扫描模型总数: {len(rows)}")
    print(f"命中已流式化模型(磁盘有 meta.json): {len(candidates)}")
    print("-" * 80)

    changed = 0
    for m, model_dir, pkg_bytes in candidates:
        old_size = m.file_size or 0
        src_meta = m.metadata_json or {}
        old_source = src_meta.get("source_file_size")
        # 源大小仅当为空时记录，避免覆盖
        if not old_source:
            src_meta["source_file_size"] = old_size
        src_meta["streaming_package_size"] = pkg_bytes

        need_update = (old_size != pkg_bytes) or ("source_file_size" not in (m.metadata_json or {}))
        flag = "UPDATE" if (apply and need_update) else ("DRY-RUN" if need_update else "NO-CHANGE")
        print(
            f"[{flag}] id={m.id} "
            f"old_file_size={old_size}B ({old_size/1024/1024:.1f}MB) -> "
            f"new={pkg_bytes}B ({pkg_bytes/1024/1024:.1f}MB) | "
            f"source={src_meta.get('source_file_size')}B | "
            f"url={m.model_url}"
        )

        if apply:
            m.file_size = pkg_bytes
            m.metadata_json = src_meta
            changed += 1

    if apply:
        async with async_session_maker() as db:
            # 重新拉取并写入（上面的 m 与写入会话可能不同，统一在此会话内 UPDATE）
            for m, _model_dir, pkg_bytes in candidates:
                res = await db.execute(select(Model3D).where(Model3D.id == m.id))
                obj = res.scalar_one_or_none()
                if not obj:
                    continue
                src_meta = obj.metadata_json or {}
                if not src_meta.get("source_file_size"):
                    src_meta["source_file_size"] = obj.file_size
                src_meta["streaming_package_size"] = pkg_bytes
                obj.file_size = pkg_bytes
                obj.metadata_json = src_meta
            await db.commit()
        print("-" * 80)
        print(f"已写入 {changed} 个模型的 file_size（含 source_file_size 回填）。")
    else:
        print("-" * 80)
        print("DRY-RUN 完成，未修改数据库。确认无误后加 --apply 执行。")


def main():
    parser = argparse.ArgumentParser(description="纠正已流式化模型的 file_size")
    parser.add_argument("--apply", action="store_true", help="真正写入数据库（默认仅 DRY-RUN）")
    args = parser.parse_args()
    asyncio.run(run(args.apply))


if __name__ == "__main__":
    main()
