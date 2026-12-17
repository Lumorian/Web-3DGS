import json
import sys
from pathlib import Path


def _cities(root):
    data = json.loads((root / "app/data/weather_cities.json").read_text(encoding="utf-8"))
    return data if isinstance(data, list) else data["items"]


def test_cities_count(root):
    assert len(_cities(root)) >= 340


def test_cities_unique_and_shape(root):
    cities = _cities(root)
    ids = [c["id"] for c in cities]
    assert len(ids) == len(set(ids))
    for c in cities:
        assert {"id", "name", "py", "lat", "lon"} <= set(c.keys())


from fastapi.testclient import TestClient


def test_cities_route():
    import app.main as main_mod
    client = TestClient(main_mod.app)
    r = client.get("/api/v1/weather/cities", params={"q": "苏州"})
    assert r.status_code == 200
    assert [c["name"] for c in r.json()["items"]] == ["苏州"]
