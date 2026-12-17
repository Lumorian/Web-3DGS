"""
LLM 模型配置模块测试（表 / 加密 / CRUD / 用户隔离）
====================================================
验证要点：
- 创建返回脱敏（api_key_masked 含 ***，has_key=True）
- 数据库密文 != 明文，且可解密恢复
- 更新时 api_key 为空 = 保留原 Key
- 删除 204
- 用户隔离：他人查不到我的配置
"""
import sys
import os
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy import select

from app.main import app
from app.database import get_db, Base
from app.dependencies import get_current_user
from app.models.llm_model import LLMModelConfig
from app.services.llm.crypto import decrypt_enc

TEST_URL = "sqlite+aiosqlite:///:memory:"
USER_A = "test-user-a"
USER_B = "test-user-b"


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine(TEST_URL, echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        yield s
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest_asyncio.fixture
async def ac(db):
    async def override_db():
        yield db

    async def override_user():
        return SimpleNamespace(id=USER_A, username="tester")

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


async def test_create_masked_and_encrypted(ac, db):
    resp = await ac.post("/api/v1/llm/models", json={
        "name": "DeepSeek 日常",
        "base_url": "https://api.deepseek.com/v1",
        "api_key": "sk-test-secret-123456",
        "model_id": "deepseek-chat",
        "temperature": 0.7,
    })
    assert resp.status_code == 201, resp.text
    data = resp.json()
    assert data["has_key"] is True
    assert "***" in data["api_key_masked"]
    assert "sk-test-secret-123456" not in data["api_key_masked"]

    # 数据库密文 != 明文，且可解密
    result = await db.execute(select(LLMModelConfig).where(LLMModelConfig.id == data["id"]))
    row = result.scalar_one()
    assert row.api_key_enc != "sk-test-secret-123456"
    assert decrypt_enc(row.api_key_enc) == "sk-test-secret-123456"


async def test_list_isolated_by_user(ac, db):
    # 用户 A 创建
    await ac.post("/api/v1/llm/models", json={
        "name": "我的模型", "base_url": "https://x/v1",
        "api_key": "sk-a-1", "model_id": "m1",
    })
    # 切换用户 B
    async def override_user_b():
        return SimpleNamespace(id=USER_B, username="b")

    app.dependency_overrides[get_current_user] = override_user_b
    resp = await ac.get("/api/v1/llm/models")
    assert resp.status_code == 200
    assert resp.json() == []  # B 看不到 A 的配置


async def test_update_keep_key_when_blank(ac, db):
    created = (await ac.post("/api/v1/llm/models", json={
        "name": "原模型", "base_url": "https://x/v1",
        "api_key": "sk-original-key", "model_id": "m1",
    })).json()

    resp = await ac.put(f"/api/v1/llm/models/{created['id']}", json={
        "name": "改名", "base_url": "https://y/v1",
        "model_id": "m2", "temperature": 0.5,
        # 不传 api_key → 保留
    })
    assert resp.status_code == 200, resp.text
    assert resp.json()["name"] == "改名"

    result = await db.execute(select(LLMModelConfig).where(LLMModelConfig.id == created["id"]))
    row = result.scalar_one()
    assert decrypt_enc(row.api_key_enc) == "sk-original-key"  # Key 未被覆盖


async def test_delete(ac, db):
    created = (await ac.post("/api/v1/llm/models", json={
        "name": "待删", "base_url": "https://x/v1", "model_id": "m1",
    })).json()
    resp = await ac.delete(f"/api/v1/llm/models/{created['id']}")
    assert resp.status_code == 204
    resp = await ac.get("/api/v1/llm/models")
    assert resp.json() == []
