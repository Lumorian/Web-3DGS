# 热点图片卡「位置与大小由编辑者决定」设计

- 日期：2026-09-14
- 状态：待评审
- 范围：只读页（Gallery / Showcase / SuperSplat 画廊）点击热点后的**内容卡（图片卡）锚定**从「屏幕空间自动选边」改为「世界锚定 + 用户可拖的 `popupOffset`」；编辑器新增**选中标注时**的卡片预览与拖拽/缩放
- 不在范围：引擎 mods（**不改动，无 `_cb` 变更**）；后端 API 与数据库 schema（标注以 JSON 整存，零迁移）；`text` / `video` / `url` 三种内容的**语义**（它们只是共用同一套锚点，行为随之一并变稳）；发布页 `PublishedModelViewer`（它本就不弹内容卡）

---

## 0. 决策摘要（已与用户确认）

| 决策点 | 结论 |
|---|---|
| 「位置乱移动」指哪一个 | **点击热点后弹出的图片卡**（`PinContentPopup`）。不是引擎内 3D 图片面片，也不是编辑器放置过程 |
| 「由用户决定位置和大小」怎么定 | **编辑者在编辑器里直接拖拽卡体 / 拉角点缩放**，写回标注字段持久化 |
| 转视角时卡片的表现 | **跟着场景摆**（世界锚定，与标注自己的 popup 完全同款，带视差）——即用户所给 bilibili 对标的表现 |
| 编辑器的卡片预览何时显示 | **选中标注时显示**（与现有 `AnnotationPopup` 行为一致，避免画面杂乱） |
| 锚点语义 | **锚点 = 卡片中心**（`left = x - w/2`），使定位不依赖卡片实测高度 |
| 引擎内 3D 面片方案 | **排除**（CORS 实测证据见 §2.3） |

---

## 1. 背景与现状

### 1.1 现象

只读页点击热点后弹出的图片卡，位置会跳。用户原话：「热点标注展示的图片位置会乱移动」。

对标对象：bilibili toy 大明湖（`https://www.bilibili.com/toy/DMH/index.html`）。用户提供的四张不同机位截图显示，图片卡作为**挂在标牌上的世界锚定元素**，四个方向都稳定贴附，不跳位。

### 1.2 根因：两套 popup 定位逻辑并存

仓库里存在两套完全不同的 popup 定位实现，互相不共享口径：

| | 标注自己的 popup（稳定，权威参考） | 内容弹窗 / 图片卡（问题所在） |
|---|---|---|
| 实现 | `components/3d/annotations/AnnotationLayer.tsx:338-353` + `AnnotationPopup.tsx` | `components/3d/annotations/PinContentPopup.tsx` |
| 锚点 | 世界锚定：`ann.position + ann.popupOffset`（模型局部）→ `localToWorld` → `project(camera)` | 屏幕空间：`contentAnn.position` 投影 + 写死像素偏移 |
| 选边 | 无，恒定 | **每帧自动选边 + 首测高重定边** |
| 位置可配 | ✅ `popupOffset` 字段（`AnnotationLayer.tsx:339`） | ❌ 无 |
| 尺寸 | 随距离缩放 `clamp(3.5/dist, 0.55, 1.0)`（`AnnotationLayer.tsx:732`） | 写死 `W=280` / `maxHeight:34vh` |
| 使用页面 | 编辑器选中标注；DOM 兜底层 | 仅只读页 `AnnotationViewerOverlay.tsx:302`（唯一调用点） |

`AnnotationLayer.tsx:335-337` 的源码注释已经把权威口径写死了：

> `popup 的"模型局部坐标" = pin 模型局部 + ann.popupOffset（默认 [0.5, 0.3, 0]）。旋转相机时 popup 屏幕位置 parallax 正确（转 90° 后 popup 自然滑到模型另一侧）。`

而 `PinContentPopup.tsx` 的跳位来源有三处：

1. `PinContentPopup.tsx:107-123` —— `lockRef` 打开时按视口选边，且**首测高后允许再定一次上/下**。图片 `<img>` 加载完成会改变 `offsetHeight`，正好落在这个一次性重定窗口里 → **卡片翻边跳一次**。
2. `PinContentPopup.tsx:80-85` —— 测高 effect 的 deps 含 `anchor`，而 `anchor` 每帧都在变，等于每帧都在读 `offsetHeight`，把上面那个窗口持续敞开。
3. `PinContentPopup.tsx:103-105` —— `W=280 / VERT=130 / margin=14` 全部写死，用户无从设定。

> 历史注记：2026-09-09 已针对同一现象打过一次补丁（加方向锁 + iframe 视口偏移 + hooks 前置）。本次不是再打补丁，而是**从结构上删掉自动选边与测高依赖**，让这一族缺陷无法复发。

### 1.3 现状数据

`model_annotations` 表 136 行，活跃 10 条，其中**仅 1 条**带图片内容：

- `ann-1788847548373-lbpr`，模型 `35c1c3c2`（Splat），`type:'pin'`，`contentType:'image'`，`contentUrl` 指向 `https://irc.hk.lumorian.org/uploads/.../图片.png`
- `popupOffset` 全库目前**只有** `pages/ParkOverviewStudioPage.tsx:76,102,130,156` 四处预设写过；**编辑器里没有任何 UI**

---

## 2. 方案选择

### 2.1 采纳方案：DOM 卡片 + 世界锚定锚点

保持卡片是 DOM 元素（图片清晰可读、可交互、与 `text`/`video`/`url` 共用一套卡片），只把**锚点**从屏幕空间换成世界锚定，并让锚点与尺寸可由编辑者拖拽设定。

### 2.2 复用既有基建（零新造轮子）

- 锚点投影：`AnnotationLayer.tsx:338-353` 已有完整实现，直接同口径复制到只读页
- 编辑器位置投影：`AnnotationLayer.tsx:390-394` **每帧已经把 `popupX/popupY/popupDist/popupBehind` 写进 projCache**，预览卡直接消费，零新投影代码
- 编辑器缩放交互：`renderers/AnnotationCardChrome.tsx` 已含 8 角手柄 + rAF 节流 + `data-resizing` 锁，三处复用中
- 屏幕→模型局部换算：`editor/EditorCanvas.tsx:532-548` 相机基向量近似法

### 2.3 已排除方案：把图片内容改走引擎内 3D 面片

即让 `contentType:'image'` 复用 `media` 那条路（引擎 m13 平面片，天然世界锚定、拖拽/缩放编辑器已有）。

**排除理由一（根本性）**：`contentUrl` 是一个**可指向任意外部地址的字段**。现状数据就是外部图床链接：

```
$ curl -s -I -H "Origin: http://localhost:5173" "https://irc.hk.lumorian.org/uploads/.../图片.png"
HTTP/1.1 200 OK
Server: openresty
Content-Type: image/png
（响应中无 Access-Control-Allow-Origin）
```

引擎图片纹理走 `Image → canvas 烘焙`，跨域且无 CORS 头的图会污染 canvas，后续 `texImage2D` 抛安全错误。**只要用户还能粘贴外部 URL，任何「把 contentUrl 当纹理」的方案就天然脆弱** —— 哪怕本次新增的上传接口落在同源也没用，因为老数据和外部链接仍然存在。除非再加一层后端图片代理，成本与风险均高于收益。

**排除理由二**：该方案会丢失卡片标题栏与关闭按钮、图片变成世界尺寸（远看不可读）、且与既有「媒体标注」概念重叠。

> 对照：`media` 标注之所以没有这个问题，是因为它的图片以 **data URL 内联**存在标注数据里（`AnnotationEditModal.tsx:85-117` 纯前端 `FileReader`，不走后端）。代价见 §9.4。

**结论**：内容卡必须保持 **DOM 元素**，才能对外部 URL 与上传文件一视同仁。

---

## 3. 数据模型

| 字段 | 状态 | 语义 |
|---|---|---|
| `popupOffset: [x, y, z]` | **复用**（已存在于 `types/ModelAnnotationTypes.ts:148`） | 卡片锚点相对标柱的**模型局部偏移**，与 `AnnotationLayer.tsx:339` 同口径 |
| `popupWidth?: number` | **新增** | 卡片宽度（px）；缺省 `280` |

**不新增 `popupHeight`**。卡片高度由内容派生：`image` 按图片原始宽高比（口径同 `labelTransform.ts` 的 `mediaCardSize`），`text`/`video`/`url` 按内容自适应。

> 教训来源：`mediaHeight` 是「半废字段」——`mediaCardSize` 在有原图尺寸时忽略它（`labelTransform.ts:65-72`）。不要再造一个写了不生效的字段。

### 3.1 缺省值策略

`popupOffset` 未设时**不抄死 `[0.5, 0.3, 0]`**。

理由：该常量对 splat 模型尺度严重失配。以真实数据为例，`ann-1788847548373-lbpr` 所在模型的标牌 `worldSize.h ≈ 0.0198`，而 `0.5` 的 Y 偏移相当于标牌高度的 25 倍。

改为：**按标柱自身世界尺寸派生**一个「浮在标牌上方一点」的偏移（同 bilibili 的观感）。具体系数在实现时以真实模型实测标定，作为实现计划中的一个明确调参项。

### 3.2 落库与往返

- 链路：`editorStore.updateAnnotation` → `save()` → `annotation.api.ts` → `annotationAdapter.ts:63-73` `PUT /api/v1/models/{id}/annotations`
- 后端 schema `backend/app/schemas/annotation.py:20-21` `AnnotationBulkUpdate = List[Dict[str, Any]]`，**宽松透传，零改动**
- ⚠️ PUT 是**整集替换 + 软删缺失项**（`backend/app/api/v1/models.py:764-770`）。新字段必须能经 GET 完整往返，否则会被下一次保存抹掉。验收须显式覆盖这一点。

---

## 4. 只读页行为

页面：`GalleryPage` / `ShowcasePage` / `SuperSplatGalleryPage`（三者共用 `AnnotationViewerOverlay`）。发布页 `PublishedModelViewer` 不弹内容卡，不受影响。

### 4.1 锚点

`AnnotationViewerOverlay.tsx:177-179` 当前投影的是 `contentAnn.position`。改为 **`position + popupOffset`**（仍是模型局部坐标，`projectLocalPoint` 内部已做 `localToWorld`）。

投影不可用时**保持上一次的 anchor 不置 null**——现有 `:192-193` 已是此行为（2026-09-09 修「不可投影时闪跳回居中遮罩」），保留。

### 4.2 卡片定位

从「锚点 + 恒定像素偏移」改为**锚点即卡片中心**：

```
left = anchor.x - w/2
top  = anchor.y - h/2
```

配套删除：

- `PinContentPopup.tsx:107-123` `lockRef` 自动选边 + 首测高重定边
- `PinContentPopup.tsx:80-85` `cardH` 测高 effect（含 `hKnownRef`）
- `PinContentPopup.tsx:103-105` `W=280 / VERT=130 / margin=14` 硬编码

**关键性质**：定位公式不再引用卡片实测高度 ⇒ 图片加载前后的高度变化不再引发任何重定位 ⇒ **跳位根因结构性消失**，而非再打补丁。

### 4.3 尺寸

- 宽度 `w = popupWidth ?? 280`，**对 `image` / `text` / `video` / `url` 四种内容类型一律生效**
- 高度按内容派生（见 §3）
- 整卡再乘距离因子 `clamp(3.5 / dist, 0.55, 1.0)`（同 `AnnotationLayer.tsx:732`）→ 相机拉远等比缩小，与标注一致

**保留**：`anchor` 为空（非 3D 投影场景）时的居中遮罩弹窗分支不变。本次只改「有 anchor」那条分支内部的定位公式。

### 4.4 卡体渲染复用

把 `PinContentPopup.tsx:93-100` 的 `renderBody` 抽成共享组件 `ContentCardBody`，只读页与编辑器预览使用**同一份**，避免产生第三套渲染实现（当前仓库已有 4 条并列的图片展示链，不再增加）。

---

## 5. 编辑器行为

### 5.1 显示条件

编辑器中**选中**了 `contentType !== 'none'` 且内容非空的标注时，渲染一张内容卡预览。与现有 `AnnotationPopup` 的显示时机一致。

### 5.2 位置

直接消费 `AnnotationLayer` projCache 中已算好的 `popupX / popupY / popupDist`（`AnnotationLayer.tsx:390-394`）。**不新增投影代码。**

### 5.3 拖拽定位

- 指针绑定：`pointerdown` / `pointermove` / `pointerup` + `setPointerCapture`（范式见 `AnnotationPin.tsx:97-127`）
- 换算：屏幕位移 delta → 相机基向量近似（`EditorCanvas.tsx:532-548`：记录 cam right/up、`pixelsPerUnit`、`model.matrixWorld` 逆阵）→ 模型局部 delta
- 写入：`updateAnnotation(id, { popupOffset: [x+dx, y+dy, z+dz] })`
- 节流：16ms + rAF（同 `AnnotationPin.tsx:117`）
- 撤销：拖拽前快照 → 结束 `pushUndo`（范式见 `EditorCanvas.tsx:513-514`）

### 5.4 角点缩放

- 复用 `renderers/AnnotationCardChrome.tsx`，新增一个 px 语义的 `scaleMode`（现有为 `world` / `screen`）
- 写入：`updateAnnotation(id, { popupWidth })`
- 高度不写入（派生）

### 5.5 并发保护（必须）

Layer 的 rAF 每帧覆写卡片 `transform`（`AnnotationLayer.tsx:657-752`）。拖拽/缩放期间必须置 `data-resizing` 属性，让 rAF 跳过该元素。范式见 `AnnotationCardChrome.tsx:138,172`。**不加锁会被下一帧抹掉。**

---

## 6. 风险与坑

1. **`moveSnapshotRef` 被共用**：`EditorCanvas.tsx:509`（移动）与 `:513`（大屏缩放）共用一个 undo 快照 ref，两者交替会互相清空。新增的 popup 拖拽/缩放**必须用独立的快照 ref**，不得复用。
2. **同名文件陷阱**：仓库里有**两个** `AnnotationLayer.tsx` —— `components/annotation/AnnotationLayer.tsx` 是 viewer26 iframe 包装器，不是标注层；**两个** `EditorCanvas.tsx` —— `editor/canvas/EditorCanvas.tsx` 是页面布局编辑器。只改 `components/3d/annotations/` 下那一份。
3. **vite 不热更**：前端源码在 `node_modules/web-frontend` 下，改后必须**重启 dev + 浏览器硬刷新**才看得到（探针曾因此被骗过）。
4. **缺省偏移需实测标定**：不同模型尺度差异大（splat 模型世界尺寸 0.038 量级 vs 园区模型），一个常量不可能通用。见 §3.1。
5. **`App.test.tsx` 为预存在失败**，不计入本次回归。

---

## 7. 测试计划

### 7.1 单元测试（vitest）

- `PinContentPopup.test.tsx`（现有 `anchor 锚定模式` describe，`:60-155`）
  - 删除：随自动选边一起作废的用例（自动选边方向、首帧无跳变）
  - **保留**：Rules-of-Hooks 前置用例（`contentType` 切换到 `none` / `new-window` 不崩）——该修复与本次改动正交，仍然必要
  - 新增：锚点即卡片中心定位（`left/top = anchor - size/2`）
  - 新增：图片加载前后（`offsetHeight` 变化）卡片位置**不变**——跳位根因回归用例
  - 新增：`popupWidth` 生效；缺省回退 280
- 编辑器新增用例
  - 拖拽写 `popupOffset`
  - 角点缩放写 `popupWidth`
  - `data-resizing` 锁生效（拖拽期间 rAF 不覆写）

### 7.2 探针（真实浏览器）

Playwright 合成鼠标在 iframe 内点击不走 parent 链，**必须真实浏览器验证**（已踩过）。

- 拖拽 + 缩放 → 刷新 → 位置与大小持久化
- 转视角 0° / 90° / 180° / 270° → 卡片相对标牌的偏移恒定，无跳位（可与 `tmp/ann3d-drift-proof.mjs` 同款取证法：逐机位截图 + 像素比对）
- `popupOffset` 经 GET 往返不丢失（§3.2）

---

## 8. 涉及文件

**前端改动**（均在 `node_modules/web-frontend/src/components/3d/annotations/`）

| 文件 | 改动 |
|---|---|
| `PinContentPopup.tsx` | 删自动选边/测高/硬编码；锚点居中；宽度取 `popupWidth` |
| `AnnotationViewerOverlay.tsx` | 投影目标改为 `position + popupOffset` |
| `AnnotationLayer.tsx` | 新增选中态内容卡预览（消费已有 projCache） |
| `AnnotationCardChrome.tsx` | 新增 px 语义 `scaleMode` |
| `types/ModelAnnotationTypes.ts` | 新增 `popupWidth?: number` |
| `editor/editorTypes.ts` | 类型透传 |
| `editor/editorStore.tsx` | `placeAnnotationAt` 默认值 |
| 新增共享 `ContentCardBody` | 从 `PinContentPopup.renderBody` 抽出 |

**后端**：零改动
**引擎 mods**：零改动（**无 `_cb` 变更**）
