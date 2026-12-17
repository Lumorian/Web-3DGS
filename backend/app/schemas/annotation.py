"""
空间标注 Pydantic 契约（2026-08-23）

GET 返回 { success, total, data:[标注对象] }，与前端 useModelAnnotations 期望一致。
PUT 接收整集标注数组（前端编辑器整集保存），后端单事务 upsert + 软删缺失项。
"""
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class AnnotationResponse(BaseModel):
    success: bool = True
    total: int = 0
    data: List[Dict[str, Any]] = Field(default_factory=list)


# PUT 整集：接收前端 ModelAnnotation 对象数组（宽松，允许前端任意扩展字段）
class AnnotationBulkUpdate(BaseModel):
    items: List[Dict[str, Any]] = Field(default_factory=list)
