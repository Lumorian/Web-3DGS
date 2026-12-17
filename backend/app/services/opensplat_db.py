"""
OpenSplat 训练任务 DB 单一真源存取层
OpenSplat task DB access (single source of truth).

设计（2026-08-20）：
- 训练进度/状态权威真源 = opensplat_tasks 表（DB 持久化）。
- 写入：generation.py 的 _pump 协程每 1s upsert；完成/失败写终态。
- 读取：experimental.py 面板/列表/日志抽屉优先读本层，日志不再参与进度计算。
- 并发：SQLite 单写者，upsert 采用「查→改→提交」短事务 + 乐观重试。
"""
import asyncio
import json
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import select

from app.database import async_session_maker
from app.models.opensplat_task import OpenSplatTask
from loguru import logger


def _to_dt(value: Any) -> Optional[datetime]:
    """把字符串/datetime/None 归一为 UTC naive datetime 存 DB。"""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    s = str(value).strip()
    if not s:
        return None
    try:
        # 兼容 '2026-08-20 14:52:55' 与 ISO 格式
        dt = datetime.fromisoformat(s.replace('Z', '+00:00'))
        if dt.tzinfo is not None:
            dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
        return dt
    except Exception:
        return None


async def upsert_task(uid: str, fields: dict) -> None:
    """按 uid upsert 一行任务状态（幂等，无 uid 则跳过）。

    fields 支持：status/progress/step_info/phase/total_iters/checkpoint_step/
    message/task_type/engine/device/result_url/error_detail/ai/started_at/finished_at
    """
    if not uid or not isinstance(fields, dict) or not fields:
        return
    # ai_json 单独序列化
    ai_val = fields.get('ai')
    db_fields = dict(fields)
    if ai_val is not None and not isinstance(ai_val, str):
        try:
            db_fields['ai_json'] = json.dumps(ai_val, ensure_ascii=False)
        except Exception:
            db_fields['ai_json'] = None
    if 'ai' in db_fields:
        db_fields.pop('ai', None)

    for _attempt in range(3):
        try:
            async with async_session_maker() as session:
                result = await session.execute(select(OpenSplatTask).where(OpenSplatTask.uid == uid))
                row = result.scalar_one_or_none()
                if row is None:
                    row = OpenSplatTask(uid=uid)
                    session.add(row)
                # 更新字段
                for k, v in db_fields.items():
                    if k in ('started_at', 'finished_at'):
                        setattr(row, k, _to_dt(v))
                    elif hasattr(row, k) and v is not None:
                        setattr(row, k, v)
                await session.commit()
            return
        except Exception as e:
            logger.warning(f"[OpenSplatDB] upsert_task 失败 {uid} (attempt {_attempt+1}): {e}")
            await asyncio.sleep(0.05 * (_attempt + 1))
    logger.error(f"[OpenSplatDB] upsert_task 重试耗尽仍失败: {uid}")


async def get_task(uid: str) -> Optional[dict]:
    """按 uid 查任务（返回 to_dict）。无记录返回 None。"""
    if not uid:
        return None
    try:
        async with async_session_maker() as session:
            result = await session.execute(select(OpenSplatTask).where(OpenSplatTask.uid == uid))
            row = result.scalar_one_or_none()
            return row.to_dict() if row else None
    except Exception as e:
        logger.warning(f"[OpenSplatDB] get_task 失败 {uid}: {e}")
        return None


async def list_tasks(limit: int = 200) -> list[dict]:
    """列出全部任务（按 updated_at 倒序，最新优先）。"""
    try:
        async with async_session_maker() as session:
            result = await session.execute(
                select(OpenSplatTask).order_by(OpenSplatTask.updated_at.desc()).limit(limit)
            )
            return [row.to_dict() for row in result.scalars().all()]
    except Exception as e:
        logger.warning(f"[OpenSplatDB] list_tasks 失败: {e}")
        return []
