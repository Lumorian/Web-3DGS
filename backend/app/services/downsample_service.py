"""
Web3D - 高斯溅射 PLY 降采样服务
将 500万 splats 降采样到 ~20万，保留完整高斯属性
输出仍为标准 3DGS PLY 格式，可直接用 SparkRenderer/SuperSplat 渲染
"""
import os, struct, math, re
from typing import Dict, Optional

PLY_3DGS_HEADER_FMT = """ply
format binary_little_endian 1.0
element vertex {}
property float x
property float y
property float z
property float f_dc_0
property float f_dc_1
property float f_dc_2
property float opacity
property float scale_0
property float scale_1
property float scale_2
property float rot_0
property float rot_1
property float rot_2
property float rot_3
end_header
"""

# 标准 3DGS 每个顶点的属性：x,y,z, f_dc_0,1,2, opacity, scale_0,1,2, rot_0,1,2,3 = 14 floats
ATTR_COUNT = 14
VERTEX_STRIDE = ATTR_COUNT * 4  # 56 bytes


def _resolve_model_path(model_url: str) -> str:
    """映射模型URL到文件路径"""
    relative = model_url.replace('/static-models/', '', 1)
    return os.path.abspath(os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "..", "models", relative
    ))


def read_ply_vertices(filepath: str) -> Optional[Dict]:
    """读取标准 3DGS PLY 的全部顶点数据"""
    with open(filepath, 'rb') as f:
        # 读 header 找到 vertex count 和 header size
        header_lines = []
        vertex_count = 0
        header_size = 0
        while True:
            line = f.readline()
            if not line:
                break
            decoded = line.decode('ascii', errors='replace').strip()
            header_lines.append(decoded)
            header_size += len(line)
            if decoded.startswith('element vertex'):
                vertex_count = int(decoded.split()[2])
            elif decoded == 'end_header':
                break

        if vertex_count == 0:
            return None

        # 读所有顶点
        f.seek(header_size)
        data = f.read(vertex_count * VERTEX_STRIDE)

        if len(data) < vertex_count * VERTEX_STRIDE:
            vertex_count = len(data) // VERTEX_STRIDE

        return {
            'count': vertex_count,
            'data': data,
            'header_size': header_size
        }


def downsample_ply(in_path: str, out_path: str, target_splats: int = 200000,
                   voxel_size: float = 0.02) -> int:
    """
    体素网格降采样：把空间划分为 voxel_size 的格子，
    每个格子只保留一个 splat（保留颜色最接近平均值的那一个）
    输出为标准 3DGS PLY 格式
    """
    result = read_ply_vertices(in_path)
    if not result or result['count'] == 0:
        raise ValueError("无法读取 PLY 文件")

    total = result['count']
    data = result['data']
    stride = VERTEX_STRIDE

    print(f'  读取 {total} 个 splats')

    # 如果已经少于目标数量，直接复制
    if total <= target_splats:
        _write_ply(out_path, data, total)
        return total

    # 体素网格分桶
    # 每个顶点 14个float: [x,y,z, f_dc_0,1,2, op, s_0,1,2, r_0,1,2,3]
    voxels = {}  # key: (ix, iy, iz) → [(data_offset, r, g, b)]

    for i in range(total):
        off = i * stride
        floats = struct.unpack('<14f', data[off:off + stride])
        x, y, z = floats[0], floats[1], floats[2]
        
        # 跳过 NaN 或 Infinity 的顶点
        if math.isnan(x) or math.isnan(y) or math.isnan(z):
            continue
        if abs(x) > 1e6 or abs(y) > 1e6 or abs(z) > 1e6:
            continue
            
        fr = max(0, min(1, 0.5 + 0.5 * floats[3]))
        fg = max(0, min(1, 0.5 + 0.5 * floats[4]))
        fb = max(0, min(1, 0.5 + 0.5 * floats[5]))

        ix = int(math.floor(x / voxel_size))
        iy = int(math.floor(y / voxel_size))
        iz = int(math.floor(z / voxel_size))
        key = (ix, iy, iz)

        if key not in voxels:
            voxels[key] = []
        voxels[key].append((off, fr, fg, fb))

    print(f'  体素网格: {len(voxels)} 个非空格子')

    # 如果格子数 > target_splats，增大 voxel_size
    while len(voxels) > target_splats * 1.5:
        # 合并邻近格子：把体素坐标除以2
        merged = {}
        for (ix, iy, iz), splats in voxels.items():
            mk = (ix // 2, iy // 2, iz // 2)
            if mk not in merged:
                merged[mk] = []
            merged[mk].extend(splats)
        voxels = merged
        print(f'  合并后: {len(voxels)} 个格子')

    # 每个格子选一个 splat（选颜色最接近平均的）
    out_data = bytearray()
    kept = 0
    for key, splats in voxels.items():
        if not splats:
            continue
        if len(splats) == 1:
            off = splats[0][0]
            out_data.extend(data[off:off + stride])
            kept += 1
        else:
            # 计算颜色均值
            avg_r = sum(s[1] for s in splats) / len(splats)
            avg_g = sum(s[2] for s in splats) / len(splats)
            avg_b = sum(s[3] for s in splats) / len(splats)
            # 选最接近的
            best = min(splats, key=lambda s:
                       (s[1] - avg_r) ** 2 + (s[2] - avg_g) ** 2 + (s[3] - avg_b) ** 2)
            out_data.extend(data[best[0]:best[0] + stride])
            kept += 1

    print(f'  保留 {kept} 个 splats')
    _write_ply(out_path, bytes(out_data), kept)
    return kept


def _write_ply(out_path: str, data: bytes, count: int):
    """写出标准 3DGS PLY"""
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    header = PLY_3DGS_HEADER_FMT.format(count).encode('ascii')
    with open(out_path, 'wb') as f:
        f.write(header)
        f.write(data)
    actual_size = os.path.getsize(out_path)
    print(f'  写出: {out_path} ({actual_size / 1048576:.1f}MB)')


def generate_lightweight_preview(model_url: str, output_dir: str = None) -> Dict:
    """
    生成轻量级预览 PLY 文件
    返回预览文件的 URL 路径（可通过 FastAPI 静态文件服务访问）
    """
    file_path = _resolve_model_path(model_url)
    if not os.path.exists(file_path):
        return {'error': 'File not found'}

    if output_dir is None:
        # 统一输出到项目根目录的 previews/，与 main.py 的 StaticFiles 挂载目录一致
        # __file__ = backend/app/services/downsample_service.py
        # 需要上4层到 web3D/
        this_file = os.path.abspath(__file__)
        project_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(this_file))))
        output_dir = os.path.join(project_dir, 'previews')
        os.makedirs(output_dir, exist_ok=True)

    filename = os.path.basename(file_path)
    # 对于 SuperSplat 子目录的 output.ply，用父目录名区分
    parent_dir = os.path.basename(os.path.dirname(file_path))
    if filename == 'output.ply' and parent_dir:
        out_name = f'preview_{parent_dir}_output.ply'
    else:
        out_name = f'preview_{filename}'
    out_path = os.path.join(output_dir, out_name)

    target = 200000  # 目标 20万 splats
    voxel_size = 0.02  # 初始 2cm 体素

    try:
        # 获取原始 splat 数
        with open(file_path, 'rb') as f:
            raw_header = f.read(4096)
            # 从 header 提取 vertex count
            header_text = raw_header.split(b'end_header')[0].decode('ascii', errors='replace')
            import re
            m = re.search(r'element vertex (\d+)', header_text)
            original_splats = int(m.group(1)) if m else 0

        actual = downsample_ply(file_path, out_path, target, voxel_size)
        out_size = os.path.getsize(out_path)
        return {
            'ok': True,
            'original_splats': original_splats,
            'downsampled_splats': actual,
            'original_size': os.path.getsize(file_path),
            'preview_size': out_size,
            'preview_path': out_path,
            'compression_ratio': f'{out_size / os.path.getsize(file_path) * 100:.1f}%'
        }
    except Exception as e:
        return {'error': str(e)}
