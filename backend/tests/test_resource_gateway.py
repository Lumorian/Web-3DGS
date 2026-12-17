"""
资源工具域网关测试（安全沙箱 + 审计落库）
==========================================
验证要点：
- 白名单只读命令（ls）执行成功
- 高危命令（rm -rf）→ 403 denied（核心诉求③ 防误删）
- 非白名单命令（vi）→ 403
- API 代理：白名单外域名 → 403
- SDK：未注册 → 403
- 每次执行写入 AuditLog（可追溯）
"""
import sys
import os
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy import select, desc

from app.main import app
from app.database import get_db, Base
from app.dependencies import get_current_user
from app.models.audit_log import AuditLog

TEST_URL = "sqlite+aiosqlite:///:memory:"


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
        return SimpleNamespace(id="res-test-user", username="res-tester")

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


async def test_exec_whitelist_ok(ac):
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "pwd"})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["ok"] is True
    assert "ok" in data


async def test_exec_deny_high_risk(ac, db):
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "rm -rf /tmp/x"})
    assert resp.status_code == 403
    # 审计落库
    result = await db.execute(
        select(AuditLog).where(AuditLog.action == "resource.exec").order_by(desc(AuditLog.created_at)).limit(1)
    )
    log = result.scalar_one_or_none()
    assert log is not None
    assert log.status == "denied"
    assert "rm -rf" in (log.detail or "")


async def test_exec_not_in_whitelist(ac):
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "vi /etc/hosts"})
    assert resp.status_code == 403
    assert "不在只读白名单" in resp.json()["detail"]


async def test_exec_compound_blocked(ac):
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "ls && rm -rf /"})
    assert resp.status_code == 403  # 复合命令符号被 deny


async def test_exec_git_readonly_subcmd_ok(ac):
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "git status"})
    assert resp.status_code == 200, resp.text


async def test_exec_git_destructive_subcmd_denied(ac):
    """git reset --hard 会丢弃工作区改动 → 必须拒绝（P1 修复）"""
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "git reset --hard"})
    assert resp.status_code == 403
    assert "不在只读集合" in resp.json()["detail"]


async def test_exec_find_delete_denied(ac):
    """find . -delete 会删除文件 → 必须拒绝（P1 修复）"""
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "find . -delete"})
    assert resp.status_code == 403
    assert "破坏性参数" in resp.json()["detail"]


async def test_exec_find_readonly_ok(ac):
    resp = await ac.post("/api/v1/resource/exec", json={"cmd": "find . -maxdepth 1 -name '*.py'"})
    assert resp.status_code == 200, resp.text


async def test_api_domain_whitelist(ac):
    resp = await ac.post("/api/v1/resource/api", json={"method": "GET", "url": "https://evil.example.com/x"})
    assert resp.status_code == 403
    assert "不在白名单" in resp.json()["detail"]


async def test_sdk_not_registered(ac):
    resp = await ac.post("/api/v1/resource/sdk", json={"sdk": "unknown-sdk", "method": "do"})
    assert resp.status_code == 403
    assert "未注册" in resp.json()["detail"]


async def test_audit_written_for_success(ac, db):
    await ac.post("/api/v1/resource/exec", json={"cmd": "echo hi"})
    result = await db.execute(
        select(AuditLog).where(AuditLog.action == "resource.exec").order_by(desc(AuditLog.created_at)).limit(1)
    )
    log = result.scalar_one_or_none()
    assert log is not None
    assert log.status == "success"
    assert log.target_name == "echo hi"  # 命令记录在 target_name
    assert "exit=0" in (log.detail or "")
