"""
Web3D Backend - 数字孪生看板 Schema
Digital twin dashboard request/response schemas

Phase 2：园区 3DGS 数字孪生看板数据源（后端指标契约）。
字段结构与前端 AnnotationBinding.fields 的 JSON 路径一一对应：
  env.temperature / env.humidity / alarms.count / stock.count / power.kwh
前端 resolveJsonPath 直接按这些路径取值，无额外映射。
"""
from pydantic import BaseModel


class EnvMetrics(BaseModel):
    """环境指标"""
    temperature: float  # ℃
    humidity: float     # %


class AlarmMetrics(BaseModel):
    """告警指标"""
    count: int


class StockMetrics(BaseModel):
    """库存指标"""
    count: int


class PowerMetrics(BaseModel):
    """能耗指标"""
    kwh: float


class BuildingMetrics(BaseModel):
    """
    单栋建筑的数字孪生指标。

    GET /api/v1/dashboard/park/{park_id}/buildings/{building_id} 响应体。
    updated_at 为 ISO8601，供前端 HUD 展示「更新于」。
    """
    park_id: str
    building_id: str
    updated_at: str  # ISO8601（如 2026-08-23T10:20:00Z）
    env: EnvMetrics
    alarms: AlarmMetrics
    stock: StockMetrics
    power: PowerMetrics
