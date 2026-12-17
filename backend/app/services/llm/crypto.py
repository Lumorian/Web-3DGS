"""
API Key 加密工具（Fernet 对称加密）
====================================
- 加密 Key 从 env.LLM_KEY_ENCRYPTION_KEY 读取（32 字节 urlsafe-base64，或任意字符串自动派生）。
- 未配置时生成进程内随机 Key（仅开发可用，重启后旧密文不可解），并打警告提示部署时固定。
- 供 llm_model_configs.api_key_enc 字段加解密。
"""
from __future__ import annotations

import base64
import logging

from cryptography.fernet import Fernet

logger = logging.getLogger(__name__)

_fernet: Fernet | None = None


def _get_fernet() -> Fernet:
    global _fernet
    if _fernet is not None:
        return _fernet
    try:
        from app.config import settings
        raw = (getattr(settings, "LLM_KEY_ENCRYPTION_KEY", "") or "").strip()
        if raw:
            # 直接给 44 字符 urlsafe-base64 密钥 → 原样使用；否则派生
            if len(raw) == 44 and raw.endswith("="):
                _fernet = Fernet(raw.encode())
            else:
                _fernet = Fernet(base64.urlsafe_b64encode(raw.encode()).decode())
        else:
            logger.warning("[crypto] LLM_KEY_ENCRYPTION_KEY 未配置，使用进程内随机密钥（重启后旧密文不可解，部署须在 .env 固定）")
            _fernet = Fernet(Fernet.generate_key())
    except Exception as e:
        logger.warning(f"[crypto] 初始化 Fernet 失败，回退进程内随机密钥: {e}")
        _fernet = Fernet(Fernet.generate_key())
    return _fernet


def encrypt_plain(text: str) -> str:
    """加密明文 → 密文（空串直接返回空）。"""
    if not text:
        return ""
    return _get_fernet().encrypt(text.encode()).decode()


def decrypt_enc(enc: str) -> str:
    """解密密文 → 明文（空串返回空；解密失败返回空并警告，不抛异常）。"""
    if not enc:
        return ""
    try:
        return _get_fernet().decrypt(enc.encode()).decode()
    except Exception:
        logger.warning("[crypto] 解密失败（密钥轮换或数据损坏）")
        return ""


def mask_secret(secret: str) -> str:
    """脱敏：sk-abc12345 → sk-***2345（用于 API 返回）。"""
    if not secret:
        return ""
    if len(secret) <= 6:
        return "***"
    return f"{secret[:3]}***{secret[-4:]}"
