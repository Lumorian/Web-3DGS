# 热点标柱渲染宿主迁移设计（方案 A：引擎内渲染，根治视觉漂移）

- 日期：2026-09-06
- 状态：待评审
- 范围：pin / 文字卡 / 媒体（三类标签标注）的**渲染与锚定**迁移至 viewer26 引擎场景内；编辑器与发布页均生效
- 不在范围：rect / shape / measure / screen / hazard 标注（保持现有 DOM 渲染路线）；标注数据 schema、API、模板 0047、发布快照、undo/保存机制（完全不动）

---

## 1. 背景与目标

### 1.1 现象（用户确认，多环境复现）

放置热点标柱后，**旋转视角时标柱与地表明显错位（实测约 12 个世界单位）**。用户明确：视觉偏移绝对真实存在。

### 1.2 根因结论（本批次实测闭环）

1. **渲染链路本身正确**：引擎渲染矩阵 = 广播矩阵 = `modelWorld`（常量 R180），投影数学经 S0 自检（局部点 → 屏幕像素精确回映）。
2. **缺陷来自"跨界投影 + 拾取点悬空"的机制组合**：
   - 拾取器在边缘/半透明/掠射场景下取到的点可能悬空（已改为中心像素优先，部分收敛）；
   - 存量数据普遍悬空（实测 pin「1」偏 12 单位）；
   - 标柱渲染在前端（three/DOM 层），经 postMessage 桥接矩阵换算——**每次矩阵/数据版本的组合都可能引入新偏差**，验证成本高，用户已对此路线失去信任。

### 1.3 目标

**结构性根治**：标柱的视觉呈现、锚定、遮挡、点击全部在引擎场景内完成（与模型渲染同一帧、同一矩阵、同一场景树）——**机制上不存在"漂移"**。前端保留数据流与编辑交互（选中/Gizmo/面板/undo/保存）。

**不动**：`model_annotations` 数据 schema、API 提交格式、编辑器 store、0047 模板、发布页数据结构。

---

## 2. 现状与迁移边界

| 模块 | 现状 | 本次处置 |
|---|---|---|
| 位置数据 | 标注 `position` = 模型局部坐标 | 不变 |
| 渲染 pin/text/media | 前端 `ThreeLabelOverlay`（three.js 面片，逐帧桥接矩阵） | **退役**（改引擎内实体），保留作 Gizmo 宿主 |
| DOM 标签层（`AnnotationLayer` 的 pin/text/media 分支） | suppressLabelKinds 压制中 | **永久压制**（保留兜底） |
| rect/shape/measure/screen/hazard | DOM 渲染（各自 renderer） | 不动 |
| 放置 | 协议 `{type:'pick'}` → pick:result(局部) | 不变 |
| 拖拽 | `GizmoController`（three TransformControls） | 保留，附着对象改为"协议回写"（改小） |
| 引擎协议 | pick / normal:at / occlusion:check / snap:reanchor / media:upsert | 复用；media:upsert 归并入新 ann:sync |
| 官方 m04 标注系统 | 黑色圆点 + 单击 tooltip（不再满足产品语义） | 不复用实现，仅参考其机制（prerender 更新、DOM hotspot 点击、遮挡双层） |

---

## 3. 目标架构

### 3.1 概览

```
前端（EditorCanvas / PublishedModelViewer / 画廊 / 展示页）
 ├─ store.annotations（不变）——subscribe 增量生成 ann:sync 载荷
 ├─ 选中/面板/Gizmo/undo/保存（不变）
 └─ postToEngine: ann:sync | ann:select | ann:transform | pick | snap:reanchor
                              │
引擎（supersplat-viewer26，新 mods/m13-ann3d.js）
 ├─ Ann3D System：场景实体表（挂在 modelEntity 子节点 → 自动继承模型变换）
 │   每个标注 = Entity（position/rotation/scale=worldSize，模型局部）
 │   + front/back 两片 PlaneGeometry（双面文字正读）
 │   + 纹理：徽章/文字卡 dataURL（前端生成） | 媒体 dataUrl/视频（复用 media 纹理路径）
 │   + DOM hotspot（屏幕投影点击，机制同官方 m04）
 │   prerender 钩子：每帧姿态校正（文字水平/面向）+ LOD 可见性 + 遮挡衰减
 └─ 事件回传: ann:click{id}（点选）→ 前端选中/打开面板
```

### 3.2 引擎侧（`mods/m13-ann3d.js` 新增，index.html 以 `?_cb=20260908` 引入）

**协议（全部带 `★ PATCH(2026-09-07)` 标记，文档记录同步 CUSTOM_PATCHES 改动 12）**：

| 消息 | 载荷 | 说明 |
|---|---|---|
| `ann:sync` | `{items:[Ann3DItem]}` | 全量替换（加载/切换/保存后下发）；含删除（items 缺失即删） |
| `ann:select` | `{id\|null}` | 选中高亮（描边/滤镜色） |
| `ann:transform` | `{id, position, rotation, worldSize}` | gizmo 拖拽实况（前端换算后的局部值） |
| `ann:click` | `{id}`（引擎→前端） | DOM hotspot 点击 → 前端 handleSelect（编辑态） |

`Ann3DItem = { id, kind:'pin'\|'text'\|'media', position:[3], rotation:{x,y,z}(度,局部), worldSize:{w,h}, text?, labelStyle?, dataUrl?, mediaKind?, visible?, maxDist?, minDist? }`

**渲染与每帧处理**（`prerender` 钩子，等价 T3 现有语义逐条平移）：
- 世界位姿 = `modelEntity.getWorldTransform()` × 局部位姿（实体挂 modelEntity 子节点后由 PlayCanvas 层级自动完成——**核心不漂移点**）；
- 文字水平 / 面向：pin/text 徽章保留"D4 文字始终水平"（每帧按相机世界 up 在切平面投影校正）；media 保持 wall/billboard 既有语义（wall=rotation 原样；billboard=面向相机）；
- 双面片：front/back 两子实体，back = front × rotY(π)（D3 语义）；
- 尺寸：`worldSize ×（模型 scale 归一）`——语义"最终世界尺寸"（T1 契约，worldSize 恒定不随模型放大）；实现 = 实体 child 挂 modelEntity，其 scale = worldSize（若需要忽略模型 scale：对 worldSize 除以模型 scale 分量——设计为除以 `modelEntity.getScale()` 各分量取 max，保持恒定）；
- 可见性：`visible===false` 隐藏；`minDist/maxDist` LOD（相机距离，同 F-2 规则）；遮挡衰减：`occlusion:check` 引擎已有——渲染层软衰减 或 复用 m04 双层（base 正常 + 半透明 overlay 当被挡）——**首版选 m04 双层思路**（成熟、已被官方验证）；
- 点击：DOM hotspot（每帧 worldToScreen 定位，同 m04），编辑态才挂 click；
- 删除：实体+纹理 dispose（仿 mediaMeshes 清理路径）。

**纹理来源**：徽章/文字卡 `dataURL` 由前端生成（复用 `labelTextures.ts` 的 canvas 绘制 → `toDataURL`），引擎 `Texture.loadURL`；媒体复用现有 media 纹理逻辑（图片/视频）——m12 `media:upsert` 路径合并进 `ann:sync`（kind=media 时走原媒体实体流程）。

### 3.3 前端改动

1. **协议下发**（新 `useEngineAnnotationSync` 或在 `editorStore` 引擎同步 effect 内，替换现有 annotation:sync 占位）：
   - `store.subscribe(annotations)` → 防抖 100ms → `postToEngine({type:'ann:sync', items})`（items 含全部标签类）+ `{type:'ann:select', id}` 随选中变化；
   - 链路复用现有 `postToEngine`（iframe postMessage）与 `viewer:ready` 前置（engineReady 后驱动）。
2. **选中**：`handleLabelSelect`（EditorCanvas）不变；Gizmo 拖拽：
   - `GizmoController` 的 object 改用**交互代理**：拖拽起点照常（选中时发 `ann:select`；拖拽 realtime 发 `ann:transform`——前端仅在拖拽期计算局部增量（现有 worldDeltaToLocalDelta 数学直接复用）；
   - `onTransformEnd` 现有提交流不变（updateAnnotation → 自动保存 → ann:sync 全量刷新）。
3. **只读发布页/画廊/展示页**：同一 ann:sync 下发（无选中/Gizmo）；`suppressLabelKinds` 处理：标签类 DOM 不再渲染（恒压制），ThreeLabelOverlay 仅保留渲染选中框/Gizmo（编辑态）——其 pin/text/media 面片渲染代码**退役**（保留文件，注释标注）。
4. **放置流程**：不变（pick:result → pendingPick → 确认 → store → ann:sync 建实体）。

### 3.4 数据契约（明确不变项）

- `position`：模型局部坐标（模型矩阵 R180 等仍由引擎统一处理——实体挂 modelEntity 即继承）；
- `rotation.labelStyle.worldSize.text`：与 T1/T3 契约同字段；
- `normal`：保留（仅 media 贴墙历史字段；当前语义 rotation 恒 0，不参与渲染）；
- 存储/API/undo/模板：零改动。

---

## 4. 交互流程图（编辑态）

```
点模型放 pin：doPick(拾取) → pick:result(局部) → 弹窗确认 → store 更新
  → ann:sync（含新 pin）→ 引擎建实体(挂 modelEntity) → 渲染即贴面 ✅

旋转视角：引擎prerender 每帧更新实体世界位姿+文字校正 → 与模型同帧同矩阵 ✅

点选：引擎 hotspot DOM 点击 → ann:click → 前端 selectedIds/focusAnnotation
  → ann:select → 引擎高亮 → GizmoController 挂载（前端交互层）

拖拽：Gizmo 手柄拖拽 → 前端实时 ann:transform（局部增量，数学复用）
  → 引擎实体跟随 → 松手 onTransformEnd → updateAnnotation → 防抖保存 → ann:sync 全量

面板/undo/Ctrl+Z：纯前端（不变）→ 最终 ann:sync 输出画面
```

---

## 5. 错误处理与降级

- **引擎不可用（WebGL 失败/模型加载失败）**：标签类自动回退 DOM 兜底渲染（现有 DOM pin 渲染路径，与 P4 的 legacy 开关同一机制——`legacy=off` 仅在引擎可用时成立；引擎不可用即回落），保证"模型能看就能看标柱"。
- **纹理 dataURL 过大**：用现有媒体 50M 上限校验 + 徽章/文字卡为固定小尺寸（≤512px），无风险。
- **ann:sync 频率**：store 防抖 100ms 全量（≤200 条）——引擎侧 diff 由 id 集合做（新增建/删除 dispose/变更更新字段+重建纹理 key 相同不复用）——增量管理同现有 three 层 reconcile 思路。
- **回滚**：本轮不删 ThreeLabelOverlay/DOM 标签渲染代码，仅改为"默认不渲染"；发现问题可单开关回退（`VITE_ANN_RENDER_MODE=engine|legacy`）。

---

## 6. 测试策略

1. **纯函数单测（vitest，前端）**：ann:sync 载荷生成（position/rotation/worldSize 映射）、文字水平四元数延续既有测试；`labelTextures` 输出 dataURL 不变。
2. **引擎侧结构验证（E2E，扩展 `tmp/pin-db-check.mjs` 套路）**：
   - 放置后读引擎实体世界坐标 vs pick 点 → 偏差 = 0（同一坐标系）；
   - 旋转 0°/90°/180° 后实体世界坐标保持静止且与表面重合（re-pick 关联校验）；→ **漂移结构性消失的证据**；
   - hotpot DOM 点击 → ann:click 到达前端；
   - 遮挡时半透明衰减。
3. **回归**：vitest 标注集 222 例全绿；tsc 无新增错误；编辑器/发布页截屏对比（pin 贴面、文字正读、双面可读）。
4. **手测清单**：放置→旋转（0/45/90/180）→ 静止不动？；选中/Gizmo 拖动回写；面板改文字/大小；undo；发布页。

---

## 7. 实施阶段（每阶段可独立验收）

| 阶段 | 内容 | 验收 |
|---|---|---|
| P1 | m13-ann3d.js 骨架：ann:sync + Entity 管理 + 纹理（徽章/文字/媒体）+ 每帧姿态（文字水平/双面）+ DOM hotspot 点击 | probe-host E2E：ann:sync 下发 → 实体渲染贴面 → ann:click 回传 |
| P2 | 前端接 orchestration：EditorCanvas 发布 ann:sync + selected/高亮 + 放置链路打通（编辑器可编辑 pin 视觉=引擎） | 编辑器手测：放 pin、旋转、点选、面板改文字即时生效 |
| P3 | Gizmo 拖拽协议化（ann:transform）+ media 合并 | 拖拽移动/缩放即时生效；媒体卡与徽章同路径 |
| P4 | 发布页/画廊/展示页接入；DOM/THREE 旧渲染默认关闭（legacy 开关） | 四处渲染一致；回归测试全绿 |
| P5 | 文档（CUSTOM_PATCHES 改动 12 + 协议说明）；E2E 漂移验证闭环 | 结构验证报告：旋转 180° 偏差 = 0 |

## 8. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 引擎内文字水平/D3 双面/遮挡的数学与实现错误 | 纯函数先行+单测；每帧姿态逻辑先在前端测试载体验证再迁 |
| ann:sync 大集合性能 | 增量 reconcile（复用 rsync 想法：id diff）；纹理按 key 引用计数 |
| gizmo 拖拽与引擎实体不同步（跳回） | 拖拽期冻结引擎侧 ann:transform vs 每帧姿态 → 引擎侧对拖拽目标跳过每帧校正（FREEZE 语义平移） |
| 官方引擎升级 conflict | m13 独立 mods 文件 + CUSTOM_PATCHES 记录；协议前缀 ann:* 官方无冲突 |
| 回滚 | legacy/engine 双模式开关 |

---
*本文档由方案 A（渲染宿主迁移）设计；经用户批准后转入实施计划（writing-plans）。*
