"""
LLM 模型配置表（AI 助手多模型自建，Key 加密存储）
================================================
与 `ApiKeyConfig`（系统默认，管理员维护，明文+返回脱敏）**并存但不冲突**：
- ApiKeyConfig(category='ai_llm')：服务「系统默认」模型（DeepSeek/阿里，Key 留服务端）
- 本表 llm_model_configs：服务「AI 助手内用户自建模型」（OpenAI/通义/Moonshot/GLM/Ollama 多厂商）

安全：
- `api_key_enc` 用 Fernet 对称加密（services/llm/crypto.py），Key 来自 env.LLM_KEY_ENCRYPTION_KEY
- API 返回自动脱敏（sk-***abc），前端永不接触明文
- 按 user_id 隔离（String(36) 对齐 users.id）
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Float, String, Text

from app.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class LLMModelConfig(Base):
    __tablename__ = "llm_model_configs"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String(36), nullable=False, index=True, comment="归属用户（String 对齐 users.id）")
    name = Column(String(100), nullable=False, comment="配置名称，如 日常对话 / 代码助手")
    base_url = Column(String(255), nullable=False, comment="OpenAI 兼容端点，如 https://api.deepseek.com/v1")
    api_key_enc = Column(Text, nullable=True, default="", comment="Fernet 加密后的 API Key（空=无需 Key，如 Ollama 本地）")
    model_id = Column(String(100), nullable=False, comment="模型 ID，如 deepseek-chat / gpt-4o-mini")
    temperature = Column(Float, nullable=False, default=0.7, comment="采样温度 0-2")
    is_active = Column(Boolean, nullable=False, default=True, comment="启用状态")
    created_at = Column(DateTime, default=_utcnow)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow)

    def __repr__(self) -> str:
        return f"<LLMModelConfig {self.name} {self.model_id}>"
