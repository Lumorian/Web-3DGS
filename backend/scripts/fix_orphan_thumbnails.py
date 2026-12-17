#!/usr/bin/env python
"""
清空数据库中指向已删除缩略图的 thumbnail_url

原理：
- covers/ 目录里的 {prefix}_thumb.jpg 文件名是按 model.id 前 8 位生成的
- 之前脚本把 13 张黑图物理删了（移到了 .bak_black/）
- 数据库里 thumbnail_url 仍然指向这些不存在的文件
- 前端 <img> 加载 404 → onError → 显示 PLY 占位
- 解决：把数据库里 thumbnail_url 指向已不存在文件的记录清空，
  让前端正常显示 PLY 占位（用户截图后能正确覆盖）
"""
import sqlite3
import os
import sys

DB_PATH = 'web3d.db'
COVERS_DIR = 'static/covers'

# 改到 backend 目录
script_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.dirname(script_dir)  # scripts/ → backend/
db_full = os.path.join(backend_dir, DB_PATH)
covers_full = os.path.join(backend_dir, COVERS_DIR)

print(f'DB: {db_full}')
print(f'Covers: {covers_full}')

if not os.path.exists(db_full):
    print('数据库不存在，先 cd 到 backend 目录')
    sys.exit(1)
if not os.path.exists(covers_full):
    print('covers 目录不存在')
    sys.exit(1)

conn = sqlite3.connect(db_full)
cur = conn.cursor()

# 查找数据库中所有有 thumbnail_url 的模型
cur.execute("SELECT id, name, thumbnail_url FROM models_3d WHERE thumbnail_url IS NOT NULL AND thumbnail_url != ''")
rows = cur.fetchall()
print(f'\n总共有 {len(rows)} 条有 thumbnail_url 的记录')

# 导入 PIL 检测图片是否占位图（1x1 或过小）
try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False
    print('⚠ PIL 未安装，跳过图片内容检测')

missing = []
to_clear = []

for model_id, name, url in rows:
    # url 形如 "/app/covers/ea350224_thumb.jpg?t=xxx" 或 "/app/covers/xxx.jpg"
    if not url.startswith('/app/covers/'):
        continue
    # 去掉 ?query 部分
    base = url.split('?')[0]
    fname = base.replace('/app/covers/', '')
    fpath = os.path.join(covers_full, fname)
    if not os.path.exists(fpath):
        missing.append((model_id, name, fname, url, 'FILE-MISSING'))
        continue
    # 检测图片大小（如果 < 100x100 视为占位图）
    if HAS_PIL:
        try:
            img = Image.open(fpath)
            w, h = img.size
            sz = os.path.getsize(fpath)
            if w < 100 or h < 100 or sz < 4000:
                # 1x1 灰图或类似极小图
                missing.append((model_id, name, fname, url, f'BAD-SIZE-{w}x{h}-{sz}B'))
        except Exception as e:
            print(f'  无法读取 {fname}: {e}')

print(f'\n其中 {len(missing)} 条有问题（文件缺失或内容是占位图）：')
for m in missing:
    print(f'  {m[0][:8]} {m[1][:20]:<20} → {m[2]}  [{m[4]}]')

if not missing:
    print('\n无需修复')
    conn.close()
    sys.exit(0)

# 询问用户（被注释掉，默认执行）
# print(f'\n将清空这 {len(missing)} 条记录的 thumbnail_url（设为 NULL）')
# print('前端列表会回退到 PLY 占位（这是预期效果，等用户截图后会被新图覆盖）')
# ans = input('确认执行? (yes/no): ').strip().lower()
# if ans not in ('yes', 'y'):
#     print('已取消')
#     conn.close()
#     sys.exit(0)

# 清空
print('\n直接执行清空...')
for model_id, name, fname, url, _reason in missing:
    cur.execute("UPDATE models_3d SET thumbnail_url=NULL WHERE id=?", (model_id,))
    print(f'  清空: {model_id[:8]} {name[:20]}')

conn.commit()
print(f'\n已清空 {len(missing)} 条记录')
conn.close()
