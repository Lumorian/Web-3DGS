# 官方引擎自研改动记录（CUSTOM_PATCHES）

> **目的**：记录我们对官方 PlayCanvas supersplat viewer26 引擎的**自研改动**，便于官方升级时 diff 对比 + re-apply。
>
> **范式**：实验界面 / Showcase / SogLabView 等外层 UI 是**独立模块，只读调用官方引擎**。引擎本身有少量**直接改动**（标记为 `★`），本文件完整记录。
>
> **⚠ 物理模块化拆分（2026-08-25）**：`index.js` 已按原行号**物理拆为 `mods/` 下 13 个文件**（vendor-engine + M01~M12），由 `index.html` 用经典 `<script>` 顺序加载、共享全局作用域。**二开直接编辑对应 `mods/*.js` 即可，无需再跑 merge_back。** 旧单文件已重命名为 `index.bundle-legacy.js` 作回滚备份。

---

## 引擎版本基线

| 项目 | 值 |
|------|-----|
| 来源仓库 | `playcanvas/supersplat` |
| 克隆 commit | `b9e3cb6` (v2.32.3) |
| 引擎物理拆分产物 | `supersplat-viewer26/mods/` (vendor-engine.js + m01~m12，共 13 文件) |
| 引擎 HTML | `supersplat-viewer26/index.html` |
| 权威原始 bundle 备份 | `supersplat-viewer26/index.bundle-legacy.js`（拆分脚本输入源） |
| 文档创建日期 | 2026-08-04 |

---

## 模块物理拆分映射（自研改动落在哪个文件）

| 改动 | 落在模块文件 | 原始行号区间 | 说明 |
|------|------|------|------|
| 改动 1 相机提前 | `mods/m10-renderer.js` | 88483-88513 | M10 渲染后处理/主查看器 |
| 改动 2 LOD 锁定 | `mods/m10-renderer.js` | 88582-88597 | 同上 readyHandler 内 |
| 改动 3 postMessage 协议 | `mods/m12-entry.js` | 89735-90130 | M12 主入口/消息协议 |
| 改动 4 SplatParser | `mods/m10-renderer.js` | GSplatHandler 区 | 同上 M10 |
| 改动 5 桥接协议 | `mods/m12-entry.js` + `index.html` | main() 区 | M12 主入口 + html 缓存参数 |
| 改动 6 SPZ 解压 | `mods/m12-entry.js` | main() 内 app.start() 后 | M12 主入口 |
| 改动 18 入场扩散动画 | `mods/m14-intro.js`（新增模块） + `mods/m13-ann3d.js`（标柱门控） + `mods/m12-entry.js`（挂接） + `index.html` | —（非原 bundle 拆分产物） | 泼溅模型径向显隐；扩散期间抑制标柱 |

> 拆分边界：L0 内核(1~78330)→`vendor-engine.js`（基本不碰）；M01~M12(78331~90976)→`m01-input.js`~`m12-entry.js`。
> 各 `mods/*.js` 文件头注释标注「原始范围: index.js 第 X~Y 行」。
> ★ **M13 / M14 为自研新增模块**（不在原 bundle 拆分边界内 → 原行号区间记为「—」）：`index.html` 在 m12 之后追加
> `<script src="./mods/m13-ann3d.js">` / `<script src="./mods/m14-intro.js">` 顺序加载，共享全局作用域。

---

## 改动清单（共 17 处，全部带 `★` 标记）

### 改动 7：代码审查修复批（★ 2026-09-04）

**文件**：`mods/m12-entry.js` + `index.html`
**原因**：2026-09-04 代码审查发现改动 3/5 相关代码存在引擎 API 误用与未定义符号，逐项修复（结论均经 vendor-engine.js 源码核对）：
1. `worldNormalToLocal` 使用不存在的 `Mat4.getRotation()`（引擎标准为 `Quat.setFromMat4(mat)`）→ 改为副本 `new Mat4().copy(...)` + `setFromMat4`，返回值与先前一致（世界法线→模型局部）。
2. `worldPointToLocal` 对 `getWorldTransform()` **原地** `invert()` —— 引擎方法返回内部缓存矩阵引用（脏时才重算），原地求逆会把模型的世界矩阵翻转为逆矩阵且永不重算 → 模型以逆矩阵渲染（镜像/翻转）、`camera:state` 的 `modelWorld` 广播同步污染（每次 pick/hover 触发）。修复：`new Mat4().copy(...).invert()`（与 `broadcastCameraState` 中 `wtm.clone().invert()` 写法一致）。
3. `_syncMediaTransform` 使用不存在的 `Mat4.transformDirection()` → 改为 `transformVector()`（方向变换不带平移，语义正确）。
4. 补定义 `parseHexColor`（引擎无此符号亦无 `Color.fromHexString`；此前 background color/gradient 与 decoration fog 指令一到即 `ReferenceError` 被 catch 吞掉）——支持 `#rgb` / `#rrggbb` / `#rrggbbaa`。
5. `doPick` 降级路径把 `BoundingBox.intersectsRay` 的 **boolean 返回值**当作命中点：命中点实际经 out 参数回填，此前场景包围盒降级永远 `pick:error 'no surface hit'` → 修复为保留 out 参数点。
**注意**：m12-entry.js 在原「改动 3/5」基础上多次迭代（8/30~9/1：媒体贴墙 `_syncMediaTransform` 每帧同步、`worldPointToLocal`/`worldNormalToLocal` 局部坐标化、walkSpeed/focus/worldToScreen/annotation:sync/background/decoration 等协议块），均为已开 ★ 自研功能，但此前未更新本文档 —— 自今日起提醒：**升级引擎 re-apply 时以上块（含 m12 中全部 postMessage 协议）必须一起保留对应实现**。`index.html` 的 `?_cb` 本次升到 `20260904`（同步 `m12-entry.js` 改动）。

### 改动 6：注册 .spz 压缩格式支持（★ 2026-08-25）

**文件**：`mods/m12-entry.js`
**位置**：`main()` 内 `app.start()` 之后、`loadGsplat()` 调用之前
**原因**：官方 SuperSplat 的 `GSplatHandler._getParser()` parsers 表只有 `ply/splat/sog/json/octree`，**缺少 `spz`**。`.spz` 文件（gzip 压缩的 splat 数据）fallback 到 PlyParser → `readPly()` 检查 PLY magic header → 不匹配 → **卡住 40% 进度条永远完成不了**。
**改动**：
1. 在 `GSplatHandler.parsers` 表中注册 `spz` 键
2. 包装 SplatParser：先通过 `DecompressionStream('deflate-raw')` inflate 解压，再用原始 SplatParser.load 处理解压后的数据
3. 解压过程分两段上报 progress（30% + 60%），避免进度条跳变

**自研代码块**：
```js
// ★ [PATCH] 在 app.start() 之后立即执行
(function _patchSpzSupport(_app) {
    const handler = _app.loader.getHandler('gsplat');
    if (!handler || !handler.parsers) return;
    const inflate = async (compressed) => {
        const ds = new DecompressionStream('deflate-raw');
        const out = new Blob([compressed]).stream().pipeThrough(ds);
        const ab = await new Response(out).arrayBuffer();
        return new Uint8Array(ab);
    };
    const splatParser = handler.parsers.splat;
    if (!splatParser) return;
    handler.parsers.spz = {
        ...splatParser,
        load: async function(url, callback, asset) {
            // fetch → inflate(解压) → 构造 fake Response → splatParser.load()
            // （完整实现见 m12-entry.js）
        },
        open: splatParser.open.bind(splatParser)
    };
})(app);
```

**re-apply 提示**：升级 bundle 后若 `.spz` 又卡 40% → 在 `m12-entry.js` 的 `main()` 函数内 `app.start()` 后搜索 `_patchSpzSupport` 确认存在。

---

### 改动 5：标注编辑器桥接协议（★ 2026-08-24）

**文件**：`mods/m12-entry.js` + `index.html`
**位置**：`main()` 内 message handler 附近 + 初始化流程末尾
**原因**：官方 viewer26 没有暴露相机矩阵/模型矩阵/鼠标拾取给父页面；标注编辑器需要在 iframe 外层用 three 投影渲染 pin，且鼠标点击模型表面时必须把三维局部坐标回传。
**改动**：
1. 新增 `broadcastCameraState()`：从 `camera.camera` 读取 `viewMatrix`、`projectionMatrix`、`position`，从 `viewer.modelEntity` 读取 `modelWorld` 矩阵，按 `camera:state` 消息 postMessage 给父页面。
2. 监听父页面 `camera:subscribe` 开关；开启后在 `framerender` 钩子里每帧广播。
3. `doPick()` 在 `pointerdown` 时做射线检测，把命中点从世界坐标转模型局部坐标，以 `pick:result` 回传。
4. 新增 `doHover()`：鼠标移动时持续射线检测，以 `pick:hover` 回传当前表面坐标（调试用）。
5. 启动后定时重发 `viewer:ready` 直到收到 `camera:subscribe`，防止父页面监听挂载晚于 iframe 加载。
6. `index.html` 各 `<script src="./mods/...?_cb=20260904">` 带 `_cb` 缓存击穿参数。

**关键注意**：`Viewer` 类只有 `global.app`，没有 `app`；所有 `viewer.app` 必须改为 `viewer.global.app`，否则 `TypeError: Cannot read properties of undefined (reading 'on')`。

**re-apply 提示**：升级 bundle 后搜索 `viewer.app` 并全部替换为 `viewer.global.app`；在新 `main()` 末尾保留 `camera:subscribe` / `pick` / `frame` message handler + `viewer:ready` 重发逻辑。

---

### 改动 4：补注册 Antimatter15 .splat Parser（★ 2026-08-24）

**文件**：`mods/m10-renderer.js`
**位置**：`GSplatHandler` 类定义前（~`class SplatParser` 起始） + `GSplatHandler.constructor` 的 `this.parsers` 表
**原因**：官方 SuperSplat **编辑器**通过 `@playcanvas/splat-transform` 支持 .splat（Antimatter15 32B/点），但 **viewer26 bundle 的 GSplatHandler 只注册了 ply/sog/json/octree 4 个 parser，漏了 splat** → `.splat` 文件落入 `parsers.ply` fallback（PlyParser 按 PLY 文本解析二进制 → 卡 40%~78% 进度条 → 黑屏）。
**改动**：
1. 新增 `class SplatParser`：`fetch(url.load)`（fetch 默认 arraybuffer，绕开 `Http._guessResponseType` 因 `.splat` 不在 `binaryExtensions` 而按 TEXT 请求的问题）→ 按官方 readSplat 语义解析 32B/点：
   - pos 3×f32 (offset 0-11) → `x/y/z`
   - scale 3×f32 (offset 12-23) → **`Math.log()` 转 log** → `scale_0/1/2`
   - rgba 4×u8 (offset 24-27) → `f_dc_0/1/2 = (c/255-0.5)/SH_C0` + `opacity = logit(a/255)`
   - rot 4×u8 (offset 28-31) → `(v/255)*2-1` 归一化四元数 → `rot_0..3`（长度 0 兜底 identity）
   - 构造 `GSplatData([{name:'vertex', count, properties}])` → `reorderData()` → `new GSplatResource(device, data, {prepareCenters:true})` → `callback(null, resource)`；`asset.fire("progress", size, size)` 让进度条走满
2. `this.parsers` 表插入 `splat: new SplatParser(app, 3)`（ply 之后）

**re-apply 提示**：升级后若 bundle 又出现 `.splat` 卡进度条黑屏 → 检查 `GSplatHandler.constructor` 是否缺 `splat:` 项；对照本改动 1 重新插入 SplatParser 类。

---

### 改动 1：相机第一帧提前应用（解决跳变）

**文件**：`mods/m10-renderer.js`
**位置**：`~88483-88513`（`this.cameraManager = new CameraManager(...)` 之后）
**原因**：原官方在 `readyHandler`（`loading===0`）才 `restoreCameraState` → 加载全程用 CameraManager 自动 fit 近景（萎缩一团），加载完硬跳到 DB 镜头 → 闪烁跳变。
**改动**：在 `cameraManager` 创建**后立即**同步应用 `config.camera`（来自 URL `?camera=` 参数），使第一帧即正确位姿。

**自研代码块**（需 re-apply）：
```js
// ★ Option A（提前应用镜头，复刻官方一致性）：
if (config.camera) {
  try {
    if (config.camera.p) {
      restoreCameraState(this.cameraManager, state, {
        position: config.camera.p, angles: config.camera.a ?? [0, 0, 0],
        distance: config.camera.d ?? 1, fov: config.camera.f ?? 60,
        mode: config.camera.cm ?? 'orbit'
      });
    } else if (config.camera.position && config.camera.angles && config.camera.distance) {
      restoreCameraState(this.cameraManager, state, {
        position: config.camera.position, angles: config.camera.angles,
        distance: config.camera.distance, fov: config.camera.fov ?? 60,
        mode: config.camera.mode ?? 'orbit'
      });
    } else if (config.camera.position && config.camera.target) {
      const _pos = new Vec3(...config.camera.position);
      const _tgt = new Vec3(...config.camera.target);
      this.cameraManager.camera.look(_pos, _tgt);
      this.cameraManager.snap();
    }
  } catch (e) {
    console.error('[engine] ❌ 提前应用 camera 失败:', e);
  }
}
```

**对应 URL 参数解析**（在 `index.html:48-60`）：
```js
// ★ Option A：读取 ?camera= 参数，在 viewer 初始化时恢复保存的镜头
camera: (() => {
  const v = url.searchParams.get('camera');
  if (!v) return null;
  try { return JSON.parse(v); } catch (e) { return null; }
})(),
```

---

### 改动 2：LOD 锁定参数（非流式模型直接渲染终态）

**文件**：`mods/m10-renderer.js`
**位置**：`~88582-88597`（`readyHandler` 内）
**原因**：非流式模型要求"直接渲染不要渐进 LOD"，需锁最高 LOD；流式模型绝不可锁（否则萎缩一团）。
**改动**：新增 `config.locklod`（来自 URL `?locklod`）分支控制。

**自研代码块**（需 re-apply）：
```js
// ★ LOD 锁定（仅非流式模型）：config.locklod 为真时才强制锁最高 LOD。
if (config.locklod) {
  const _lodLevels = results[0]?.gsplat?.resource?.octree?.lodLevels;
  if (_lodLevels) {
    gsplatComponent.lodRangeMax = gsplatComponent.lodRangeMin = _lodLevels - 1;
  }
} else {
  console.log('[engine] 🌊 不锁 LOD（流式/未请求 locklod），自然流式到终态');
}
```

**对应 URL 参数解析**（在 `index.html:64`）：
```js
locklod: url.searchParams.has('locklod'),
```

---

### 改动 3：postMessage 进度/截图协议（前端通信）

**文件**：`mods/m12-entry.js`
**位置**：`~89735-90130`（`_postToParent` 函数 + 引擎初始化内上报 + message handler）
**原因**：官方引擎只发基础事件，我们的 ShowcasePage / SogLabView 需要进度条、首帧通知、截图、镜头保存回传。
**改动**：新增 `_postToParent` 辅助函数，在引擎初始化流程中上报 `viewer-loaded` / `viewer:progress` / `viewer:first-frame` / `viewer:ready`，并监听父页面 `camera-saved:` / `thumbnail-captured:` 等协议。

**自研代码块**（需 re-apply，节选关键结构）：
```js
// ★ 引擎向父页面（ShowcasePage）上报进度的辅助函数。
const _postToParent = (msg) => {
  try {
    if (typeof msg === 'string') parent.postMessage(msg, '*');
    else parent.postMessage(msg, '*');
  } catch (e) { /* ignore */ }
};

// 引擎初始化内调用：
// _postToParent('viewer-loaded');
// _postToParent({ type: 'viewer:progress', progress: progress / 100 });
// _postToParent('viewer:first-frame');
// _postToParent('viewer:ready');

// 监听父页面协议：
window.addEventListener('message', (e) => {
  const data = e.data;
  if (typeof data === 'string') {
    if (data.startsWith('camera-saved:')) { /* 处理镜头保存 */ }
    if (data.startsWith('thumbnail-captured:')) { /* 处理截图 */ }
  }
});
```

**注意**：此协议是**自研扩展**，官方升级后可能需要在新 bundle 中重新定位上报点（`app.on('start')` 附近）和 message handler 注册点。

---

### 改动 8：拾取精确化批（★ 2026-09-05）

**文件**：`mods/m09-pick.js` + `mods/m12-entry.js` + `index.html`（`_cb` 升到 `20260905`）
**原因**：标柱定位差——单像素「透射率加权均值深度」会把落点拖到半透明浮渣后方/被背后体量吸走；拾取点与鼠标像素存在固有偏差；pin 被拖拽移动后法线陈旧（贴错面）；iframe 假 Object3D 无几何导致遮挡判定恒空。
**内容**：
1. `Picker.pickSurface`（m09-pick.js ~1204 行区）改为**中位可见深度**拾取（对标 supersplat `pickSplatSurfacePoint`）：
   - 中心邻域所有可见像素为候选（内圈 8px 够用，稀疏表面回退 24px），深度=沿点击射线视深；
   - 按渲染器同款「前→后 + 透过率残余」合成，取**中位可见深度**，落点固定在点击射线上；
   - `readRasterBlock` 改为整块一次性解码（alpha+深度），矩阵求逆只做一次（原实现 getWorldPoint 每像素求逆）。
2. `Picker.occluded(x, y, worldPoint)`（新增，m09-pick.js `this.occluded`）：单像素比较可见表面深度 vs pin 距离，判定被遮挡（经 pickQueue 序列化）。
3. m12-entry.js 协议（全部 `★ PATCH(2026-09-05)` 标记）：
   - `{type:'pick', x, y}` —— 显式坐标拾取（doPick 直接执行，无指针事件依赖，消除拾取点≠鼠标像素偏差）；
   - `{type:'normal:at', id, position[局部]}` —— 法线重算（pin 拖拽/Gizmo 移动后），引擎局部→世界→投影→pickSurface 环面拟合，回传 `{type:'normal:result', id, normal[局部]}`；
   - `{type:'occlusion:check', items:[{id, position}` —— 批量遮挡查询，回传 `{type:'occlusion:result', items:[{id, occluded}]}`；
   - 新增 `worldPointFromLocal()`（worldPointToLocal 的逆；复制后变换，绝不原地改缓存矩阵）。
4. 前端（node_modules/web-frontend/src/components/3d + annotations/）配套：IframeAnnotationViewerHandle 遮挡 250ms 节流批量查询+缓存、normal:result 回调池、AnnotationLayer 遮挡优先读 getOcclusion 缓存（本地 three 路径退回 Raycaster）、EditorCanvas onMoveEnd 触发法线重算、AnnotationViewerHandle 接口扩展 `getOcclusion/checkOcclusions/recomputeNormal`。
5. **「吸附到表面」存量数据修正**（同日追加,`_cb` 升到 `20260906`）:旧拾取器(加权均值深度)遗留的浮点标柱离真实表面 7+ 单位(实测 Splat 模型 pin-1:同像素下储存点与表面差 6.97 单位,同一屏幕像素、深度不同)→ m12 新增 `{type:'snap:reanchor', items}` 协议(局部→世界→投影→pickSurface→回传 `snap:result {id, position(局部), normal}`);前端 TopBar 新增「🧲 吸附表面」按钮(排除 screen/measure/shape/rect/hazard,执行前 pushUndo 快照,可 Ctrl+Z 回退)。
**re-apply 提示**：升级引擎后搜索 `★ PATCH(2026-09-05)` 确认 4 处（m09 两处 + m12 协议两块）与 `_cb` 版本号均在。

### 改动 9：拾取深度「最大权重簇」修复（★ 2026-09-06）

**文件**：`mods/m09-pick.js`（替换改动 8 第 1 条的中位深度段） + `index.html`（`m09-pick.js` 的 `_cb` 升到 `20260907`）
**原因（病根复现）**：改动 8 的中位可见深度把「中心邻域所有像素」按距离排序后做跨像素「α×透射率」递推（<0.05 break）——但 accumulate pass 每像素的 R/α **已是该像素内 splats 前→后 α-over 合成的均值深度**，像素之间是独立观察；跨像素透射递推会让屏幕邻域内一撮较近的半透明像素（树冠/玻璃/**旁楼侧翼**）吞掉透射率并提前 break，**主表面（目标楼面）权重被清零** → 中位被「前层」吸走。实测（模拟脚本 `tmp/cluster-pick-check.mjs` 场景 B/D，楼面=120）：旧算法中位 79.84/94.84（落树冠/旁楼），表现为**点击楼面、标柱却落在两栋房子之间**；且该 3D 点位于楼间/树冠半空，旋转视角后视觉上「飘到马路上方」。
**改动（m09-pick.js `pickSurface`，约 1261 行区）**：
1. 权重改为**像素独立 w=α**（不做像素间 transmittance 递推、去掉 0.05 break）；
2. 候选按深度成簇：相邻差 > `max(1.5, 深度跨距×2%)` 切分（1.5m 容纳同表面采样噪声，跨楼/楼间必然分开）；
3. 取**权重和最大的簇**（= 点击处最显著表面，目标楼），簇内再取 α 加权中位；
4. 落点仍固定在被点击射线上；`useInner`（内圈 8px，稀疏回退 24px）逻辑不变。
**语义**：与官方 supersplat「像素级单点深度」对齐，同时保留改动 8 对抗前景半透明浮渣的初衷（浮渣 α 低、权重小，不构成主簇）。
**验证脚本**：`tmp/cluster-pick-check.mjs`（node 直跑），模拟场景 A~D 全部 PASS（旧算法场景 B/D 失败）。
**实机验证（2026-09-06，Playwright + headless Chromium + 真实引擎）**：`tmp/pick-multi.mjs` 经 `probe-host.html`（已随本次验证后删除）加载 `models/c1a4e3bf49f5.sog`（82MB SOG），`camera:subscribe` 后多点 `{type:'pick',x,y}` —— 三个点位均返回合理落点（距相机 34~48 单位）+ 朝向相机的表面法线；引擎相机/模型矩阵广播（modelWorld/camPos）与前端坐标换算链路正常。

### 改动 11：拾取「中心像素优先」+ 拾取诊断 diag（★ 2026-09-07）

**文件**：`mods/m09-pick.js` + `mods/m12-entry.js` + `index.html`（m09/m12 的 `_cb` 升到 `20260908`）
**原因**：实测复现「标柱随视角旋转后脱离表面漂浮」（headless Chromium + 82MB SOG，`tmp/pin-float-repro2.mjs`）：
放置姿态拾取点=中心像素可见表面（基线偏差 0.00000、投影自检精确回映），旋转 90°/180° 后同像素
re-pick 偏差 10~16 单位。机制：原「最大权重深度簇」算法在**未落定/掠射角区域**会把「邻域簇
α 加权中位深度」当作落点，(1) 该中位深度 ≠ 中心像素可见深度；(2) 掠射角下表面 α 衰减、「最
显著簇」被穿透后的更深点吸走——放置时从正面看完美贴面，换角度后 pin 视觉漂浮。
**改动**：
1. `pickSurface`：中心像素 `alpha >= 0.5`（`CENTER_ALPHA_MIN`）→ **直接采用中心像素可见表面点**（对齐
   官方 supersplat「像素级单点深度」语义：点哪贴哪、永不穿透、永不吃邻域中位）；仅当中心像素近乎
   透明（稀疏/镂空/未落定区域）时回退原簇算法。法线环面拟合不变（rings + position 均保留）。
2. 拾取结果附 `diag`（临时诊断，保留）：`{mode:'center'|'cluster', centerAlpha, centerT, chosenT,
   chosenCount, bestWeight, clusters, usableCount}`——m12 `doPick` 的 `pick:result` 透传。
**实测**：修复后 diag 全部 `mode:'center'` 且 centerT==chosenT（每读一致）；同像素重复拾取不稳定性
（α 0.6→1.0 场景细化）属流式细分本身，不再被簇算法放大。
**前端配套**：`EditorCanvas.tsx` 新增「存量标柱自动吸附」——引擎就绪 + 1.5s 后对全部贴面标柱
（pin/文字/媒体，排除 screen/measure/shape/rect/hazard）自动执行一轮 `snap:reanchor`（TopBar
手动按钮的同款逻辑，pushUndo 快照 + Ctrl+Z 可回退），修正旧拾取器时代/未落定时期放置的浮点数据。
**re-apply 提示**：升级引擎后确认 `pickSurface` 中 `CENTER_ALPHA_MIN` 分支与 `diag` 字段、m12
`pick:result` 的 `diag:` 透传均在。

---

### 改动 10：SPZ 解压格式修正（★ 2026-09-06）

**文件**：`mods/m12-entry.js`（`_patchSpzSupport` 的 `inflate`）+ `index.html`（`m12-entry.js` 的 `_cb` 升到 `20260907`）
**原因**：改动 6 的 inflate 固定用 `DecompressionStream('deflate-raw')`，但 spz 标准容器是 **gzip**（魔数 `1f 8b`；对官方 snow-street.spz 实测：gzip 解压后 42,222,060 字节/1.3M 点，deflate-raw 解压直接抛 `invalid block type`）。旧实现解标准 spz 会产出垃圾数据 → SplatParser 报 "size not multiple of 32" → 模型黑屏。
**改动**：按魔数自适应 —— `0x1f 0x8b` → `'gzip'`，否则 `'deflate-raw'` 兜底（兼容旧自产 raw 流）。
**验证**：`models/场景/snow-street.spz` 经 gzip 解压为 `.splat` 后引擎原生加载路径校验通过（解压/加载均成功；本次引擎内嵌加载验证受 headless WebGL 时序限制未跑通 spz 直载，用户环境可复测）。

---

### 改动 12：方案A 引擎内标注系统 m13（★ PATCH(2026-09-06/07, Task 1~5)）

**文件**：`mods/m13-ann3d.js`（新建模块，物理拆分 M13，全局作用域经典 script 加载）+ `index.html`（m12 之后追加 `<script src="./mods/m13-ann3d.js?_cb=20260915">`，当前版本号）

**原因（结构根因）**：旧前端渲染层（three/DOM 叠加）把标注的模型局部坐标**自行换算到屏幕渲染** —— 相机旋转后同一像素的可见表面深度随视角变化，前端换算出的世界位姿（尤其 pin 贴面/贴墙位置）与引擎真实表面不再一致 → 「标柱随视角旋转后脱离表面漂浮」（实测 90°/180° 后同像素 re-pick 偏差 10~16 单位）。方案A：标注实体**在引擎内建**（挂 `viewer.modelEntity` 子节点，Entity/GraphNode 真实父子层级），世界位姿由引擎层级矩阵自动计算；相机旋转只变换相机矩阵、不动实体 → 漂移在结构上不可能发生（协议级根治，而非修拾取浮点）。

**改动（全量在 M13 内，无跨 m12 引擎改动）**：
1. `mods/m13-ann3d.js` 标注实体系统：`annEntities` Map + reconcile（建/更/删，全量语义 `items:[]` = 全清）；每帧姿态（prerender 驱动：base = `modelQuat×rotX(90°)×localQuat` 竖直站立；D3 双面 = front×rotZ(180°)（引擎平面法线 = 局部 +Y，双面绕「文字上方向」轴 = 局部 Z）；D4 upright 文字水平（正切平面投影上方向）；media 墙缺省+零旋转=billboard，显式 vertical/wall+旋转=sticker 基姿态）；尺寸归一（`worldSize` = 最终世界尺寸；`setLocalScale(w/s,1,h/s)`，s = 模型世界 scale 最大分量）；LOD/遮挡双层淡化（与 m12 语义同源）；选中高亮（选中纯白 / 未选中 0xc9c9c9）；视频 media（`<video muted loop playsinline>` + 每帧 upload，dispose 同步 release）；m12 旧 `media:upsert/remove` 保留兼容（同 id 由 `window.__ann3dHasEntity` 告知旧路径跳过，m13 权威防双渲染）。
2. SEC：`ann:*` 仅接受 `e.source === window.parent` 且 origin 同 hostname；`dataUrl` 白名单仅 `data:image/` 或 `data:video/`（http(s)/blob → warn + 该项跳过，零网络请求）；`position` 非有限数元组 → 该项跳过、同批合法项不受牵连。
3. 时序：`modelEntity` 未就绪时 ann:sync 暂存，就绪后自动重放（引擎启动早于模型加载的竞态兜底）；实体/纹理变更 `app.renderNextFrame = true`（本引擎 autoRender=false 按需渲染）。
4. `_cb`：m13 引入后 `20260910` → `20260911`（index.html，Task 4）→ `20260912`（index.html，Task 5：KEY_CB 清理后缓存击穿跟进）。
5. **Task 5 清理（2026-09-06）**：删除 m13 内死代码 `const KEY_CB = '20260909'`（零引用且与 index.html `20260911` 失配）——缓存击穿号统一由 `index.html` 的 `?_cb` 维护（**当前 = 20260915，以 index.html 为准**）。
6. **最终审查修复轮（★ 2026-09-06，IMP-1/IMP-3/MIN-1/MIN-2）**：
   - **欧拉顺序契约 = XYZ（three 语义，引擎 setFromEulerAngles 三参为 ZYX——m13 内部用 XYZ 复合构造）**：前端全链路 rotation（GizmoController.tsx:101 `setFromQuaternion(TMP_LQ,'XYZ')`、`labelTransform.ts` `setFromEuler(...,'XYZ')`、threeLabelOverlay worldLabelQuat）均为 three 'XYZ'；引擎 `Quat.setFromEulerAngles(x,y,z)` 三参 = three 'ZYX'（vendor-engine.js:3012 数值核实：多轴 (30°,40°,50°) 两序最大四元数分量差 0.279 / 转角差 ~44.8°；单轴无差异所以此前 E2E/单测全过）。m13 updateEntry 现用 **XYZ 复合构造** `setFromEulerAngles(x,0,0).mul(setFromEulerAngles(0,y,0)).mul(setFromEulerAngles(0,0,z))`（= three 'XYZ' 逐位相等，数值验证误差 1.1e-16）；buildEntry 删除 `setLocalEulerAngles` 初始赋值（引擎 GraphNode 默认 ZYX 序 + 每帧 prerender 覆写，契约单点维护）。**re-apply 提示**：升级后 m13 内 `setFromEulerAngles(` 三参调用只允许两处——单轴常量（Q_ROT_X90 / Q_ROT_Z180）与 updateEntry 的 XYZ 复合段（附近有 `_qEulerY/_qEulerZ` scratch）；出现任何其他多轴三参调用 = ZYX 错序回归。
   - **IMP-3 静止视频冻结**：m10 `autoRender=false` 下 prerender 不跑 → m13 视频 `texture.upload()` 停滞；新增 `app.on('framerender')` 钩子：任何 `e.isVideo && videoEl.readyState>=2 && e.entity.enabled` → `app.renderNextFrame = true`（frameloop 检查点在 framerender 之后 render() 之前，vendor-engine.js:50191 核实；仅视频实体存在时有开销）。
   - **MIN-1**：updateEntry LOD 节流缓存只维护 maxDist/minDist，可见性判定改为优先读最新 `spec.visible !== false`（同键 sync visible=false 不再被陈旧 e.vis 覆盖闪烁 1s）。
   - **MIN-2**：m12 `snapOne`（snap:reanchor）补 z 守卫 `if (sv.z < 0 || sv.z > 1) return null;`（相机背面点 worldToScreen x/y 仍有限 → 此前误吸附）。
   - `_cb`：`index.html` m12/m13 → `20260915`；前端 `AnnotationLayer.tsx` 的 iframe `?_cb` → `20260915`（**外层缓存击穿号必须 ≥ 引擎最新模块 _cb**，否则旧 index.html 无 m13 → suppressLabelKinds 压制 DOM 标签 + 引擎无实体 = 全部标签静默消失）。

**协议表（前缀 `ann:*`，★ PATCH(2026-09-06)）**：

| 消息 | 载荷 | 行为/回传 |
|------|------|-----------|
| `ann:sync` | `{items:[Ann3DItem]}` | 全量/差量 reconcile（建/更/删）；`items:[]` = 全清；modelEntity 未就绪暂存重放 |
| `ann:query` | `{ids?:[string]}` | 回传 `{type:'ann:query', items:[{id, world:[3], local:[3], visible}]}` |
| `ann:select` | `{id\|null}` | 选中高亮（null 清除；编辑器选中态） |
| `ann:transform` | `{id, position?, rotation?, worldSize?}` | gizmo 实时回写：只更新已存在实体（前端换算后的模型局部值；缺省字段留旧值；全量语义负责建/删） |
| `ann:click` | — | 回传 `{type:'ann:click', id}`（hotspot DOM 点击） |

`Ann3DItem = {id, kind:'pin'|'text'|'media', position:[3]（模型局部坐标，非世界/屏幕）, rotation:{x,y,z}（局部欧拉度）, worldSize:{w,h}（最终世界尺寸）, text?, labelStyle?, dataUrl?（仅 data:image/\|data:video/）, mediaKind?, mediaOrientation?('wall'|'billboard'|'vertical'), visible?, maxDist?, minDist?}`

**要点备注**：
- **position 是模型局部坐标**（与 m12 pick/`annotation:sync`/`snap:reanchor` 同口径）；实体世界位姿 = `modelWorld × position`（ann:query 回传 `world` 供前端/测试核对，实测偏差 <1e-6）。
- 前端 `annBridge.ts` 把标注快照映射为 `Ann3DItem`（rotation/worldSize 与 T3 `resolveLabelTransform` 同源）；引擎活跃期前端 three/叠层不再渲染标签（`threeLabelOverlay.tsx` 仅剩 Gizmo/代理 mesh 宿主 —— 见该文件头注释）。

**re-apply 提示**：升级 bundle 重新物理拆分后确认：① `index.html` 保留 m13 script 引入且 `?_cb` 为当前版本号（2026-09-06 最终修复轮后 = 20260915，m12 同版）；② `mods/m13-ann3d.js` 模块内容完整（搜索 `★ PATCH(2026-09-06`）；③ 协议全在 m13 内、无跨 m12 引擎改动（m12 仅旧 media:upsert 兼容不动 + snapOne z 守卫）；④ M13 依赖 vendor-engine 全局 API（Entity/Mesh/PlaneGeometry/Texture/StandardMaterial/Vec3/Quat/Mat4/Color/PIXELFORMAT_RGBA8/CULLFACE_BACK/FILTER_LINEAR）与 m12 的 `viewer.modelEntity` 帧钩子 —— 官方若改动 API 名需在 M13 内同步替换；⑤ 若官方升级后原生支持同类标注系统，可整体删除 M13（含前端 annBridge）切换官方能力；⑥ **欧拉顺序契约 = XYZ（three 语义，引擎 setFromEulerAngles 三参为 ZYX——m13 内部用 XYZ 复合构造）**，升级后多轴旋转标签朝向异常优先复查该契约（见上方修复轮 6）。

---

### 改动 13：视角限制（航拍模式，★ 2026-09-06）

**文件**：`mods/m05-camera.js` + `mods/m06-camera-mgr.js` + `mods/m10-renderer.js` + `mods/m12-entry.js` + `index.html`（m05/m06/m10/m12 的 `_cb` 升到 `20260907`）
**原因**：1:1 复刻 cx/3d-platform 的「航拍观看范围限制」（对标 good360vr lcc2 航拍模式）：编辑端取景逐项捕获「最近/最远距离、最低/最高视角、左/右侧边界」，观众 orbit 时被钳制在范围内。该项目的 three.js OrbitControls（min/maxDistance|PolarAngle|AzimuthAngle）在本引擎对应 `OrbitController$1` 的 `zoomRange/pitchRange/yawRange` 旋钮（m01-input.js:490 起，Pose 旋钮早已存在，此前仅 zoom/pitch 被包装器暴露）。
**改动**：
1. `m05-camera.js`：`OrbitController` 构造透传 `yawRange`（默认 ±Infinity）并新增 `setAerialLimits(limits, editing)`——先恢复默认旋钮再按配置钳制：距离→`zoomRange=[min,max]`；俯仰→`pitchRange=[-最高, -最低]`（引擎 `angles.x = -高程`，与三.js polarAngle 换算等价）；水平扇区→`yawRange=[start, start+span]`（源项目 `aerialHorizontalSector` 语义：180° 反向 swap、`horizontalOuter` 补集、start∈[-180,180)）。同文件追加全局 aerial 模块：`aerialNormalize/aerialSector/aerialSet/aerialSetEditing/aerialViewState/aerialNorm180`（m10/m12 共用；`aerialOpt` 把 null/undefined/'' 显式视为未设置——★ 源项目 `Number(null)=0` 误判，前端 `aerialLimits.ts` 同款注释）。
2. `m06-camera-mgr.js`：暴露 `this.controllers = controllers`（m05 的 `aerialSet` 需要访问 `controllers.orbit`）。
3. `m10-renderer.js`：`readyHandler` 在 **初始相机还原之后** 施加 `aerialSet(this.cameraManager, settings?.aerial)`（与 3d-platform「恢复视角→applyAerialViewLimits」同顺序）；`settings.aerial` 由后端 `GET /api/v1/models/{id}/viewer-settings` 从 `metadata_json.renderConfig.aerial` 生成。
4. `m12-entry.js`：消息 `aerial:set {limits}`（实时施加）/ `aerial:editing {value}`（取景期暂停限制，方便自由取景）；每帧 `camera:state` 广播附 `aerial:{distance, elevation(-pitch), azimuth(±180)}`（编辑器罗盘指针+取景捕获数据源，= 源项目 `aerialViewState`）。
**边界（1:1 约定）**：仅 **orbit** 模式受限（源项目无 walk/fly）；walk/fly 完全自由。`editorStore`/面板在 `node_modules/web-frontend`（aerialLimits.ts 纯函数 + SettingsDrawer「视角限制」区块 + `PUT /api/v1/models/{id}` `metadata_json.renderConfig.aerial`）；前端 iframe `?_cb` 同步升 `20260916`（≥ 引擎最新模块 20260915）。

**补充（★ 2026-09-06 实测修正轮）**：
1. **距离/角度即时钳制**：`OrbitController._attach`（snap/还原/进入 orbit 时）同步套用 `zoomRange`（含 max，原代码只有 min 钳）与 `pitchRange/yawRange`（yaw 先 `%360` 再 clamp）——对齐三.js OrbitControls「update 每帧钳制」语义，否则进页/还原后位姿悬在范围外、等首次输入才收。
2. **初始施加空守卫**：`m10` readyHandler 仅当 `aerialLimits === null`（用户尚未发过 `aerial:set/aerial:editing`）才施加 `settings.aerial` —— 防慢加载下 `frame:ready` 晚到把用户刚应用的配置覆写回服务器旧值。
3. **实测**（`tmp/aerial-probe.mjs` + probe-host + 82MB SOG，headless，7/7 PASS）：初始位姿 dist 84.85/elev 45° → `settings.aerial(15..40, 10..40, 扇区[0,90])` 钳到 40/40/az 0；`aerial:editing(true)` 暂停期不被新限制(5..20)钳制；恢复后 dist → 20；`aerial:set(扇区[90,180])` 后 az 0 → 90（扇区外钳入 start）；零页面错误。UI 冒烟（`tmp/aerial-ui-probe.mjs`，7/7）：设置抽屉面板就位、取景状态「设置中 · 暂不限制」、罗盘指针被引擎方位驱动、捕获「最近距离=47.32 单位 / 最高视角=19.5°」为真实引擎值。
**re-apply 提示**：升级引擎重新物理拆分后确认：① `index.html` 保留 `_cb` = 当前版本号；② m05 搜索 `setAerialLimits`、m06 搜索 `this.controllers = controllers`、m10 搜索 `aerialSet(this.cameraManager`、m12 搜索 `aerial:set` 均在；③ 若官方为 OrbitController 增加约束字段可删 m05 旋钮映射改官方配置；④ 契约：高程=负 pitch、方位角=angles.y（与 m06 `Camera.look` 的 `atan2(-dx,-dz)` 同源），升级后若角度约定变化需同步 m05 `aerialViewState`。

---

### 改动 14：初始视角（★ 2026-09-07）

**文件**：`mods/m12-entry.js` + `index.html`（m12 `_cb` `20260908` → `20260909`）
**原因**：支持在标柱编辑器「设置」中保存当前机位为模型「加载后初始视角」——编辑器/Showcase/手机端共用 `camera_params` 通道，引擎侧已有 `?camera=` 还原（m10 readyHandler `restoreCameraState`，格式 `{position, angles, distance, fov, mode}`）。缺的是编辑器可读的"当前完整位姿"帧广播。
**改动**：`m12-entry.js` `broadcastCameraState` 的 `camera:state` 广播附 `pose:{position[3], angles[3], distance, fov, mode}`（与 m06 `captureCameraState` 同构：`viewer.cameraManager.camera` + `state.cameraMode`；引擎未就绪时 `null`）。**不新增协议消息**——帧广播加字段，前端 `cameraPose` 状态即数据源。
**边界**：引擎还原路径（m10 `?camera=`）原生支持该格式，无需改 m10；编辑器「保存初始视角」= `POST /api/v1/models/{id}/camera`（免鉴权，Showcase 截图保存同用，写 `camera_params` JSON 字符串）；**本会话 iframe 用挂载时快照**（保存不重载；下次打开生效）。前端在 `node_modules/web-frontend`：`viewerProtocol.ts` `CameraPose` + `editorStore.tsx` `cameraPose/saveInitialCamera/clearInitialCamera` + `SettingsDrawer`「初始视角」区块 + `EditorCanvas` 转发/快照；前端 iframe `?_cb` 同步升 `20260918`。
**re-apply 提示**：引擎升级物理拆分后确认 m12 搜索 `pose: (() => {`（broadcastCameraState 内）存在；`viewer.cameraManager?.camera` / `state.cameraMode` 字段名与 m06 `captureCameraState` 保持同构，若官方改字段名需同步。

---

### 改动 15：双击标柱设为中心轴（★ 2026-09-07）

**文件**：`mods/m13-ann3d.js` + `mods/m08-navigation.js` + `index.html`（m13 `_cb` `20260915` → `20260919`；m08 `_cb` `20260906` → `20260920`；index.html `sseConfig` 新增 `pindblclick`）
**原因**：发布页（/view/:modelId，PublishedModelViewer）用户双击热点标柱后，希望航拍（orbit）模式**绕着被点击的标柱旋转**——把 orbit 旋转目标切到标柱锚点即可。引擎侧绕点旋转机制已齐备（m12 `focus`：瞬移相机到目标前方舒适距离 + lookAt + `orbitTarget:set` + `cameraManager.snap()` + `cameraMode='orbit'`，改动 14 前已按"飞向标注"交付），缺的是"双击标柱"的触发入口。
**改动**：
1. `m13-ann3d.js` `buildEntry` hotspot DOM：`click→ann:click{id}` 旁并列新增 `dblclick→ann:dblclick{id}`（同式 `stopPropagation`；hotspot 在 `#ui` 覆盖层上，事件不达 canvas，M08 的 dblclick 模式切换不触发，无冲突）。
2. 前端发布页（`node_modules/web-frontend` `PublishedModelViewer.tsx`）监听 `ann:dblclick{id}`（含 iframe 来源过滤）→ 按 id 查标注 → `IframeAnnotationViewerHandle.focus(id)`（已有：发 `{type:'focus', position: 局部坐标}`）。
3. **画布双击限定**（★ 2026-09-07 实测修正轮，用户反馈"双击任何地方都会切换航拍，需求=仅双击热点标柱时切换"）：`index.html` `sseConfig` 新增 `pindblclick: url.searchParams.has('pindblclick')`；`m08-navigation.js` `_onInputEvent`（dblclick 分支）在 `eventName==='dblclick'` 判后立即 `return` 当 `globalThis.sse?.config?.pindblclick`——停用引擎自带「双击切模式/绕该点旋转」，保留 m13 hotspot 双击一条路径。前端 `components/annotation/AnnotationLayer.tsx`（Viewer26Iframe）新增 `pindblclick?: boolean` prop → `?pindblclick=1`；`PublishedModelViewer` 传 `pindblclick`，编辑器（EditorCanvas）不传。
**边界**：仅发布页（PublishedModelViewer）接 dblclick；编辑器（EditorCanvas）不监听、不传 pindblclick，原编辑交互与引擎自带画布双击均不受影响。引擎不可用（无 m13 hotspot）→ 天然不生效（DOM 兜底层双击=原样选择切换）。双击由两次 click 组成，两下 `ann:click` 照常回传（幂等，弹窗打开并保持）。aerial 钳制照常生效：枢轴=标柱锚点后，距离/俯仰/扇区限制围绕新枢轴继续钳制。**引擎侧重用一个 dblclick 监听 + 协议回传，未复用/改动 m12 focus 逻辑**。
**补充13（★ 2026-09-09 编辑器吸附把正确标柱拉到错点——拾取光栅缓存复用陈旧状态）**：用户实测「调好位置保存后，3D 展厅位置正确、标注编辑器内标柱出现偏移（1 个跑位、其余不可见）」。探针实证（`tmp/ann-sync-capture.mjs`/`tmp/editor-repro2.mjs`/`tmp/url-bisect.mjs`）：编辑器 8s 自动吸附 `snap:reanchor` 对**已正确贴面的标柱**仍写回错点（DB [-0.044,-0.06,-0.048] → 吸附 [ -0.496,0.111,-0.759]，Δ≈0.86；同输入不同运行或得 Δ≈0.05/未命中——运行间不一致=状态相关非数据相关）；且编辑器 1.5s 防抖自动保存把错点落库（metadata_json.annotations 同日发现含昨日会话污染的 [-0.5094]），展厅（无吸附）读库正确 → 症状「展厅正确/编辑器偏移」。根因：m09 Picker 的 `pickSurface` 组件 id-buffer 光栅在**首个拾取时刻**构建并按 `cameraMatches`（viewMatrix/projection + 宽高，**不含模型数据完整度/相机还原状态**）复用；该首个拾取时刻落在「`?camera=` 还原前/模型 LOD 未就绪」窗口时 → 光栅按陈旧视线-部分数据解释像素 → 吸附结果系统性错点，整场复用。修复三层（缺一不可）：① m10 readyHandler（loading==0，`?camera=` 施加点）置 `this.modelLoadedFinal` 标记；② m12 `snap:reanchor` 门控：`!modelLoadedFinal` → 回空结果跳过（不透去未就绪状态），同时每批前 `viewer.picker.release?.()`（废弃缓存 → 本批首个 pickSurface 以【当前相机+当前数据】新鲜光栅，绕开整条缓存判定链——未就绪时宁可空结果也不写错点）；③ EditorCanvas 存量自动吸附门控收紧：模型有 `camera_params` 时必须等到引擎广播 pose == 保存值（=loading==0 信号）才触发，且吸附结果与原地偏差 <0.01（局部）视为已贴面跳过写回（不再无意义 updateAnnotation → 不触发防抖自动保存污染库）。验证（`tmp/editor-final-verify.mjs`/`tmp/full-url-with-console.mjs`）：修复前「吸附在相机还原前/数据未就绪时执行 → 按默认相机拾取 → 标柱被拉离 0.4~0.9 单位并自动落库」（DB 实测被污染）；修复后编辑器端到端：pose 还原 → 吸附在还原后触发 → 结果为空或贴面微修 → DB 全程原样。m10 `_cb` `20260938`→`20260941`、m12 `_cb` `20260934`→`20260942`、前端页级 `_cb` `20260939`→`20260943`。
**补充12（★ 2026-09-09 只读页热点交互触发=右键——左键双击聚焦不再被打断）**：用户实测 3D 展厅（/showcase）「左键单击热点即触发交互（弹窗/新窗口），双击聚焦（进航拍绕标柱旋转）第一击就被打断——单击先弹窗，无法聚焦」。需求：左键双击=聚焦，交互触发改右键。修复：`m13` `buildEntry` hotspot 监听按 `globalThis.sse?.config?.pindblclick` 分派——只读页（`?pindblclick`，展厅/发布页）改挂 `contextmenu`（右键）：`preventDefault`（禁原生右键菜单）+ `stopPropagation` + 回传 `ann:click{id}`（消息名不变，前端监听零改动）；左键单击不再回传 → 双击 click×2 无副作用 → `ann:dblclick` 聚焦照常（改动 15 语义保留）。编辑器（无 `pindblclick`）保持左键 `click` 回传（选中路径不变）。验证：`tmp/ann-hotspot-context-probe.mjs` 5/5（A1 右键→ann:click / A2 左键不回传 / A3 双击→ann:dblclick 且期间无 ann:click / A4 defaultPrevented=true）；`tmp/ann-hotspot-editor-side.mjs` 2/2（编辑器左键选中保留、右键不回传）。m13 `_cb` `20260930`→`20260931`、前端页级 `_cb` `20260938`→`20260939`。
**补充10（★ 2026-09-08 热点标注朝向 yaw-only billboard——正对相机且恒竖直）**：用户实测对标页 bilibili 沙盘标签「始终正对相机且恒竖直」（`tmp/bili-label-orient.mjs` 三截图核验：环绕/俯仰皆不变），要求 3D 展厅热点标注同样「面朝镜头但保持垂直于地面」。补充6 的两版旧实现均有缺憾：① uprightWorldQuat（up 靠「相机 up 切平面投影」）→ 俯视/环环绕时标签 roll 随相机倾斜（风车）；② 固定基姿态 → 侧视时标签背对/侧对镜头。新：`m13` 新增纯函数 `yawBillboardQuat(toCam, out)`——法线 = 标签→相机方向的**水平分量**（y≡0 → 永贴地面垂直）、文字上恒世界 +Y（相机俯仰/滚转不影响），基底 [r=u×n, n, u] 与 uprightWorldQuat 同代数（镜像三元耦合不变）。应用：① media billboard 分支直接替换；② pin/text 分支：**只读页（`?pindblclick`）+ rotation 零**（默认竖直站立）时启用——编辑器（无 pindblclick）与用户手转过 rotation 的标注保持基姿态（自由朝向语义不变）。清理：uprightWorldQuat（无调用点）、_qCam/_camUp/_camRight/EPS_U 死码删除。探针 `tmp/yaw-billboard-probe.mjs`/`tmp/yaw-billboard-crop.mjs`：uY≡1.000/nY≡0.000 三方向（正前/yaw90/背）恒过，文字 Q▶A 正读不镜像。m13 `_cb` `20260929`→`20260930`。

**补充11（★ 2026-09-08 重启偏移根因再深入：拾取器冻结于陈旧视线——m10 置脏单点修复）**：用户复测「每次修改代码重启 dev serve 后，标注编辑器内热点标注位置偏离原位」仍复现（补充8 只修了 snapOne/worldToScreen/screenToWorld 三处消费点，未触及主链路）。探针取证（`tmp/pick-stale-probe.mjs` / `tmp/pick-viewmat-probe.mjs` / `tmp/pick-proto-livefix-probe.mjs` + `m09` 临时 PICK-PROBE 日志，`tmp/ann-editor-e2e.mjs` 对照）：① 补充8 后 `CameraComponent.viewMatrix` 缓存与实体实时矩阵**相等**（maxdiff=0）——缓存本身非陈旧；② 但 m12 协议拾取（doPick → `picker.pickSurface`）实测大幅环绕后**返回同一世界点**（三次环绕均 ≈(-8.6,-5.9,6.3)，而相机已绕行 70+ 单位），与实时相机射线夹角 16.5°→38.3°；③ PICK-PROBE：`cacheCamera.position` 实时跟踪（滞后 1 步），但 `cameraMatches` 的 viewMatrix 等值判定恒 true——**m09 Picker 的快照（position 实时 + viewMatrix 陈旧）与重校验都读 `camera.camera.viewMatrix`（脏位缓存），该缓存只在渲染帧刷新（CameraComponentSystem.onAppPrerender 置脏 + 消费），而拾取/吸附发生时相机刚被控制器更新、期间无渲染帧 → 快照视线冻结在首次拾取机位**：拾取射线 = 实时位置 × 陈旧视线 → 落点固定为初视线表面点；`cameraMatches` 陈旧对陈旧恒等 → 积光照/缓冲与校验双重自引用冻结。**自动吸附（每次加载 8s 触发）经此链路写回 → 标注每次重启被挪到陈旧视线下的点**，正是「重启后偏离原位」。对照证据：编辑器端到端（`ann-editor-e2e.mjs`）：engineWorld == modelWorld×DB-local（Δ=0.00000）→ **渲染忠实于数据，错在数据写入口**。修复（单点根治）：`m10` `applyCamera`（相机 transform 写入唯一入口——update 循环/restoreCameraState/snap 最终都经它落到实体）写入后立即 `camera._camera._viewMatDirty = true; _viewProjMatDirty = true` → viewMatrix 下次读取即按实体世界矩阵求逆重算（实时，与 broadcastCameraState 已验证路径同公式）→ m09 拾取器快照/重校验、m12 协议拾取、snapOne、normal:at、m13 worldToScreen 全部实时。验证探针 `tmp/pick-live-regression.mjs`：P1/P2（初始+环绕后拾取贴实时射线 <1.5°）P3（snap:reanchor 有界微修）——修复前 FAIL（16.5°/38.3°），修复后 PASS。m10 `_cb` `20260935`→`20260938`、前端页级 `_cb` `20260937`→`20260938`。
**补充9（★ 2026-09-08 "视角莫名将非标注设为旋转中心"修复）**：用户实测 3D 展厅（/showcase）视角莫名把非标注设为旋转中心。根因（探针实证 `tmp/clk-focus-repro.mjs`）：只读页（`pindblclick=1`）守卫**只挡了画布双击（`_onInputEvent` dblclick 分支），漏了画布单击聚焦**——`m08` `_onPointerUp` orbit 分支（双击的第一击也会走这里）→ `_focusPickedPosition` → `pick` 事件 → m06 `tmpCamera.look(camera.position, 点击处)` + `orbit.goto()` → **orbit 旋转中心被重设为点击的非标注处**（探针：双击/单击后 angles 变化 2.2°/1.2°、distance 缩 11/3，而相机 position 不动=相机原地转向点击点）。修复：`m08` `_focusPickedPosition` 入口加 `if (globalThis.sse?.config?.pindblclick) return;`——只读页画布单击不设中心，聚焦唯一入口=m13 hotspot 双击（ann:dblclick→前端 focus）；编辑器（无 pindblclick）保留原单击聚焦交互。m08 `_cb` `20260936`→`20260937`。
**补充8（★ 2026-09-08 标柱偏移根因：投影脏矩阵）**：用户实测「每重启编辑器标柱位置偏移」。根因链条（探针实证）：`camera.camera.viewMatrix` getter 依赖 `_viewMatDirty`，相机控制器更新 transform 时未置脏 → ① `snap:reanchor` 与 `worldToScreen` 消息全部投影到**初始矩阵**（z 越 1、像素错位，恒返回空 → 编辑器「存量吸附」从未生效，浮空标柱从未被修正）；② `pick` 射线同样从**初始机位**发出 → 放置的标柱系统性偏移 （实测存量锚点与真表面差 0.45~0.65 单位）。修复（照抄 broadcastCameraState 的已验证路径与注释）：`snapOne` 改用实体世界矩阵求逆 + projectionMatrix 手动算 NDC（不再用 worldToScreen）；`pick` 处理器在 screenToWorld 前强制 `cam._camera._viewMatDirty = true`。生效：编辑器下次打开时自动吸附会把存量浮空标柱修回表面（一次性）；新放置/拾取不再偏移。**补充7（★ 2026-09-08 hotspot 去白色蒙层）**：用户实测「标柱上叠了白色透明屏障，视觉难看；需要的是点击标柱本身，若可行使命中层完美铺在标柱上且随标柱大小变化铺满」。修复：hotspot DOM 去掉 `bg rgba(255,255,255,0.22)` 与可见边框 → **纯透明命中层**（仅 pointer-events，无任何视觉）；铺满由既有 2026-09-08 投影公式保证（尺寸=标注面板世界尺寸按距离投影 px，clamp [44,440]，标柱世界尺寸变化时每帧自动随形）→ 任意改大小都完美覆盖标柱，视觉上就是在标柱上直接点击。
**补充6（★ 2026-09-08 热点标签随视角旋转修复）**：用户实测「热点标签随视角变动而旋转」。根因：`updateEntry` pin/text 分支用 `uprightWorldQuat(法线, 相机四元数)`——文字上方向对齐「相机 up 在切平面投影」→ 相机环绕时标签 roll 随方位角旋转（风车效应；该实现对"模型有 roll 的标签"有效，但对固定朝向的墙贴标签是错误语义）。修复：pin/text 直接**基姿态 `_qBase`**（法线=模型决定、默认沿模型 +Z 直立、文字上=世界 +Y 恒水平），完全不随相机变化（与前端 T3「rotation 恒 {0,0,0} + 竖直站立」、参照页墙贴固定朝向一致）；media billboard 保持面向相机，media sticker 本为固定基姿态不变。
**补充5（★ 2026-09-08 标柱文字/图片 180° 翻转修复）**：用户实测「写的 1 显示为 180° 翻转的 1」。根因（几何级核实 vendor-engine.js:33548~33576 PlaneGeometry）：引擎平面“文字上”= 局部 +Z，顶点 **z 随 j 递增而递减**、uv 存 `1−v` → 顶面采样 **uv.y=1**；而 `texture.lock()` 像素行序 = v=0 首行（getImageData 行 0=画布顶部）→ **顶面=采样纹理末行 = 上下倒置**。而 2026-09-06 的「水平镜像 u'=1−u」修正其实是对轴的误判修正（实为 v 轴镜像）——两层修正（u+v）合起来 = 反向 180°，正好修复用户看到的翻转。改动：`makeTexture` 图片分支 canvas 烤图前 `translate(0,th); scale(1,-1)` 行序翻转（文字/徽章/媒体同路径一并修正）。
**re-apply 提示**：升级物理拆分后确认 m13 搜索 `ann:dblclick`、m08 搜索 `pindblclick` 均存在；协议字段 `{type:'ann:dblclick', id:string}` 与 m13 其它回传（`ann:click`）保持同一格式；若官方升级后 m13 整体删除（改用官方标注系统），本改动随之移除，前端删除对应监听与 enableSurfaceDblClick 拨管即可。

**补充3（★ 2026-09-08 对标 bilibili 沙盘实测轮）**：用户对标页 = bilibili 玩具「苏州人工智能产业园数字沙盘系统」（`bilibili.com/toy/w9pIwoTpHy92p4X2`，playcanvas 3d-platform，即本项目 sispark/航拍模式的源项目）。headless 实测参照页：**双击园区热点（G2 标签）→ 相机「平滑飞行」到标注近旁（1.5s 采样仍在空中途中，~4s 到达），中心=标注、可继续环绕旋转；双击空白无反应**。对应改动：① `m12 focus` 放弃直写 `CameraComponent.entity`（**CameraManager 每帧以其 Camera state 真源回写覆盖，广播实测从不移动**）与自写 rAF 补间（同因无效），改发引擎原生 `events.fire('annotation.activate', {camera:{initial:{position,target,fov}}})`（m06：orbit + tmpCamera.look + __goto__ 平滑补间 + startTransition，且**不设** clearOrbitTargetOnTransitionEnd → 枢轴保持=标柱），再补 `orbitTarget:set` 与 `cameraMode='orbit'`；**严禁其后调用 `cameraManager.snap()`**（snap=onEnter(旧位姿)+transitionTimer=1，会立刻取消补间并回滚旧位姿——实测教训）；② `m13 hotspot` 尺寸从固定 44px 改为**每帧按标柱面板世界尺寸投影 px**（clamp [44,440]，`pxH = worldH×(ch/2)/(d·tan(fov/2))`）——整个面板均可单击/双击，对标参照页整块标签板可点（此前只有面板中心 44px 可命中，其余部位穿透到画布），pin（0.21×0.11 world，常见距离 <44px）仍钳 44px；③ `m12`/`m13` `_cb` → `20260922`，前端页级 `_cb` → `20260922`。引擎实测位姿时间线（probe）：dblclick 后 0.25s→29.2 / 0.5s→20.8 / 1.0s→14.5 / 2.5s→12.5 收敛（≈2.5s 平滑补间，对标感官）。**陷阱记录**：`Vec3.add/mulScalar` 为就地变异 —— `target.add(dir.mulScalar(d))` 会把 target 覆盖成终点（旧代码）；m06 expected `annotation.camera.initial`（不是 .position/.target 平铺）。
**补充4（★ 2026-09-08 对标二轮：聚焦距离 + 默认航拍限制）**：用户实测反馈「双击后退距离太远」，对照参照页的相机契约（`__game-scripts.js` CameraSystem/CameraRequest/SanJoseFlow 反编译实测）：① **聚焦目标距离** = 每对象 `optionalDistance`（场景默认 `distance=6`，钳制 **[1,30]**）——旧 m12 focus 用 dist×0.4、clamp [5,20]，半个园区那么远；改为 **dist×0.15、clamp [2.5,8]**；② **缩放限制**：滚轮 `_targetDist` 恒钳 [minDistance=1, maxDistance=30]（≈目标距离的 0.17d~5d）；③ **俯仰限制**：`_targetPitch = clamp(pitch, 0, 1.2rad)` = **[0°, 68.75°]**（只能俯视/平视，不允许仰视过弓）；④ 水平全向（yaw 无限制）。落地：**模型未配置 aerial 时**，双击聚焦后自动施加同比例默认限制；**已配置 aerial 的模型保持模型配置**。**三轮修正（★ 2026-09-08，用户复测）**：① 聚焦距离继续缩短——dist×0.15 钳 [2.5,8]（复测仍远）→ **dist×0.08、钳 [1.5,4.5]**（公园模型 d≈44.8 → 落位 ≈3.6）；② **默认限制未生效根因**：m10 初始 `aerialSet(settings.aerial)` 会把 `aerialLimits` 规范化为**禁用对象**（enabled!==true，非 null）→ `aerialLimits===null` 判据恒假 → 默认限制从未施加；改为 **`!aerialLimits || !aerialLimits.enabled`**。实测日志 `已施加焦点默认航拍限制(参照页 1:1) 3.57` 且落位 ≈3.6 ✓。**四轮修正（★ 2026-09-08，用户实测"视角限制相反"）**：俯仰映射反号——参照页 `pitch(0..1.2rad)` = 相机在焦点上方的俯视角，与本引擎**「高程」同号**（0=平视、正=相机在目标上方）；旧值传的是 `[-68.75°, 0°]`（相机被迫低于焦点仰视，与参照页完全相反）。改为 **`lowestElevation: 0, highestElevation: 68.75`**。实测（探针）：聚焦落位高程 +20.05°（=参照页默认 pitch 20°）、拖拽仰视钳 **0°**、俯冲钳 **68.75°**，方向 1:1 对齐。
**补充2（★ 2026-09-08 展厅/画册接线）**：用户实测主路径是 **3D 展厅（/showcase ShowcasePage）** 而非发布页——其 iframe 为 ShowcasePage 自建 `<iframe>`（模态 `iframeSrc` 与卡片 `src` 两处）＋ `AnnotationViewerOverlay`（该层已有 `ann:click→弹窗` 接收端）。接线：① ShowcasePage 两处 iframe URL 加 `pindblclick=1`；② `AnnotationViewerOverlay` 加 `ann:dblclick{id} → handle.focus`（与 PublishedModelViewer 同款）；③ 画册页同款：GalleryPage `buildViewerSrc`、SuperSplatGalleryPage `finalSrc` 加 `pindblclick=1`（只读展示页统一「仅热点标柱双击可设中心」语义）。验证：5174 vite + playwright 真页——模态 URL 含 `pindblclick=1` ✓、hotspot 44×44 命中 `.ann3d-hotspot` ✓、真实双击 → `ann:dblclick`×1 → `focus:done`×1 ✓。
**补充（★ 2026-09-08 实测修正轮 – 根因）**：发布页实测「双击标柱无效 + 双击普通位置仍绕点旋转」。证据（playwright 真页取证 `tmp/evidence-dblclick.mjs`/`dom-hotspot-dump.mjs`）：前端 iframe URL 与协议均全新加载 ✓，但 m13 `ann3d-hotspot` **`getBoundingClientRect` 恒 0×0** → `ann:dblclick` 从未发出。根因：**hotspot DOM 挂在 `#ui`，而前端 Viewer26Iframe 恒传 `?noui=1`（始终隐藏引擎原生 UI）→ 引擎给 `#ui` 加 `hidden`（`.hidden{display:none!important}`，index.css:47）→ 其内部一切 DOM 从不参与布局/指针命中**——即 m13 迁移首日起 hotspot 就不可点（编辑器选中走 DOM Pin、发布页弹窗走引擎外的覆盖层，均未暴露；官方 m04 native hotspot 同被隐藏但无碍）。修复：`buildEntry` 改为 `document.body.appendChild(hotspotDom)`（body 仅 `overflow:hidden`，absolute 子元素定位基准=初始包含块即视口，与画布 CSS px 一致；验证 44×44 命中 → `ann:dblclick` → React `focus` → `focus:done` 全链路 PASS）。此外「双击普通位置仍绕点旋转」经测：新代码下 m08 门已生效（位姿不动）——此前的现象来自**浏览器旧页/旧 bundle**（用户未硬刷新，iframe URL 缺 `pindblclick`）。**验收操作：vite 重启（node_modules 下的 web-frontend 源码变更 vite 不热更）+ 浏览器硬刷新**。

**补充13（★ 2026-09-13 反方向查看标签透明失效——主片 depthWrite 根因修复）**：用户实测「热点标签在**反方向查看**时透明失效」（正向是 43% 玻璃，转到模型另一侧看标签时变成实心暗板）。探针取证链（`tmp/reverse-*.mjs` 系列，均以 `probe-host.html` 直驱引擎 + `sharp` 逐像素）：
- **插桩绘制序**（`tmp/reverse-draw-log2.mjs` 补 `ForwardRenderer.prototype.renderForwardInternal` 记录 drawCalls）：标注平面与泼溅模型（`GSplatManager`）**同处透明队列**，且**绘制顺序随机位翻转**——正向 `[GSplat, ann3d×4]`（模型先、卡片后 ✓），反方向 `[ann3d×4, GSplat]`（**卡片先、模型后**）。
- **根因**：主片材质 `depthWrite = true`（本文件 `buildPlaneMaterial` 原默认）。卡片先绘制时把深度写入缓冲 → 随后绘制的模型 splat 在这些像素上**全部被深度剔除** → 卡片实际叠在**空背景**（清屏色）上 → 43% 玻璃被渲染成"实心暗板"（透明无从体现）。反方向即「卡片排到模型前面」的机位。
- **A/B 实证**（`tmp/reverse-fix-verify.mjs` / `tmp/reverse-ab-far.mjs`，贴面 50% 红卡 · 同机位只切 `material.depthWrite`）：`depthWrite=true` → 卡面绿通道 0~97（模型被擦净/几乎不透明）；`depthWrite=false` → 133~176（模型透出 ✓ 透明恢复）；正向机位两种设置像素一致（正向模型本就先画，无副作用）。
- **修复①（根因）**：`buildPlaneMaterial` 默认改 `m.depthWrite = opts.depthWrite ?? false`（透明面片写深度是经典错误；X-ray 层本就 `depthTest/depthWrite` 双 false，同口径）。
- **修复②（用户裁定「遮挡时保持自身透明度」）**：`applyMaterialState` 遮挡口径改 **`mo = occluded ? 0 : 1`、`xo = occluded ? 1 : 0`**——遮挡时主片让位、X-ray 单层按**卡片自身 alpha**绘制（旧口径 主片 1 + X-ray 0.9 双层叠加会把 43% 玻璃加成 ≈65% 实；且可见性随排序不稳）。遮挡/不遮挡两种状态观感一致，X-ray 只承担「穿墙可见」。
- **修复③（配套绘制序）**：`buildEntry` 四个 MeshInstance 统一 `drawBucket = 0`（引擎排序键 `_sortKeyDynamic = _drawBucket×1e9 + 距离`，`sortBackToFront` 降序 → 键最小者**最后**绘制）→ 标注恒排在泼溅模型（bucket 127）之后，「浮在模型上可见」成立（否则反方向机位模型后画会盖掉 X-ray）。
- **验证（`tmp/reverse-glass-final.mjs`，真实玻璃卡样式 = 圆角深玻璃 rgba(15,17,23,0.43)+白字，模型外侧 D=20）**：正/背面均呈同一张通透玻璃卡（模型透出、文字可读不镜像），反方向由修复前的「实心暗板」变为与正向一致；前后机位卡面差异像素 13148 / 12997、包围盒一致（592~1006 × 384~514）。
- `_cb`：`index.html` m13 `20260944` → `20260946`；前端 `AnnotationLayer.tsx` iframe `_cb` `20260945` → `20260946`（外层 ≥ 引擎）。
- **验收操作**：vite 重启（node_modules 下 web-frontend 改动不热更）+ 浏览器硬刷新；到编辑器里转一圈看标签背面。

**补充14（★ 2026-09-14 聚焦流光 —— 只读页单击聚焦时卡边框绕行亮光）**：用户需求「点击标注切换聚焦时，标注带有流动的感觉」（样式由用户在四选一中裁定 = 边框流光绕行，对标 reactbits ElectricBorder/StarBorder）。
- **协议**：`ann:sync` 条目新增 `focused?:true`（该条被单击聚焦）+ `flow?:{ix,iy,rr}`（卡面框画布归一几何：卡面 = (ix,iy)…(1−ix,1−iy)，rr = 圆角/画布高）。前端 `pinConfig.badgeFlowGeometry` 与徽章绘制**同源派生**（同一 `badgeDrawSpec` 合并点 + 同一自适应画布尺寸）→ `ix·W = 发光带`、`rr·H = radius − 发光带`；仅 pin 输出（与 2026-09-13 高亮档同口径）。reconcile key **不含**新字段 → 聚焦切换只走同键 `old.spec = it`，不额外重建实体。
- **渲染**：m13 新增 SVG 覆盖层（挂 iframe `document.body` —— 同 hotspot 2026-09-08 的坑：#ui 被 `?noui=1` 隐藏；`pointer-events:none`、z-index 9 < hotspot 10）。4 条**同路径**描边叠画 = 亮头 + 2 层拖尾（drop-shadow 出光晕），只有 `stroke-dasharray` 段可见；相位由**本模块自己的 rAF** 推进（**不写 `renderNextFrame`** —— 场景静止时仍按需渲染，聚焦常驻不产生引擎帧预算）。
- **几何（两个坑）**：① 卡面框四角**必须走世界投影**：`worldSize`（协议契约 = 最终世界尺寸）× 世界矩阵的**单位**基向量 + 世界位置 → `worldToScreen` 四角。**不可读 `getLocalScale()`**——本引擎返回的是**合成 scale（含模型 scale）**，探针实测框被放大 **3.8 倍**（= 该模型 scale），亮光整圈飞到卡外。② 内缩必须在**卡面自身平面内**做（局部归一 → 世界），屏幕空间内缩在梯形投影下系统性偏移；也**不可复用 hotspot 的「距离×k」近似方框**（它有 1.3 倍外扩 + 44px 下限兜底，本覆盖层没有这个余量）。
- **收层**：`applySync` 本批无聚焦条目 → 立即收（场景静止时可能没有下一帧）；渲染帧里聚焦条目被 LOD/visible/相机背面挡掉（`updateEntry` 早退）→ 由 `updateAll` 尾部统一收；`hideFlowLayer` 顺带复位相位（新聚焦从顶边重新出发）。
- **验证**：单测 `m13FlowMath.test.ts`（按 `ann3d-flow-pure` 行标记**抽取 m13 源码求值**，测真实实现：四角归一 / 圆角路径钳制与退化输入 / dash 相位回绕，12 例）+ `pinConfig.test.ts` 流光几何 6 例 + `annBridge.test.ts` focused/flow 5 例；`tmp/flow-ring-probe.mjs`（probe-host 直驱引擎 + sharp 逐像素，**品红描边卡 + 聚焦/未聚焦差异像素**自校准）：亮光到卡框平均偏离 **0.7px**、最大 3px、**窗口外 0 个**，俯视 65° 仍 0.6/2px；四角上边 298 > 下边 269（近边长于远边 = 真透视梯形；平视 290/283 ≈ 等长）；未聚焦差异像素 **0** 且 `display:none`；`tmp/flow-frontend-smoke.mjs`（真实 vite 前端）：载荷带 `focused:true` + `flow{0.0308,0.0889,0.0444}`（= 8/W、8/90、4/90）。
- `_cb`：`index.html` m13 `20260946` → **`20260947`**；前端 `AnnotationLayer.tsx` iframe `_cb` `20260946` → **`20260947`**（外层 ≥ 引擎）。
- **探针环境坑（写下来免得再踩）**：headless 渲染器的 `performance.now()` 被虚拟化（实测倍率 ≈0.5，随出帧推进）、rAF 仅 ~10–12 帧/s → **绝对圈速不能在 headless 断言**（圈速由纯函数单测 + 「相位 = (now−startedAt)/period×周长」的引擎自时钟一致性覆盖）；像素取证必须**按 flow.bbox 圈定区域**，否则泼溅场景里的暖色块会以同样的品红判据命中、把卡框参照拉歪 6px。
- **非目标**：编辑器选中态不加流光；text/media 卡首版不参与（与高亮档一致）；卡面纹理/透明度零改动；non-streaming（Base3DViewer）路径无 m13，行为不变。
- **验收操作**：vite 重启（node_modules 下 web-frontend 改动不热更）+ 浏览器硬刷新 → 展厅/发布页点热点标柱，看亮光沿卡框绕行；点另一条看切换。

---

### 改动 18：入场扩散动画（★ 2026-09-15 建；**★ 2026-09-16 三改：回到 DMH 真实算法「距离遮罩」并照抄其节奏**；m14 + m13 标柱门控 + m12 挂接）

> **2026-09-16 第三次改版摘要（当前形态）**：结论先说 —— **DMH 用的就是「距离遮罩」**，不是官方 `reveal-radial.mjs` 那套「点阵波 + 抬升波」。
> 证据：DMH 线上工程 `11582536996864-v2/2517209.json` 的场景数据里，`gsplatRevealRadial` 的着色器块（在 `__game-scripts.js`）就是 `uRevealRadius + length(center - uRevealCenter)` 的简单遮罩（波外 `center = vec3(1e10)`、边界 `smoothstep` 淡出），属性为 `speed16 / acceleration10 / endRadius500000 / delay0 / oscillationIntensity0.15 / center[0,0,0] / forceLegacy true`（运行时复验一致）。
> 于是**上一版（点阵+抬升+双色染）整块撤回** —— 那是 PlayCanvas **官方引擎示例**，与 DMH 无关。初版其实已经是 DMH 的忠实移植，真正的差距在**参数**上。
> ★ **"太快了"的根因 = 时长**：DMH 波前 `r(t) = 16t + 5t²`（局部单位），其模型局部包围球半径 = `hypot(504.1, 223.9, 506.7) ≈ 749`（实测 mesh AABB 半尺寸）⇒ 扫过模型需 **≈ 10.7s**；而上一版总时长 2.74s，**快了约 4 倍**。归一化成「× boundRadius」：`speed = 16/749 ≈ 0.0214`、`acceleration = 10/749 ≈ 0.0134`（比值 16:10 ✓ —— 旧注释写的 `0.35:0.56 与 DMH 的 16:10 同比例` **是反的**：0.625 vs 1.6，互为倒数）。
> ★ 另两处旧认知也要纠正：① DMH 的 `endRadius=500000` 要 314 秒才触达 ⇒ 它**永不"结束"**，波只是一直往外扩（我们为了能摘 modifier 必须有终点，取 `1.0R`，可见部分等价）；② DMH 的**边缘带是着色器里硬编的 0.5 个局部单位**（÷749 ≈ 0.0007R）= **近硬边**，抖动 0.15/749 ≈ 看不见 —— 初版归一化后给了 `0.06R` 带宽、`0.04R` 抖动（分别厚约 90 倍 / 大 200 倍）⇒ 观感是"软边擦除"而非干净的球形推进。

**文件**：`mods/m14-intro.js`（**新建模块**） + `mods/m13-ann3d.js`（标柱门控） + `mods/m12-entry.js`（挂接一行） + `index.html`（加载 + `?intro` 参数）

**原因**：发布页（只读）需要泼溅模型的「绕中心由内向外扩散显形」入场动画。实现必须走引擎原生 work-buffer 注入（`gsplat.setWorkBufferModifier({glsl})` + `setParameter` —— unified 模式下 `entity.gsplat.material` 为 null，改材质的老办法不适用）。而**标柱是挂在 modelEntity 下的独立几何**，不受该着色器影响 → 默认「模型还没长出来，标柱先飘在空中」；因此 m13 需要一个**门控**：扩散期间抑制标柱上屏，扩散结束后恢复。门控由 m14 的注入点直接驱动（不经前端往返），才能保证动画首帧与抑制同时生效。

**改动**：
1. **m14 新模块**（`mods/m14-intro.js`，排在 m13 之后加载）：着色器块 = **DMH `GsplatRevealRadial.REVEAL_CHUNK` 的逐字对应**（GLSL + WGSL 双份，引擎按 `device.isWebGPU` 二选一；此前只给 GLSL、`wgsl:null` ⇒ WebGPU 上不播）。语义：波内原样；波外 `center = vec3(1e10)` **且** `scale = vec3(0)`（双保险）；边界带内按 `smoothstep` 淡出。本仓只多两处：① `uRevealDone` 收尾早退（摘 modifier 前先让本帧无副作用）；② `uRevealBand` 取代它硬编的 `0.5`（同值归一化，换尺度模型才不废）。**已无**点阵波/抬升波/`dotTint`/`waveTint`/`revealHash`/`gsplatMakeSpherical`/`gsplatGetSizeFromScale`/`uUnitScale`。状态机 = 单波：`wave = speed·t + 0.5·accel·t²`（`t = elapsed - delay`），到达 `endRadius` 即完成（`completionTime` 预先算出）⇒ 收尾 `setWorkBufferModifier(null)` 摘除。配置 `settings.intro`：`enabled/delay/speed/acceleration/endRadius/oscillationIntensity/bandWidth/center`（**空间量一律 × boundRadius**；速度/加速度亦然 → 任意模型自适应；`speed>0` 且 `endRadius>0` 是硬底线，否则永远全隐 = 整页空白，见 `normalizeConfig` 的两道兜底）+ 只读调试钩子 `window.__introState()`（返回 `armed/installed/phase/time/wave/ratio/endRadius/band/oscillation/center`）。URL 未带 `?intro` → `__introBoot` 直接 return（**完全不介入且不打日志**，编辑器/画廊等路径零影响）。
   - 默认值：`delay 0`、`speed 0.009R/s`、`acceleration 0.0157R/s²`、`endRadius 1.0R`、`oscillationIntensity 0.0002R`、`bandWidth 0.0007R` → 实测总时长 **10.72s**（R=28.809 的模型）。
     ★ **2026-09-17 节奏再调**：DMH 归一值是 `speed 0.0214 / accel 0.0134`（`_cb` 20260963 那版），用户看过之后要求"**起步放慢、收尾放快**"，于是换成更后置的曲线（起步慢 2.4 倍、末端 0.165→0.178 R/s、加速比 7.7×→19.7×），**总时长刻意保持不变**。推导：总时长不变时 `a = 1/(0.5t² + k·t)`（`k = v/a`）；取 `v0 = 0.009 ⇒ k = 0.5723 ⇒ a = 0.0157`。
     ★ **已知取舍（看清再动）**：`endRadius` 仍是 `1.0R`，而它是 AABB **角点**对角距 —— 本模型最长半轴只有 `0.727R` ⇒ **波在 ~8.9s 就已扫完模型，最后 ~1.8s 画面不再变化**（"空转尾巴"）。把 `endRadius` 收到 `0.85R` 能砍掉它（总时长→9.0s），但距离中心 >0.85R 的 splat 会在收尾那一瞬**一起冒出来**（突变），headless 验不了 ⇒ 刻意保留为 1.0R。
   - ★ **`bandWidth` 是唯一的"手感"旋钮**：默认 `0.0007R` ≈ DMH 的近硬边；嫌边太硬就调大（上一版用的 `0.06R` 属软边擦除，不是 DMH 的观感）。
   - `delay` 语义 = **"波出发前等待多久"**（DMH 属性原义，默认 0），不再是上一版那个"抬升波滞后"。
   - **注入分两步（★ 2026-09-15 修复波）**：① 一拿到 `viewer.modelEntity.gsplat` 就注入块 + 半径 0（**不等 `sceneBound`** —— 半径 0 不需要正确的圆心/半径）⇒ 模型在「已被看见」之前就被藏住，消除开场「完整模型闪一下 → 全隐 → 空白 → 才扩散」；② `sceneBound` 就绪后再补 `center`/`boundRadius`/`band` 并启动状态机。两步各有 60s 上限。
   - **放弃路径统一走 `abort()`**（摘块 + `setWorkBufferModifier(null)` + **关 `__ann3dIntroGate(false)`** + 摘 `framerender` + 清 ctx）：凡 `gate(true)` 之后可能抛异常的地方都必须调它，否则会留下「门控恒真而无人置假」= 模型与标柱一起消失（**整页空白**）。
2. **m13 标柱门控（三处 `entity.enabled` 赋值 + 一个 hook）**：`m13-ann3d.js` 模块级 `let introRevealActive = false` + `window.__ann3dIntroGate = (on) => { introRevealActive = !!on; }`（**未调用时恒为 false**）；三处赋值全部写成 **AND 进 m13 自己的判定**：
   - `buildEntry`：`entity.enabled = spec.visible !== false && !introRevealActive;`
   - `reconcile` 同键分支：`old.entity.enabled = it.visible !== false && !introRevealActive;`
   - `updateEntry` 每帧判定：`const effectiveVis = (spec.visible !== false && e.vis !== false) && !introRevealActive;`（**并同时管 hotspot DOM** —— `!effectiveVis` 分支内 `hotspotDom.style.display = 'none'`，否则实体关了 DOM 还浮着）

   ★ **关键约束：门控只「抑制」、绝不「强制显示」** —— m13 自己也会因 LOD（`e.vis`）/`spec.visible` 隐藏标注，写成「门控结束就 `enabled = true`」会覆盖掉 LOD；本实现只在 `false` 方向追加约束，`true` 方向仍由 m13 自身判定说话。
3. **m12 挂接一行**（`mods/m12-entry.js` `main()` 末尾、`window.__ann3dBoot(viewer)` 之后）：`if (typeof window.__introBoot === 'function') window.__introBoot(viewer);`（此刻 `modelEntity` 可能仍为 null，m14 自行轮询就绪后注入）。
4. **index.html**：`sseConfig` 增 `intro: url.searchParams.has('intro')`；新增 `<script src="./mods/m14-intro.js?_cb=20260963">`（排在 m13 之后；每次改 `mods/*` 必须换号，不换的失效是静默的）。
5. **前端**（`node_modules/web-frontend`）：`components/annotation/AnnotationLayer.tsx` 新增 `intro?: boolean` prop（与 `pindblclick` 同款 —— 调用方传常量、不进 `useMemo` deps → **不触发 iframe 重建**）；编辑器（`EditorCanvas`）**不传** → 不播。后端 `backend/app/api/v1/models.py` 的 `viewer-settings` 透传 `metadata_json.renderConfig.intro`（与 `aerial` 同款约定：直传不消毒，规范化由 m14 负责）。

**缓存击穿（当前值；每次改模块内容都要递进）**：`index.html` 各模块 `?_cb` = vendor-engine `20260906` / m01 `20260906` / m02 `20260906` / m03 `20260906` / m04 `20260906` / m05 `20260907` / m06 `20260936` / m07 `20260906` / m08 `20260937` / **m09 `20260953`（改动 19）** / m10 `20260941` / m11 `20260906` / **m12 `20260948`** / **m13 `20260950`** / **m14 `20260955`（09-16 改版）**；前端页级 `_cb` = **`20260955`**（`AnnotationLayer.tsx` / `ShowcasePage.tsx` 弹框 iframeSrc / `GalleryPage.tsx` `buildViewerSrc` 三处，约定：页级 ≥ 引擎最新模块号）。

★ 教训（本特性 T3/T4 均踩过一遍）：**改了哪个模块的内容就升哪个模块的 `_cb`**（只升「新增模块」不够）—— 否则中途已缓存旧模块的浏览器会拿到旧代码，现象是**静默失效**（m13 没升 → 门控不在 = 标柱在模型扩散期间浮在空中；m12 没升 → 动画永不播且零报错）。

**验证**（探针均在 `tmp/intro-probe/`，不入库）：
- `probe5`（T3 静态显隐；本任务 Step 5 重跑）：`intro=1` + 巨大 delay → 全黑；`intro:{enabled:false}` / 无 `intro` 参数 → `__introState() === null` 且画面正常（3/3）。
- `probe6`（T4 状态机/摘除，交付时测得，本轮未重跑）：半径采样序单调不减、完成后亮像素 ≥ 独立满值参照 70%、`installed === false && phase === 4`。
- **`probe7`（本任务）**：宿主页 + 父页 `postMessage({type:'ann:sync'})` 注入标柱（m13 有 `ev.source !== window.parent` + 同 hostname 双校验 → 同页 postMessage 会被丢）→ `__ann3dIntroGate(true)` → `enabled:false`；`(false)` → `enabled:true`（4/4）。催帧走公开协议 `ann:select`（m13 内部置 `renderNextFrame`，静止场景不会自己出帧）。
- **`probe7b`（本任务自查）**：「只抑制不强制」的反向判据 —— `visible:false` 与 LOD 判定隐藏（`minDist` 巨大 → `e.vis=false`）的标柱在门控开/关全程 `enabled === false`，仅可见项随门控恢复（3/3）。
- **`editor-check5`（本任务）**：真实编辑器页 `/admin/annotation-editor`（vite 5173 + 后端 8000，快速登录）：iframe URL **不带 `intro`**、页级 `_cb = 20260950`、`__introState() === null`、3 根真实标柱全部 `enabled === true`（6/6）。
- **`probe-step1` + `probe-tick`（★ 2026-09-15 修复波，两步注入的取证）**：`probe-step1` 用 getter 谎报 `viewer.sceneBound` **迟到 3s** 做 A/B —— 旧实现（等 sceneBound 才注入）在这段窗口里**模型完整可见**（采样亮像素 100993）、注入被推迟到 `modelLoadedFinal`(482ms) 之后 **2973ms**；新实现注入在 `modelEntity` 后 **18ms**（394ms，早于 `modelLoadedFinal` 430ms），窗口内 `installed=true / radius=0 / band=0 / center=[0,0,0]`（只跑过第一步）且**画面全黑**（4/4 + 5/5 全过；注入后 `modelLoadedFinal` 仍变 true、资产 loaded、无 pageerror）。`probe-tick` 给出延迟来源：`modelEntity` 与 `sceneBound` 是同一次赋值（实测相差 **2~3ms**），真正的延迟是 100ms 轮询的相位被首帧重活**饿住**（实测该 tick 被推迟 400~500ms，而 `modelLoadedFinal`/首帧/海报隐藏全在这段窗口里）⇒ 第①步改用 **25ms** 细节奏（非 0、非 rAF 空转）。本波 `probe5` 5/5、`probe6` 6/6 复跑全绿。

**re-apply 提示**：升级引擎重新物理拆分后确认：① `index.html` 保留 m13/m14 两行 `<script>`（含当前 `_cb`）与 `sseConfig.intro`；② m14 是纯新增模块，可整体拷贝；③ m13 搜索 `introRevealActive`：**5 行文本命中 / 4 个逻辑点**（hook 的声明与赋值各占一行 = 2 行，加 3 处 `entity.enabled` 使用点 = 5 行；逻辑点 = 1 处 hook + 3 处使用），**不得出现任何「门控结束就 enabled = true」的强制分支**；④ m12 搜索 `__introBoot`；⑤ 后端 `viewer-settings` 的 `renderConfig.intro` 透传。
**本条目当前 `_cb`（改动 19 与 09-16 改版之后）**：m09 `20260953` / m12 `20260948` / m13 `20260950` / **m14 `20260955`**；前端页级 `_cb` = `20260955`（三处：`AnnotationLayer.tsx` / `ShowcasePage.tsx` / `GalleryPage.tsx`）。

---

### 改动 19：m09 拾取器 release() 修复（★ 2026-09-16；编辑器「点选拾取整体失效」根因）

**文件**：`mods/m09-pick.js`（`Picker.release()`）+ `index.html`（`_cb`）

**现象**：编辑器里任何取点都失败，父页面收到 `pick:error`，message = `Cannot read properties of null (reading 'readTextureAsync')`；引擎 console 打出 `[engine] ❌ occlusion:check 失败` + 同一条 message。**影响范围不止「热点取点」——`picker.pick()` 与 `picker.occluded()` 双双抛错，即编辑器里「点击模型表面添加标注」同样失效**（实测直接调 `picker.pick()` 即复现）。

**根因**：`release()` 销毁了拾取光栅资源，但**没有清掉闭包引用**：

```js
accumPass?.destroy(); accumTarget?.destroy(); accumBuffer?.destroy();   // 销毁了
cacheValid = false;                                                     // 但引用还在
```

而重建守卫是 `if (!accumPass) initRasterAccum(width, height)`（`ensureRendered` 内）——**销毁后的对象仍然「真」**，于是守卫永不触发、`accumBuffer` 永远是那个**已销毁的纹理**。引擎的 `Texture.destroy()` 会把 `this.device` 置 `null`（`vendor-engine.js` 的 `Texture.destroy`），下一次 `readTexture(accumBuffer, …)` → `texture.read` → `device.readTextureAsync` 就是 **`device is null`**。

**触发链**：编辑器自动「吸附存量标柱」每批前调 `viewer.picker.release?.()`（`m12-entry.js` 的 `snap:reanchor`，★ 2026-09-09 为修「吸附命中陈旧光栅缓存」而加）→ 此后 `pick()` / `occluded()` 全部抛错。**该 bug 自 2026-09-09 起就在**（m09/m10/m12 均未被后续改动触碰），只是之后没人再真正用过编辑器拾取，直到 2026-09-16 做「扩散中心点选」时才暴露。

**改动**：`release()` 里销毁后**把三个引用一并置 `undefined`**，让既有重建守卫重新生效：

```js
accumPass = undefined;
accumTarget = undefined;
accumBuffer = undefined;
```

**验证**（探针 `tmp/intro-probe/probe-m09-release-fix.mjs`，不入库）：加载真实编辑器（自动吸附会先 `release()` 一次）后直接调 `picker.pick(0.5, 0.5)` 与 `picker.occluded(0.5, 0.5, {x:0,y:0,z:0})`。修复前两者均抛 `Cannot read properties of null (reading 'readTextureAsync')`；修复后 **`pick → {ok:true, hit:true}`、`occluded → {ok:true, val:true}`**（红 → 绿）。另实测：把真实 device 现场补回那个纹理，`pick` 立刻成功 —— 直接证明诊断成立。

**re-apply 提示**：搜索 `accumBuffer?.destroy()`，确认其后紧跟三个 `= undefined;` 赋值；缺了这三行即回归本 bug。

---

## 本地二开即时生效流程（物理拆分后）

1. 直接编辑对应 `mods/*.js`（见上方映射表，如改相机就改 `mods/m10-renderer.js`）。
2. 浏览器**硬刷新** iframe（Ctrl/Cmd+Shift+R）；若后端静态服务有强缓存，可把 `index.html` 里各 `<script src>` 的 `?_cb=20260904` 自增一版号强制刷新。
3. **无需 merge_back、无需重建单文件**——`index.html` 直接分别加载每个模块，改一处即时生效。

---

## 升级同步操作流程（官方出新版本时）

1. **拉取官方新版本并构建 bundle** → 覆盖 `index.bundle-legacy.js`（权威输入源）：
   ```bash
   cd D:\HBuilderProjects\web3D\vendors\supersplat
   git fetch && git checkout <new-commit>
   # 重新构建 viewer26 bundle → 覆盖 supersplat-viewer26/index.bundle-legacy.js
   ```
2. **重新物理拆分**：
   ```bash
   python scripts/split-viewer26.py
   # 按原行号重新生成 mods/ 下 13 个文件（自动跳过 sourceMappingURL、配对跨模块注释）
   ```
3. **re-apply 自研改动**：按映射表在对应 `mods/*.js` 重新插入 5 处 ★ 改动（参考上方代码块）。
4. **验证**：访问 `http://localhost:5173/showcase` → 点"3D-SOG"，确认无跳转、相机第一帧正确、进度条推进、流式模型渐进清晰。

---

## 风险提示

| 风险 | 概率 | 缓解 |
|------|------|------|
| 官方重构 CameraManager 初始化流程 | 中 | 改动1需在 `new CameraManager` 后重新定位插入点（mods/m10-renderer.js） |
| 官方新增原生 postMessage 协议冲突 | 低 | 我们的协议前缀统一用 `viewer:` / `camera-saved:` / `thumbnail-captured:`，与官方区分 |
| 官方原生支持 `?camera=` / `?locklod` | 低 | 若官方原生支持，删除我们的自研解析，改用官方参数名 |
| `index.html` 参数解析逻辑变更 | 低 | 升级时 diff `index.html` 的 `new URL(location.href)` 段 |
| 跨模块注释被拆分边界切断 | 低 | `split-viewer26.py` 的 `fix_bounds` 已自动配对，重跑即可 |

---

*本文档由方案 Y（务实，当前现状）生成。未来若官方引擎能力覆盖自研需求，优先切换官方原生能力、移除自研 patch。*
