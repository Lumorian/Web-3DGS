"""
LLM 统一客户端（OpenAI 兼容协议）
==================================
支持阿里百炼（DashScope 专属空间）与 DeepSeek，两者均兼容 OpenAI Chat Completions 协议。

能力：
- chat()：普通对话
- chat_json()：JSON mode（response_format=json_object），用于参数顾问等结构化决策
- 主备切换：主供应商失败自动降级到备用
- 超时保护、异常容错

复用模式参考：app/services/generation/tongyi3d_cloud_service.py（aiohttp + Bearer Token）
"""
from __future__ import annotations

import json
import logging
import re
from typing import Optional, Any

import aiohttp

from app.config import settings

logger = logging.getLogger(__name__)

# DeepSeek 要求工具名仅含 [a-zA-Z0-9_-]；命令总线工具名如 resource.exec 含点号会被 400 拒绝。
# 统一在发往 LLM 前消毒（. → _），返回 tool_calls 时按映射还原原名（P0 修复，v0.2.19）。
_SANITIZE_RE = re.compile(r"[^a-zA-Z0-9_-]")


def _sanitize_tool_name(name: str) -> str:
    return _SANITIZE_RE.sub("_", name or "")


def _build_tool_name_map(tools: list) -> dict:
    """{消毒名: 原名} 映射（用于还原 tool_calls）。"""
    mapping: dict[str, str] = {}
    for t in tools or []:
        fn = t.get("function", {}) or {}
        orig = fn.get("name", "")
        if orig:
            mapping[_sanitize_tool_name(orig)] = orig
    return mapping


def _parse_error(status: int, body: str) -> dict:
    """从非 200 响应体里提取可读错误（HTTP 状态 + 厂商错误码/类型）。

    兼容 OpenAI/Aliyun/DeepSeek 的 { error: { message, type, code } } 结构。
    """
    code = None
    message = body[:200]
    try:
        err = json.loads(body).get("error", {})
        code = err.get("code") or err.get("type")
        if err.get("message"):
            message = err.get("message")
    except Exception:
        pass
    return {"status": status, "code": code, "message": message}


class LLMClient:
    """统一 LLM 客户端（OpenAI 兼容协议，可切换阿里/DeepSeek）。"""

    def __init__(self, api_key: str, base_url: str, model: str,
                 provider: str = "custom", timeout: int = 30):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.provider = provider
        self.timeout = timeout
        self._session: Optional[aiohttp.ClientSession] = None
        # 最近一次调用的结构化错误（供诊断接口回显真实原因：HTTP 状态 / 错误码）
        self.last_error: Optional[dict] = None

    def _get_session(self) -> aiohttp.ClientSession:
        if self._session is None or self._session.closed:
            self._session = aiohttp.ClientSession()
        return self._session

    async def close(self):
        if self._session and not self._session.closed:
            await self._session.close()

    async def stream_chat(self, messages: list, *, temperature: float = 0.2,
                          max_tokens: int = 1024, tools: list | None = None,
                          model: Optional[str] = None, timeout: Optional[int] = None):
        """流式对话：逐 chunk 产出 OpenAI delta dict（含 content / tool_calls 增量）。
        调用方负责把 content 流式推给前端、把 tool_calls 重建后喂给 Agent。"""
        payload: dict[str, Any] = {
            "model": model or self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": True,
            # 关闭 thinking 模式（规避 DeepSeek「thinking 模式必须回传 reasoning_content 否则 400」）
            "thinking": {"type": "disabled"},
        }
        name_map: dict[str, str] = {}
        if tools:
            # 工具名消毒：resource.exec → resource_exec（DeepSeek 拒绝含 . 的名字）
            sanitized: list[dict[str, Any]] = []
            for t in tools:
                fn = dict(t.get("function", {}) or {})
                if fn.get("name"):
                    name_map[_sanitize_tool_name(fn["name"])] = fn["name"]
                    fn["name"] = _sanitize_tool_name(fn["name"])
                sanitized.append({**t, "function": fn})
            payload["tools"] = sanitized
            payload["tool_choice"] = "auto"
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        url = f"{self.base_url}/chat/completions"
        timeout_sec = timeout or self.timeout
        try:
            session = self._get_session()
            async with session.post(
                url, headers=headers, json=payload,
                timeout=aiohttp.ClientTimeout(total=timeout_sec)
            ) as resp:
                if resp.status != 200:
                    body = await resp.text()
                    logger.warning(f"[LLM:{self.provider}] 流式 HTTP {resp.status}: {body[:300]}")
                    return
                async for raw in resp.content:
                    line = raw.decode("utf-8", errors="ignore").strip()
                    if not line or not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        continue
                    try:
                        chunk = json.loads(data)
                        delta = chunk.get("choices", [{}])[0].get("delta", {})
                        if delta.get("content") or delta.get("tool_calls"):
                            # 还原工具名（消毒名 → 原名），让上层 Agent 能按原名派发
                            if delta.get("tool_calls"):
                                delta = json.loads(json.dumps(delta))  # 深拷贝
                                for tc in delta.get("tool_calls", []):
                                    fn = tc.get("function", {}) or {}
                                    if fn.get("name"):
                                        fn["name"] = name_map.get(fn["name"], fn["name"])
                            yield delta
                    except Exception:
                        continue
        except Exception as e:
            logger.warning(f"[LLM:{self.provider}] 流式调用失败: {e}")
            return

    async def chat(self, messages: list, *, temperature: float = 0.2,
                   max_tokens: int = 1024, json_mode: bool = False,
                   timeout: Optional[int] = None) -> Optional[str]:
        """调用 LLM 对话，返回 assistant 文本内容。失败返回 None。"""
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        url = f"{self.base_url}/chat/completions"
        timeout_sec = timeout or self.timeout
        try:
            session = self._get_session()
            async with session.post(
                url, headers=headers, json=payload,
                timeout=aiohttp.ClientTimeout(total=timeout_sec)
            ) as resp:
                if resp.status != 200:
                    body = await resp.text()
                    logger.warning(f"[LLM:{self.provider}] HTTP {resp.status}: {body[:300]}")
                    self.last_error = _parse_error(resp.status, body)
                    return None
                data = await resp.json()
                content = data["choices"][0]["message"].get("content")
                self.last_error = None
                return content if content else None
        except Exception as e:
            logger.warning(f"[LLM:{self.provider}] 调用失败: {e}")
            self.last_error = {"status": "exception", "code": type(e).__name__, "message": str(e)}
            return None

    async def chat_json(self, messages: list, *, temperature: float = 0.2,
                        max_tokens: int = 1024, timeout: Optional[int] = None) -> Optional[dict]:
        """JSON mode：返回解析后的 dict，失败/解析失败返回 None。"""
        content = await self.chat(messages, temperature=temperature,
                                  max_tokens=max_tokens, json_mode=True, timeout=timeout)
        if not content:
            return None
        try:
            return json.loads(content)
        except json.JSONDecodeError as e:
            logger.warning(f"[LLM:{self.provider}] JSON 解析失败: {e}, raw={content[:200]}")
            # 尝试提取 JSON 片段
            try:
                start = content.find('{')
                end = content.rfind('}') + 1
                if start >= 0 and end > start:
                    return json.loads(content[start:end])
            except Exception:
                pass
            return None

    async def chat_with_tools(self, messages: list, tools: list, *, model: Optional[str] = None,
                              temperature: float = 0.2, max_tokens: int = 2048,
                              timeout: Optional[int] = None) -> Optional[dict]:
        """带 function calling 的对话（Agent 工具调用用）。

        返回结构化 dict：{ content, tool_calls, finish_reason, raw }。
        - tool_calls 每项: { id, type:'function', function:{ name, arguments(str JSON) } }
        - 关闭 thinking 模式：agent 工具循环高频调用，省 token 且规避
          DeepSeek「thinking 模式必须回传 reasoning_content 否则 400」的坑。
        """
        payload: dict[str, Any] = {
            "model": model or self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "tool_choice": "auto",
            "thinking": {"type": "disabled"},
        }
        # 工具名消毒：resource.exec → resource_exec（DeepSeek 拒绝含 . 的名字）
        name_map: dict[str, str] = {}
        sanitized_tools: list[dict[str, Any]] = []
        for t in tools:
            fn = dict(t.get("function", {}) or {})
            if fn.get("name"):
                name_map[_sanitize_tool_name(fn["name"])] = fn["name"]
                fn["name"] = _sanitize_tool_name(fn["name"])
            sanitized_tools.append({**t, "function": fn})
        payload["tools"] = sanitized_tools
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        url = f"{self.base_url}/chat/completions"
        timeout_sec = timeout or self.timeout
        try:
            session = self._get_session()
            async with session.post(
                url, headers=headers, json=payload,
                timeout=aiohttp.ClientTimeout(total=timeout_sec)
            ) as resp:
                if resp.status != 200:
                    body = await resp.text()
                    logger.warning(f"[LLM:{self.provider}] HTTP {resp.status}: {body[:300]}")
                    return None
                data = await resp.json()
                msg = data["choices"][0]["message"]
                tool_calls: list[dict] = []
                for tc in (msg.get("tool_calls") or []):
                    fn = tc.get("function", {}) or {}
                    tool_calls.append({
                        "id": tc.get("id"),
                        "type": "function",
                        "function": {
                            # 还原消毒名 → 原名（如 resource_exec → resource.exec）
                            "name": name_map.get(fn.get("name"), fn.get("name")),
                            "arguments": fn.get("arguments", "{}"),  # 保持字符串，前端按 JSON 解析
                        },
                    })
                return {
                    "content": msg.get("content") or "",
                    "tool_calls": tool_calls,
                    "finish_reason": data["choices"][0].get("finish_reason"),
                    "raw": data,
                }
        except Exception as e:
            logger.warning(f"[LLM:{self.provider}] tool 调用失败: {e}")
            return None


# ==================== 单例工厂（读配置，支持主备切换）====================

def _build_providers_from_config(cfg) -> list[LLMClient]:
    """根据 LLMConfig（DB 动态 + .env 兜底）构建供应商列表（主 + 备）。"""
    providers: list[LLMClient] = []

    def _add(provider: str, api_key: str, base_url: str, model: str):
        if api_key and base_url and model:
            providers.append(LLMClient(api_key, base_url, model, provider=provider))

    if not getattr(cfg, 'enabled', False):
        return providers

    # 阿里百炼
    _add("aliyun", cfg.aliyun_api_key, cfg.aliyun_base_url, cfg.aliyun_model)
    # DeepSeek
    _add("deepseek", cfg.deepseek_api_key, cfg.deepseek_base_url, cfg.deepseek_model)

    # 按默认供应商排序（主在前）
    preferred = getattr(cfg, 'provider', 'aliyun') or 'aliyun'
    providers.sort(key=lambda p: 0 if p.provider == preferred else 1)
    return providers


def _build_providers() -> list[LLMClient]:
    """兼容旧调用：从 settings（.env）构建（无 DB 会话时用）。"""
    try:
        from app.services.llm.config_loader import LLMConfig
        cfg = LLMConfig()
        from app.services.llm.config_loader import _load_from_settings
        _load_from_settings(cfg)
        return _build_providers_from_config(cfg)
    except Exception:
        # 最坏回退：直接读 settings
        providers = []
        if settings.AI_LLM_ENABLED:
            if settings.AI_ALIYUN_API_KEY and settings.AI_ALIYUN_BASE_URL and settings.AI_ALIYUN_MODEL:
                providers.append(LLMClient(settings.AI_ALIYUN_API_KEY, settings.AI_ALIYUN_BASE_URL,
                                           settings.AI_ALIYUN_MODEL, provider='aliyun'))
            if settings.AI_DEEPSEEK_API_KEY and settings.AI_DEEPSEEK_BASE_URL and settings.AI_DEEPSEEK_MODEL:
                providers.append(LLMClient(settings.AI_DEEPSEEK_API_KEY, settings.AI_DEEPSEEK_BASE_URL,
                                           settings.AI_DEEPSEEK_MODEL, provider='deepseek'))
            providers.sort(key=lambda p: 0 if p.provider == settings.AI_LLM_PROVIDER else 1)
        return providers


class _LLMManager:
    """管理主备 LLM 客户端，自动降级。

    支持动态刷新配置：refresh(db) 从数据库加载最新配置（不硬编码）。
    """

    def __init__(self):
        self._clients: list[LLMClient] = []
        self._current_idx = 0
        self._reset()

    def _reset(self):
        self._clients = _build_providers()
        self._current_idx = 0

    async def refresh(self, db=None) -> None:
        """从 DB 动态刷新 LLM 配置（DB 优先，.env 兜底）。"""
        try:
            if db is not None:
                from app.services.llm.config_loader import load_llm_config
                cfg = await load_llm_config(db)
                self._clients = _build_providers_from_config(cfg)
            else:
                self._clients = _build_providers()
            self._current_idx = 0
            if not self._clients:
                logger.warning("[LLM] 刷新后无可用供应商（检查配置或额度）")
        except Exception as e:
            logger.warning(f"[LLM] 刷新配置失败，保留旧配置: {e}")

    def available(self) -> bool:
        return len(self._clients) > 0

    def active_clients(self) -> list:
        """返回当前活跃的 LLMClient 列表（供注入子进程环境变量）。"""
        return list(self._clients)

    async def chat(self, messages: list, **kwargs):
        """主备切换调用。全部失败返回 None。"""
        if not self._clients:
            return None
        errors = []
        for i in range(len(self._clients)):
            client = self._clients[(self._current_idx + i) % len(self._clients)]
            try:
                result = await client.chat(messages, **kwargs)
                if result is not None:
                    # 成功后切换主到当前成功者
                    self._current_idx = (self._current_idx + i) % len(self._clients)
                    return result
                errors.append(f"{client.provider}: 返回空")
            except Exception as e:
                errors.append(f"{client.provider}: {e}")
        logger.warning(f"[LLM] 所有供应商失败: {errors}")
        return None

    async def stream_chat(self, messages: list, *, model: Optional[str] = None, temperature: float = 0.2, tools: list | None = None):
        """主备切换流式对话：优先 DeepSeek，逐 chunk yield delta dict。"""
        if not self._clients:
            return
        ordered = sorted(self._clients, key=lambda c: 0 if c.provider == 'deepseek' else 1)
        last_err = None
        for client in ordered:
            try:
                async for delta in client.stream_chat(
                    messages, temperature=temperature, tools=tools, model=model or client.model
                ):
                    yield delta
                return
            except Exception as e:
                last_err = e
                logger.warning(f"[LLM:{client.provider}] 流式失败，尝试备用: {e}")
        if last_err:
            logger.warning(f"[LLM] 所有供应商流式失败: {last_err}")

    async def chat_json(self, messages: list, **kwargs):
        content = await self.chat(messages, json_mode=True, **kwargs)
        if content is None:
            return None
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            # 尝试提取 JSON
            start = content.find('{')
            end = content.rfind('}') + 1
            if start >= 0 and end > start:
                try:
                    return json.loads(content[start:end])
                except Exception:
                    pass
            return None

    async def chat_with_tools(self, messages: list, tools: list, **kwargs):
        """Agent 工具调用：优先 DeepSeek（function calling 稳定），主备兜底。"""
        if not self._clients:
            return None
        ordered = sorted(self._clients, key=lambda c: 0 if c.provider == 'deepseek' else 1)
        for client in ordered:
            try:
                result = await client.chat_with_tools(messages, tools, **kwargs)
                if result is not None:
                    return result
            except Exception as e:
                logger.warning(f"[LLM:{client.provider}] chat_with_tools 失败: {e}")
        logger.warning("[LLM] 所有供应商 tool 调用失败")
        return None

    async def close(self):
        for c in self._clients:
            try:
                await c.close()
            except Exception:
                pass


_llm_manager: Optional[_LLMManager] = None


def get_llm_manager() -> _LLMManager:
    global _llm_manager
    if _llm_manager is None:
        _llm_manager = _LLMManager()
    return _llm_manager


# 兼容旧命名
def get_llm_client() -> _LLMManager:
    return get_llm_manager()
