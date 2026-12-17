"""Open-Meteo 天气代理服务（免 key）。任何上游失败 raise WeatherUnavailable，不静默造假。"""
import time
import httpx

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
TTL = 600.0  # 10 分钟缓存（与前端拉取周期一致）

_cache: dict = {}


class WeatherUnavailable(Exception):
    pass


async def _fetch_json(client: httpx.AsyncClient, url: str, params: dict) -> dict:
    r = await client.get(url, params=params, timeout=10)
    r.raise_for_status()
    return r.json()


def _at(arr, i):
    """安全取值：arr 为 None 或越界时返回 None，避免上游数组不等长时裸抛 IndexError。"""
    return arr[i] if arr is not None and i < len(arr) else None


def map_weather_payload(forecast: dict, air: dict) -> dict:
    current = forecast.get("current") or {}
    daily = forecast.get("daily") or {}
    times = daily.get("time") or []
    air_current = air.get("current") or {}
    return {
        "current": {
            "temperature": current.get("temperature_2m"),
            "humidity": current.get("relative_humidity_2m"),
            "apparent": current.get("apparent_temperature"),
            "pressure": current.get("pressure_msl"),
            "wind_speed": current.get("wind_speed_10m"),
            "uv_index": current.get("uv_index"),
            "weather_code": current.get("weather_code"),
            "is_day": current.get("is_day"),
        },
        "daily": [
            {"date": times[i], "weather_code": _at(daily.get("weather_code"), i),
             "t_max": _at(daily.get("temperature_2m_max"), i),
             "t_min": _at(daily.get("temperature_2m_min"), i)}
            for i in range(len(times))
        ][:5],
        "air": {"aqi": air_current.get("european_aqi"), "pm25": air_current.get("pm2_5")},
    }


async def get_weather_for_region(region: dict, city: str) -> dict:
    lat = float(region["lat"]); lon = float(region["lon"])
    key = (lat, lon)
    now = time.time()
    hit = _cache.get(key)
    if hit and hit[0] > now:
        return dict(hit[1], city=city)
    try:
        async with httpx.AsyncClient() as client:
            forecast = await _fetch_json(client, FORECAST_URL, {
                "latitude": lat, "longitude": lon,
                "current": "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,pressure_msl,wind_speed_10m,uv_index",
                "daily": "weather_code,temperature_2m_max,temperature_2m_min",
                "timezone": "auto", "forecast_days": 5,
            })
            air = await _fetch_json(client, AIR_URL, {
                "latitude": lat, "longitude": lon,
                "current": "european_aqi,pm2_5,pm10", "timezone": "auto",
            })
    except Exception as e:  # 网络/超时/解析 → 统一不可用
        raise WeatherUnavailable(str(e)) from e
    data = dict(map_weather_payload(forecast, air), city=city)
    _cache[key] = (now + TTL, data)
    return data
