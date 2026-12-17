"""
LLM 统一抽象层（AI 智能层 · 引擎无关）
======================================
对 OpenSplat 渲染管线提供大模型"参数顾问"能力。

设计：
- 统一 OpenAI 兼容协议（阿里百炼 / DeepSeek 都兼容）
- 单一 LLMClient 接口，切换 base_url + api_key + model 即可换供应商
- 主备自动切换：主供应商失败时自动降级到备用，再降级到本地规则
- JSON mode：关键决策输出强制 JSON，便于解析与规则兜底

用法：
    from app.services.llm import get_llm_client
    client = get_llm_client()
    result = await client.chat_json(messages, schema_hint=...)
"""
from .llm_client import LLMClient, get_llm_client

__all__ = ["LLMClient", "get_llm_client"]
