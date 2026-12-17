"""
LLM 模型配置 CRUD（AI 助手多模型管理）
========================================
用户自建模型配置（OpenAI 兼容多厂商），Key 加密存储（Fernet），API 返回脱敏。

端点（均需登录鉴权 get_current_user）：
- GET    /api/v1/llm/models            当前用户模型列表（脱敏）
- POST   /api/v1/llm/models            新建
- PUT    /api/v1/llm/models/{id}       更新（api_key 空 = 保留原 Key）
- DELETE /api/v1/llm/models/{id}       删除
- POST   /api/v1/llm/models/{id}/chat  用该模型配置调用 LLM（复用 LLMClient.chat_with_tools）
- POST   /api/v1/llm/models/_admin/re-encrypt  运维：把所有 api_key 用 new_key 重加密 + 写 .env
"""
from __future__ import annotations

import base64
import json
import logging
import re
from pathlib import Path
from typing import Optional

from cryptography.fernet import Fernet
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.models.llm_model import LLMModelConfig
from app.services.llm.crypto import encrypt_plain, decrypt_enc, mask_secret
from app.services.llm import crypto as crypto_mod

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/llm/models", tags=["LLM 模型配置"])


# ==================== 请求/响应模型 ====================

class ModelConfigIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=50, description="配置名称，如 日常对话")
    base_url: str = Field(..., min_length=1, max_length=255)
    api_key: Optional[str] = Field(None, description="API Key（创建必填或空；更新时空=保留原值）")
    model_id: str = Field(..., min_length=1, max_length=100)
    temperature: float = Field(0.7, ge=0, le=2)
    is_active: bool = True


class ModelConfigOut(BaseModel):
    id: str
    name: str
    base_url: str
    api_key_masked: str = ""   # 脱敏展示（sk-***xxxx）
    has_key: bool = False      # 是否已配置 Key
    model_id: str
    temperature: float
    is_active: bool
    created_at: Optional[str] = None

    @classmethod
    def from_orm_row(cls, row: LLMModelConfig) -> "ModelConfigOut":
        plain = decrypt_enc(row.api_key_enc or "")
        return cls(
            id=row.id,
            name=row.name,
            base_url=row.base_url,
            api_key_masked=mask_secret(plain),
            has_key=bool(plain),
            model_id=row.model_id,
            temperature=row.temperature,
            is_active=bool(row.is_active),
            created_at=str(row.created_at) if row.created_at else None,
        )


# ==================== CRUD ====================

@router.get("", response_model=list[ModelConfigOut])
async def list_models(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """当前用户全部模型配置（脱敏）。"""
    result = await db.execute(
        select(LLMModelConfig).where(LLMModelConfig.user_id == str(current_user.id)).order_by(LLMModelConfig.created_at)
    )
    rows = result.scalars().all()
    return [ModelConfigOut.from_orm_row(r) for r in rows]


@router.post("", response_model=ModelConfigOut, status_code=201)
async def create_model(
    req: ModelConfigIn,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """新建模型配置（Key 加密存储）。"""
    row = LLMModelConfig(
        user_id=str(current_user.id),
        name=req.name,
        base_url=req.base_url.rstrip("/"),
        api_key_enc=encrypt_plain(req.api_key or ""),
        model_id=req.model_id,
        temperature=req.temperature,
        is_active=req.is_active,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return ModelConfigOut.from_orm_row(row)


@router.put("/{model_id}", response_model=ModelConfigOut)
async def update_model(
    model_id: str,
    req: ModelConfigIn,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """更新配置；api_key 为空 = 保留原 Key（前端不传即可）。"""
    result = await db.execute(
        select(LLMModelConfig).where(
            LLMModelConfig.id == model_id,
            LLMModelConfig.user_id == str(current_user.id),
        )
    )
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="模型配置不存在")

    row.name = req.name
    row.base_url = req.base_url.rstrip("/")
    row.model_id = req.model_id
    row.temperature = req.temperature
    row.is_active = req.is_active
    if req.api_key:  # 空 = 保留原 Key
        row.api_key_enc = encrypt_plain(req.api_key)
    await db.commit()
    await db.refresh(row)
    return ModelConfigOut.from_orm_row(row)


@router.delete("/{model_id}", status_code=204)
async def delete_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """删除配置（硬删；无业务级联依赖）。"""
    result = await db.execute(
        delete(LLMModelConfig).where(
            LLMModelConfig.id == model_id,
            LLMModelConfig.user_id == str(current_user.id),
        )
    )
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="模型配置不存在")
    await db.commit()


# ==================== 调用 ====================

class ModelChatRequest(BaseModel):
    messages: list
    tools: Optional[list] = None
    temperature: Optional[float] = None


@router.post("/{model_id}/chat")
async def chat_with_model(
    model_id: str,
    req: ModelChatRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """用指定自建模型配置调用 LLM（解密 Key → 复用 LLMClient）。"""
    result = await db.execute(
        select(LLMModelConfig).where(
            LLMModelConfig.id == model_id,
            LLMModelConfig.user_id == str(current_user.id),
            LLMModelConfig.is_active.is_(True),
        )
    )
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="模型配置不存在或未启用")

    api_key = decrypt_enc(row.api_key_enc or "")  # 可为空（Ollama 本地等无需 Key 的场景）

    from app.services.llm.llm_client import LLMClient
    client = LLMClient(api_key=api_key, base_url=row.base_url, model=row.model_id, provider=row.name)
    try:
        if req.tools:
            out = await client.chat_with_tools(
                req.messages, req.tools,
                temperature=req.temperature if req.temperature is not None else row.temperature,
            )
        else:
            content = await client.chat(
                req.messages,
                temperature=req.temperature if req.temperature is not None else row.temperature,
            )
            out = {"content": content, "tool_calls": [], "finish_reason": "stop"}
    finally:
        await client.close()
    if out is None:
        raise HTTPException(status_code=502, detail="LLM 调用失败（检查 Key / 额度 / 网络）")
    return out


@router.post("/{model_id}/chat/stream")
async def chat_with_model_stream(
    model_id: str,
    req: ModelChatRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """用指定自建模型配置流式调用 LLM（SSE，逐 token 输出）。"""
    result = await db.execute(
        select(LLMModelConfig).where(
            LLMModelConfig.id == model_id,
            LLMModelConfig.user_id == str(current_user.id),
            LLMModelConfig.is_active.is_(True),
        )
    )
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="模型配置不存在或未启用")

    api_key = decrypt_enc(row.api_key_enc or "")
    from app.services.llm.llm_client import LLMClient  # 局部导入（与 chat_with_model 保持一致）
    client = LLMClient(api_key=api_key, base_url=row.base_url, model=row.model_id, provider=row.name)
    temp = req.temperature if req.temperature is not None else row.temperature
    tools = req.tools

    async def event_gen():
        content = []
        tool_calls: dict = {}
        try:
            async for delta in client.stream_chat(req.messages, temperature=temp, tools=tools):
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
        except Exception as exc:
            logger.exception("模型流式调用异常")
            yield f"data: {json.dumps({'content': f'[流式错误] {exc}'}, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"
        finally:
            await client.close()

    return StreamingResponse(event_gen(), media_type="text/event-stream")


# ==================== 运维：重加密（仅 admin）====================

def _build_fernet(key: str) -> Fernet:
    """与 crypto._get_fernet 同样的规则：44 字符 urlsafe-base64 直接用，否则派生。"""
    key = (key or "").strip()
    if len(key) == 44 and key.endswith("="):
        return Fernet(key.encode())
    return Fernet(base64.urlsafe_b64encode(key.encode()).decode())


def _persist_env_key(new_key: str) -> str:
    """把 LLM_KEY_ENCRYPTION_KEY 写进 backend/.env（覆盖或追加）。返回 .env 绝对路径。"""
    # backend/app/api/v1/llm_models.py → backend/.env
    env_path = Path(__file__).resolve().parents[3] / ".env"
    text = env_path.read_text(encoding="utf-8")
    if re.search(r"^LLM_KEY_ENCRYPTION_KEY=.*$", text, flags=re.M):
        text = re.sub(r"^LLM_KEY_ENCRYPTION_KEY=.*$", f"LLM_KEY_ENCRYPTION_KEY={new_key}", text, flags=re.M)
    else:
        # 插到 "# ==================== JWT密钥配置" 段之前
        marker = "# ==================== JWT密钥配置"
        if marker in text:
            text = text.replace(marker, f"# ---------------- LLM API Key Fernet ----------------\nLLM_KEY_ENCRYPTION_KEY={new_key}\n\n{marker}", 1)
        else:
            text += f"\n# ---------------- LLM API Key Fernet ----------------\nLLM_KEY_ENCRYPTION_KEY={new_key}\n"
    env_path.write_text(text, encoding="utf-8")
    return str(env_path)


class ReEncryptRequest(BaseModel):
    new_key: str = Field(..., min_length=16, description="新 Fernet key（44 字符 urlsafe-base64 或任意字符串自动派生）")


@router.post("/_admin/re-encrypt", tags=["LLM 运维"])
async def admin_re_encrypt(
    req: ReEncryptRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """运维端点：把当前用户所有 LLM 模型配置的 api_key_enc 用 new_key 重新加密，
    并把 new_key 持久化到 backend/.env。**热替换** 全局 Fernet，立即生效，不需重启。

    用途：进程启动时若 .env 缺 LLM_KEY_ENCRYPTION_KEY，crypto 会用随机 key，加密后的密文重启即废。
    调一次本端点即可：① 解密旧密文（用进程内随机 key） ② 用新 key 重加密 ③ 写 .env
    之后重启后端也能正常解密。
    """
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="admin only")

    old_fernet = crypto_mod._get_fernet()
    new_fernet = _build_fernet(req.new_key)
    new_key = req.new_key.strip()

    result = await db.execute(
        select(LLMModelConfig).where(LLMModelConfig.user_id == str(current_user.id))
    )
    rows = result.scalars().all()

    re_encrypted = []
    for r in rows:
        if not r.api_key_enc:
            re_encrypted.append({"id": str(r.id), "name": r.name, "status": "skipped (empty)"})
            continue
        try:
            plain = old_fernet.decrypt(r.api_key_enc.encode()).decode()
        except Exception as e:
            re_encrypted.append({"id": str(r.id), "name": r.name, "status": f"decrypt_failed: {e}"})
            continue
        r.api_key_enc = new_fernet.encrypt(plain.encode()).decode()
        await db.flush()
        re_encrypted.append({
            "id": str(r.id),
            "name": r.name,
            "model": r.model_id,
            "key_prefix": mask_secret(plain),
            "status": "ok",
        })
    await db.commit()

    # 持久化到 .env
    env_path = _persist_env_key(new_key)

    # 热替换全局 fernet（不需重启）
    crypto_mod._fernet = new_fernet

    return {
        "re_encrypted": re_encrypted,
        "env_path": env_path,
        "env_written": True,
        "global_fernet_swapped": True,
        "new_key_fingerprint": new_key[:8] + "...",
    }
