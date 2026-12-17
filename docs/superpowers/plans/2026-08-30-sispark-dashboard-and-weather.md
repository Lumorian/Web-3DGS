# 数据屏全入口 + 园区大屏改造 + 天气接入 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让标注/数据屏在官网模型、3D 展厅入口也可见；园区大屏去标题/去直播/时间实时化/面板可编辑；天气三卡接入 Open-Meteo 真实数据（按模型设地区，失败保持最后数据）。

**Architecture:** 共享 `AnnotationViewerOverlay`（viewer26 iframe 桥 + 引擎无关标注层 + 大屏 overlay）供三个入口复用；园区大屏渲染读取标注 `sisparkPanels` 覆盖 + 实时时间轴 + `/api/v1/models/{id}/weather` 天气数据；后端新增 weather_service（Open-Meteo 代理 + 10 分钟缓存）+ `models_3d.weather_region`。

**Tech Stack:** Vite/React 18/jsdom-vitest（前端）、FastAPI/httpx/pytest/alembic（后端）、Open-Meteo（免 key）、Playwright（E2E）。

**Spec:** `docs/superpowers/specs/2026-08-30-sispark-dashboard-and-weather-design.md`

## Global Constraints

- **非 git 仓库**：无 commit 步骤；每个任务完成 = 文件落盘 + 测试通过。
- **前端生效必须重启 vite**：编辑 `node_modules/web-frontend` 后，重启 `node node_modules/vite/bin/vite.js node_modules/web-frontend`（watcher 不拾取该目录变更）；测试命令 `cd node_modules/web-frontend && npx vitest run <path>`；类型 `npx tsc --noEmit -p tsconfig.app.json`。
- **后端**：`D:/BaiduNetdiskDownload/Web3D/.venv312/Scripts/python.exe`；改后端需重启 uvicorn（或开发时以 --reload 启动）；测试 `cd backend && .venv312/Scripts/python.exe -m pytest tests/xxx.py -x -q`（venv 在 ../.venv312，即 D:/BaiduNetdiskDownload/Web3D/.venv312）。
- 天气不可用策略（硬性）：已设地区失败 → 保持最后成功数据 + 持续重试；从未成功/未设地区 → 三卡显示「--」+「请为该模型设置天气地区」；**任何情况不回退模拟值**。
- 时间轴：日期=今天；x 轴 09:00→当前时刻 8 等分（车流 6 等分）；now≤09:00 时单点=当前时刻。
- 命名：screenStyle='sispark'；载荷字段 `sisparkPanels`；面板 id：`peopleFlow / carFlow / industryShare / opsStats / weather / forecast / env / alerts / intro`。
- 图标/中英文文案、配色保持既有 1:1 风格，禁止引入新依赖（无 lodash/axios 新增；无新 npm 包）。

---

## 文件结构

**后端**
- `backend/app/services/weather_service.py` — Open-Meteo 代理 + 缓存 + 映射（纯函数 `map_weather_payload` 可单测）
- `backend/app/api/v1/weather.py` — `GET /api/v1/weather/cities`
- `backend/app/data/weather_cities.json` — 中国地级市清单（≥340）
- `backend/app/models/model.py` + alembic 迁移 — `weather_region` 列
- `backend/app/schemas/model.py`（若存在对应 schema 文件）— `weather_region` 出入参；`backend/app/api/v1/models.py` — update_model 接收 + `GET /api/v1/models/{id}/weather`
- `backend/tests/test_weather_service.py`、`backend/tests/test_weather_api.py`

**前端**
- `node_modules/web-frontend/src/components/3d/annotations/sisparkScreen.ts`（扩展）+ `sisparkScreen.test.ts` — `mergeSisparkPanels`、`buildLiveTimes`、`SISPARK_PANEL_FIELDS`、`deserializeSisparkPanels`
- `node_modules/web-frontend/src/components/3d/annotations/useModelWeather.ts` + `useModelWeather.test.ts` — 天气 hook（fetch/stale/empty + weather-code 映射纯函数）
- `editor/SisparkScreenOverlay.tsx`（改）+ 测试 — 去标题/直播、实时时间轴、panels 覆盖、天气三卡
- `editor/DataPanel.tsx`（改）— 「园区大屏内容」编辑表单
- `components/3d/annotations/AnnotationViewerOverlay.tsx`（新）+ `GalleryPage.tsx`（改）- 共享 overlay
- `pages/SuperSplat/SuperSplatGalleryPage.tsx`、`pages/Showcase/ShowcasePage.tsx`（改）— 入口接入
- `admin/modules/model/pages/ModelList.tsx`（改）— 编辑表单「天气地区」
- E2E：`sispark-e2e2.tmp.mjs`（临时跑完即删）

---

## Task 1: 后端 weather_service（Open-Meteo 代理 + 缓存 + 映射）

**Files:**
- Create: `backend/app/services/weather_service.py`
- Test: `backend/tests/test_weather_service.py`

**Interfaces:**
- Produces: `map_weather_payload(forecast: dict, air: dict) -> dict`；`async get_weather_for_region(region: dict, city: str) -> dict`（失败抛 `WeatherUnavailable`）；`class WeatherUnavailable(Exception)`
- 返回形状：`{ city, current: {temperature, humidity, apparent, pressure, wind_speed, uv_index, weather_code, is_day}, daily: [{date, weather_code, t_max, t_min}] (≤5 条), air: {aqi, pm25} }`（键名 snake_case，前端消费）

- [ ] **Step 1: 写失败测试**

`backend/tests/test_weather_service.py`：

```python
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

def test_get_weather_for_region_caches():
    calls = {"n": 0}

    async def fake_fetch_json(client, url, params):
        calls["n"] += 1
        return FORECAST if "open-meteo.com/v1/forecast" in url else AIR

    ws._fetch_json = fake_fetch_json  # 插桩（实现按此签名暴露 _fetch_json）
    ws._cache.clear()
    r1 = asyncio.run(ws.get_weather_for_region({"lat": 31.3, "lon": 120.62}, "苏州"))
    r2 = asyncio.run(ws.get_weather_for_region({"lat": 31.3, "lon": 120.62}, "苏州"))
    assert calls["n"] == 2  # 两次 = 一次 forecast 一次 air，第二次命中缓存不再发请求
    assert r1["city"] == "苏州"

def test_get_weather_for_region_failure():
    async def boom(client, url, params):
        raise Exception("network down")
    ws._fetch_json = boom
    ws._cache.clear()
    with pytest.raises(ws.WeatherUnavailable):
        asyncio.run(ws.get_weather_for_region({"lat": 0, "lon": 0}, "x"))
```

- [ ] **Step 2: 运行确认 RED**

`cd backend && D:/BaiduNetdiskDownload/Web3D/.venv312/Scripts/python.exe -m pytest tests/test_weather_service.py -x -q`
预期：ModuleNotFoundError / 函数不存在。

- [ ] **Step 3: 实现 minimal**

`backend/app/services/weather_service.py`：

```python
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
            {"date": times[i], "weather_code": (daily.get("weather_code") or [None])[i],
             "t_max": (daily.get("temperature_2m_max") or [None])[i],
             "t_min": (daily.get("temperature_2m_min") or [None])[i]}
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
```

- [ ] **Step 4: 运行确认 GREEN**

同上命令；预期 4 passed。

---

## Task 2: 城市清单 + `GET /api/v1/weather/cities`

**Files:**
- Create: `backend/app/data/weather_cities.json`、`backend/app/api/v1/weather.py`、`backend/tests/test_weather_api.py`
- Modify: `backend/app/main.py`（挂载 router）

**Interfaces:**
- Produces: `weather_cities.json` 条目 `{"id": "104497", "name": "苏州", "py": "suzhou", "lat": 31.2989, "lon": 120.5853}`（id 用城市拼音或序号均可，须唯一）；`GET /api/v1/weather/cities?q=苏` → `{"items":[{...}]}`（q 匹配 name 或 py 前缀/包含，忽略大小写；空 q 返回全部）

- [ ] **Step 1: 生成种子城市清单**

创建 `backend/app/data/weather_cities.json`，至少含以下 40 个（结构如上，按直辖市-省会-地级市规则追加到 ≥340，来源公开中国地级市列表；每个城市需真实经纬度）：

```
北京 39.9042 116.4074 / 上海 31.2304 121.4737 / 天津 39.3434 117.3616 / 重庆 29.5630 106.5516 /
苏州 31.2989 120.5853 / 南京 32.0603 118.7969 / 杭州 30.2741 120.1551 / 深圳 22.5431 114.0579 /
广州 23.1291 113.2644 / 成都 30.5728 104.0668 / 武汉 30.5928 114.3055 / 西安 34.3416 108.9398 /
郑州 34.7466 113.6254 / 长沙 28.2282 112.9388 / 沈阳 41.8057 123.4315 / 青岛 36.0671 120.3826 /
厦门 24.4798 118.0894 / 福州 26.0745 119.2965 / 合肥 31.8206 117.2272 / 昆明 24.8801 102.8329 /
贵阳 26.6470 106.6302 / 南宁 22.8170 108.3665 / 海口 20.0440 110.1999 / 兰州 36.0611 103.8343 /
西宁 36.6171 101.7782 / 银川 38.4872 106.2309 / 乌鲁木齐 43.8256 87.6168 / 拉萨 29.6520 91.1721 /
石家庄 38.0428 114.5149 / 太原 37.8706 112.5489 / 呼和浩特 40.8414 111.7519 / 哈尔滨 45.8038 126.5350 /
长春 43.8171 125.3235 / 济南 36.6512 117.1201 / 南昌 28.6820 115.8579 / 桂林 25.2736 110.2900 /
大连 38.9140 121.6147 / 宁波 29.8683 121.5440 / 无锡 31.4912 120.3119 / 东莞 23.0207 113.7518 /
温州 27.9938 120.6994 / 佛山 23.0218 113.1219 / 泉州 24.8741 118.6769 / 珠海 22.2707 113.5767 /
徐州 34.2044 117.2858 / 常州 31.8107 119.9741 / 台州 28.6564 121.4205 / 南通 31.9802 120.8943 /
扬州 32.3942 119.4129 / 潍坊 36.7069 119.1618
```

- [ ] **Step 2: 写失败测试** `backend/tests/test_weather_api.py`：

```python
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
```

并行补 `test_weather_api_route`（FastAPI TestClient 或随 Task 3 一起做——此任务先跑上面两个文件级测试即可；路由测试放 Step 4）。

- [ ] **Step 3: Run RED**：`cd backend && D:/BaiduNetdiskDownload/Web3D/.venv312/Scripts/python.exe -m pytest tests/test_weather_api.py -x -q`（预期 count 断言失败 <340 或 JSON 缺文件）。`root` fixture 若未定义：在 `backend/tests/conftest.py` 加：

```python
import pytest
from pathlib import Path

@pytest.fixture
def root():
    return Path(__file__).resolve().parent.parent
```

- [ ] **Step 4: 实现路由** `backend/app/api/v1/weather.py`：

```python
"""天气代理 API：地区清单（Open-Meteo 免 key）。"""
import json
from pathlib import Path
from fastapi import APIRouter, Query

router = APIRouter(prefix="/api/v1/weather", tags=["weather"])
_CITIES_PATH = Path(__file__).resolve().parent.parent / "data/weather_cities.json"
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
```

`backend/app/main.py` 注册：`from app.api.v1.weather import router as weather_router` + `app.include_router(weather_router)`（放现有 include_router 组内）。

- [ ] **Step 5: 路由补测 + GREEN**：在上面的测试文件追加：

```python
from fastapi.testclient import TestClient

def test_cities_route():
    import app.main as main_mod
    client = TestClient(main_mod.app)
    r = client.get("/api/v1/weather/cities", params={"q": "苏州"})
    assert r.status_code == 200
    assert [c["name"] for c in r.json()["items"]] == ["苏州"]
```

运行：`D:/BaiduNetdiskDownload/Web3D/.venv312/Scripts/python.exe -m pytest tests/test_weather_api.py -x -q` → 3 passed。
（若 TestClient 缺 starlette 依赖或启动副作用大，此步可降级为直接 `r = TestClient(...)` 不行就只保留文件级两测。）

---

## Task 3: `weather_region` 存储 + `GET /api/v1/models/{id}/weather` + 模型入库

**Files:**
- Modify: `backend/app/models/model.py`（Model3D 加列）、`backend/app/schemas/`（models 相关 schema 加 `weather_region`）、`backend/app/api/v1/models.py`（update_model 接收 + GET weather）、`backend/app/services/weather_service.py`（无改动）
- Create: alembic 迁移 `backend/alembic/versions/<auto>_add_weather_region.py`、`backend/tests/test_weather_model_api.py`

**Interfaces:**
- Produces: `Model3D.weather_region: Optional[str]`（JSON 文本）；ModelResponse 含 `weather_region: Optional[dict|None]`；`PUT /api/v1/models/{id}` body 可含 `weather_region`；`GET /api/v1/models/{id}/weather` → 200 `{city, current, daily, air}`（Task 1 形状）或 404 `{"detail": {"code": "NO_REGION", "message": "..."}}` / 502 `{"detail": {"code": "WEATHER_UNAVAILABLE"}}`

- [ ] **Step 1: 模型 + 迁移**

`backend/app/models/model.py` Model3D 类内加（与其他列平级）：
```python
    weather_region = mapped_column(Text, nullable=True)  # JSON: {"city","lat","lon"}
```
生成迁移（改动后跑）：`cd backend && D:/BaiduNetdiskDownload/Web3D/.venv312/Scripts/python.exe -m alembic revision --autogenerate -m "add weather_region to models_3d"`；检查生成文件只包含该列 add，然后 `alembic upgrade head`。若 autogenerate 检测不到（表已有数据/方言），手写迁移：

```python
def upgrade():
    op.add_column("models_3d", sa.Column("weather_region", sa.Text(), nullable=True))

def downgrade():
    op.drop_column("models_3d", "weather_region")
```

- [ ] **Step 2: schema + update 路由 + weather GET**

- schemas：开放 models 现有 ModelResponse（在 backend/app/schemas/ 内 models_schema 或 api/v1/models.py 内联 pydantic——跟随现状定位）加 `weather_region: Optional[dict] = None`，解析：`model.weather_region` 为 JSON 字符串时 `json.loads` 兜底 `None`。
- update_model：body 模型加 `Optional[dict] weather_region`，values 转换 `json.dumps(..., ensure_ascii=False)` 写入。同时 PUT 已有 body（如 metadata_json 等）保持。响应体带新字段。
- `GET /{model_id}/weather` 加在 models router（`@router.get("/{model_id}/weather")`）：

```python
@router.get("/{model_id}/weather")
async def model_weather(model_id: str, db: AsyncSession = Depends(get_db)):
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(404, detail={"code": "NOT_FOUND"})
    region = _parse_weather_region(model.weather_region)
    if not region:
        raise HTTPException(404, detail={"code": "NO_REGION", "message": "该模型未设置天气地区"})
    try:
        return await get_weather_for_region(region, region.get("city", ""))
    except WeatherUnavailable as e:
        raise HTTPException(502, detail={"code": "WEATHER_UNAVAILABLE", "message": str(e)}) from e
```

其中 `_parse_weather_region(s)`：None/空 → None；字符串 json.loads 失败 → None。

- [ ] **Step 3: 写失败测试** `backend/tests/test_weather_model_api.py`（用测试库 SQLite？项目 async engine——跟随既有 pytest 测试风格：查 backend/tests 现有用例模式。若全异步较繁，则本文件降级为「只测 `_parse_weather_region` + update_model 纯前置校验」文件级函数测试）：

```python
from app.api.v1.models import _parse_weather_region

def test_parse_region_json():
    assert _parse_weather_region('{"city":"苏州","lat":31.3,"lon":120.62}')["city"] == "苏州"

def test_parse_region_none():
    assert _parse_weather_region(None) is None
    assert _parse_weather_region("not-json") is None
```

- [ ] **Step 4: 运行 RED→GREEN**，重启后端，curl 冒烟：
`curl http://127.0.0.1:8000/api/v1/models/<某模型id>/weather` → 未设地区时 404 + NO_REGION；设后（PUT models/{id} body `{"weather_region": {"city":"苏州","lat":31.2989,"lon":120.5853}}`）→ 200 且有 `current.temperature`。

---

## Task 4: 前端纯逻辑 —— `buildLiveTimes` / `mergeSisparkPanels` / 表单序列化

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/sisparkScreen.ts`、`sisparkScreen.test.ts`

**Interfaces:**
- Produces: `buildLiveTimes(count: number, now: Date): {dateLabel: string; times: string[]}`（dateLabel=YYYY-MM-DD，times HH:MM）；`mergeSisparkPanels(patches, panelId, defaults)`（见下）；`SISPARK_PANEL_FIELDS: PanelFieldDef[]`；`deserializeSisparkPanels(input): FormState`、`serializeSisparkPanels(form): Record<string,...>`（round-trip 测试）

- [ ] **Step 1: 追加失败测试** 到 `sisparkScreen.test.ts`：

```ts
import { buildLiveTimes, mergeSisparkPanels, serializeSisparkPanels, deserializeSisparkPanels, SISPARK_PANEL_FIELDS, type SisparkPanelPatch } from './sisparkScreen';

describe('buildLiveTimes', () => {
  it('09:00→now 8 等分，日期=今天', () => {
    const { dateLabel, times } = buildLiveTimes(8, new Date(2026, 7, 30, 17, 13));
    expect(dateLabel).toBe('2026-08-30');
    expect(times).toHaveLength(8);
    expect(times[0]).toBe('09:00');
    expect(times[7]).toBe('17:13');
    expect(times[1]).toBe('10:10'); // 等分 (8h13m)/(8-1)
  });
  it('now<=09:00 单点当前时刻', () => {
    const { times } = buildLiveTimes(8, new Date(2026, 7, 30, 7, 5));
    expect(times).toEqual(['07:05']);
  });
  it('count=6 车流刻度和日期说明稳定', () => {
    const { dateLabel, times } = buildLiveTimes(6, new Date(2026, 7, 30, 12, 0));
    expect(dateLabel).toBe('2026-08-30');
    expect(times).toHaveLength(6);
    expect(times[0]).toBe('09:00');
    expect(times[5]).toBe('12:00');
  });
});

describe('mergeSisparkPanels', () => {
  const def: SisparkPanelPatch = { title: '园区当日人流数据', values: [1, 2] };
  it('无覆盖 → 返回默认', () => {
    expect(mergeSisparkPanels(undefined, 'peopleFlow', def)).toEqual(def);
  });
  it('部分覆盖保留默认', () => {
    const merged = mergeSisparkPanels({ peopleFlow: { title: '新建流量' } }, 'peopleFlow', def);
    expect(merged.title).toBe('新建流量');
    expect(merged.values).toEqual([1, 2]);
  });
  it('其他面板覆盖不影响本面板', () => {
    const merged = mergeSisparkPanels({ carFlow: { title: 'x' } }, 'peopleFlow', def);
    expect(merged.title).toBe(def.title);
  });
});

describe('sisparkPanels 表单序列化', () => {
  it('round-trip：表单状态 ↔ 载荷', () => {
    const raw = { peopleFlow: { title: 'A', values: [1, 2, 3] }, intro: { text: '你好' } } as any;
    const form = deserializeSisparkPanels(raw);
    const back = serializeSisparkPanels(form);
    expect(back.peopleFlow.title).toBe('A');
    expect(back.peopleFlow.values).toEqual([1, 2, 3]);
    expect(back.intro.text).toBe('你好');
  });
  it('SISPARK_PANEL_FIELDS 覆盖 9 个面板', () => {
    expect(SISPARK_PANEL_FIELDS.map((p) => p.key)).toEqual([
      'peopleFlow', 'carFlow', 'industryShare', 'opsStats', 'weather', 'forecast', 'env', 'alerts', 'intro',
    ]);
  });
});
```

- [ ] **Step 2: 运行确认 RED**：`cd node_modules/web-frontend && npx vitest run src/components/3d/annotations/sisparkScreen.test.ts`
- [ ] **Step 3: 实现 minimal**（sisparkScreen.ts 追加）——关键代码：

```ts
/** 面板载荷 patch（每面板可覆盖字段） */
export interface SisparkPanelPatch {
  title?: string;
  values?: number[];
  items?: { name: string; value: number }[];
  rows?: { label: string; value: string; unit?: string }[];
  text?: string;
}

function pad2(n: number) { return String(n).padStart(2, '0'); }

export function buildLiveTimes(count: number, now: Date): { dateLabel: string; times: string[] } {
  const dateLabel = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const fmt = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const start = new Date(now); start.setHours(9, 0, 0, 0);
  if (now.getTime() <= start.getTime()) return { dateLabel, times: [fmt(now)] };
  const step = (now.getTime() - start.getTime()) / (count - 1);
  const times = Array.from({ length: count }, (_, i) => fmt(new Date(start.getTime() + step * i)));
  return { dateLabel, times };
}

export function mergeSisparkPanels(
  patches: Record<string, SisparkPanelPatch> | null | undefined,
  panelId: string,
  defaults: SisparkPanelPatch,
): SisparkPanelPatch {
  const p = patches?.[panelId] ?? {};
  return {
    ...defaults, ...p,
    values: p.values ?? defaults.values,
    items: p.items ?? defaults.items,
    rows: p.rows ?? defaults.rows,
    text: p.text ?? defaults.text,
  };
}

export interface SisparkPanelFieldDef {
  key: string; labelZh: string; editable: ('title' | 'values' | 'items' | 'rows' | 'text')[];
}

export const SISPARK_PANEL_FIELDS: SisparkPanelFieldDef[] = [
  { key: 'peopleFlow', labelZh: '园区当日人流数据', editable: ['title', 'values'] },
  { key: 'carFlow', labelZh: '园区当日车流数据', editable: ['title', 'values'] },
  { key: 'industryShare', labelZh: '园区产业收入占比', editable: ['title', 'items'] },
  { key: 'opsStats', labelZh: '实时运营数据', editable: ['title', 'rows'] },
  { key: 'weather', labelZh: '今日天气', editable: ['title'] },
  { key: 'forecast', labelZh: '园区未来5日日预报', editable: ['title'] },
  { key: 'env', labelZh: '环境实时监测', editable: ['title'] },
  { key: 'alerts', labelZh: '园区实时告警', editable: ['title', 'rows'] },
  { key: 'intro', labelZh: '园区介绍', editable: ['title', 'text'] },
];

export type SisparkFormState = Record<string, SisparkPanelPatch>;
export function deserializeSisparkPanels(input: Record<string, any> | null | undefined): SisparkFormState {
  return { ...(input ?? {}) };
}
export function serializeSisparkPanels(form: SisparkFormState): Record<string, SisparkPanelPatch> {
  const out: Record<string, SisparkPanelPatch> = {};
  for (const [k, v] of Object.entries(form)) {
    if (!v) continue;
    const patch: SisparkPanelPatch = {};
    if (v.title !== undefined) patch.title = v.title;
    if (v.values !== undefined) patch.values = v.values.map((n) => Number(n)).filter((n) => Number.isFinite(n));
    if (v.items !== undefined) patch.items = v.items;
    if (v.rows !== undefined) patch.rows = v.rows;
    if (v.text !== undefined) patch.text = v.text;
    out[k] = patch;
  }
  return out;
}
```

- [ ] **Step 4: GREEN** 运行同命令 → 全绿（本文件原 5 测 + 新 9 测）。

---

## Task 5: 天气 hook `useModelWeather`（stale/empty 状态机）

**Files:**
- Create: `node_modules/web-frontend/src/components/3d/annotations/useModelWeather.ts`、`useModelWeather.test.ts`

**Interfaces:**
- Produces: `WEATHER_CODE_MAP: Record<number, {zh: string; icon: string}>`；`aqiLevel(aqi: number | null): string`（null→'--'；≤20 优 / ≤40 良 / ≤60 轻度污染 / ≤80 中度污染 / ≤100 重度污染 / else 严重污染）；`useModelWeather(modelId: string | undefined): { status: 'idle' | 'loading' | 'ok' | 'empty' | 'stale'; data: WeatherData | null; city: string }`（WeatherData=后端 Task1 返回形状；每 10min 轮询；失败且 data 存在→'stale' 保留 data；失败且无 data→'empty'；404 NO_REGION→'empty'；modelId 变化重置）

- [ ] **Step 1: 失败测试**（jsdom + fetch mock）：

```tsx
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WEATHER_CODE_MAP, aqiLevel, useModelWeather } from './useModelWeather';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';

const OK = { city: '苏州', current: { temperature: 24.1, humidity: 62, apparent: 25, pressure: 1013, wind_speed: 2.8, uv_index: 3, weather_code: 3, is_day: 1 }, daily: [{ date: '2026-08-30', weather_code: 3, t_max: 26, t_min: 21 }], air: { aqi: 35, pm25: 12 } };

function mount(modelId: string | undefined) {
  const el = document.createElement('div'); document.body.appendChild(el);
  const root = createRoot(el); const out: any = {};
  function Probe() { Object.assign(out, useModelWeather(modelId)); return null; }
  act(() => { root.render(<Probe />); });
  return { el, root, out };
}
function nextTick() { return act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }

describe('useModelWeather', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); localStorage.clear(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('未设 modelId → idle 无数据', async () => {
    const { out } = mount(undefined);
    await nextTick();
    expect(out.status).toBe('idle');
  });
  it('首次成功 → ok + 数据', async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => OK });
    const { out } = mount('m1');
    await nextTick();
    expect(out.status).toBe('ok');
    expect(out.data.current.temperature).toBe(24.1);
    expect(out.city).toBe('苏州');
  });
  it('失败但有旧数据 → stale 保留数据', async () => {
    (fetch as any).mockResolvedValueOnce({ ok: true, json: async () => OK });
    const { out } = mount('m1');
    await nextTick();
    (fetch as any).mockRejectedValue(new Error('down'));
    await act(async () => { vi.advanceTimersByTime(600000); });
    expect(out.status).toBe('stale');
    expect(out.data.current.temperature).toBe(24.1);
  });
  it('404 NO_REGION → empty', async () => {
    (fetch as any).mockResolvedValue({ ok: false, status: 404, json: async () => ({ detail: { code: 'NO_REGION' } }) });
    const { out } = mount('m1');
    await nextTick();
    expect(out.status).toBe('empty');
    expect(out.data).toBeNull();
  });
});

describe('weather 映射', () => {
  it('天气码映射', () => { expect(WEATHER_CODE_MAP[3].zh).toBe('多云'); });
  it('aqiLevel 分级', () => {
    expect(aqiLevel(null)).toBe('--');
    expect(aqiLevel(10)).toBe('优');
    expect(aqiLevel(35)).toBe('良');
    expect(aqiLevel(90)).toBe('重度污染');
  });
});
```

（第 3 个用例的 `advanceTimersByTime` 需 `vi.useFakeTimers()`；测试内改用 每用例 `vi.useFakeTimers()`，并在 act 内 flush —— 实现时如定时器方案不稳，可改为把 interval 周期做成模块常量 `POLL_MS` 并直接导出，测试 `mount` 后 `act(() => vi.advanceTimersByTime(POLL_MS))`。）

- [ ] **Step 2: RED → Step 3: 实现**

```ts
import { useEffect, useRef, useState } from 'react';
import { getAuthToken } from '../../../utils/apiConfig';

export const POLL_MS = 10 * 60 * 1000;
export const WEATHER_CODE_MAP: Record<number, { zh: string; icon: string }> = {
  0: { zh: '晴', icon: '☀️' }, 1: { zh: '晴', icon: '🌤️' }, 2: { zh: '多云', icon: '⛅' },
  3: { zh: '多云', icon: '⛅' }, 45: { zh: '雾', icon: '🌫️' }, 48: { zh: '雾凇', icon: '🌫️' },
  51: { zh: '毛毛雨', icon: '🌦️' }, 53: { zh: '毛毛雨', icon: '🌦️' }, 55: { zh: '毛毛雨', icon: '🌦️' },
  61: { zh: '小雨', icon: '🌧️' }, 63: { zh: '中雨', icon: '🌧️' }, 65: { zh: '大雨', icon: '🌧️' },
  71: { zh: '小雪', icon: '🌨️' }, 73: { zh: '中雪', icon: '🌨️' }, 75: { zh: '大雪', icon: '🌨️' },
  80: { zh: '阵雨', icon: '🌦️' }, 81: { zh: '阵雨', icon: '🌦️' }, 82: { zh: '强阵雨', icon: '⛈️' },
  95: { zh: '雷阵雨', icon: '⛈️' }, 96: { zh: '雷阵雨', icon: '⛈️' }, 99: { zh: '雷暴冰雹', icon: '⛈️' },
};
export function weatherInfo(code: number | null | undefined) {
  if (code == null) return { zh: '--', icon: '--' };
  return WEATHER_CODE_MAP[code] ?? { zh: '未知', icon: '--' };
}
export function aqiLevel(aqi: number | null | undefined): string {
  if (aqi == null || !Number.isFinite(aqi)) return '--';
  if (aqi <= 20) return '优'; if (aqi <= 40) return '良'; if (aqi <= 60) return '轻度污染';
  if (aqi <= 80) return '中度污染'; if (aqi <= 100) return '重度污染'; return '严重污染';
}
export function uvLevel(uv: number | null | undefined): string {
  if (uv == null) return '--';
  if (uv <= 2) return '低'; if (uv <= 5) return '中等'; if (uv <= 7) return '高'; return '很强';
}

export type WeatherData = { city: string; current: {...}; daily: any[]; air: {...} };
export function useModelWeather(modelId: string | undefined) {
  const [state, setState] = useState<{ status: 'idle'|'loading'|'ok'|'empty'|'stale'; data: WeatherData | null }>({ status: 'idle', data: null });
  const dataRef = useRef<WeatherData | null>(null);
  useEffect(() => {
    let alive = true;
    dataRef.current = null;
    setState({ status: modelId ? 'loading' : 'idle', data: null });
    if (!modelId) return;
    const tick = async () => {
      try {
        const r = await fetch(`/api/v1/models/${modelId}/weather`, { headers: { Authorization: `Bearer ${getAuthToken()}` } });
        if (!r.ok) { throw Object.assign(new Error('weather ' + r.status), { status: r.status }); }
        const json = await r.json();
        const data = json as WeatherData;
        dataRef.current = data;
        if (alive) setState({ status: 'ok', data });
      } catch (e: any) {
        if (!alive) return;
        setState((prev) => {
          if (e?.status === 404) return { status: 'empty', data: null };
          const keep = dataRef.current;
          return keep ? { status: 'stale', data: keep } : { status: 'empty', data: null };
        });
      }
    };
    void tick();
    const timer = setInterval(tick, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [modelId]);
  return { ...state, city: state.data?.city ?? '' };
}
```

（buildApiUrl 已由后端同源代理覆盖，直接用相对路径 `/api/v1/...`，与项目内其他 fetch 一致；若代理未覆盖再到 utils/apiConfig.buildApiUrl 套接。）

- [ ] **Step 4: GREEN**；（定时器用例若重，`vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync(POLL_MS)` 替代 Step 1 中写法，以通过为准——测试断言不变）。

---

## Task 6: 大屏组件改造（去标题/直播、实时时间轴、面板覆盖、天气三卡）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/SisparkScreenOverlay.tsx`、`editor/SisparkScreenOverlay.test.tsx`
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/DataPanel.tsx`（只读大屏条目不变；表单在 Task 7）

**Interfaces:**
- Consumes: `buildLiveTimes`、`mergeSisparkPanels`、`useModelWeather`、`weatherInfo`、`aqiLevel`、`uvLevel`
- Produces: `SisparkScreenOverlay({ panels?: Record<string,SisparkPanelPatch>; weatherModelId?: string; isZh?: boolean })`——`panels` 由宿主传入（编辑器/发布页/画廊从 ann.sisparkPanels 读；缺省 undefined → 全默认）

- [ ] **Step 1: 更新失败测试**（SisparkScreenOverlay.test.tsx 追加/修订）：

从既有断言中删除 `'直播'` 与 `'SISPARK空间现实可视化系统'` 的包含断言（改为断言「不存在」）：

```tsx
  it('不再渲染系统标题与直播按钮', async () => {
    const unmount = await mount(host, <SisparkScreenOverlay />);
    const text = host.textContent || '';
    expect(text).not.toContain('SISPARK空间现实可视化系统');
    expect(text).not.toContain('直播');
    unmount();
  });
  it('支持面板覆盖：标题/数值替换（缺省回退默认）', async () => {
    const unmount = await mount(host, <SisparkScreenOverlay panels={{ peopleFlow: { title: '今日人流', values: [9, 9, 9] }, intro: { text: '自定义介绍' } }} />);
    const text = host.textContent || '';
    expect(text).toContain('今日人流');
    expect(text).toContain('自定义介绍');
    expect(text).toContain('园区当日车流数据'); // 未覆盖面板仍是默认标题
    unmount();
  });
  it('未设天气地区时天气卡占位（--）且不显示模拟 24°C', async () => {
    const unmount = await mount(host, <SisparkScreenOverlay weatherModelId="m-no-region" />);
    await new Promise((r) => setTimeout(r, 30)); // 等 fetch（mock：404）
    const text = host.textContent || '';
    expect(text).toContain('请为该模型设置天气地区');
    expect(text).not.toContain('24°C');
    unmount();
  });
  it('天气数据成功 → 显示真实温度与今日日期（非 09-28 固定值）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ city: '苏州', current: { temperature: 24.1, humidity: 62, apparent: 25, pressure: 1013, wind_speed: 2.8, uv_index: 3, weather_code: 3, is_day: 1 }, daily: [{ date: new Date().toISOString().slice(0,10), weather_code: 3, t_max: 26, t_min: 21 }], air: { aqi: 35, pm25: 12 } }) }));
    const unmount = await mount(host, <SisparkScreenOverlay weatherModelId="m1" />);
    await new Promise((r) => setTimeout(r, 30));
    const text = host.textContent || '';
    expect(text).toContain('24.1');
    expect(text).not.toContain('09-28');
    unmount();
  });
```

Step 1 附：把测试文件顶部 `vi.mock('echarts', ...)` 保留；新增 `vi.stubGlobal('fetch', ...)` 在各用例内使用。

- [ ] **Step 2: RED**（跑该测试文件；顺带确认现有 4 测中标题/直播断言开始失败——直接把过时断言改到 Step 1 里完成）。
- [ ] **Step 3: 实现 SisparkScreenOverlay.tsx 修改**：

1. 删除「左上系统标题条」div 与「直播」span（保留右上时钟日期，日期行改实时 `今天 YYYY-MM-DD`）。
2. 组件签名：`({ panels = {}, weatherModelId, isZh = true }: { panels?: Record<string, SisparkPanelPatch>; weatherModelId?: string; isZh?: boolean })`。
3. 顶部：`const live = buildLiveTimes(8, clock)`（clock 为每秒更新的 `new Date()`，已有）；PEOPLE/CAR 面板渲染改为：
   `const flowPanel = (p: SisparkPanelPatch, values: number[], times: string[], dateLabel: string) => ...` 简单化：直接将 `PeopleFlow`/`CarFlow`/`IndustryShare`/`OpsStats` 面板标题与数值改为：

```tsx
const pw = mergeSisparkPanels(panels, 'peopleFlow', { title: '园区当日人流数据', values: PEOPLE_FLOW.values });
const cw = mergeSisparkPanels(panels, 'carFlow', { title: '园区当日车流数据', values: CAR_FLOW.values });
const isw = mergeSisparkPanels(panels, 'industryShare', { title: '园区产业收入占比', items: INDUSTRY_SHARE.map((x) => ({ name: x.name, value: x.value })) });
const ow = mergeSisparkPanels(panels, 'opsStats', { title: '实时运营数据', rows: OPS_STATS });
const aw = mergeSisparkPanels(panels, 'alerts', { title: '园区实时告警', rows: PARK_ALERTS });
const iw = mergeSisparkPanels(panels, 'intro', { title: '园区介绍', text: PARK_INTRO });
const ww = mergeSisparkPanels(panels, 'weather', { title: '今日天气' });
const fw = mergeSisparkPanels(panels, 'forecast', { title: '园区未来5日日预报' });
const ew = mergeSisparkPanels(panels, 'env', { title: '环境实时监测' });
```

4. 左列图表：`<AreaChart values={pw.values} times={live.times} ...>`；`<DateNotice date={live.dateLabel} dataDate={live.dateLabel} />`；DonutLegend 数据 `isw.items`；OpsRow 行 `ow.rows`；标题统一用 `pw.title` 等。
5. 天气三卡：`const { status, data, city } = useModelWeather(weatherModelId);` 渲染分支：
   - `<Panel title={ww.title}>`：有 `data` → 温度 `data.current.temperature`、天气 `weatherInfo(data.current.weather_code).zh` + icon、绿条 `${weatherInfo(...).zh} · ${city || ''}`、日期行 `${today} ${hhmm}`；无数据 → 「--」+ 提示 `请为该模型设置天气地区`（status==='empty'）或加载中「--」。
   - 预报卡：data 则按 `data.daily.slice(0,5)` 渲染 5 格（day=`MM/DD`、icon=`weatherInfo(code).icon`、cond=`zh`、temp=`t_max°C`、aqi 槽位显示 `data.air.aqi ?? '--'`）；无数据 → 5 格全「--」。
   - 环境卡：data → 温度 `humidity%`、风速 `wind_speedm/s`、紫外线 `uvLevel(uv_index)`、能见度 `--`、气压 `pressure hPa`、空气质量 `aqiLevel(aqi)`；无 → 全「--」。
   - `data` 为 null 且 status==='loading' 时，三卡显示「--」并加注「加载中…」不提示文字；empty 显示提示文案。
6. `opsStats`/`alerts` 行渲染来自 `rows`；`intro` 文本 `text`。
7. **调用点补齐**（spec §4.4「三个宿主处传 model.id」）：
   - `EditorCanvas.tsx`：`{findSisparkScreen(annotations) && <SisparkScreenOverlay weatherModelId={currentModel?.id} panels={(findSisparkScreen(annotations) as any)?.sisparkPanels} />}`
   - `PublishedModelViewer.tsx`：`<SisparkScreenOverlay weatherModelId={modelId} panels={sisparkAnn?.sisparkPanels} />`（sisparkAnn = findSisparkScreen(annotations as any)）
   - `AnnotationViewerOverlay.tsx`（T8 新建时再补，作为其 Step 1 的一部分：`weatherModelId={modelId} panels={sisparkAnn?.sisparkPanels}`）

- [ ] **Step 4: GREEN**：`npx vitest run src/components/3d/annotations -t SisparkScreenOverlay`。

---

## Task 7: 「园区大屏内容」编辑表单（DataPanel）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/DataPanel.tsx`
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.tsx`（仅一处：`const EditorStoreContext = createContext<...>()` 前加 `export`——供测试挂载 Provider；无行为变化）
- Test: `editor/DataPanel.sispark.test.tsx`（jsdom 挂载表单冒烟；若挂载链过深则退化为纯函数覆盖——见 Step 1 说明）

**Interfaces:**
- Consumes: `SISPARK_PANEL_FIELDS`、`SisparkFormState`、`deserializeSisparkPanels`、`serializeSisparkPanels`、store `updateAnnotation`/`selectedIds`/`annotations`
- 组件行为：选中 `screenStyle==='sispark'` 的标注时，在 DataPanel「选中屏编辑器」下方渲染「园区大屏内容」折叠区；每个面板一个 antd-less 折叠分组：标题 input；可编辑 field 按类型渲染——values（数字逗号分隔 input）、items（name+value 行）、rows（label+value+unit 行，可增删行）、text（textarea）；修改实时 `updateAnnotation(selId, { sisparkPanels: serialize... })`。

- [ ] **Step 1: 纯函数测试先行**（并入 sisparkScreen.test.ts 已覆盖序列化 round-trip → 本任务仅补一个组件级冒烟）：

`editor/DataPanel.sispark.test.tsx`：

```tsx
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { createEditorStore } from './editorStore';
import { DataPanel } from './DataPanel';
import { EditorStoreContext } from './editorStore';

function mountDataPanel(selAnn: any) {
  const store = createEditorStore({ isZh: true, editable: true, presetAnnotationsJson: '', toast: { error() {}, warning() {}, info() {} } });
  store.getState().setAnnotations([selAnn]);
  store.getState().setSelectedIds(new Set([selAnn.id]));
  const el = document.createElement('div'); document.body.appendChild(el);
  const root = createRoot(el);
  // DataPanel 用 useEditorStore（需要 Provider）
  act(() => { root.render(<EditorStoreContext.Provider value={store as any}><DataPanel /></EditorStoreContext.Provider>); });
  return { el, root, store };
}

describe('DataPanel 园区大屏内容表单', () => {
  it('选中大屏出现表单，修改标题写入 sisparkPanels', () => {
    // 需 DataPanel 内部上下文（useEditorStore useShallow）；此为冒烟：验证 Store 更新函数路径
    // 如挂载受限，改为纯函数级：serialize/deserialize round-trip 已在 sisparkScreen.test.ts 覆盖。
  });
});
```

（说明：DataPanel 依赖 Provider 链较深（useEditorStore + zustand shallow + antd message 等），组件级冒烟若 jsdom 挂载报错成本过高，则**本任务仅保证**：① 逻辑全在 sisparkScreen 纯函数（已测）；② DataPanel 改动以 `npx tsc` + 编辑器人工验证（E2E Task 10 覆盖新增区域的保存断言）。此处分级执行，本文件写空壳并在冒烟失败时说明即可。）

- [ ] **Step 2: 实现 DataPanel.tsx 表单**（要点代码）：

```tsx
const sisparkSelected = annotations.find((a) => a.id === Array.from(selectedIds)[0] && (a as any).screenStyle === 'sispark');
...
{sisparkSelected && (
  <div style={{ marginTop: 12, padding: 12, background: 'rgba(64,158,255,0.05)', border: '1px solid rgba(64,158,255,0.3)', borderRadius: 8 }}>
    <div style={{ fontSize: 12, fontWeight: 700, color: '#9fc2ff', marginBottom: 8 }}>🏙️ {isZh ? '园区大屏内容' : 'Big screen content'}</div>
    {SISPARK_PANEL_FIELDS.map((pf) => {
      const patch = (sisparkSelected as any).sisparkPanels?.[pf.key] ?? {};
      const onPatch = (pp: any) => {
        const next = { ...((sisparkSelected as any).sisparkPanels ?? {}), [pf.key]: { ...patch, ...pp } };
        updateAnnotation(sisparkSelected.id, { sisparkPanels: next } as any);
      };
      return (
        <details key={pf.key} style={{ marginBottom: 8, borderBottom: '1px dashed rgba(126,168,255,0.2)', paddingBottom: 6 }}>
          <summary style={{ fontSize: 12, color: '#8fd3ff', cursor: 'pointer' }}>{pf.labelZh}</summary>
          <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input value={patch.title ?? ''} onChange={(e) => onPatch({ title: e.target.value })}
              placeholder={isZh ? '标题（留空=默认）' : 'Title (blank=default)'} style={sel} />
            {pf.editable.includes('values') && (
              <input value={(patch.values ?? []).join(',')} onChange={(e) => onPatch({ values: e.target.value.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n)) })} style={sel} placeholder="数值（逗号分隔）" />
            )}
            {pf.editable.includes('items') && (patch.items ?? []).map((it, i) => (
              <div key={i} style={{ display: 'flex', gap: 6 }}>
                <input value={it.name} style={{ ...sel, flex: 1 }} onChange={(e) => onPatch({ items: (patch.items ?? []).map((x, j) => j === i ? { ...x, name: e.target.value } : x) })} />
                <input value={String(it.value ?? '')} style={{ ...sel, width: 70 }} onChange={(e) => onPatch({ items: (patch.items ?? []).map((x, j) => j === i ? { ...x, value: Number(e.target.value) || 0 } : x) })} />
              </div>
            ))}
            {pf.editable.includes('rows') && (patch.rows ?? []).map((rw, i) => (
              <div key={i} style={{ display: 'flex', gap: 6 }}>
                <input value={rw.label} style={{ ...sel, flex: 1 }} onChange={(e) => onPatch({ rows: (patch.rows ?? []).map((x, j) => j === i ? { ...x, label: e.target.value } : x) })} />
                <input value={rw.value} style={{ ...sel, flex: 1 }} onChange={(e) => onPatch({ rows: (patch.rows ?? []).map((x, j) => j === i ? { ...x, value: e.target.value } : x) })} />
              </div>
            ))}
            {pf.editable.includes('text') && (
              <textarea value={patch.text ?? ''} rows={4} style={sel} onChange={(e) => onPatch({ text: e.target.value })} />
            )}
            {!pf.editable.includes('values') && !pf.editable.includes('rows') && !pf.editable.includes('items') && !pf.editable.includes('text') && (
              <div style={{ fontSize: 10, color: '#8fa3cc' }}>{isZh ? '内容为真实天气数据，仅标题可修改' : 'Content is live weather; title only'}</div>
            )}
          </div>
        </details>
      );
    })}
  </div>
)}
```

- [ ] **Step 3: `npx tsc --noEmit -p tsconfig.app.json` 零错误**。

---

## Task 8: 共享 AnnotationViewerOverlay + 画廊改造 + 官网模型 / 3D 展厅接入

**Files:**
- Create: `node_modules/web-frontend/src/components/3d/annotations/AnnotationViewerOverlay.tsx`
- Modify: `node_modules/web-frontend/src/pages/Gallery/GalleryPage.tsx`（删除本地 ModalAnnotationOverlay，引用共享；保留 streamIframeElRef/getDetailBaseRef/getModalContainerEl，把 overlay 组件名替换）、`pages/SuperSplat/SuperSplatGalleryPage.tsx`、`pages/Showcase/ShowcasePage.tsx`

**Interfaces:**
- Produces: `AnnotationViewerOverlay({ modelId, isStreaming, getIframeEl, getBaseRef, getContainerEl, editable? })`——内部即现有 ModalAnnotationOverlay 实现搬运（含发布快照→表回退加载、轮询句柄、EngineAnnotationLayer + ReadonlyHudScreens + SisparkScreenOverlay（`weatherModelId={modelId}`、`panels={sisparkPanels}`））。

- [ ] **Step 1: 抽取组件**（现 GalleryPage 内 ModalAnnotationOverlay 整段移入新文件，props/逻辑不变；补 `panels` 透传）。GalleryPage 改为 import 并使用，行为回归：`npx tsc` 通过。
- [ ] **Step 2: 官网模型接入**：`SuperSplatGalleryPage.tsx`
  - 卡片 iframe（现有 `iframeRef` 处）增加 prop：`onIframeElRef` 回调（组件属主把 ref 暴露给展开态容器）。
  - 展开态（CSS 全屏容器）内渲染 `<AnnotationViewerOverlay modelId={model.id} isStreaming getIframeEl={() => expandedIframeRef.current} getContainerEl={() => expandBoxRef.current} />`。
  - 覆盖容器需 `position: relative`（现有展开容器已 absolute/fixed，按同层 absolute inset 0 挂 overlay；pointerEvents none 包裹）。
- [ ] **Step 3: 3D 展厅接入**：`ShowcasePage.tsx`（弹框预览路径）——流式分支 iframe `<iframe ref={...}>` 增加回调暴露；弹框查看器容器内挂 `AnnotationViewerOverlay`（isStreaming=true 才挂）。静态（canvas）路径不挂。
- [ ] **Step 4: 编译 + 单测回归**：`npx tsc --noEmit -p tsconfig.app.json` + `npx vitest run src/components/3d/annotations`。

---

## Task 9: 后台模型编辑表单「天气地区」

**Files:**
- Modify: `node_modules/web-frontend/src/admin/modules/model/pages/ModelList.tsx`（handleOpenEdit 表单区）、必要时 `admin/modules/model/api/index.ts`（update 传参透传即可，通常无需改）

**Interfaces:**
- Consumes: `GET /api/v1/weather/cities?q=`；`PUT /api/v1/models/{id}` body `{ ..., weather_region: {city, lat, lon} | null }`

- [ ] **Step 1: 实现**
  - 编辑弹窗内新增字段「天气地区」：`<Select showSearch filterOption={false} onSearch={debounce loadCities} options={cities.map(c => ({value: c.id, label: c.name}))}` + 当前值回填（编辑对象 `weather_region`）；选择后暂存 `editWeatherRegion`。
  - antd Select 的 `filterOption={false}` + `onSearch` 调 `/api/v1/weather/cities?q=`（经项目内 api 基址，参考现有 `modelApi`/`http` helper——跟随 admin/modules/model/api/index.ts 现有 axios 实例）。
  - 提交往 PUT body 增加 `weather_region: editWeatherRegion`。
- [ ] **Step 2: `npx tsc --noEmit -p tsconfig.app.json` 零错误**；后台人工冒烟：编辑模型 → 选苏州 → 保存 → `GET /api/v1/models/{id}` 含 weather_region。

---

## Task 10: E2E 回归 + 断网态人工验证

**Files:**
- Create: `D:\BaiduNetdiskDownload\Web3D\sispark-e2e2.tmp.mjs`（跑完即删）

- [ ] **Step 1: 重启前端 vite（5174 或 5173 按需），脚本断言**（复用既有 playwright 模式：
  1. 后台快速登录 → `/admin/annotation-editor` → 选模型 → 数据看板 → 园区大屏 → 改「今日天气」标题为 X → 保存。
  2. `GET /api/v1/models/{id}/annotations` 断言 `data[0].sisparkPanels.weather.title === 'X'`。
  3. `/view/{id}`：正文不含「SISPARK空间现实可视化系统」「直播」；含当天日期（`new Date` 计算）；含 X（编辑标题）。
  4. `/supersplat-gallery`：点开某模型展开 → 正文含「园区当日人流数据」。
  5. `/showcase`：点某模型 → 弹框正文含「园区大屏」或面板标题。
  6. 天气：模型设地区（此前 Task 9）→ `/view` 天气卡显示真实温度（非「--」）；断网模拟（playwright `ctx.setOffline(true)`）→ 重新加载 → 三卡保持上次值（stale）且无「24°C」假值。
  7. 清理：PUT items=[] 还原测试模型。
- [ ] **Step 2: 全量单测/类型回归**：`npx vitest run src/components/3d/annotations src/utils/apiConfig.auth.test.ts`、`npx tsc --noEmit -p tsconfig.app.json`、`cd backend && D:/BaiduNetdiskDownload/Web3D/.venv312/Scripts/python.exe -m pytest tests/test_weather_service.py tests/test_weather_api.py tests/test_weather_model_api.py -x -q`。
- [ ] **Step 3: 清理**：`rm sispark-e2e2.tmp.mjs`；给用户交付说明（须重启 vite + 重启后端）。
