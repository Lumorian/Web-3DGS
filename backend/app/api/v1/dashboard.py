"""
Web3D Backend - 数字孪生看板路由（Phase 2）

园区 3DGS 数字孪生看板数据源：
  GET /api/v1/dashboard/park/{park_id}/buildings/{building_id}

鉴权：get_optional_current_user（无 token 也 200，dev 页验证零门槛）。
★ 安全说明：Phase 3 接真实数据时改为 get_current_user + 租户隔离（service 内
  按 current_user.tenant_id 过滤），本端点仅返回模拟指标、无 PII。
"""
from fastapi import APIRouter, Depends

from app.dependencies import get_optional_current_user
from app.models.user import User
from app.schemas.dashboard import BuildingMetrics
from app.services.dashboard_service import DashboardService

router = APIRouter(prefix="/dashboard", tags=["数字孪生看板"])


@router.get(
    "/park/{park_id}/buildings/{building_id}",
    response_model=BuildingMetrics,
    summary="园区单栋建筑数字孪生指标",
)
async def get_building_metrics(
    park_id: str,
    building_id: str,
    current_user: User | None = Depends(get_optional_current_user),
) -> BuildingMetrics:
    """
    园区单栋建筑的数字孪生指标。

    当前由 DashboardService 返回「确定性 + 时间分桶」的模拟数据（制造实时感）；
    ★ 接缝处（见 service）未来替换为真实 IoT / 数据库查询，接口契约不变。
    """
    return await DashboardService.get_building_metrics(park_id, building_id)
