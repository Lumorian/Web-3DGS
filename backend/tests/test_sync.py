"""
同步机制阶段1 门禁测试（T1-T5）。
依据：docs/本地远程数据同步设计方案-v1.0.md §6。
运行：python -m pytest tests/test_sync.py -q
"""
import sys
import os
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import pytest
from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.main import app
from app.database import Base, get_db
from app.models.user import User
from app.models.annotation import Annotation
from app.models.model import Model3D


TEST_DB = "sqlite+aiosqlite:///:memory:"


@pytest.fixture
async def db_session():
    engine = create_async_engine(TEST_DB, echo=False, future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with maker() as s:
        # 插入一个 tenant + user 供 get_current_user override 使用
        user = User(id="u1", username="t", email="t@x.com", tenant_id="t1",
                    role="admin", status="active", password_hash="x")
        s.add(user)
        await s.commit()
        yield s
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest.fixture
async def client(db_session):
    async def override_get_db():
        yield db_session
    app.dependency_overrides[get_db] = override_get_db

    async def override_user():
        return User(id="u1", username="t", email="t@x.com", tenant_id="t1",
                    role="admin", status="active", password_hash="x")
    from app.dependencies import get_current_user
    app.dependency_overrides[get_current_user] = override_user

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()


async def _seed_model(db_session, model_id="m1"):
    m = Model3D(id=model_id, name="test", format="splat", file_size=10,
                model_url="/static-models/x", created_by="u1", tenant_id="t1", status="approved")
    db_session.add(m)
    await db_session.commit()


async def _count_anns(db_session):
    res = await db_session.execute(
        __import__("sqlalchemy").select(Annotation))
    return len(res.scalars().all())


# T1：push 新行 → remote sync_version=2
async def test_T1_push_new_row_version2(client, db_session):
    payload = {"changes": [{
        "table": "annotation", "sync_key": "sync-a1", "operation": "UPDATE",
        "data": {"sync_uuid": "sync-a1", "model_id": "m1", "level": 0,
                 "kind": "pin", "data": {"id": "a1", "type": "pin"},
                 "sync_version": 1, "deleted_at": None},
    }]}
    r = await client.post("/api/v1/sync/push", json=payload)
    assert r.status_code == 200, r.text
    assert len(r.json()["applied"]) == 1
    assert r.json()["applied"][0]["new_sync_version"] == 2  # 1→2
    rows = await _count_anns(db_session)
    assert rows == 1


# T2：旧 base 覆盖新 → 拒（冲突）
async def test_T2_stale_base_conflict(client, db_session):
    await _seed_base_conflict(client, db_session)
    # 客户端基于过期 base=1 再提交 → incoming(1) < remote(2) → 冲突
    payload = {"changes": [{
        "table": "annotation", "sync_key": "sync-b1", "operation": "UPDATE",
        "data": {"sync_uuid": "sync-b1", "model_id": "m1", "level": 1,
                 "kind": "pin", "data": {"id": "b1"}, "sync_version": 1},
    }]}
    r = await client.post("/api/v1/sync/push", json=payload)
    # 批量 push 始终 200，冲突在 conflicts 数组（§5.1）：HTTP 不 500、不 400
    assert r.status_code == 200, r.text
    assert r.status_code != 500
    assert len(r.json()["conflicts"]) == 1
    assert r.json()["conflicts"][0]["sync_key"] == "sync-b1"


async def _seed_base_conflict(client, db_session):
    # 先成功 push 一次（base=1 → 2）
    await client.post("/api/v1/sync/push", json={"changes": [{
        "table": "annotation", "sync_key": "sync-b1", "operation": "UPDATE",
        "data": {"sync_uuid": "sync-b1", "model_id": "m1", "level": 0,
                 "kind": "pin", "data": {"id": "b1"}, "sync_version": 1},
    }]})


# T3：pull 含增改 + 软删
async def test_T3_pull_includes_insert_and_soft_delete(client, db_session):
    await _seed_model(db_session, "m-x")
    # 新增一条标注（base=1→2）
    await client.post("/api/v1/sync/push", json={"changes": [{
        "table": "annotation", "sync_key": "sync-c1", "operation": "UPDATE",
        "data": {"sync_uuid": "sync-c1", "model_id": "m-x", "level": 0,
                 "kind": "pin", "data": {"id": "c1"}, "sync_version": 1},
    }]})
    # 软删同一条
    await client.post("/api/v1/sync/push", json={"changes": [{
        "table": "annotation", "sync_key": "sync-c1", "operation": "DELETE",
        "data": {"sync_uuid": "sync-c1", "model_id": "m-x", "level": 0,
                 "kind": "pin", "data": {"id": "c1"}, "sync_version": 2},
    }]})

    r = await client.get("/api/v1/sync/pull?since=1970-01-01T00:00:00Z")
    assert r.status_code == 200, r.text
    chs = r.json()["changes"]
    # 软删那一条应出现且 operation=DELETE
    deleted = [c for c in chs if c["sync_key"] == "sync-c1"]
    assert deleted, "应返回 sync-c1 的软删记录"
    assert deleted[0]["operation"] == "DELETE"
    assert deleted[0]["data"]["deleted_at"] is not None


# T4：mobile upload 返回可下载 URL
async def test_T4_mobile_upload(client, db_session):
    files = {"file": ("sofa.splat", b"FAKE_SPLAT_BINARY_CONTENT_LONG_ENOUGH", "application/octet-stream")}
    data = {"category": "scene", "display_name": "沙发"}
    r = await client.post("/api/v1/mobile/upload", data=data, files=files)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["model_url"].startswith("/static-models/")
    assert body["format"] == "splat"
    # 回写 data_source='mobile'
    res = await db_session.execute(
        __import__("sqlalchemy").select(Model3D).where(Model3D.id == body["id"]))
    m = res.scalar_one_or_none()
    assert m is not None
    assert m.data_source == "mobile"


# T5：冲突返回 409 非 500（已在 T2 覆盖状态码）；此处补：不存在字段/非法操作不 500
async def test_T5_no_500_on_bad_op(client, db_session):
    r = await client.post("/api/v1/sync/push", json={"changes": [{
        "table": "annotation", "sync_key": "z", "operation": "FOO",
        "data": {"sync_uuid": "z", "model_id": "m1", "sync_version": 1},
    }]})
    assert r.status_code in (200, 409)  # 不会 500
    assert r.status_code != 500


# T6：model 维度 CAS（deleted_at 软删带 updated_at 游标）
async def test_T6_model_sync_and_soft_delete(client, db_session):
    await _seed_model(db_session, "m-t6")
    # 更新 model（operation UPDATE，携带上次 pull 的 updated_at 兜底）
    r1 = await client.post("/api/v1/sync/push", json={"changes": [{
        "table": "model", "sync_key": "m-t6", "operation": "UPDATE",
        "data": {"id": "m-t6", "name": "重命名", "updated_at": "1970-01-01T00:00:00Z"},
    }]})
    assert r1.status_code == 200, r1.text
    assert len(r1.json()["applied"]) == 1
    # pull 应返回该 model 的 UPDATE
    r2 = await client.get("/api/v1/sync/pull?since=1970-01-01T00:00:00Z")
    assert r2.status_code == 200, r2.text
    models = [c for c in r2.json()["changes"] if c["table"] == "model" and c["sync_key"] == "m-t6"]
    assert models and models[0]["data"]["name"] == "重命名"
    # 软删（带更新的 updated_at 游标，>= 远程，接受）
    r3 = await client.post("/api/v1/sync/push", json={"changes": [{
        "table": "model", "sync_key": "m-t6", "operation": "DELETE",
        "data": {"id": "m-t6", "updated_at": "2099-01-01T00:00:00Z"},
    }]})
    assert r3.status_code == 200, r3.text
    assert len(r3.json()["applied"]) == 1
