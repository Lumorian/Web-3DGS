"""
LLM 配置动态加载器（DB 优先，.env 兜底）
==========================================
从 ApiKeyConfig 数据库表读取 ai_llm 分类的动态配置（API Key / 模型 / 端点），
实现「不硬编码、可动态配置」的密钥管理。

优先级：DB（ApiKeyConfig）> .env（settings）> 内置默认值。

说明：
- ApiKeyConfig 表由 app/models/settings.py 定义，字段 config_key 对应配置项。
- 配置项在 /api/v1/settings/api-keys 管理界面维护（管理员），自动脱敏。
- LLM 管理器每次 refresh() 时从这里加载，实现运行时可更新、无需重启。
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field

from sqlalchemy import select

logger = logging.getLogger(__name__)


@dataclass
class LLMConfig:
    """LLM 动态配置（阿里 + DeepSeek）。"""
    enabled: bool = False
    provider: str = "aliyun"
    aliyun_api_key: str = ""
    aliyun_base_url: str = ""
    aliyun_model: str = "qwen-plus"
    deepseek_api_key: str = ""
    deepseek_base_url: str = ""
    deepseek_model: str = "deepseek-chat"
    # 配置来源记录（用于诊断）
    sources: dict = field(default_factory=dict)


# 默认 .env 键映射（用于读取 settings 兜底值）
_ENV_KEY_MAP = {
    "AI_LLM_ENABLED": "enabled",
    "AI_LLM_PROVIDER": "provider",
    "AI_ALIYUN_API_KEY": "aliyun_api_key",
    "AI_ALIYUN_BASE_URL": "aliyun_base_url",
    "AI_ALIYUN_MODEL": "aliyun_model",
    "AI_DEEPSEEK_API_KEY": "deepseek_api_key",
    "AI_DEEPSEEK_BASE_URL": "deepseek_base_url",
    "AI_DEEPSEEK_MODEL": "deepseek_model",
}


def _to_bool(v) -> bool:
    return str(v).strip().lower() in ('1', 'true', 'yes', 'on')


def _load_from_settings(cfg: LLMConfig) -> None:
    """从 .env / settings 加载兜底值。"""
    try:
        from app.config import settings
        cfg.enabled = bool(getattr(settings, 'AI_LLM_ENABLED', False))
        cfg.provider = getattr(settings, 'AI_LLM_PROVIDER', 'aliyun') or 'aliyun'
        cfg.aliyun_api_key = getattr(settings, 'AI_ALIYUN_API_KEY', '') or ''
        cfg.aliyun_base_url = getattr(settings, 'AI_ALIYUN_BASE_URL', '') or ''
        cfg.aliyun_model = getattr(settings, 'AI_ALIYUN_MODEL', 'qwen-plus') or 'qwen-plus'
        cfg.deepseek_api_key = getattr(settings, 'AI_DEEPSEEK_API_KEY', '') or ''
        cfg.deepseek_base_url = getattr(settings, 'AI_DEEPSEEK_BASE_URL', '') or ''
        cfg.deepseek_model = getattr(settings, 'AI_DEEPSEEK_MODEL', 'deepseek-chat') or 'deepseek-chat'
    except Exception as e:
        logger.warning(f"[LLM配置] 读取 .env 兜底失败: {e}")


async def load_llm_config(db) -> LLMConfig:
    """从 DB 加载 LLM 配置（DB 优先，.env 兜底）。

    参数 db: AsyncSession（已依赖注入的数据库会话）。
    """
    cfg = LLMConfig()
    _load_from_settings(cfg)

    try:
        from app.models.settings import ApiKeyConfig
        result = await db.execute(
            select(ApiKeyConfig).where(
                ApiKeyConfig.category == 'ai_llm',
                ApiKeyConfig.is_active.is_(True),
            )
        )
        rows = {r.config_key: (r.value or '') for r in result.scalars().all()}

        # 应用 DB 值（非空才覆盖，空值保留 .env 兜底）
        _apply_row(cfg, rows, "AI_LLM_ENABLED", 'enabled', bool_=True)
        _apply_row(cfg, rows, "AI_LLM_PROVIDER", 'provider')
        _apply_row(cfg, rows, "AI_ALIYUN_API_KEY", 'aliyun_api_key')
        _apply_row(cfg, rows, "AI_ALIYUN_BASE_URL", 'aliyun_base_url')
        _apply_row(cfg, rows, "AI_ALIYUN_MODEL", 'aliyun_model')
        _apply_row(cfg, rows, "AI_DEEPSEEK_API_KEY", 'deepseek_api_key')
        _apply_row(cfg, rows, "AI_DEEPSEEK_BASE_URL", 'deepseek_base_url')
        _apply_row(cfg, rows, "AI_DEEPSEEK_MODEL", 'deepseek_model')
    except Exception as e:
        logger.warning(f"[LLM配置] 读取 DB 失败（使用 .env 兜底）: {e}")

    return cfg


def _apply_row(cfg: LLMConfig, rows: dict, key: str, attr: str, bool_: bool = False):
    val = rows.get(key)
    if val is None or val == '':
        return
    if bool_:
        setattr(cfg, attr, _to_bool(val))
    else:
        setattr(cfg, attr, val.strip())
