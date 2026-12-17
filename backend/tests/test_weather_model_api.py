"""
天气接入 Task 3：model weather_region 测试
- _parse_weather_region 纯函数（None/空/非法 JSON → None）
- ModelUpdate / ModelResponse 的 weather_region 字段行为
- PUT /api/v1/models/{id} 接收 weather_region dict 并 JSON 文本落库
- GET /api/v1/models/{id}/weather 路由（404 NOT_FOUND / 404 NO_REGION / 502 WEATHER_UNAVAILABLE / 200）
"""
import json
from datetime import datetime
from types import SimpleNamespace

from sqlalchemy import select

from app.models.model import Model3D
from app.schemas.model import ModelUpdate, ModelResponse
from app.api.v1.models import _parse_weather_region
from app.services.weather_service import WeatherUnavailable


# ---------- _parse_weather_region ----------

def test_parse_region_json():
    region = _parse_weather_region('{"city":"苏州","lat":31.3,"lon":120.62}')
    assert region is not None
    assert region["city"] == "苏州"
    assert region["lat"] == 31.3


def test_parse_region_none():
    assert _parse_weather_region(None) is None


def test_parse_region_empty():
    assert _parse_weather_region("") is None
    assert _parse_weather_region("   ") is None


def test_parse_region_not_json():
    assert _parse_weather_region("not-json") is None


def test_parse_region_json_not_object():
    # JSON 解析成功但不是对象（数组/标量）→ None，避免下游 region["lat"] 崩溃
    assert _parse_weather_region('[1,2,3]') is None
    assert _parse_weather_region('3.14') is None


def test_parse_region_dict_passthrough():
    region = {"city": "苏州", "lat": 31.3, "lon": 120.62}
    assert _parse_weather_region(region) is region


def test_parse_region_invalid_lat_string():
    # M-2：lat 非数值 → None（否则 get_weather_for_region 的 float() 在 try 外抛 ValueError → 500）
    assert _parse_weather_region('{"city":"x","lat":"abc","lon":1}') is None


# ---------- Schema 行为 ----------

def test_update_schema_accepts_weather_region():
    u = ModelUpdate(weather_region={"city": "苏州", "lat": 31.3, "lon": 120.62})
    assert u.weather_region == {"city": "苏州", "lat": 31.3, "lon": 120.62}
    # 未传入时 exclude_unset 不包含该字段（避免误覆盖已有值）
    assert "weather_region" not in ModelUpdate().model_dump(exclude_unset=True)


def _mk_model(**kw) -> Model3D:
    now = datetime.utcnow()
    base = dict(
        id="m-weather-test", name="测试", category="other", status="approved",
        model_url="/m.glb", format="glb", file_size=1, created_by="u1",
        created_at=now, updated_at=now,
        show_on_homepage=False, homepage_added=False, show_in_gallery=False,
        sort_order=0, likes_count=0, views_count=0,
    )
    base.update(kw)
    return Model3D(**base)


def test_model_response_parses_region_json():
    m = _mk_model(weather_region='{"city":"苏州","lat":31.3,"lon":120.62}',
                  model_url="/a.glb")
    resp = ModelResponse.model_validate(m)
    assert resp.weather_region == {"city": "苏州", "lat": 31.3, "lon": 120.62}


def test_model_response_bad_region_becomes_none():
    m = _mk_model(weather_region="not-json", model_url="/a.glb")
    resp = ModelResponse.model_validate(m)
    assert resp.weather_region is None


# ---------- PUT 更新入参接收 ----------

async def test_update_model_weather_region_persists(client, db_session):
    """PUT 接收 weather_region dict → JSON 文本落库，响应带解析后的 dict。"""
    from app.main import app
    from app.dependencies import get_current_user

    db_session.add(_mk_model(id="m-put", name="待更新"))
    await db_session.commit()

    async def fake_user():
        return SimpleNamespace(id="u1", role="admin", username="t", tenant_id=None)

    app.dependency_overrides[get_current_user] = fake_user
    try:
        r = await client.put(
            "/api/v1/models/m-put",
            json={"weather_region": {"city": "苏州", "lat": 31.2989, "lon": 120.5853}},
        )
    finally:
        app.dependency_overrides.pop(get_current_user, None)

    assert r.status_code == 200
    assert r.json()["weather_region"] == {"city": "苏州", "lat": 31.2989, "lon": 120.5853}

    m = (await db_session.execute(select(Model3D).where(Model3D.id == "m-put"))).scalar_one()
    assert m.weather_region is not None
    assert json.loads(m.weather_region)["city"] == "苏州"


async def test_update_model_clear_weather_region(client, db_session):
    """PUT 显式传 weather_region: null 清空既有地区。"""
    from app.main import app
    from app.dependencies import get_current_user

    db_session.add(_mk_model(id="m-clear", name="清空", weather_region='{"city":"苏州","lat":31.3,"lon":120.62}'))
    await db_session.commit()

    async def fake_user():
        return SimpleNamespace(id="u1", role="admin", username="t", tenant_id=None)

    app.dependency_overrides[get_current_user] = fake_user
    try:
        r = await client.put("/api/v1/models/m-clear", json={"weather_region": None})
    finally:
        app.dependency_overrides.pop(get_current_user, None)

    assert r.status_code == 200
    assert r.json()["weather_region"] is None
    m = (await db_session.execute(select(Model3D).where(Model3D.id == "m-clear"))).scalar_one()
    assert m.weather_region is None


# ---------- GET /{model_id}/weather 路由 ----------

async def test_weather_route_not_found(client):
    r = await client.get("/api/v1/models/no-such-id/weather")
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "NOT_FOUND"


async def test_weather_route_no_region(client, db_session):
    db_session.add(_mk_model(id="m-noregion", name="无地区", weather_region=None))
    await db_session.commit()
    r = await client.get("/api/v1/models/m-noregion/weather")
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "NO_REGION"


async def test_weather_route_unavailable(client, db_session, monkeypatch):
    db_session.add(_mk_model(id="m-up", name="上游不可用",
                             weather_region='{"city":"苏州","lat":31.3,"lon":120.62}'))
    await db_session.commit()

    async def boom(region, city):
        raise WeatherUnavailable("upstream down")

    monkeypatch.setattr("app.api.v1.models.get_weather_for_region", boom)
    r = await client.get("/api/v1/models/m-up/weather")
    assert r.status_code == 502
    assert r.json()["detail"]["code"] == "WEATHER_UNAVAILABLE"


async def test_weather_route_success_shape(client, db_session, monkeypatch):
    db_session.add(_mk_model(id="m-ok", name="正常",
                             weather_region='{"city":"苏州","lat":31.3,"lon":120.62}'))
    await db_session.commit()

    async def fake(region, city):
        return {
            "city": city,
            "current": {"temperature": 34.2, "weather_code": 0},
            "daily": [{"date": "2026-08-30", "weather_code": 0, "t_max": 36.0, "t_min": 27.0}],
            "air": {"aqi": 52, "pm25": 12},
        }

    monkeypatch.setattr("app.api.v1.models.get_weather_for_region", fake)
    r = await client.get("/api/v1/models/m-ok/weather")
    assert r.status_code == 200
    body = r.json()
    assert body["city"] == "苏州"
    assert "temperature" in body["current"]
    assert len(body["daily"]) >= 1
    assert "aqi" in body["air"]
