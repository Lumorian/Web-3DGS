import asyncio
import pytest
from app.services import weather_service as ws

FORECAST = {
    "current": {"temperature_2m": 24.1, "relative_humidity_2m": 62, "apparent_temperature": 25.0,
                "pressure_msl": 1013, "wind_speed_10m": 2.8, "uv_index": 3, "weather_code": 3, "is_day": 1},
    "daily": {"time": ["2026-08-30", "2026-08-31", "2026-09-01"],
              "weather_code": [3, 1, 2],
              "temperature_2m_max": [26.0, 27.0, 25.0],
              "temperature_2m_min": [21.0, 22.0, 20.0]},
}
AIR = {"current": {"european_aqi": 35, "pm2_5": 12.0, "pm10": 22.0}}

def test_map_weather_payload_shape():
    data = ws.map_weather_payload(FORECAST, AIR)
    assert data["current"]["temperature"] == 24.1
    assert data["current"]["humidity"] == 62
    assert data["current"]["uv_index"] == 3
    assert data["daily"][0]["t_max"] == 26.0
    assert len(data["daily"]) == 3
    assert data["air"]["aqi"] == 35

def test_map_weather_payload_missing_keys():
    data = ws.map_weather_payload({}, {})
    assert data["current"]["temperature"] is None
    assert data["daily"] == []
    assert data["air"]["aqi"] is None

def test_get_weather_for_region_caches(monkeypatch):
    calls = {"n": 0}

    async def fake_fetch_json(client, url, params):
        calls["n"] += 1
        return FORECAST if "open-meteo.com/v1/forecast" in url else AIR

    monkeypatch.setattr(ws, "_fetch_json", fake_fetch_json)  # 插桩（实现按此签名暴露 _fetch_json）
    ws._cache.clear()
    r1 = asyncio.run(ws.get_weather_for_region({"lat": 31.3, "lon": 120.62}, "苏州"))
    r2 = asyncio.run(ws.get_weather_for_region({"lat": 31.3, "lon": 120.62}, "苏州"))
    assert calls["n"] == 2  # 两次 = 一次 forecast 一次 air，第二次命中缓存不再发请求
    assert r1["city"] == "苏州"

def test_get_weather_for_region_failure(monkeypatch):
    async def boom(client, url, params):
        raise Exception("network down")
    monkeypatch.setattr(ws, "_fetch_json", boom)
    ws._cache.clear()
    with pytest.raises(ws.WeatherUnavailable):
        asyncio.run(ws.get_weather_for_region({"lat": 0, "lon": 0}, "x"))
