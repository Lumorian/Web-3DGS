# 标柱标注框 1:1 复刻 + 标签 3D 世界空间化 设计文档

日期：2026-08-30
状态：设计已确认（方案 P1 独立同步 WebGL 叠加层；范围=标签类全 3D 化，几何标注/数据屏不动；标注框文字=标题（空则编号）；双面渲染；双 Gizmo+数字输入）

## 1. 背景与目标

对标项目（SISPARK 空间现实可视化系统）中的标柱为「橙色半透明圆角悬浮标注框」（G1/G2/G3/G4/D3/C2…，白色楼栋编号居中、可透视下方楼体、小标签为深色半透明卡）。我方现状：

- 标柱（Pin）= 红色圆点+数字（2D 投影 DOM）；文字标牌/图片视频 = 固定像素 DOM 浮层
- Bug1：含图片的标柱位置会漂移（截图 #16/#17 两帧位姿不一致），不固定
- Bug2：标柱尺寸固定不变，不随视距缩放（截图 #19/#18 远近一致）

目标：
1. 标柱（含所有标签类型）渲染样式 1:1 复刻对标（橙色半透明圆角框等）
2. 修复 bug1/bug2（架构性消除 + 系统化调试确认）
3. 标签（图片/视频、文字标牌、标柱框）改造为 **3D 世界空间对象**：贴图作为 3D 面片材质，支持 XYZ 三轴位移、XYZ 三轴旋转 Gizmo，位姿随标注保存、全端复现
4. 测量/区域/楼栋框等几何标注、数据屏卡片、园区大屏 overlay **保持现有机制不动**

## 2. 关键决策（已确认）

| 决策点 | 结论 |
|---|---|
| 「数据卡片」 | = 标柱标注框本身（与二.3 同项，合并实现）；点击弹卡 UI 不在本轮 |
| 渲染架构 | **P1 独立同步 WebGL 叠加层**（透明 canvas 覆盖 viewer26 iframe，复用每帧矩阵在本地 three 场景渲染标签） |
| 3D 化范围 | 标签类全部：图片/视频（VideoTexture）、文字标牌（CanvasTexture）、标柱橙框（CanvasTexture）；几何标注/数据屏/大屏 overlay 不动 |
| 编辑交互 | 双 Gizmo（TransformControls：三轴位移 + 三轴旋转切换）+ 属性面板数字输入（位置/旋转°/世界尺寸）；「旋转模式」开关置于属性面板「三维位姿」分组内（不在左工具栏加重） |
| 初始朝向 | 保留「贴墙(法线)/广告牌/竖直」语义作初始朝向；**双面渲染**（背面可见） |
| 标注框文字 | annotation.title，空则显示 number（编号） |
| 世界尺寸 | 标柱框默认高 ≈2.2 模型单位（可编辑 worldSize），随视距正确透视缩放 |
| 位姿字段 | 新字段 `rotation:{x,y,z}°`、`worldSize:{w,h}`；旧数据无此字段 → 默认值回退（无迁移） |

## 3. 架构

```
viewer26 iframe（引擎，不动）
  │  camera:state（view/proj/modelWorld，已有桥）
  ▼
标签 3D 叠加层（新，全端共享组件 threeLabelOverlay.tsx）
  ├─ every frame: 同步 threeCamera/matrix ↔ 每标签 world transform
  ├─ 面片工厂：labelTextures.ts（橙框/深色小标签/文字卡 CanvasTexture；图片=IMGTex；视频=VideoTexture）
  ├─ 深度排序：按相机距离 painter 排序（半透明正确）；LOD 沿用 minDist/maxDist
  ├─ 命中：Raycaster → 选中；Gizmo 拖拽期间禁用画布交互
  └─ 编辑态：GizmoController.tsx（TransformControls translate/rotate 模式），写回 store
编辑器 EditorCanvas / 发布页 PublishedModelViewer / 画廊与展示页 AnnotationViewerOverlay
  └─ 三处接入同一叠加层；编辑态仅编辑器启用 Gizmo
标注数据：position(模型局部，既有) + rotation{x,y,z}(度) + worldSize{w,h} + 样式字段（labelStyle）
```

- 面片中心锚定于 position（世界矩阵 = model * local），不再有屏幕投影/法线倾斜 DOM 变换 —— bug 架构性消除。
- 遮挡：与现状同（无几何 raycast 的近似）；背面可见（DoubleSide）。
- 深度处理：每帧按相机距离降序渲染（painter's）；不写 depth buffer（避免与 iframe 底层混叠），叠加层 canvas `alpha: true`。

## 4. 样式复刻规格（1:1 基准，参照对标截图）

**大框（G1/G2/G3/G4 型）**
- 形状：圆角矩形，圆角≈12px（设计尺寸 260×90 基准，随 worldSize 缩放）
- 填充：`rgba(244,148,58,0.55)`（橙、半透明、楼体透出）
- 内描边：`rgba(255,166,87,0.95)` 2px 同圆角
- 外框：透明底、`rgba(255,166,87,0.85)` 1px 细描边矩形（留 ~8px 间距），可含双角标装饰（截图小字样）——实现时以截图比对微调
- 文字：白色、粗体、居中，字号≈26px（基准），`text-shadow: 0 1px 4px rgba(0,0,0,0.4)`
- 轻微整体发光（box-shadow 等效绘制进纹理）

**小标签（D3/C2 型）**
- 深色半透明圆角卡 `rgba(20,24,32,0.62)` + 橙描边 `rgba(255,166,87,0.8)`，白字居中

## 5. 数据与兼容

```ts
interface LabelTransform { rotation?: { x: number; y: number; z: number }; worldSize?: { w: number; h: number } }
// 写入标注（pin/text/media 通用）；pin 默认 worldSize {w:2.4,h:0.9}(基准比例 260:90)，text 沿用 decorFontSize 换算，media 由 mediaWidth/Height 换算（media 世界尺寸 = 设计px × 0.01 模型单位）
// 旧数据缺字段 → 渲染默认（无 migration）；导出/导入 JSON 原样透传新字段
```

- Gizmo 写回的 position 保持既有模型局部坐标语义（与拾取/存储一致）。

## 6. 编辑交互

- 选中标签类标注 → 叠加层出现 TransformControls（默认 translate 模式）
- 工具栏「旋转」开关（LeftToolbar 或属性面板勾选）→ rotate 模式（红绿蓝圆环，环绕世界轴）
- 属性面板新增分组「三维位姿」：位置 XYZ / 旋转 XYZ° / 世界尺寸 W×H 数字输入（含步进），实时写 `updateAnnotation`；与 Gizmo 双向同步（store 单一真源）
- 拖拽结束写 undo 快照（沿用 pushUndo 时机）

## 7. 失败与边界场景

| 场景 | 行为 |
|---|---|
| 叠加层 WebGL 初始化失败 | 错误边界内回落旧 DOM 标签渲染；**3D 层激活期间旧 DOM 标签渲染被压制**（双轨仅作降级备用，不并存显示） |
| 视频纹理未就绪 | 首帧显示占位色（深灰），就绪后替换 |
| GPU 内存/大贴图 | 纹理下采样至 ≤1024px，释放 old texture（unmount dispose） |
| 旧数据无 rotation/worldSize | 渲染默认：朝向按既有 mediaOrientation 语义（有 normal → 贴墙，否则 billboard，与字段默认 'wall' 一致）；尺寸取类型基准默认 |
| 遥远处标签 | 沿用 LOD（minDist/maxDist/全局 maxDisplayDistance）淡出 |
| Gizmo 与画布拖拽冲突 | 选中先 click 激活 → gizmo 拖动时按钮 canvas event 透传规则按 TransformControls 标准（gizmo 区域拦截、其他区域放行） |

## 8. 测试计划

- 单测（vitest）：`labelTextures`（橙框/深色卡/文字卡绘制到 CanvasTexture 的调用契约与参数）、新字段默认回退与序列化（`LabelTransform` merge）、Gizmo 数学（轴拖拽 → position 增量换算，纯函数化）
- E2E（Playwright，沿用基建）：编辑器添加图片/视频/文字/标柱 → 选中 → 位移 Gizmo 拖动 → 切旋转 Gizmo 拖动 → 数字输入微调 → 保存 → 刷新后位姿一致；远/近缩放正确（对比 #19/#18 反例）；发布页/画廊/编辑器三端可见且位姿一致；橙框半透明透视视觉与对标截图比对；回归 vitest/tsc/既有标注区域 91 用例
- bug1 专项：修复前先复现（截图 #16/#17 场景：添加图片标柱 → 旋转相机观察漂移）记录根因，再验证新 3D 路径无漂移；发布页/画廊只读态同验

## 9. 涉及文件

- 新增：`threeLabelOverlay.tsx`（叠加层/场景/每帧同步/面片工厂调用/深度排序/命中）、`labelTextures.ts`（CanvasTexture 工厂 + 样式规格参数）、`GizmoController.tsx`（TransformControls 封装、模式切换、手部交互）、`labelTransform.ts`（纯逻辑：默认值/merge/序列化 + 单测）
- 修改：`editor/EditorCanvas.tsx`（叠加层注入 + Gizmo 状态）、`AnnotationViewerOverlay.tsx`、`PublishedModelViewer.tsx`（叠加层接入）、`editor/PropertiesPanel.tsx`（三维位姿输入组 + 旋转模式勾选）、`editorStore.tsx`（undo 时机/字段透传——updateAnnotation 已支持任意 patch，预计零改或极小改）、`annotationTypeSchema.ts`（pin/text 渲染器迁移注释）、`AnnotationPin.tsx`（媒体分支仅保留作 3D 层降级回退）
