"""
Web3D Backend - 数字孪生看板 Service

Phase 2：当前返回「确定性基底 + 时间分桶微动」的模拟指标，制造实时刷新观感。
★ 接缝：未来在此替换为真实 IoT / 数据库查询（如 SELECT ... FROM iot_metrics
  WHERE building_id=...），接口契约不变，前端零改动。
"""
import hashlib
import math
import time

from app.schemas.dashboard import (
    AlarmMetrics,
    BuildingMetrics,
    EnvMetrics,
    PowerMetrics,
    StockMetrics,
)


class DashboardService:
    """园区数字孪生看板数据服务（Phase 2）"""

    @staticmethod
    async def get_building_metrics(park_id: str, building_id: str) -> BuildingMetrics:
        # ★ 确定性基底：同一 building_id 永远落在同一量程区间（模拟真实设备量程）
        h = int(hashlib.md5(f"{park_id}/{building_id}".encode()).hexdigest(), 16)
        base_temp = 18 + (h % 20)     # 18~38 ℃
        base_hum = 30 + (h % 40)      # 30~70 %
        base_alarm = h % 12
        base_stock = 20 + (h % 200)
        base_power = 10 + (h % 90)    # kwh

        # 时间分桶：每 5s 微动一次，制造「实时刷新」观感
        bucket = int(time.time() // 5)
        wobble = math.sin(bucket * 0.7 + (h % 10)) * 1.5

        return BuildingMetrics(
            park_id=park_id,
            building_id=building_id,
            updated_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            env=EnvMetrics(
                temperature=round(base_temp + wobble, 1),
                humidity=round(base_hum + wobble, 1),
            ),
            alarms=AlarmMetrics(count=base_alarm),
            stock=StockMetrics(count=base_stock),
            power=PowerMetrics(kwh=round(base_power + wobble, 1)),
        )
