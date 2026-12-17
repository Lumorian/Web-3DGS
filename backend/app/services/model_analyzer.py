"""
模型分析服务：包围盒计算、中心点检测、贡献度估算
"""
import json
import struct
from pathlib import Path
from loguru import logger


def analyze_ply_bounds(ply_path: Path) -> dict:
    """
    快速分析 PLY 文件的包围盒和中心点
    只读取前 N 行 header，通过采样估算中心
    """
    result = {
        "center": [0.0, 0.0, 0.0],
        "bounds_min": [0.0, 0.0, 0.0],
        "bounds_max": [0.0, 0.0, 0.0],
        "point_count": 0,
        "format_type": "unknown",
    }

    try:
        header_size = 0
        vertex_count = 0
        is_binary = False
        is_little_endian = True
        prop_x_idx = prop_y_idx = prop_z_idx = 0
        prop_idx = 0

        with open(ply_path, "rb") as f:
            # 读取 header
            for line in f:
                header_size += len(line)
                line_str = line.decode("ascii", errors="ignore").strip()
                if line_str.startswith("element vertex"):
                    vertex_count = int(line_str.split()[-1])
                elif line_str.startswith("format binary_little_endian"):
                    is_binary = True
                    is_little_endian = True
                elif line_str.startswith("format binary_big_endian"):
                    is_binary = True
                    is_little_endian = False
                elif line_str.startswith("property"):
                    parts = line_str.split()
                    if parts[-1] == "x": prop_x_idx = prop_idx
                    if parts[-1] == "y": prop_y_idx = prop_idx
                    if parts[-1] == "z": prop_z_idx = prop_idx
                    prop_idx += 1
                elif line_str == "end_header":
                    break

            if vertex_count == 0 or not is_binary:
                return result

            result["point_count"] = vertex_count
            result["format_type"] = "binary"

            # 采样 1% 的点来估算包围盒
            sample_stride = max(1, vertex_count // 100)
            prop_count = prop_idx
            min_vals = [float("inf")] * 3
            max_vals = [float("-inf")] * 3
            total = [0.0, 0.0, 0.0]
            sampled = 0

            for i in range(0, vertex_count, sample_stride):
                f.seek(header_size + i * prop_count * 4)
                try:
                    data = struct.unpack("f" * prop_count, f.read(prop_count * 4))
                    x = data[prop_x_idx]
                    y = data[prop_y_idx]
                    z = data[prop_z_idx]
                    for j, v in enumerate([x, y, z]):
                        if v < min_vals[j]: min_vals[j] = v
                        if v > max_vals[j]: max_vals[j] = v
                        total[j] += v
                    sampled += 1
                except Exception:
                    break

            if sampled == 0:
                return result

            result["center"] = [total[0] / sampled, total[1] / sampled, total[2] / sampled]
            result["bounds_min"] = min_vals
            result["bounds_max"] = max_vals

    except Exception as e:
        logger.warning(f"PLY analysis failed: {e}")

    return result


def analyze_meta_json(meta_path: Path) -> dict:
    """
    从 SOG/SuperSplat meta.json 中提取包围盒和中心
    """
    result = {
        "center": [0.0, 0.0, 0.0],
        "bounds_min": [0.0, 0.0, 0.0],
        "bounds_max": [0.0, 0.0, 0.0],
        "point_count": 0,
        "generator": "",
    }
    try:
        with open(meta_path, encoding="utf-8") as f:
            meta = json.load(f)

        means = meta.get("means", {})
        mins = means.get("mins", [0, 0, 0])
        maxs = means.get("maxs", [0, 0, 0])

        center = [(mins[i] + maxs[i]) / 2 for i in range(3)]
        result["center"] = [round(c, 3) for c in center]
        result["bounds_min"] = [round(m, 3) for m in mins]
        result["bounds_max"] = [round(m, 3) for m in maxs]
        result["point_count"] = meta.get("count", 0)
        result["generator"] = meta.get("asset", {}).get("generator", "")

    except Exception as e:
        logger.warning(f"meta.json analysis failed: {e}")

    return result
