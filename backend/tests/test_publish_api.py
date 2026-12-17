"""
发布快照 API 测试（Phase 4 · 商业化闭环）

覆盖：未登录发布 401、发布成功写快照（version 递增）+ 审计日志、读取已发布快照、
未发布读取 404、不存在的模型发布 404。
"""
import pytest
from sqlalchemy import select

from app.main import app
from app.dependencies import get_current_user
from app.models.model import Model3D
from app.models.user import User
from app.models.audit_log import AuditLog


def _fake_user() -> User:
    u = User()
    u.id = "u-pub-test"
    u.username = "tester"
    u.role = "editor"
    u.status = "active"
    return u


async def _create_model(db_session) -> Model3D:
    model = Model3D(
        id="m-pub-1",
        name="Publish Test Model",
        category="test",
        format="ply",
        model_url="/static-models/test.ply",
        status="approved",
        created_by="u-pub-test",
        file_size=1024,
    )
    db_session.add(model)
    await db_session.commit()
    return model


@pytest.mark.asyncio
async def test_publish_requires_auth(client, db_session):
    await _create_model(db_session)
    resp = await client.post("/api/v1/models/m-pub-1/publish")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_publish_and_read_snapshot(client, db_session):
    await _create_model(db_session)
    app.dependency_overrides[get_current_user] = lambda: _fake_user()
    try:
        resp = await client.post("/api/v1/models/m-pub-1/publish")
        assert resp.status_code == 200
        data = resp.json()
        assert data["success"] is True
        assert data["published"]["version"] == 1
        assert data["published"]["annotations"] == []
        assert data["published"]["published_by"] == "tester"

        # 读取已发布快照（无鉴权）
        resp2 = await client.get("/api/v1/models/m-pub-1/published")
        assert resp2.status_code == 200
        assert resp2.json()["published"]["version"] == 1

        # 再次发布 → version 递增
        resp3 = await client.post("/api/v1/models/m-pub-1/publish")
        assert resp3.status_code == 200
        assert resp3.json()["published"]["version"] == 2
    finally:
        app.dependency_overrides.pop(get_current_user, None)


@pytest.mark.asyncio
async def test_published_404_when_unpublished(client, db_session):
    await _create_model(db_session)
    resp = await client.get("/api/v1/models/m-pub-1/published")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_publish_missing_model_404(client, db_session):
    app.dependency_overrides[get_current_user] = lambda: _fake_user()
    try:
        resp = await client.post("/api/v1/models/does-not-exist/publish")
        assert resp.status_code == 404
    finally:
        app.dependency_overrides.pop(get_current_user, None)


@pytest.mark.asyncio
async def test_publish_writes_audit_log(client, db_session):
    await _create_model(db_session)
    app.dependency_overrides[get_current_user] = lambda: _fake_user()
    try:
        await client.post("/api/v1/models/m-pub-1/publish")
        rows = (await db_session.execute(
            select(AuditLog).where(AuditLog.action == "publish")
        )).scalars().all()
        assert len(rows) == 1
        assert rows[0].target_id == "m-pub-1"
        assert rows[0].target_name == "Publish Test Model"
        assert rows[0].detail.startswith("version=1")
    finally:
        app.dependency_overrides.pop(get_current_user, None)
