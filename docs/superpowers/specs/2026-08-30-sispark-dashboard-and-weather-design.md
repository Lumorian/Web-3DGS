# 数据屏全入口可见 + 园区大屏改造 + 天气接入 设计文档

日期：2026-08-30
状态：设计已确认（缺口已补：天气不可用不回落模拟数据——保持最后成功值并持续重试）

## 1. 背景与目标

- 问题一：数据屏（标注屏）只在「模型画廊」弹窗可见；「官网模型」（/supersplat-gallery）、「3D 展厅」（/showcase）等其他模型入口看不到已存储的标注/数据屏。目标：**流式模型（viewer26 iframe 路径）在这三个入口全量显示标注 + 数据屏 + 园区大屏**（非流式静态模型路径不覆盖——设计内限制）。
- 问题二：园区大屏（screenStyle='sispark'）五项改造：
  1. 去除左上「SISPARK 空间现实可视化系统」标题条
  2. 左侧四块面板保持模拟数值，但日期/时间轴随当前时间实时变化（日期=今天，x 轴 09:00→当前时刻）
  3. 9 块面板的标题 + 文本 + 图表数值全部可修改
  4. 去除右上「直播」按钮
  5. 右侧「今日天气 / 未来 5 日 / 环境实时监测」接入真实气象数据（Open-Meteo），后台为每个模型选择地区

## 2. 关键决策（已与用户确认）

| 决策点 | 结论 |
|---|---|
| 天气数据源 | Open-Meteo（免费、免 key），天气+5日预报+空气质量 |
| 地区选择入口 | 后台「模型列表 → 编辑」弹窗（模型级配置） |
| 面板可编辑范围 | 9 块面板：标题 + 全部文本/数值 + 图表数据点；样式/位置保持 1:1 |
| 编辑入口位置 | 标注编辑器「数据看板」页签，选中大屏后出现「园区大屏内容」表单 |
| 时间轴语义 | 日期=当天；8 刻度（车流 6 刻度）自今日 09:00 均匀取至当前时刻 |
| 入口覆盖 | 画廊 + 官网模型 + 3D 展厅的**流式模型**路径；非流式 canvas 路径不覆盖 |
| 天气不可用策略 | **不回落模拟值**：保持最后一次成功数据 + 持续拉取重试；从未成功过则显示「--」占位与「请为模型设置地区」提示；未设地区时天气三卡同样只显示占位 |

## 3. 架构总览

```
                         ┌─ GalleryPage（已接入，重构为共享组件）
前端入口 overlay 渲染栈 ──┤─ SuperSplatGalleryPage（官网模型，新增接入）
（共享 AnnotationViewerOverlay）├─ ShowcasePage（3D 展厅，新增接入 / 仅流式）
                         └─ PublishedModelViewer（发布页，已接入，不重构）

园区大屏渲染：SisparkScreenOverlay ── 读取标注任意配置覆盖 sisparkPanels
                                      └─ GET /api/v1/models/{id}/weather（modelId 注入后拉取）
后端：weather_service（Open-Meteo 代理，10 分钟缓存，失败干净失败）
      models_3d.weather_region（JSON: {city, lat, lon}，alembic 迁移）
      端点 /api/v1/weather/cities、/api/v1/models/{id}/weather、PUT /api/v1/models/{id}/weather-region
后台：ModelList 编辑弹窗 + 天气地区搜索选择器（内置中国地级市清单 json）
```

## 4. 前端设计

### 4.1 共享 overlay 组件 `AnnotationViewerOverlay`

由 GalleryPage 中 ModalAnnotationOverlay 提取为独立组件（行为不变）：

```
src/components/3d/annotations/AnnotationViewerOverlay.tsx
props: { modelId, isStreaming, getIframeEl, getBaseRef?, getContainerEl }
内部：发布快照→标注表回退加载；viewer26 iframe 桥 / Base3DViewer 包装句柄（轮询等待挂载）；
     只读渲染 EngineAnnotationLayer + ReadonlyHudScreens + SisparkScreenOverlay（findSisparkScreen）
```

接入方式（各入口均需暴露 viewer26 iframe 元素引用，复用同一桥接协议）：
- **官网模型** SuperSplatGalleryPage：CSS 全屏展开的卡片 iframe 增加 `onIframeRef` 回调 → overlay 覆盖展开容器。
- **3D 展厅** ShowcasePage：模态框内流式 iframe 增加 `onIframeRef` → overlay 覆盖模态框查看器。
- **画廊**：删除本地 ModalAnnotationOverlay，改为引用共享组件。

### 4.2 园区大屏改造

**SisparkScreenOverlay**：
- 移除系统标题条与「直播」块。
- 时间轴：新增纯函数 `buildLiveTimes(count, now)` → 返回 `{dateLabel, times[]}`：dateLabel=今天（YYYY-MM-DD），times 从当日 09:00 至当前时刻（now<09:00 时用 09:00..now 的线性缩放并夹取 ≥1 点）均匀取 count 个；日期说明「日期: 数据日期:」= dateLabel。
- 面板内容渲染：`resolveSisparkPanel(ann.sisparkPanels, panelId, defaults)` 覆盖合并（字段缺失回退默认）。
- 天气三卡：注入 `modelId` 与地区；按 §4.4 拉取并渲染；标题可覆盖，内容只读真实数据。

**编辑载荷 schema（写入 screen 标注）**：

```
sisparkPanels?: {
  peopleFlow?:    { title?; values?: number[] }              // 8 值
  carFlow?:       { title?; values?: number[] }              // 6 值
  industryShare?: { title?; items?: {name; value}[] }        // 4 项（合计不校验，保留原图 104% 语义）
  opsStats?:      { title?; rows?: {label; value; unit}[] }  // 4 行
  weather?:       { title? }                                  // 内容=真实数据，仅标题可改
  forecast?:      { title? }
  env?:           { title? }
  alerts?:        { title?; rows?: {label; value}[] }         // 5 行
  intro?:         { title?; text?: string }
}
```

**编辑表单（DataPanel）**：选中 screenStyle='sispark' 的标注时，在现有「当前看板内容」区域下方渲染「园区大屏内容」分区：
- 9 块面板折叠面板：标题输入框；文本行（label/value 成对，支持增删）；图表值数字数组（带分隔符编辑）；天气/预报/环境仅标题输入框 + 只读说明「标题可修改，内容为真实天气数据」。
- 变更写 `updateAnnotation(id, { sisparkPanels })`，随标注保存落库。

**sisparkScreen.ts 纯逻辑扩展**（保持单测覆盖）：`findSisparkScreen` 已有；新增 `mergeSisparkPanels(annotationPanels, defaults)`（深一层合并，字段缺失回退默认值，无 lodash 依赖）。

### 4.3 时间轴细节

- `buildLiveTimes(8, new Date('2026-08-30T17:13'))` → times: `['09:00','10:10','11:21','12:31','13:41','14:51','16:02','17:13']`（8 等分，HH:MM 显示）。
- 车流 `buildLiveTimes(6, now)` 同规则。
- 各点上方数值标签顺序：保持 sisparkMockData 顺序（用户编辑后即编辑后顺序），与时间刻度一一结对。

### 4.4 天气数据流（前端）

- SisparkScreenOverlay 新增 `weatherModelId?: string` prop（三个宿主处传 `model.id`）。
- 挂载 + 每 10 分钟：`GET /api/v1/models/{id}/weather`（`buildApiUrl` + `Authorization: Bearer getAuthToken()`，与 annotationAdapter 同款 fetch 风格）。
- 状态机：`{status: 'loading'|'ok'|'empty'|'stale', data}`：
  - 首次成功 → ok（写入 data）
  - 失败：已有 data ⇒ stale（保持显示 last data，标签角标不提示）；无 data ⇒ empty（三卡显示「--」+ 提示「请在后台为该模型设置天气地区」）；不设置地区（后端返回 404 + code=NO_REGION）⇒ empty
  - 持续重试：每 10 分钟拉取（与后端缓存同周期）；永不回退模拟值
- 映射：
  - 今日天气：温度（current.temperature_2m）、天气现象（weather_code→中文/emoji 映射表）、湿度、风速、气压、紫外线、空气质量（欧洲通用 AQI 值 → 优/良/…等级）
  - 未来 5 日：daily 每日最高/最低温 + weathercode
  - 环境监测：温度%(相对湿度)、风速 m/s、紫外线等级、能见度(缺省 n/a 或 '-')、气压 hPa、空气质量等级
  - 城市名显示在天气卡（region.city）

## 5. 后端设计

### 5.1 数据与迁移

- `models_3d.weather_region`：nullable TEXT/JSON，`{"city": "苏州", "lat": 31.30, "lon": 120.62}`。
- alembic 迁移一个文件（backend/alembic/versions/xxxx_add_weather_region.py）。
- `backend/app/data/weather_cities.json`：约 340 个中国地级市/直辖市（name + pinyin 字母做搜索键 + lat/lon），从公开数据静态生成一次。
- **保存路径（只此一条）**：复用现有 `PUT /api/v1/models/{id}`（update_model）扩展入参 `weather_region`，模型响应（ModelResponse）增加 `weather_region` 字段；**不新增单独 PUT region 端点**。

### 5.2 服务 `services/weather_service.py`

```python
async def get_weather_for_region(region: dict) -> dict  # 组合 forecast + air quality
# httpx.AsyncClient；内存缓存 dict[(lat,lon)] -> (expire_ts, data)，TTL 600s；
# 任何失败 raise WeatherUnavailable（上层回 502/503 语义）——不静默造假
# endpoints:
#   GET /api/v1/weather/cities?q=  → 过滤后的城市清单
#   GET /api/v1/models/{id}/weather → model.weather_region 未设 → HTTPException(404, code=NO_REGION)
# 注意：region 保存并入现有 PUT /models/{id}（见 5.1），无独立端点。
# 数据源（均免 key）：
#   https://api.open-meteo.com/v1/forecast?latitude=&longitude=&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,pressure_msl,wind_speed_10m,uv_index&daily=weather_code,temperature_2m_max,temperature_2m_min,uv_index_max&timezone=auto&forecast_days=5
#   https://air-quality-api.open-meteo.com/v1/air-quality?latitude=&longitude=&current=european_aqi,pm2_5,pm10&timezone=auto
```

### 5.3 后台模型编辑

- ModelList `handleOpenEdit` 表单新增「天气地区」：antd Select showSearch，选项来自 `/api/v1/weather/cities`（输入关键词过滤，pinyin 字母可搜）；保存时随现有编辑提交一并写入 `weather_region`（复用 PUT /models/{id}，无新增按钮）。
- 模型的天气地区在「大屏内容」编辑表单里只读展示（不做双入口，按已确认决策）。

## 6. 错误处理与兼容

| 场景 | 行为 |
|---|---|
| 天气接口超时/失败 | 保持最后一次成功数据；持续重试；无历史 → 「--」占位 |
| 未设置地区 | 三卡占位 + 提示；其余面板正常 |
| 旧数据（无 sisparkPanels） | 全部回退默认模拟值（现状不变） |
| overlay 被宿主卸载 | handle.destroy()（现有逻辑） |

## 7. 测试计划

- **前端单测（vitest）**：`buildLiveTimes`（含 now<09:00 边界、午夜、跨日）、sisparkPanels 覆盖合并（缺省/部分/全部）、天气映射（weather_code→中文）、新 OpsRow 等样式组件不动（无单测，视觉人工）。
- **后端测试（pytest + mock httpx）**：weather_service 解析映射、缓存命中失效、未设地区 404 NO_REGION、PUT region 鉴权。
- **E2E（Playwright,既有基建）**：官网模型/3D 展厅入口展开模型 → 标注+大屏可见；大屏无「SISPARK空间现实可视化系统」与「直播」；日期=今天；改标题/数值保存后画廊与发布页同步；设地区后天气真实显示（Open-Meteo 网络可用时）；断网场景人工验证 stale 态。

## 8. 涉及文件清单

- 新增：`AnnotationViewerOverlay.tsx`、`weather_cities.json`、`backend/app/api/v1/weather.py`、`backend/app/services/weather_service.py`、alembic 迁移文件、单测/E2E 脚本
- 修改：`SisparkScreenOverlay.tsx`（去标题/直播、实时时间轴、sisparkPanels、天气三卡）、`sisparkScreen.ts`、`sisparkMockData.ts`、`DataPanel.tsx`（大屏内容表单）、`GalleryPage.tsx`（改用共享组件）、`pages/SuperSplat/SuperSplatGalleryPage.tsx`、`pages/Showcase/ShowcasePage.tsx`、`admin/modules/model/pages/ModelList.tsx`（编辑表单）、backend `models/model.py`（新列 + schema 字段）、`api/v1/models.py`（update_model 支持 weather_region + ModelResponse 字段 + GET /models/{id}/weather 挂载）
