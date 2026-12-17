"""天气代理 API：地区清单（Open-Meteo 免 key）。"""
import json
from pathlib import Path
from fastapi import APIRouter, Query

router = APIRouter(prefix="/api/v1/weather", tags=["weather"])
# __file__ = app/api/v1/weather.py -> 上溯三层到 app/，再拼 data/weather_cities.json
_CITIES_PATH = Path(__file__).resolve().parent.parent.parent / "data/weather_cities.json"
_cities = None


def _load_cities():
    global _cities
    if _cities is None:
        raw = json.loads(_CITIES_PATH.read_text(encoding="utf-8"))
        _cities = raw if isinstance(raw, list) else raw["items"]
    return _cities


@router.get("/cities")
async def list_cities(q: str = Query("", max_length=50)):
    ql = q.strip().lower()
    items = _load_cities()
    if ql:
        items = [c for c in items if ql in c["name"].lower() or ql in c["py"].lower()]
    return {"total": len(items), "items": items[:50]}
