# 发布页泼溅模型「径向扩散」入场动画 — 设计

日期：2026-09-15
状态：待评审

## 一、目标

只读发布页加载完模型后，泼溅模型从中心点按半径向四周扩散显形（"从中间显示再慢慢向四周扩散"），对标 B 站玩物 `w9pIwoTpHy92p4X2`（苏州人工智能产业园数字沙盘系统）。

**范围**：只作用于泼溅模型（Gaussian Splat）本身。建筑网格、标柱、UI 不在扩散范围内。

**播放范围**：只在只读发布页播放；标柱编辑器 `/admin/annotation-editor` 不播。

## 二、对标实现（参考，但不照抄）

对标项目用 `pc.createScript` 注册 `gsplatRevealRadial`，手动把自定义 GLSL 块写进 splat 材质的 `gsplatModifyVS` 着色器块，并**强制把 splat 切到 legacy 模式**（其属性 `forceLegacy` 的描述写明"必须为 true，逐帧动画才生效"）。

实际场景参数（★ 2026-09-16 复验：读它线上工程的 `2517209.json`，再在运行时读回脚本实例属性，两份一致）：`speed 16`、`acceleration 10`、`endRadius 500000`、`delay 0`、`oscillationIntensity 0.15`、`center [0,0,0]`、`forceLegacy true`。**只有单波**——早先记的"两段式：半径100/速度20/加速1 + 半径200000/速度2000/加速2"是错的，已作废。

> ★ 由此可算出对标时长：波前 `r(t) = 16t + 5t²`（局部单位），而其模型局部包围球半径 = `hypot(504.1, 223.9, 506.7) ≈ 749`（实测 mesh AABB 半尺寸）⇒ **扫过模型 ≈ 10.7s**。`endRadius=500000` 要 314s 才触达，等于永不结束。注意 `center` 属性文档写的是 "World-space"，但 `forceLegacy: true` 下着色器拿到的是**局部**坐标、它配的也是局部原点 `[0,0,0]` —— 这是对标自身的口径，别照搬（本引擎 unified 路径拿到的是世界坐标，见 §3.1）。

着色器块的语义（三个函数名/签名是**本引擎的注入契约**，不是某个示例文件定的 —— 早先写的"与官方 `reveal-radial.mjs` 一致"是误导，那是另一套实现）：

- `modifySplatCenter(inout vec3 center)`：超出半径的 splat 中心推到 `1e10`（等于隐藏）
- `modifySplatRotationScale(...)`：超出半径 `scale = 0`；半径内 0.5 单位过渡带做 `smoothstep` 淡出
- `modifySplatColor(...)`：本效果不用
- 边缘抖动：`sin(uRevealTime * 3.0 + center.y * 0.5) * uRevealOscillation`，让边界不是死板正圆

## 三、探针结论（已实测，决定了实现路径）

引擎 `v2.20.6`、`webgl=1`（发布页实际配置）。探针台在 `tmp/intro-probe/`（一次性，不入库）。

### 3.1 注入契约 — 走引擎原生 API，不走对标的改材质路线

- **`entity.gsplat.material` 是 `null`**。unified 模式下材质在系统侧，对标那种 `material.getShaderChunks().set(...)` 的写法在本引擎**不适用**。
- 正确路径：
  - 注入：`gsplat.setWorkBufferModifier({ glsl, wgsl })` —— 引擎按 `device.isWebGPU` 二选一，内部用 `hashCode(code)` 做缓存键
  - 传 uniform：`gsplat.setParameter(name, value)`
  - 摘除：`gsplat.setWorkBufferModifier(null)`
- **不需要 `workBufferUpdate = 2`（ALWAYS）**。实测 AUTO(0) 下 `setParameter` 即会触发 work buffer 重算并生效（全显半径 91309/140412 亮像素 → 极小半径 0）。
- 摘除干净：摘掉后再改半径**完全无效果**（全亮 115851，与未注入时同量级）。

### 3.2 ★ 坐标系 — 必须用世界空间

引擎源码里 `modifySplatCenter` 有**两个调用点，语义相反**：

- unified 的 GLSL/WGSL **计算**路径：`worldCenter = matrix_model * vec4(getCenter(), 1.0)` → 传进去的是**世界空间**坐标
- legacy **顶点着色器**路径：`modifySplatCenter(modelCenter)` → 传的是**局部**坐标

两个后果：一是同一份块在两种模式下语义不同（所以块必须与渲染模式配套，不能随手切换）；二是**必须记住走的是 unified 那条**，圆心按世界空间给。

实测判决（噪声无关，因为量级差异巨大）：

| `uRevealCenter` 取值 | 亮像素 |
|---|---|
| 局部 AABB 中心 | **0** |
| 局部原点 | 1608（偏移 dx 52.7 / dy 160） |
| 世界 AABB 中心（`sceneBound.center`） | 29021（偏移 dx 4.7 / dy 5.7，居中） |

**结论：`uRevealCenter` 与 `uRevealRadius` 都按世界空间给。** 因 `matrix_model` 含旋转与平移，该结论对所有 `modelTransform` 取值成立。

### 3.3 其它实测事实

- `viewer.app` 不存在，app 在 **`viewer.global.app`**；页面唯一外泄口是 `window.__ann3dBoot(viewer)`。
- `viewer.sceneBound` 是**加载期快照**（m10 只算一次，`:281-283`），实体事后位移不会更新。
- `models/*.splat` 在 viewer26 加载不了（用 `.sog`）。
- **headless 逐像素对比在本场景作废**：同一静止场景连拍两张差异 **25~29%**（软件 GL 下 splat 抖动），远大于任何待测效应。只能用阈值/零判据。

## 四、设计

### 4.1 配置

**模型级**：`metadata_json.renderConfig.intro`，后端 `backend/app/api/v1/models.py` 在既有 `renderConfig` 合并处加一项，与 `aerial`（`:627-630`）同款写法：

```jsonc
"intro": {
  "enabled": true,                 // 关掉该模型不播
  "delay": 0,                      // 秒：波出发前等待多久（DMH 属性原义）
  "speed": 0.009,                  // × boundRadius / 秒（★ 2026-09-17 由 DMH 归一值 0.0214 调低）
  "acceleration": 0.0157,          // × boundRadius / 秒²（★ 同上，由 0.0134 调高；speed:accel = 0.5723）
  "endRadius": 1.0,                // × boundRadius（波扫到包围球即完成）
  "oscillationIntensity": 0.0002,  // × boundRadius（DMH 0.15 ÷ 749，实际看不出来，仅保留公式形态）
  "bandWidth": 0.0007,             // × boundRadius（DMH 硬编 0.5 ÷ 749 ⇒ 近硬边；唯一的"手感"旋钮）
  "center": null                   // 世界坐标覆盖，null = 用模型 AABB 中心
}
```

> **★ 2026-09-16 三改（当前形态）**：**DMH 用的就是「距离遮罩」**，不是官方 `reveal-radial.mjs` 的「点阵波 + 抬升波」—— 查它线上工程 `2517209.json` 的场景数据与 `__game-scripts.js` 已确认（属性 `speed16 / accel10 / endRadius500000 / delay0 / oscillationIntensity0.15`，着色器块就是 `length(center - uRevealCenter)` 的简单遮罩）。第二版误把**官方引擎示例**当成了 DMH 的实现，整块已撤回；初版其实已是 DMH 的忠实移植，真正的差距在**参数**。
> ★ **"太快了" = 时长差**：DMH 波前 `16t + 5t²`（局部单位），其模型局部包围球半径 ≈ **749**（实测 mesh AABB 半尺寸 `[504.1, 223.9, 506.7]`）⇒ 扫过模型 **≈ 10.7s**；第二版只有 2.74s，**快了约 4 倍**。归一化后：`speed = 16/749 ≈ 0.0214`、`accel = 10/749 ≈ 0.0134`。
> ★ 另两点：① DMH 的 `endRadius=500000` 要 314s 才触达 ⇒ 它永不"结束"，波只是一直往外扩；我们为摘 modifier 取 `1.0R`（可见部分等价）。② 它的边缘带是**硬编的 0.5 局部单位**（≈ 0.0007R，近硬边），抖动 `0.15/749` ≈ 看不见 —— 第二版给到 `0.06R` / `0.04R`（分别厚约 90 倍 / 大 200 倍），那是另一种观感。
>
> **★ 2026-09-17 节奏再调（当前默认值）**：用户看过之后要求「**起步放慢、收尾放快**」。把 `speed 0.0214 → 0.009`、`acceleration 0.0134 → 0.0157`（**总时长刻意不变**，仍 10.72s）：起步速度慢 2.4 倍、末端 `0.165 → 0.178 R/s`、加速比 `7.7× → 19.7×`。推导：总时长不变时 `a = 1/(0.5t² + k·t)`（`k = v/a`），取 `v0 = 0.009 ⇒ k = 0.5723 ⇒ a = 0.0157`；上面那套 DMH 归一值退为"照抄对标的基准线"。
> **★ 同轮实测的取舍（想改 endRadius 前先读）**：本模型半尺寸约 `20.9 × 16.0 × 11.7`，最长半轴只有 **0.727R**（R 是 AABB 角点对角）⇒ 波在 **~8.9s** 就扫完模型，**最后 ~1.8s（17%）画面不再变化**。把 `endRadius` 收到 `0.85R` 可砍掉这段空转（总时长→9.0s），代价是 >0.85R 的 splat 在收尾瞬间一起冒出（突变）—— headless 验不了，故本轮刻意保留 1.0R。

**所有空间量一律用比例**，运行时乘 `boundRadius = viewer.sceneBound.halfExtents.length()`（抖动与带宽则乘*当前半径*）。理由：对标那组硬编数值（半径 100 / 200000、带宽 0.5 世界单位）只对那一个模型成立，换模型就废——带宽会退化成硬边，抖动会小到看不见。

默认节奏：**总时长 ≈ 10.7s**（= DMH 波扫过它自己模型所需的时间；本机 R=28.809 实测 10.72s）。

**页面级**：`AnnotationLayer.tsx` 只在**非 `editable`** 时给 iframe URL 拼 `intro=1`；编辑器不拼 → 天然不播。引擎侧启动条件：`intro=1 && settings.intro?.enabled !== false`。

### 4.2 引擎侧：新模块 `mods/m14-intro.js`

不动 m10/m13 的既有逻辑，只新增文件 + `index.html` 一行 `<script>`。

- **启动点（★ 2026-09-15 修复波改为两步注入）**：① 一拿到 `viewer.modelEntity.gsplat` 就注入块 + 半径 0 —— **早于 `modelLoadedFinal`**（半径 0 不需要正确的圆心/半径，故不必等 `sceneBound`；实测不阻塞加载：`modelLoadedFinal` 仍照常变 true、资产正常 loaded、无 pageerror）；② 等 `viewer.sceneBound` 就绪后补 `center`/`boundRadius`/`band` 再启动状态机（此时相机已还原、模型已就绪、`autoRender` 已置 false）。两步各有 60s 上限；任何放弃/异常路径都必须摘块 + 关 `__ann3dIntroGate`（否则门控恒真 = 整页空白）
- **推进**：`app.on('framerender')` 累加时间；**每帧必须 `app.renderNextFrame = true`**，否则按需渲染下动画会停（m13 已有同款范式）
- **状态机**（照对标）：`delay` → 第一段半径增长 → 可选 `phasePause` → 第二段半径增长 → 完成
- **uniform**：`uRevealRadius`(世界单位) / `uRevealCenter`(世界坐标) / `uRevealOscillation` / `uRevealTime` / `uRevealDone` / `uRevealBand`(过渡带宽度，世界单位 = `bandWidth` × **当前半径**)
- **收尾**：完成后先 `uRevealDone = 1`（块整体早退，零开销）再 `setWorkBufferModifier(null)` 摘除，并解绑 `framerender` 监听
- **兜底**：`setWorkBufferModifier` 不存在、无 `gsplat` 组件、`sceneBound` 非法（NaN/0）或 60s 未就绪时**放弃动画**（摘块 + 关 `__ann3dIntroGate`）—— 不能让动画故障导致黑屏，更不能留下「门控恒真」的整页空白
- **两份着色器**：GLSL 与 WGSL 都写（引擎按设备二选一）；两版坐标系一致，均为世界空间

半径与抖动的关系：`effectiveRadius = uRevealRadius + sin(uRevealTime*3.0 + center.y*0.5) * uRevealOscillation`

### 4.3 标柱门控（已定）

标柱是挂在模型实体下的**独立几何**，不受 splat 着色器影响 → 默认会"模型没长出来，标柱先飘在空中"。

**决定：标柱延迟到扩散结束后再显。**

机制：m14 在 `viewer` 上放一个标记（如 `viewer.__introRevealActive`），扩散开始时置真、结束时置假/删除。m13 在每帧 `updateAll` 里读它。

**关键约束：门控只能"抑制"，不能"强制显示"。** m13 自己也会因 LOD / 遮挡等原因隐藏标注（`applyMaterialState`、`updateEntry`），所以正确写法是把门控**与**进 m13 自己的可见性判定：

```js
entity.enabled = <m13 自己算出的 shouldShow> && !introActive;
```

绝不能写成"门控结束就 `enabled = true`"——那会覆盖 m13 的 LOD/遮挡判定。标记不存在时（无入场动画的页面，如编辑器）该门控完全不介入，行为零变化。

标柱出现时机与 m13 既有的 `ann:sync` 重放机制天然兼容：扩散期间若 `ann:sync` 才到，新建的标注实体同样会被这一条 AND 条件压制。

### 4.4 缓存版本

**引擎模块 `_cb`（`index.html` 的各 `<script src>`）与页级 `_cb`（前端拼 iframe URL 的地方）必须同步 +1**：`backend/static/supersplat-viewer26/index.html:586-599` 与 `node_modules/web-frontend/src/components/annotation/AnnotationLayer.tsx:102`。**2026-09-15 修复波补齐另外两个入口的页级 `_cb`**：`showcase/pages/ShowcasePage.tsx` 弹框 `iframeSrc` 与 `pages/Gallery/GalleryPage.tsx` 的 `buildViewerSrc`（此前只有 `AnnotationLayer.tsx` 设页级 `_cb`，这两处靠后端给 `.html/.js` 发 `no-cache, must-revalidate` 兜住 —— 代理/CDN 一旦忽略该头，旧 `index.html` 引用 pre-m14 的模块 URL 会让入口静默不播）。不同步会导致旧 HTML 配新前端（历史踩过：标签静默消失）。

## 五、验证

- **引擎侧阈值判据**（噪声无关，可 headless）：半径极小时画面亮像素必须 `= 0`；半径 ≥ 1.05×boundRadius 时必须 ≈ 全显；中间半径必须落在两者之间且单调。摘除后改半径必须无效果。
- **观感与性能只能真浏览器看**：headless 软件 GL + rAF 上限 + 25~29% 像素噪声，测不了流畅度。交付时请真机确认节奏与抖动强度。
- 回归面：只新增模块与配置读取，不改 m10/m13 渲染路径；需确认编辑器（不传 `intro`）行为零变化。

## 六、明确不做（YAGNI）

- 不做全屏径向擦除遮罩（用户已排除）
- 不做建筑网格/标柱的逐物体扩散（用户已排除）
- 不做编辑器的预览按钮（用户已排除：只读页播、编辑器不播）
- 不提供前端 UI 配置面板；先走 `renderConfig.intro` JSON，需要时再做（与 `aerial` 当初一样）

## 七、待确认

> 2026-09-15 收口：本节原为「各入口要不要传 `intro=1`」的待确认清单，现已由实现 + 逐入口审查（Task 6）取代。以下为最终结论。

### 7.1 逐入口最终判定：哪些传了 `intro`、哪些没传及原因

判定原则：**只读发布页播，编辑器不播**；「用户主动打开模型去看」→ 接，「hover / 预览」→ 不接。

| # | 入口 | 位置 | 判定 | 理由 |
|---|---|---|---|---|
| 1 | `/view/:modelId`（发布交付页） | `components/3d/annotations/PublishedModelViewer.tsx:160-172`（`<Viewer26Iframe>` = `components/annotation/AnnotationLayer`） | **接** | 首要入口：用户主动打开模型的只读交付视图。该 iframe 路径硬编码 `/app/supersplat-viewer26/index.html`（`AnnotationLayer.tsx:141`）——**唯一**带 m14 的引擎 → 动画真能播。用显式 `intro` prop（**非** `editing`：`editing` 已被排除在 iframe URL 之外，动它会重建 iframe） |
| 2 | `/showcase` 弹框（点卡片后的全屏详情浮层） | `showcase/pages/ShowcasePage.tsx:645`（`ModelPreviewModal` 的 `iframeSrc` useMemo） | **接** | 全屏详情浮层 = 主动打开。列表卡片 `ModelCard` **不渲染 iframe**（悬停预加载走共享 `Base3DViewer` 槽位）→ 此处不可能出现「hover 就播动画」 |
| 3 | `/gallery` 弹框（卡片「🔍 查看详情」） | `pages/Gallery/GalleryPage.tsx:1527`（弹框实例传 `intro`）→ `:346/:655` → `buildViewerSrc` `:165/:206` | **接**（但当前**惰性**，见 7.2） | 全屏详情浮层 = 主动打开。同组件也用于网格 hover → 必须用**显式 prop**（默认 `false`）只在弹框实例传，网格实例不传 |
| 4 | `/gallery` 网格卡片 hover 预览 | `GalleryPage.tsx:292`（`GalleryHoverCard` 内 `GalleryStreamCard`） | **不接** | hover 预览不是「打开」，每次划过重播 5s 动画是噪声。已用运行时负判据锁住（网格 hover iframe 不带 `intro`） |
| 5 | `/supersplat-gallery` 卡片（hover 预览 / CSS 全屏展开） | `pages/SuperSplat/SuperSplatGalleryPage.tsx:37-125`（`Hover3DPreviewCard`）`:608` | **不接** | iframe 在卡片 mount（hover 激活）时挂载且 **src 永不改变**；「展开」只加 CSS 类 `sg-expanded` + postMessage 恢复镜头，**复用同一 iframe 实例、不重载** ⇒ 接线必然让动画在 **hover 时**播（规则明令不接），而展开时反而**不会**重播（无二次加载）→ 接线既违规又无收益 |
| 6 | `/` 首页 hero 轮播 | `pages/Home/HomePage.tsx:330`（`StreamModelCard`） | **不接** | 派发规则**点名**该组件属 hover/预览一类；且它是**自动轮播**，每个模型切换都重播一遍，不是用户主动打开。本机首页未渲染 hero 卡片 → 运行时不可达（SKIP），仅源码级确认（本任务未改 `StreamModelCard`，它也不接受 `intro`） |
| 7 | 编辑器 `EditorCanvas` / `ModelAnnotationEditor` | `annotations/editor/EditorCanvas.tsx`、`annotations/ModelAnnotationEditor.tsx` | **不接** | 编辑器不播是用户裁定；两处都不传 prop → **天然满足，零改动**。运行时取证（Task 5 `editor-check5`，6/6）：iframe URL 无 `intro`、`window.__introState() === null`、3 根真实标柱 `enabled === true` |

### 7.2 ★ 运维事实：运行时解析引擎的弹框（`/gallery`、`/showcase`）上的 `intro=1` 当前是**惰性的**

各入口解析到的**不是同一个引擎**：

- `/view`：iframe 路径在 `AnnotationLayer.tsx:141` **硬编码** viewer26 → 带 m14。
- `/gallery`、`/showcase`、`/supersplat-gallery`、`/`：走统一版本解析层 `resolveViewer`（优先级：`?engine=` > 菜单 > 模板 > **后台全局 stable** > 内置兜底，见 `core/template/resolveViewer.ts:8`）。`/showcase` 弹框的 iframe 前缀同样来自它（`showcase/pages/ShowcasePage.tsx:582` 的 `viewerBase` state + `:591` 的 `resolveViewer(...)`）——**它的引擎是运行时解析的，部署环境同样可能指到旧副本**。本机后台全局 stable 实测 = `iframe @v1.0.0`，物理路径 **`/app/_clones/iframe-stable/index.html`**。

该副本由后端**渲染引擎副本（clone）功能**管理：`POST /api/v1/render-engines/{id}/clone`（`backend/app/api/v1/render_engines.py:528`），物理复制 viewer 目录到 `backend/static/_clones/{key}/` 并注册新引擎记录。本机该副本目录下**只有 `index.js`，没有 `mods/` 目录**（连 m13 都没有），`index.html` 里 `m14` 出现 **0 次**。

⇒ **后果：`/gallery`、`/showcase` 弹框上的 `intro=1` 目前对引擎是无副作用的多余 query —— 引擎无 m14，静默忽略，不报错（已实测：该 iframe 正常加载、无 pageerror）。即这两处接线当前是「惰性」的，那里不会播动画。**

⇒ **要让它生效属引擎绑定 / 运维范畴**，超出本功能允许改动范围（禁改引擎与后端）。需按运维流程**刷新该副本**（重新 clone 该引擎，或把后台全局 stable 指向带 m14 的引擎）后才生效。

⇒ **刷新后必须把这两个入口的验证判据升级**：从「弹框 iframe URL 带 `intro=1`」升级为「**弹框内看到 `[intro] 块已注入`**」（probe8 已有该段代码，只需把 urlPart 换到弹框那条）。**这条口径对 `/showcase` 弹框同样成立**——它的引擎由运行时 `resolveViewer` 解析，部署环境可能指到不含 m14 的旧副本；**不要据「URL 带参」认为该入口已生效，也不要据「没播」认为整条链路坏了。**

### 7.3 WGSL 仍为 `null`（未验）

`m14-intro.js:94`：`gs.setWorkBufferModifier({ glsl: CHUNK_GLSL, wgsl: null })`（源码注释：「WGSL 未验：先给 null → WebGPU 上不播也不报错」）。所有探针都在 `webgl=1`（发布页实际配置）下跑。**在 WebGPU 设备上这等价于不播动画（但也不会报错）**。若确有 WebGPU 入口需要播，须另写 WGSL 块并用支持 WebGPU 的真实浏览器单独验证。

### 7.4 后续项（交付时未完成，明确记录，不假装已完成）

1. **真机观感确认与默认值定稿（计划 Task 7 Step 1/2）尚未执行**：headless 下软件 GL + rAF 上限 + 25~29% 帧间噪声，测不了观感与流畅度，这两步**必须由人用真实浏览器完成**。因此 `DEFAULTS` 的数值（0.3s 延迟 + 第一段 1.17s + 第二段 3.5s ≈ 5s 总时长）目前是**「尚未被观感推翻的默认值」**，不是「已按观感定稿」；（页级 `_cb` 已随 2026-09-15 修复波升到 `20260952`——那是与观感无关的代码修复，`DEFAULTS` 本身仍未定稿。）
2. **性能未测**：headless 测不了帧率。每帧主成本是 `setParameter` 触发的**工作缓冲全量重算**（O(N) splats）——与带宽无关，所以第一个可调项是**降低参数推送频率（每 N 帧推一次）或缩短动画时长**；`bandWidth: 0` 只省一个 `smoothstep`，不对症。
3. **弹框海报/加载遮罩消失时机与扩散起止的时序**未做像素级取证（只用「日志先后」间接看过），建议并入第 1 条的真机观感验收一起看。
4. **首页 hero 的判定无运行时取证**（本机无 hero 卡片）：判为「不接」的依据是派发规则明文点名 + 源码未改。若用户环境首页有 hero，请确认「首页不播」确实是想要的。
5. `models/*.splat` 无法在 viewer26 加载（探针发现），与本功能无关，但会挡住用 `.splat` 资产的本地复现。
