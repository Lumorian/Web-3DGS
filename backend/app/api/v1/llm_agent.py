"""
Agent LLM 代理路由（DeepSeek/阿里 Function Calling 网关）
========================================================
前端 AI 智能体（agent 模块）的 DeepSeekProvider 调用本端点，
由后端持有 API Key（防浏览器泄露，符合规范 §8 LLM 代理护栏）。

请求/响应对齐 OpenAI Chat Completions 格式，前端 Provider 直接复用。
带工具调用（tool_calls），供 ReAct 智能体多步执行。

鉴权：必须登录（避免未授权消耗付费 LLM 额度）。
"""
from __future__ import annotations

import json
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.dependencies import get_current_user
from app.models.user import User
from app.services.llm.llm_client import get_llm_manager

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/llm", tags=["Agent LLM 代理"])


class ToolFunction(BaseModel):
    name: str
    description: str = ""
    parameters: dict = Field(default_factory=dict)


class ToolDef(BaseModel):
    type: str = "function"
    function: ToolFunction


class ChatMessage(BaseModel):
    role: str
    content: Optional[str] = ""
    tool_calls: Optional[list] = None


class AgentChatRequest(BaseModel):
    messages: List[ChatMessage]
    tools: Optional[List[ToolDef]] = None
    model: Optional[str] = None
    stream: bool = False  # 预留：流式输出（Phase 4 实现），当前恒为 False


@router.post("/deepseek/stream")
async def agent_deepseek_stream(
    req: AgentChatRequest,
    current_user: User = Depends(get_current_user),
):
    """智能体对话流式端点（SSE）：逐 token 输出，前端流式渲染。"""
    manager = get_llm_manager()
    if not manager.available():
        raise HTTPException(
            status_code=503,
            detail="LLM 未配置（请在「系统设置 → API 密钥」配置 DeepSeek 或阿里 API Key）",
        )

    messages_payload = [m.model_dump(exclude_none=True) for m in req.messages]
    tools_payload = [t.model_dump() for t in req.tools] if req.tools else None
    model = req.model or "deepseek-v4-flash"

    async def event_gen():
        content = []
        tool_calls: dict = {}
        try:
            async for delta in manager.stream_chat(
                messages_payload, model=model, temperature=0.7, tools=tools_payload
            ):
                if delta.get("content"):
                    content.append(delta["content"])
                    yield f"data: {json.dumps({'content': delta['content']}, ensure_ascii=False)}\n\n"
                for tc in (delta.get("tool_calls") or []):
                    idx = tc.get("index", 0)
                    slot = tool_calls.setdefault(idx, {"id": None, "type": "function", "function": {"name": "", "arguments": ""}})
                    if tc.get("id"):
                        slot["id"] = tc["id"]
                    fn = tc.get("function", {}) or {}
                    if fn.get("name"):
                        slot["function"]["name"] = fn["name"]
                    if fn.get("arguments"):
                        slot["function"]["arguments"] += fn["arguments"]
            if tool_calls:
                yield f"data: {json.dumps({'tool_calls': list(tool_calls.values())}, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"
        except Exception as exc:  # 兜底：异常也返回可读信息，而非裸断流
            logger.exception("Agent LLM 流式异常")
            yield f"data: {json.dumps({'content': f'[流式错误] {exc}'}, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.post("/deepseek")
async def agent_deepseek(
    req: AgentChatRequest,
    current_user: User = Depends(get_current_user),
):
    """智能体对话端点：转发到已配置的 LLM（优先 DeepSeek），支持工具调用。"""
    manager = get_llm_manager()
    if not manager.available():
        raise HTTPException(
            status_code=503,
            detail="LLM 未配置（请在「系统设置 → API 密钥」配置 DeepSeek 或阿里 API Key）",
        )

    tools_payload = [t.model_dump() for t in req.tools] if req.tools else None
    messages_payload = [m.model_dump(exclude_none=True) for m in req.messages]

    try:
        result = await manager.chat_with_tools(
            messages_payload,
            tools_payload,
            model=req.model or "deepseek-v4-flash",
        )
    except Exception as exc:  # 兜底：异常也返回可读 502，而非裸 500
        logger.exception("Agent LLM 调用异常")
        raise HTTPException(status_code=502, detail=f"LLM 调用失败（检查 Key / 额度 / 网络）：{exc}")
    if result is None:
        raise HTTPException(status_code=502, detail="LLM 调用失败（检查 Key / 额度 / 网络）")

    tool_calls = result.get("tool_calls") or []
    return {
        "id": "chatcmpl-agent",
        "object": "chat.completion",
        "model": req.model or "deepseek-v4-flash",
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": result.get("content") or "",
                    "tool_calls": tool_calls,
                },
                "finish_reason": result.get("finish_reason")
                or ("tool_calls" if tool_calls else "stop"),
            }
        ],
    }
