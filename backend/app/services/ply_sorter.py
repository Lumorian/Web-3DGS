"""
PLY 贡献度排序器：按"距中心距离 + 不透明度 × 尺度"重新排列高斯点
使 SOG 生成时文件前半部分包含视觉贡献最大的区域
"""
import struct
from pathlib import Path
from loguru import logger


def sort_ply_by_contribution(
    ply_path: Path,
    output_path: Path,
    center: list = None,
) -> dict:
    """
    读取二进制 PLY，按贡献度重新排列点，输出排序后的 PLY。

    贡献度公式: score = opacity × scale / (1 + distance_to_center)
    - 不透明度大 → 视觉贡献大
    - 距中心近 → 空间重要性高
    - 尺度大 → 覆盖范围广

    返回: { point_count, output_path, sorted }
    """
    result = {"point_count": 0, "output_path": str(output_path), "sorted": False}

    try:
        # 1. 读取 header
        header_size = 0
        vertex_count = 0
        is_binary = False
        prop_indices = {}
        prop_idx = 0
        header_lines = []

        with open(ply_path, "rb") as f:
            for line in f:
                header_size += len(line)
                header_lines.append(line)
                line_str = line.decode("ascii", errors="ignore").strip()
                if line_str.startswith("element vertex"):
                    vertex_count = int(line_str.split()[-1])
                elif line_str.startswith("format binary_little_endian"):
                    is_binary = True
                elif line_str.startswith("property"):
                    parts = line_str.split()
                    prop_type = parts[1]
                    prop_name = parts[-1]
                    if prop_type == "float":
                        prop_indices[prop_name] = prop_idx
                    prop_idx += 1
                elif line_str == "end_header":
                    break

            if vertex_count == 0 or not is_binary:
                return result

            result["point_count"] = vertex_count
            prop_count = prop_idx

            # 确定关键属性索引
            x_idx = prop_indices.get("x", 0)
            y_idx = prop_indices.get("y", 1)
            z_idx = prop_indices.get("z", 2)
            opacity_idx = prop_indices.get("opacity")
            scale0_idx = prop_indices.get("scale_0")
            scale1_idx = prop_indices.get("scale_1")
            scale2_idx = prop_indices.get("scale_2")

            # 如果没有不透明度，用 f_dc_3 (SH0 alpha channel)
            if opacity_idx is None:
                opacity_idx = prop_indices.get("f_dc_3")

            has_opacity = opacity_idx is not None
            has_scale = scale0_idx is not None

            # 计算中心点
            if center is None or len(center) != 3:
                # 快速采样计算中心
                sample_stride = max(1, vertex_count // 200)
                cx = cy = cz = 0.0
                sampled = 0
                for i in range(0, vertex_count, sample_stride):
                    f.seek(header_size + i * prop_count * 4)
                    data = struct.unpack("f" * prop_count, f.read(prop_count * 4))
                    cx += data[x_idx]
                    cy += data[y_idx]
                    cz += data[z_idx]
                    sampled += 1
                center = [cx / sampled, cy / sampled, cz / sampled] if sampled else [0, 0, 0]

            f.seek(header_size)

            # 2. 读取所有点并计算贡献度
            points = []
            point_size = prop_count * 4
            for i in range(vertex_count):
                raw = f.read(point_size)
                data = list(struct.unpack("f" * prop_count, raw))
                x, y, z = data[x_idx], data[y_idx], data[z_idx]

                # 贡献度计算
                dist = ((x - center[0]) ** 2 + (y - center[1]) ** 2 + (z - center[2]) ** 2) ** 0.5
                opacity = max(0.001, data[opacity_idx]) if has_opacity else 1.0
                scale = (
                    max(abs(data[scale0_idx]), abs(data[scale1_idx]), abs(data[scale2_idx]))
                    if has_scale else 1.0
                )
                score = opacity * scale / (1.0 + dist)
                points.append((score, raw))

                if i % 100000 == 0:
                    logger.debug(f"Scored {i}/{vertex_count} points")

            # 3. 按贡献度降序排列
            points.sort(key=lambda p: p[0], reverse=True)
            result["sorted"] = True

            # 4. 写入输出文件
            output_path.parent.mkdir(parents=True, exist_ok=True)
            with open(output_path, "wb") as out:
                for line in header_lines:
                    out.write(line)
                for _, raw in points:
                    out.write(raw)

            logger.info(f"PLY sorted: {vertex_count} points → {output_path}")

    except Exception as e:
        logger.error(f"PLY sort failed: {e}")
        raise

    return result
