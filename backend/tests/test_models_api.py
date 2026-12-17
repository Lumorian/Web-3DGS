"""
3D Model API Tests
Covers public listing (no auth) and protected endpoints.
"""
import pytest
from types import SimpleNamespace


@pytest.mark.asyncio
async def test_list_models_unauthorized(client):
    """
    Test that the protected model list endpoint returns 401 without authentication.
    """
    response = await client.get("/api/v1/models/")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_list_public_models_no_auth(client):
    """
    Test that the public models endpoint is accessible without authentication.
    """
    response = await client.get("/api/v1/models/public")
    assert response.status_code == 200

    data = response.json()
    assert "data" in data
    assert "total" in data
    assert "page" in data
    assert "page_size" in data
    assert "total_pages" in data


@pytest.mark.asyncio
async def test_get_homepage_models_no_auth(client):
    """
    Test that the homepage models endpoint is accessible without authentication.
    """
    response = await client.get("/api/v1/models/homepage")
    assert response.status_code == 200

    data = response.json()
    assert "data" in data
    assert "total" in data


@pytest.mark.asyncio
async def test_get_homepage_version_no_auth(client):
    """
    Test that the homepage version endpoint is accessible without authentication.
    """
    response = await client.get("/api/v1/models/homepage/version")
    assert response.status_code == 200

    data = response.json()
    assert "version" in data
    assert isinstance(data["version"], int)


from app.models.model import Model3D


@pytest.mark.asyncio
async def test_batch_delete_accepts_ids_object(client, db_session):
    """管理后台按 {ids: [...]} 请求体批量删除模型（回归：此前 422 Input should be a valid list）。

    frontend: axiosInstance.post('/models/batch-delete', { ids })
    """
    from app.main import app
    from app.dependencies import get_current_user
    from app.database import get_db

    db_session.add(Model3D(
        id="m-batch-del-1",
        name="批量删除待删模型",
        category="test",
        format="sog",
        model_url="/static-models/does-not-exist.sog",
        status="approved",
        created_by="u-batch-test",
        file_size=1024,
    ))
    await db_session.commit()

    async def fake_admin():
        return SimpleNamespace(id="u-admin", role="admin", username="admin")

    async def committing_get_db():
        # 忠于生产 get_db：请求结束提交，异常回滚
        try:
            yield db_session
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise

    app.dependency_overrides[get_current_user] = fake_admin
    app.dependency_overrides[get_db] = committing_get_db
    try:
        resp = await client.post(
            "/api/v1/models/batch-delete",
            json={"ids": ["m-batch-del-1"]},
        )
    finally:
        app.dependency_overrides.pop(get_current_user, None)
        app.dependency_overrides.pop(get_db, None)

    assert resp.status_code == 200, resp.text
    assert "成功删除" in resp.json()["message"]

    from sqlalchemy import select
    db_session.expire_all()
    remaining = (await db_session.execute(
        select(Model3D).where(Model3D.id == "m-batch-del-1")
    )).scalar_one_or_none()
    assert remaining is None


@pytest.mark.asyncio
async def test_batch_delete_model_with_children(client, db_session):
    """删除带点赞/标注/资产的模型不得 500，且从属行同步清除。

    回归：model_likes.model_id NOT NULL，ORM 默认把 FK 置 NULL →
    sqlite3.IntegrityError: NOT NULL constraint failed: model_likes.model_id。
    """
    from app.main import app
    from app.dependencies import get_current_user
    from app.database import get_db
    from app.models.model import ModelLike
    from app.models.annotation import Annotation
    from app.models.model_asset import ModelAsset
    from sqlalchemy import select

    db_session.add(Model3D(
        id="m-del-kids", name="带从属数据", category="test", format="glb",
        model_url="/static-models/x.glb", status="approved",
        created_by="u-batch-test", file_size=1024,
    ))
    db_session.add(ModelLike(id="like-1", model_id="m-del-kids", visitor_id="v1"))
    db_session.add(Annotation(
        annotation_id="a1", model_id="m-del-kids", data={"type": "pin"}, kind="pin",
    ))
    db_session.add(ModelAsset(
        id="asset-1", model_id="m-del-kids", asset_type="thumbnail_front",
        file_path="/tmp/x.png", file_size=1,
    ))
    await db_session.commit()

    async def fake_admin():
        return SimpleNamespace(id="u-admin", role="admin", username="admin")

    async def committing_get_db():
        try:
            yield db_session
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise

    app.dependency_overrides[get_current_user] = fake_admin
    app.dependency_overrides[get_db] = committing_get_db
    try:
        resp = await client.post(
            "/api/v1/models/batch-delete", json={"ids": ["m-del-kids"]}
        )
    finally:
        app.dependency_overrides.pop(get_current_user, None)
        app.dependency_overrides.pop(get_db, None)

    assert resp.status_code == 200, resp.text
    db_session.expire_all()
    assert (await db_session.execute(
        select(Model3D).where(Model3D.id == "m-del-kids"))).scalar_one_or_none() is None
    assert (await db_session.execute(
        select(ModelLike).where(ModelLike.model_id == "m-del-kids"))).scalar_one_or_none() is None
    assert (await db_session.execute(
        select(Annotation).where(Annotation.model_id == "m-del-kids"))).scalar_one_or_none() is None
    assert (await db_session.execute(
        select(ModelAsset).where(ModelAsset.model_id == "m-del-kids"))).scalar_one_or_none() is None


@pytest.mark.asyncio
async def test_delete_single_model_with_likes(client, db_session):
    """单个删除带点赞的模型同样不得 500（与批量删共享同一个 ORM 级联路径）。"""
    from app.main import app
    from app.dependencies import get_current_user
    from app.database import get_db
    from app.models.model import ModelLike
    from sqlalchemy import select

    db_session.add(Model3D(
        id="m-del-one", name="单个删除", category="test", format="glb",
        model_url="/static-models/y.glb", status="approved",
        created_by="u-del", file_size=1024,
    ))
    db_session.add(ModelLike(id="like-one", model_id="m-del-one", visitor_id="v1"))
    await db_session.commit()

    async def fake_admin():
        return SimpleNamespace(id="u-admin", role="admin", username="admin")

    async def committing_get_db():
        try:
            yield db_session
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise

    app.dependency_overrides[get_current_user] = fake_admin
    app.dependency_overrides[get_db] = committing_get_db
    try:
        resp = await client.delete("/api/v1/models/m-del-one")
    finally:
        app.dependency_overrides.pop(get_current_user, None)
        app.dependency_overrides.pop(get_db, None)

    assert resp.status_code == 204, resp.text
    db_session.expire_all()
    assert (await db_session.execute(
        select(ModelLike).where(ModelLike.model_id == "m-del-one"))).scalar_one_or_none() is None


async def _create_model_with_render_config(db_session, model_id: str, render_config: dict) -> Model3D:
    model = Model3D(
        id=model_id,
        name="Intro Test Model",
        category="test",
        format="sog",
        model_url="/static-models/test.sog",
        status="approved",
        created_by="u-intro-test",
        file_size=1024,
        metadata_json={"renderConfig": render_config},
    )
    db_session.add(model)
    await db_session.commit()
    return model


@pytest.mark.asyncio
async def test_viewer_settings_passes_intro(client, db_session):
    """renderConfig.intro 必须原样透传到 viewer-settings（引擎侧 m14 读它）"""
    await _create_model_with_render_config(
        db_session, "m-intro-1", {"intro": {"enabled": True, "delay": 0.5, "firstRadius": 0.4}}
    )
    resp = await client.get("/api/v1/models/m-intro-1/viewer-settings")
    assert resp.status_code == 200
    assert resp.json()["intro"] == {"enabled": True, "delay": 0.5, "firstRadius": 0.4}


@pytest.mark.asyncio
async def test_viewer_settings_intro_disabled_passthrough(client, db_session):
    """enabled:false 也必须透传——引擎靠它决定「不播」，被吞掉会变成静默播放"""
    await _create_model_with_render_config(db_session, "m-intro-2", {"intro": {"enabled": False}})
    resp = await client.get("/api/v1/models/m-intro-2/viewer-settings")
    assert resp.json()["intro"] == {"enabled": False}


@pytest.mark.asyncio
async def test_viewer_settings_no_intro_key_when_absent(client, db_session):
    """没配 intro 的模型不能凭空多出 intro 键"""
    await _create_model_with_render_config(db_session, "m-intro-3", {"aerial": {"enabled": True}})
    resp = await client.get("/api/v1/models/m-intro-3/viewer-settings")
    # ★ 必须先断言 200：500 的响应体同样「不含 intro」，缺了这一条会让本用例在接口报错时空过
    assert resp.status_code == 200
    assert "intro" not in resp.json()
