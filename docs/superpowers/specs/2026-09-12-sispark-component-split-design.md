# 园区大屏（SISPARK）组件化拆分设计

- 日期：2026-09-12
- 状态：待评审
- 范围：SISPARK 大屏拆分为 9 个可独立放置的组件；放置入口从「数据看板」顶部迁入「模板大屏」tab；9 组件进入「单块看板」tab；HUD 卡片拖拽磁吸对齐 + 参考线
- 不在范围：后端 API 与数据库 schema（标注以 JSON 整存，零迁移）；`metadata_json` / `renderConfig`（本次不新增管理后台配置）；引擎 mods（不改动，**无 `_cb` 变更**）；整屏 SISPARK 的视觉、数据契约与内容编辑语义

---

## 0. 决策摘要（已与用户确认）

| 决策点 | 结论 |
|---|---|
| 拆分后组件的形态 | **独立卡片**：世界/屏幕空间可拖拽缩放的 HUD 卡，与现有「单块看板」同一条通路；不再受整屏左右栏布局约束 |
| 「管理员自选组件」发生在哪一层 | **编辑器内逐块点选**：9 个组件作为卡片出现在「单块看板」tab，点哪块加哪块。零后端改动、零新管理页面 |
| 自动对齐吸附目标 | **磁吸相邻卡片 + 参考线**（Figma / PPT 手感）。不采用固定网格，不采用"只吸 SISPARK 左右栏基准" |
| 一键放置 | **保留**，入口迁入「模板大屏」tab，行为不变（整屏 9 块 + 全屏覆盖层，单模型一份，重复放置替换） |
| 对齐作用范围 | 只作用于**移动**，不作用于 8 手柄缩放 |
| 放置时对齐 | 从 tab 点选放置新卡片时计算空位，不再机械叠在同一点 |
| 同种块可重复 | 允许（两块「园区当日人流数据」并存），与现有单块看板一致 |
| 块卡片预览样式 | 静态「emoji 大字 + 名称」，不跑活的 echarts 预览实例 |
| 统一默认位置真源 | 接受由此带来的存量未拖动卡片在发布页位置微移 4px 的代价（修既有 bug） |

---

## 1. 背景与现状

### 1.1 现状

SISPARK 大屏当前是**一条** `screen` 标注（`type:'screen'` + `screenStyle:'sispark'` + `screenMode:'hud'`），9 个面板以 `sisparkPanels: Record<panelKey, SisparkPanelPatch>` 载荷挂在同一条记录上，由 `SisparkScreenOverlay` 以**全屏覆盖层**渲染（左栏 4 块 `left:16/width:280`、右栏 5 块 `right:16/width:280`）。

其 `position: [0,0,0]` 是摆设——`screenMode:'hud'` 使渲染器跳过 3D 投影。**面板不可单独放置、不可单独定位**。

`SISPARK_PANEL_FIELDS`（`sisparkScreen.ts:105`）已定义 9 个面板的 key / 中文名 / 可编辑字段：

| # | key | 中文名 | 可编辑字段 |
|---|---|---|---|
| 1 | `peopleFlow` | 园区当日人流数据 | title, values |
| 2 | `carFlow` | 园区当日车流数据 | title, values |
| 3 | `industryShare` | 园区产业收入占比 | title, items |
| 4 | `opsStats` | 实时运营数据 | title, rows |
| 5 | `weather` | 今日天气 | title |
| 6 | `forecast` | 园区未来5日日预报 | title |
| 7 | `env` | 环境实时监测 | title |
| 8 | `alerts` | 园区实时告警 | title, rows |
| 9 | `intro` | 园区介绍 | title, text |

### 1.2 三处 HUD 渲染消费点

| 消费点 | 现状 | 本次处置 |
|---|---|---|
| `TwinBigScreen.tsx:277` `HudScreenCard` | 编辑器内 HUD 卡片（屏幕空间可拖/缩放，8 手柄），排除 `isSisparkScreen` | **加块的渲染分支** |
| `ReadonlyHudScreens.tsx:47` | 发布页 / 画廊详情弹窗的只读 HUD 卡片，排除 `isSisparkScreen` | **加块的渲染分支** |
| `SisparkScreenOverlay` 三处宿主（`EditorCanvas:722`、`PublishedModelViewer:190`、`AnnotationViewerOverlay:274`） | 整屏覆盖层 | **不动** |

### 1.3 本次顺带修掉的两个既有缺陷

1. **编辑器与发布页默认位置不一致**：未拖动过的卡片，编辑器默认 `x = 28 + i*24`（`TwinBigScreen.tsx:148`），只读端默认 `x = 24 + i*24`（`ReadonlyHudScreens.tsx:54`）。同一份数据在两个页面差 4px。
2. **连续放置完全重叠**：`DataPanel.beginBoard` / `beginTemplate` 一律传死 `{x:120, y:90}`（`DataPanel.tsx:83-84`），点击放置 3 张卡片即 3 张完全叠在一起。

### 1.4 现有"吸附"的边界（避免混淆）

`viewer.snapAnnotations`（`TopBar.tsx:131`）与编辑器打开时的自动吸附（`EditorCanvas.tsx:261-320`）是 **3D 表面吸附**：把标注重新锚定到模型表面，且明确排除 `screen` 类型。与本次的 **2D 卡片对齐**是两回事，互不影响。

### 1.5 对齐逻辑现状

**不存在**。`HudScreenCard` 的拖拽是裸位移（`TwinBigScreen.tsx:193`），只有 `Math.max(0, ...)` 钳位；缩放下限 `120×80`（`:258`）。`toolConfig.ts:56` 的 `align` 是文字对齐，无关。

---

## 2. 目标与非目标

### 2.1 目标

1. 9 个面板成为**可单独放置、单独定位、单独编辑内容**的组件。
2. 一键放置整屏大屏的能力**完全保留**，仅迁移入口位置。
3. 管理员在编辑器内自由选择"加哪几块"，不需要任何后端配置。
4. HUD 卡片拖动时磁吸相邻卡片边缘/中线并显示参考线；放置新卡片时落在不重叠的空位。

### 2.2 非目标

- 不改 `model_annotations` 表结构与 API 提交格式。
- 不新增管理后台页面、不新增 `metadata_json` 配置键（因此**无需**在 `admin/core/providers/axios.ts` 的 snake_case 白名单里注册任何键）。
- 不改引擎 mods（`mods/*.js`）与 `index.html`，因此**不 bump 任何 `_cb`**。
- 不给拆分块做拖拽放置（拖拽 payload 与画布落点分支不在本次范围）。
- 不做"块与整屏联动"（块只读自己的 `sisparkPanels[key]`，与整屏标注完全独立）。
- 不做缩放时的对齐、不做网格吸附、不做整屏左右栏基准吸附。

---

## 3. 数据模型

### 3.1 新标注形态

拆分出的组件是一条**独立标注**：

```ts
{
  id: 'sispark-block-1736...-a1b2',
  type: 'screen',
  screenMode: 'hud',                 // 走 HUD 卡片通路（与单块看板一致）
  screenStyle: 'sispark-block',      // ★ 新枚举值
  sisparkPanel: 'peopleFlow',        // ★ 新字段：9 选 1，取值域 = SISPARK_PANEL_FIELDS 的 key
  title: '园区当日人流数据',           // 卡片标题栏文案
  hudX / hudY / hudW / hudH,         // 放置位置与尺寸（HUD 卡片几何）
  sisparkPanels: { peopleFlow: { title?: ..., values?: ... } },  // ★ 复用现有载荷，只放本块那一键
  color: '#3b82f6', size: 24, visible: true, locked: false,
  status: 'todo', order: <n>, number: <n+1>,
}
```

**关键设计**：`screenStyle` 用**新值** `'sispark-block'`，而非复用 `'sispark'` 加字段。理由是 `isSisparkScreen()` 是"整屏大屏"的判据，被 5 处消费（`sisparkScreen.ts` 的替换规则、3 处整屏渲染宿主、2 处 HUD 卡片路径的排除逻辑）。用新值意味着：

- `isSisparkScreen()` **一个字不改**，既有测试与语义全部保持；
- 块天然满足 `screenMode === 'hud' && !isSisparkScreen(a)`，**自动落进现有 HUD 卡片通路**——`TwinBigScreen.tsx:277` 与 `ReadonlyHudScreens.tsx:47` 的排除逻辑一行都不用动；
- 「单模型只允许一份大屏」的替换规则（`toggleSisparkScreen`）不会误吞组件卡。

### 3.2 `sisparkScreen.ts` 新增（纯逻辑，无 DOM 依赖）

```ts
/** 拆分组件的大屏样式标识（写在 screen 标注的 screenStyle 字段） */
export const SISPARK_BLOCK_STYLE = 'sispark-block';

/** 是否 SISPARK 拆分组件标注 */
export function isSisparkBlock(ann: Record<string, any> | null | undefined): boolean {
  return !!ann
    && ann.type === 'screen'
    && ann.screenStyle === SISPARK_BLOCK_STYLE
    && typeof ann.sisparkPanel === 'string'
    && ann.sisparkPanel.length > 0;
}

/** 取组件对应的面板 key（非组件则 undefined） */
export function sisparkBlockKeyOf(ann: Record<string, any> | null | undefined): string | undefined {
  return isSisparkBlock(ann) ? (ann as any).sisparkPanel : undefined;
}
```

`isSisparkScreen` / `findSisparkScreen` / `toggleSisparkScreen` / `mergeSisparkPanels` / `buildLiveTimes` / `serializeSisparkPanels` / `deserializeSisparkPanels` **全部保持原样**。

### 3.3 `SisparkPanelFieldDef` 扩展

```ts
export interface SisparkPanelFieldDef {
  key: string;
  labelZh: string;
  icon: string;                              // ★ 新增：与 SisparkScreenOverlay 现有的 emoji 前缀一致
  defaultSize: { w: number; h: number };     // ★ 新增：块作为独立卡片的初始尺寸（见 3.4）
  needsWeather?: boolean;                    // ★ 新增：该块是否消费真实天气数据（weather/forecast/env 为 true）
  editable: ('title' | 'values' | 'items' | 'rows' | 'text')[];
}
```

icon 取值（照抄 `SisparkScreenOverlay` 现有渲染）：`peopleFlow`👥 `carFlow`🚗 `industryShare`💰 `opsStats`📊 `weather`⛅ `forecast`📅 `env`🌍 `alerts`🚨 `intro`ℹ️。

尺寸表放在 `SISPARK_PANEL_FIELDS` 而非渲染注册表，是为了让 `editorStore.addSisparkBlock` 只依赖纯逻辑模块 `sisparkScreen.ts`，**不反向依赖含 React / echarts 的渲染模块**。

现有测试断言的是 `SISPARK_PANEL_FIELDS.map(p => p.key)` 的**精确数组**，新增字段不影响该断言。

### 3.4 块默认尺寸

`SisparkBlocks.tsx` 的注册表为每块提供初始尺寸（`addSisparkBlock` 写入 `hudW/hudH`）：

| key | 默认尺寸 (w×h) | 依据 |
|---|---|---|
| `peopleFlow` | 320 × 200 | 面积折线图，需宽度 |
| `carFlow` | 320 × 200 | 同上 |
| `industryShare` | 300 × 210 | 环形图 + 右侧 DOM 图例并排 |
| `opsStats` | 260 × 220 | 4 行 + 脚注 |
| `weather` | 300 × 180 | 大字温度 + 图标 |
| `forecast` | 380 × 170 | 5 列单元格，需宽度 |
| `env` | 300 × 180 | 2×3 键值栅格 |
| `alerts` | 260 × 200 | 5 行项目符号列表 |
| `intro` | 320 × 200 | 段落文本 |

---

## 4. 渲染抽取

### 4.1 新文件 `sisparkBlocks.tsx`

位置：`components/3d/annotations/sisparkBlocks.tsx`（与 `sisparkScreen.ts`、`sisparkMockData.ts` 同级）。

内容：

1. **主题常量**（从 `SisparkScreenOverlay` 原样搬移）：`PANEL_BG` / `PANEL_BORDER` / `PANEL_BLUR` / `PANEL_RADIUS` / `CARD_SHADOW` / `TITLE_COLOR` / `VALUE_COLOR` / `SUB_TEXT` / `ACCENT` / `OK_COLOR` / `WARN_COLOR` / `FLOW_COLOR` / `CAR_COLOR` / `SHARE_COLORS` / `FONT_FAMILY` / `INDUSTRY_SHARE_ITEMS`。
2. **块级私有件**（原样搬移）：`ChartNote`、`AreaChart`、`DonutLegend`、`OpsRow`。
3. **9 个块组件**，统一签名：

```ts
export interface SisparkBlockProps {
  patch?: SisparkPanelPatch;                        // 该块的 sisparkPanels[key]
  times?: string[];                                 // 人流/车流：注入的实时时间轴（见 4.3）
  weather?: ModelWeatherState & { city?: string };  // 天气三块：宿主单次获取后注入（见 4.4）
  isZh?: boolean;
}
```

4. **注册表**：

```ts
export interface SisparkBlockDef {
  key: string;
  labelZh: string;
  icon: string;
  defaultSize: { w: number; h: number };
  /** 渲染块的内容体（不含外卡壳） */
  render: (props: SisparkBlockProps) => React.ReactNode;
}
export const SISPARK_BLOCKS: SisparkBlockDef[];                      // 顺序 = SISPARK_PANEL_FIELDS
export function getSisparkBlock(key: string): SisparkBlockDef | undefined;
```

5. **共享时钟 hook**：

```ts
export function useSisparkClock(): { hhmm: string; today: string; live8: { times: string[] }; live6: { times: string[] } }
```
内部：1Hz `setInterval` 更新 `Date`；`live8/live6` 以 `hhmm` 为 memo 依赖调用 `buildLiveTimes`。**这是照搬 `SisparkScreenOverlay` 现有的"分钟级 liveKey 防动画重播"修复**，不得退化为按秒重建。

### 4.2 硬约束：markup-faithful 抽取

抽取必须**逐元素保真**：同样的标签、同样的内联样式对象、同样的 DOM 顺序。理由：`SisparkScreenOverlay.test.tsx` 是"整屏零漂移"的护栏，且用户已确认整屏观感。

具体要点：

- 块组件**只渲染内容体，不含外卡壳**。整屏那边继续用它自己的 `Panel` / `Card`（带 `cardShell` / `cardHead` / `flexGrow`）包裹块；HUD 卡片用 `HudScreenCard` 自己的壳与标题栏。
- **多根块（`peopleFlow` / `carFlow` / `opsStats`）返回 fragment，不套 wrapper div。** 源文件里那个 `position: relative` 的盒子是 `Panel` / `Card` 的 body，**由宿主提供**（`SisparkScreenOverlay.tsx:77` / `:85`；HUD 卡侧由卡片 body 提供），块不得自造 —— 自造 wrapper 会让 Task 4 组装出的 overlay 多出源文件没有的节点（破坏"同样的标签"），且在宿主参照系缺失时掩盖真实问题。单根块（`industryShare` / `weather` / `forecast` / `env` / `alerts` / `intro`）直接返回那个根元素，不为统一而套 fragment。块内 **DOM 顺序保持**：`AreaChart`（绝对定位）在前、`ChartNote`（常规流）在后，与现状逐节点一致。
- 天气/预报/环境三块所需的 `useModelWeather` / `weatherInfo` / `aqiLevel` / `uvLevel` 调用与分支（`weatherHint` 三态、`'--'` 占位、`forecastCells`、`envValues`、`ENV_LABELS`）原样搬入块组件；**绝不回退模拟值**的语义保持不变。
- `PANEL_FOOTNOTE` 属于 `opsStats` 块的内容体，随块搬移。

### 4.3 时钟与实时轴的数据流

| 宿主 | 时钟 | 传给块的 `times` |
|---|---|---|
| `SisparkScreenOverlay`（整屏） | **单个** `useSisparkClock()` 实例 | `times={live8.times}` / `times={live6.times}` |
| `HudScreenCard`（单卡块） | 块组件内部各起一个实例 | 块自算 |

`markArea` 双段的 `bands` 派生**从整屏下沉到块内**（以 `times` 为 memo 依赖）。整屏因此不再计算 `peopleBands` / `carBands` / `flowNote` / `carNote`，只传 `times` 与 `patch`。

### 4.4 天气数据由宿主单次获取后注入

`useModelWeather` **没有缓存**（`useModelWeather.ts:120-181`：每次调用各自 `fetch` + 各自 10 分钟 `setInterval` 轮询）。因此天气三块**不得各自调用该 hook** —— 否则整屏会从 1 次请求变成 3 次，且同一份数据有 3 个独立轮询与 3 份可能不同步的 `status`。

规则：

- **宿主调用一次**，把结果经 `weather` prop 注入给需要它的块。
- 整屏：`SisparkScreenOverlay` 保留现有的单次 `useModelWeather(weatherModelId)`，把结果分别注入 `weather` / `forecast` / `env` 三块。
- HUD 卡：`HudScreenCard` 调用一次，但**按块是否消费天气来门控入参**——`useModelWeather(blockDef?.needsWeather ? weatherModelId : undefined)`。传 `undefined` 时 hook 内部 `status:'idle'` 且**不发请求**（`useModelWeather.ts:130-131`），因此放置人流图等块不会产生无谓请求。hook 本身仍是无条件调用，满足 Rules of Hooks。
- 只读端：`ReadonlyHudScreens` 新增可选 prop `weatherModelId`，内部同样单次获取 + 按 `needsWeather` 门控。

`weather/forecast/env` 的 `'--'` 占位与「绝不回退模拟值」语义在块内原样保留：判定依据是 `weather.status` 与 `weather.data`，与现状一致。

---

## 5. 消费点接线

| 文件 | 改动 |
|---|---|
| `TwinBigScreen.tsx` `HudScreenCard` | 1) `const blockKey = sisparkBlockKeyOf(ann)`；2) 内容区新增分支：`blockKey ? <块 render/> : template ? iframe : <echarts>`；3) echarts 初始化 effect 增加 `|| blockKey` 短路；4) `datasetId` 绑定在块分支下跳过；5) 标题回退链改为 `ann.title \|\| blockDef?.labelZh \|\| template?.name \|\| def?.labelZh \|\| '看板'`；6) `def = getHudPanel(ann.screenType \|\| 'line')` 在块分支下不参与标题 |
| `ReadonlyHudScreens.tsx` | 同上的块分支（`PanelMini` 之前插入），标题回退链同步；**新增可选 prop `weatherModelId?: string`**：内部按块 `needsWeather` 门控调用一次 `useModelWeather`，把结果注入块的 `weather` prop（见 4.4） |
| `PublishedModelViewer.tsx:189` / `AnnotationViewerOverlay.tsx:272` | 两处 `<ReadonlyHudScreens annotations={...} />` 补传 `weatherModelId={modelId}`（两个调用点均已持有 `modelId`，紧邻的 `SisparkScreenOverlay` 就是这么传的）。**不补传则只读端的天气/预报/环境三块会退化成「请为该模型设置天气地区」占位** |
| `TwinBigScreen.tsx:277` / `ReadonlyHudScreens.tsx:47` 的 `!isSisparkScreen` 过滤 | **不动** |
| `DataPanel.tsx` | 选中项是块时，「园区大屏内容」表单只渲染该块那**一个** `<details>`（按 `sisparkPanel` 过滤 `SISPARK_PANEL_FIELDS`）；`sisparkSelected` 的判定从 `isSisparkScreen` 放宽为 `isSisparkScreen \|\| isSisparkBlock`，`patchSisparkPanel` 的写入路径**完全复用** |
| `SisparkScreenOverlay.tsx` | 改为组合 `SISPARK_BLOCKS`（左栏 4 块 / 右栏 5 块），保留自己的顶栏、两列容器、`flexGrow` 与 `data-testid="sispark-overlay"` / `pointerEvents:'none'` / 移动端媒体查询 |

`ReadonlyHudScreens` 的 `PanelMini` 与 `TwinBigScreen` 的 echarts 路径均**不参与**块渲染，反之块也不走 dataset 绑定。

---

## 6. 放置入口迁移

### 6.1 移除

删除 `DataPanel.tsx:92-110` 的顶部「园区大屏（SISPARK）」按钮及 `useEditorStore` 取用中的 `addSisparkScreen`（若迁移后在模板 tab 仍需，则保留取用）。

### 6.2 模板大屏 tab（`DataPanel.tsx` templates 分支）

在 `DASHBOARD_TEMPLATES.map(...)` **之前**插入首张卡片：

- 点击 → `addSisparkScreen()`（行为与删除前完全一致：整屏、替换、选中）
- 无海报图 → 用与模板卡同高的占位块：`🏙️` 大字 + 渐变底（沿用被删按钮的 `linear-gradient(135deg, rgba(20,50,96,0.75), rgba(38,26,70,0.6))`）
- 文案：`园区大屏（SISPARK）` / `全屏左右数据看板 + 中央 3D 模型`
- `title` 提示保留原按钮的说明文案

### 6.3 单块看板 tab（`DataPanel.tsx` boards 分支）

在 `SINGLE_BOARDS.map(...)` **之后**追加 9 张块卡片：

- 点击 → `addSisparkBlock(key)`
- 预览区：`icon` 大字（约 28px）居中，**不跑 echarts 预览实例**
- 标题：`labelZh`
- **不加 `draggable`**：现有拖拽 payload（`{source:'board', type, datasetId}`）会把块落成一张折线图。块只支持点击放置。

### 6.4 新 store action（`editorStore.tsx`）

```ts
addSisparkBlock: (panelKey: string, pos?: { x: number; y: number }) => void;
```

行为：构造 3.1 的标注（`id` 形如 `sispark-block-${Date.now()}-${rand4}`，`title` 取 `labelZh`，`hudW/hudH` 取注册表 `defaultSize`，`hudX/hudY` 取 `pos ?? nextFreeSlot(...)`），`pushUndo` 后追加并选中。**不触碰**任何已有标注——尤其不删除既有整屏大屏。

### 6.5 放置位置改为空位计算

`beginBoard` / `beginTemplate` / `addSisparkBlock` 的落点由写死的 `{x:120, y:90}` 改为 `nextFreeSlot(...)`（见 7.3）。

---

## 7. 自动对齐

### 7.1 新纯函数模块 `hudAlign.ts`

位置：`components/3d/annotations/hudAlign.ts`。无 React / DOM 依赖，仅纯函数与类型。

```ts
export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
export interface AlignGuide { axis: 'x' | 'y'; pos: number; from: number; to: number }
export interface AlignResult { x: number; y: number; guides: AlignGuide[] }

/** 吸附近似阈值（像素） */
export const ALIGN_THRESHOLD = 6;
/** 磁吸参考线收集容差（吸附后判定"仍对齐"的容差） */
export const GUIDE_EPSILON = 0.5;
/** 放置空位计算所用虚拟画布（固定，避免 resize 导致已放置卡片跳位） */
export const HUD_VIRTUAL_CANVAS: Size = { w: 1280, h: 720 };
/** 列内卡片间距 */
export const HUD_SLOT_GAP = 12;
/** HUD 卡片缺省尺寸（未显式指定 hudW/hudH 时） */
export const HUD_DEFAULT_SIZE: Size = { w: 300, h: 190 };

/**
 * 整表一次算完所有 HUD 卡片的矩形（position 唯一真源，编辑器与只读端共用）。
 * 自左向右单趟：显式 hudX/hudY 直接采用；缺省则 nextFreeSlot(已解析的矩形, 该卡尺寸)。
 */
export function hudRectsOf(anns: readonly any[]): Rect[];

/** 计算不与现有矩形重叠的空位（固定虚拟画布内按列堆放） */
export function nextFreeSlot(rects: readonly Rect[], size: Size): { x: number; y: number };

/** 拖动中的矩形吸附到兄弟卡片与视口边 */
export function alignRect(
  moving: Rect,
  siblings: readonly Rect[],
  viewport: Size,
  threshold?: number,
): AlignResult;
```

### 7.2 `alignRect` 算法（精确规格）

**X 轴候选**（Y 轴对称）：

- 被拖矩形的左/中/右三条线：`x`、`x + w/2`、`x + w`
- 每个兄弟矩形的左/中/右三条线：`sx`、`sx + sw/2`、`sx + sw`
- 视口的三条线：`0`、`viewport.w/2`、`viewport.w`

对每个组合计算 `delta = 目标线 - 被拖线`。取 `|delta|` 最小且 `|delta| <= threshold` 者应用为轴位移；无候选命中则该轴不动。X、Y **独立**求解。

吸附完成后**再扫一遍**所有候选：凡吸附后 `|目标线 - 被拖线| <= GUIDE_EPSILON` 的，全部收进 `guides`（实现 Figma 式"同时命中多条时画多条参考线"）。

`AlignGuide.pos` 为该轴的吸附线坐标；`from`/`to` 为该轴上需绘制的范围 = 参与对齐的双方（含视口边情形）在该轴上的 `min`/`max` 跨度，使参考线是"一段有意义的线段"而非全屏线。

同一 `axis + pos` 的重复参考线去重。

**自排除由调用方保证**：`alignRect` 按 `Rect` 计算，不识别 id；`TwinBigScreen` 传入的 `siblings` 必须已过滤掉被拖卡片自身。

### 7.3 `nextFreeSlot` 算法（精确规格）

1. 以 `HUD_VIRTUAL_CANVAS`（1280×720）为画布、`HUD_SLOT_GAP`（12）为间距。
2. 若已有卡片：取**最后一张**卡片所在列（其 `x`）为首选列；否则从 `x = 28` 起。
3. 在该列内从 `y = 60` 起，步进 `size.h + HUD_SLOT_GAP`，取第一个与所有已有矩形**无重叠**的 `y`。
4. 列内放不下（`y + size.h > 画布.h - 边距`）→ 右移一列（新列 `x` = 现有列最大右边缘 + `HUD_SLOT_GAP`），回到步骤 3。
5. 防御性兜底：整块画布都放不下时，退回 `x = 28 + rects.length * 24`、`y = 60 + rects.length * 20`（按已放置数量级联，不依赖调用方传入索引）。

效果：连续放置的卡片自动**列对齐 + 纵向堆叠**，既解决 1.3 的重叠缺陷，也满足"放置时自动对齐"。

### 7.4 接线

- `TwinBigScreen` 计算 `const hudRects = hudRectsOf(hudScreens)`，把 `rects` 传给每张 `HudScreenCard`；`ReadonlyHudScreens` 用**同一个** `hudRectsOf`，两端口径因此完全一致。
- `HudScreenCard`：
  - 初始 `geo` 改用 `hudRects[index]`（统一唯一真源）
  - 移动拖拽的 `onDelta` 内：候选 = `{ x: max(0, g.x + dx), y: max(0, g.y + dy), w, h }`（**先钳位**）→ `alignRect(候选, siblings, viewport)`（**后吸附**）→ 用返回的 `x/y` 更新 `geo` 并走**现有** `persistGeo` 落库
  - `siblings` = `hudRects` 中**除自身索引外**的全部矩形；自排除由调用方保证（`alignRect` 不识别 id）
  - 参考线经新增回调 `onGuides(guides)` 上抛，**不入库**
- `viewport` **在拖拽开始时实测**，不在渲染期测量、不挂 resize 监听：`TwinBigScreen` 持 `containerRef` 并向卡片传 `getViewport: () => Size`（容器 `clientWidth/clientHeight`）；`startDrag` 时取一次存入闭包。吸附与钳位都以容器为参照系，与 `hudX/hudY` 的坐标口径一致。
- `TwinBigScreen` 顶层渲染一层参考线覆盖层（`position:absolute; inset:0; pointerEvents:none`）：X 参考线画 1px 竖线、Y 参考线画 1px 横线，颜色用现有 accent 青色（`#36cfc9`），位置取 `guides` 的 `pos` 与 `from/to` 跨度。`mouseup` 时清空。
- 缩放（8 手柄）**不调用** `alignRect`。
- 该能力对**所有** HUD 卡片（单块看板 / 模板大屏 / SISPARK 块）一体生效。

---

## 8. 测试策略

### 8.1 新增

| 文件 | 覆盖 |
|---|---|
| `hudAlign.test.ts` | `alignRect`：6 种对齐（左/中/右 × 两轴）各命中；阈值边界（恰好 6 命中、6.5 不命中）；无兄弟时只吸视口边；视口边（0 / 中心 / w）；多参考线同时命中；同 `axis+pos` 去重；`guides` 的 `from/to` 跨度正确；X 与 Y 独立。`nextFreeSlot`：空列表 → 起始位；同列堆叠不重叠；列满换列；画布满 → 兜底级联。`hudRectsOf`：显式 `hudX/hudY` 优先；缺省走 `nextFreeSlot`；同一输入在编辑器与只读端得到同一结果；尺寸缺省取 `HUD_DEFAULT_SIZE` |
| `sisparkBlocks.test.tsx` | 9 个 key 逐个可渲染不抛错；块标题随 `patch.title` 生效；天气块无地区时显示 `请为该模型设置天气地区` 且不出现模拟值；人流块使用注入的 `times` |
| `editorStore.sispark.test.ts`（扩） | `addSisparkBlock`：创建 `screenMode:'hud'` + `screenStyle:'sispark-block'` + `sisparkPanel` 的标注；**不删除**已有整屏大屏；可重复创建同种块；创建后被选中；`hudW/hudH` 取注册表默认尺寸 |
| `sisparkScreen.test.ts`（扩） | `isSisparkBlock` 真值表（缺 `sisparkPanel` / 空串 / 错 type / 错 style 全为 false）；**回归护栏**：块不被 `isSisparkScreen` 命中 |
| `DataPanel.sispark.test.tsx`（扩） | 选中块时只渲染 **1** 个 `<details>`；「单块看板」tab 多出 9 张块卡；「模板大屏」tab 首张为 SISPARK 卡；原顶部按钮已不存在 |

### 8.2 必须原样全绿（回归护栏）

- `SisparkScreenOverlay.test.tsx` —— 整屏零漂移的护栏，**一行不改**。
- `sisparkScreen.test.ts` 既有断言（含 `SISPARK_PANEL_FIELDS` 的 9 key 精确数组）。
- `sisparkMockData.test.ts` —— 模拟值一字未动。
- 全量 vitest。

---

## 9. 验证与交付

1. **全量 vitest**：新增 + 既有全绿。
2. **lint**：项目 eslint 工具链已知在本机损坏（TS7），不作为门禁；以 `tsc --noEmit`（若可用）或 vitest 的 TS 转译结果为准。
3. **手动回归（5173 dev）**：
   - `node_modules/web-frontend` 源码 **vite 不热更** → 必须重启 dev server + 浏览器硬刷新。
   - 模板大屏 tab 首张卡 → 点出整屏，外观与迁移前逐像素一致。
   - 单块看板 tab 的 9 张块卡 → 逐块点击放置，位置不重叠、纵向成列。
   - 拖动块卡 → 与邻卡边缘/中线磁吸、出现参考线；松手后参考线消失，刷新页面位置保持（已落库）。
   - 发布页 / 画廊详情：块正常渲染（`ReadonlyHudScreens` 分支）。
   - 选中块 → 内容表单只出该块一项，改标题即时生效。
4. **`_cb`**：本次不触碰引擎 mods 与 `index.html`，**无需** bump。若实现过程中意外改到 `mods/`，则按既有约定同步 bump `index.html` 与前端 iframe 的 `_cb`。
5. **`tmp/` 脚本不入库**（既有约定）。

---

## 10. 风险与回滚

| 风险 | 影响 | 缓解 |
|---|---|---|
| 抽取过程引入整屏视觉漂移 | 用户已确认的整屏观感被破坏 | markup-faithful 约束 + `SisparkScreenOverlay.test.tsx` 原样全绿 + 手动逐像素对比 |
| 时钟 memo 退化 | 图表每秒重播动画（历史已修过的缺陷复发） | `times` 注入 + 块内以 `times` 为 memo 依赖；`useSisparkClock` 保持分钟级 key |
| 存量数据未拖动卡片位置微移 4px | 发布页位置变化 | 已与用户确认接受（修 bug 的代价） |
| 块与整屏内容不联动被误认为 bug | 改整屏标题后块不变 | spec 明确为**非目标**；块标注自带载荷，语义独立 |
| 磁吸阈值过大导致"拖不动"手感 | 操作体验 | 阈值 6px 常量集中定义，实测后可调；有单测锁边界 |

**回滚**：全部改动集中在 `web-frontend/src` 下的新文件 + 4 个既有文件（`sisparkScreen.ts`、`DataPanel.tsx`、`TwinBigScreen.tsx`、`ReadonlyHudScreens.tsx`）+ `editorStore.tsx` + `SisparkScreenOverlay.tsx`。数据层面新增的 `screenStyle:'sispark-block'` 标注对旧版本代码是无害的未知类型（被现有 HUD 通路当作 `screenType` 缺省的图表卡渲染，不会崩溃）；如需彻底回滚，删除新增标注记录即可。
