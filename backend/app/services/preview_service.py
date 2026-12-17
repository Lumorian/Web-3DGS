"""
Web3D - 模型预览数据生成
为大型 SuperSplat PLY 生成轻量预览点云
纯 Python，不依赖 numpy/trimesh
"""
import os, struct
from typing import Dict, Any

TYPE_SIZES = {'float': 4, 'uint': 4, 'uchar': 1, 'int': 4, 'double': 8}


def _resolve_model_path(model_url: str) -> str:
    """映射 model_url 到实际文件路径"""
    relative = model_url.replace('/static-models/', '', 1)
    return os.path.abspath(os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "..", "models", relative
    ))


def _parse_ply_header(f) -> Dict[str, Any]:
    """解析 PLY header"""
    header, elements, current = {}, [], None
    header_bytes = 0
    while True:
        line = f.readline()
        if not line:
            break
        decoded = line.decode('ascii', errors='replace').strip()
        header_bytes += len(line)
        if decoded == 'end_header':
            header['header_size'] = header_bytes
            header['elements'] = elements
            return header
        parts = decoded.split()
        if not parts:
            continue
        if parts[0] == 'format':
            header['format'] = ' '.join(parts[1:])
        elif parts[0] == 'element':
            current = {'name': parts[1], 'count': int(parts[2]), 'properties': []}
            elements.append(current)
        elif parts[0] == 'property' and current:
            current['properties'].append({'type': parts[1], 'name': parts[2] if len(parts) > 2 else 'list'})
    return header


def _read_chunk_preview(f, header, max_points=50000):
    """SuperSplat chunk PLY — 读取chunk包围盒中心点"""
    chunk_elem = next((e for e in header['elements'] if e['name'] == 'chunk'), None)
    if not chunk_elem:
        return None  # 非chunk格式，尝试顶点格式

    count = chunk_elem['count']
    props = chunk_elem['properties']
    stride = sum(TYPE_SIZES.get(p['type'], 4) for p in props)

    f.seek(header['header_size'])
    raw_data = f.read(count * stride)

    prop_names = [p['name'] for p in props]
    prop_vals = {n: [] for n in prop_names}

    for c in range(count):
        offset = c * stride
        for p in props:
            size = TYPE_SIZES.get(p['type'], 4)
            chunk_bytes = raw_data[offset:offset + size]
            if p['type'] == 'float':
                val = struct.unpack('<f', chunk_bytes)[0]
            else:
                val = 0
            prop_vals[p['name']].append(val)
            offset += size

    step = max(1, count // max_points)
    vertices, colors = [], []
    for i in range(0, count, step):
        cx = (prop_vals['min_x'][i] + prop_vals['max_x'][i]) / 2
        cy = (prop_vals['min_y'][i] + prop_vals['max_y'][i]) / 2
        cz = (prop_vals['min_z'][i] + prop_vals['max_z'][i]) / 2
        r = (prop_vals.get('min_r', [0.5])[i] + prop_vals.get('max_r', [0.5])[i]) / 2
        g = (prop_vals.get('min_g', [0.3])[i] + prop_vals.get('max_g', [0.3])[i]) / 2
        b = (prop_vals.get('min_b', [0.3])[i] + prop_vals.get('max_b', [0.8])[i]) / 2
        vertices.extend([cx, cy, cz])
        colors.extend([r, g, b])

    return {'vertices': vertices, 'colors': colors, 'count': len(vertices) // 3, 'total': count}


def _read_vertex_preview(f, header, max_points=50000):
    """标准 3DGS PLY — 读取 vertex 的 xyz + f_dc（SH颜色系数）"""
    vert_elem = next((e for e in header['elements'] if e['name'] == 'vertex'), None)
    if not vert_elem:
        return None

    count = vert_elem['count']
    props = vert_elem['properties']
    stride = sum(TYPE_SIZES.get(p['type'], 4) for p in props)
    names = [p['name'] for p in props]

    # 找 x/y/z 和 f_dc 索引
    xi = names.index('x') if 'x' in names else -1
    yi = names.index('y') if 'y' in names else -1
    zi = names.index('z') if 'z' in names else -1
    fdc0 = names.index('f_dc_0') if 'f_dc_0' in names else -1
    fdc1 = names.index('f_dc_1') if 'f_dc_1' in names else -1
    fdc2 = names.index('f_dc_2') if 'f_dc_2' in names else -1

    if xi < 0 or yi < 0 or zi < 0:
        return None

    f.seek(header['header_size'])
    step = max(1, count // max_points)
    vertices, colors = [], []
    has_color = fdc0 >= 0 and fdc1 >= 0 and fdc2 >= 0

    for i in range(count):
        raw = f.read(stride)
        if len(raw) < stride:
            break
        if i % step != 0:
            continue

        offset = 0
        vals = []
        for p in props:
            size = TYPE_SIZES.get(p['type'], 4)
            if p['type'] == 'float':
                vals.append(struct.unpack('<f', raw[offset:offset + 4])[0])
            else:
                vals.append(0)
            offset += size

        vertices.extend([vals[xi], vals[yi], vals[zi]])
        if has_color:
            # f_dc 是 SH 系数 [−1,1]，映射到 [0,1] 作为颜色
            colors.extend([
                max(0, min(1, 0.5 + 0.5 * vals[fdc0])),
                max(0, min(1, 0.5 + 0.5 * vals[fdc1])),
                max(0, min(1, 0.5 + 0.5 * vals[fdc2])),
            ])
        else:
            colors.extend([0.5, 0.3, 0.8])

    return {'vertices': vertices, 'colors': colors, 'count': len(vertices) // 3, 'total': count}


def generate_preview(model_url: str, max_points: int = 50000) -> Dict:
    """生成模型预览点云数据"""
    file_path = _resolve_model_path(model_url)
    if not os.path.exists(file_path):
        return {'error': 'File not found'}

    file_size = os.path.getsize(file_path)
    ext = os.path.splitext(file_path)[1].lower()

    if ext != '.ply':
        return {'error': f'Unsupported: {ext}', 'file_size': file_size}

    with open(file_path, 'rb') as f:
        header = _parse_ply_header(f)
        if not header.get('format', '').startswith('binary'):
            return {'error': 'Unsupported PLY format'}

        result = _read_chunk_preview(f, header, max_points)
        if result is None:
            # 回退到标准顶点格式
            f.seek(0)
            header = _parse_ply_header(f)
            result = _read_vertex_preview(f, header, max_points)

        if result is None:
            result = {'error': 'Unrecognized PLY structure'}

        result['format'] = 'ply'
        result['file_size'] = file_size
        return result
