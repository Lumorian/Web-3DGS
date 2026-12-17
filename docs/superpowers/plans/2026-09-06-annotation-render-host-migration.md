# 热点标柱渲染宿主迁移 实施计划（方案 A：引擎内渲染）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 pin/文字/媒体三类标签标注的渲染与锚定从"前端 three/DOM 叠加层"迁移到 viewer26 引擎场景内，结构上根治"旋转视角标柱漂移"。

**Architecture:** 引擎侧新增 `mods/m13-ann3d.js`（场景实体系统，挂 `modelEntity` 子节点，每帧 `prerender` 更新姿态/遮挡/可见性，DOM hotspot 点击回传）；前端保留数据流与编辑交互（store/选中/Gizmo/undo/保存），新增 `ann:sync`（全量渲染数据）+ `ann:select`/`ann:transform`（交互）协议；旧 three/DOM 标签渲染改为默认关闭（legacy 开关回退用）。

**Tech Stack:** PlayCanvas viewer26（`backend/static/supersplat-viewer26/mods/`，经典 `<script>` 物理拆分、共享全局作用域）；React + zustand（`node_modules/web-frontend`）；vitest（前端单测）；Playwright（E2E 结构验证，脚本 `tmp/*.mjs`）。

**Spec:** `docs/superpowers/specs/2026-09-06-annotation-render-host-migration-design.md`

## Global Constraints

- 引擎文件改动后必须**升 `index.html` 对应 `<script>` 标签的 `?_cb=` 版本号**（当前最高 `20260908`，本计划新增 `m13-ann3d.js?_cb=20260909`），否则浏览器缓存旧文件；`CUSTOM_PATCHES.md` 按既有格式追加「改动 12」。
- 前端源码在 `node_modules/web-frontend`；**修改后必须重启 vite**（该目录不热更）。vite 启动命令（项目根）：`node node_modules/vite/bin/vite.js node_modules/web-frontend`。
- 前后端跑测环境：后端 `localhost:8000`（uvicorn，backend 目录），前端 `localhost:5173`；E2E 引擎直测用 `probe-host.html`（`http://localhost:8000/app/supersplat-viewer26/probe-host.html`，`window.__boot(src)` 加载引擎，`window.__rec` 记录消息）。
- 标注数据语义（不得改变）：`position` = **模型局部坐标**；`rotation` = 局部欧拉度；`worldSize` = **最终世界尺寸**（w/h 世界单位，不随模型 scale 放大）；pin/text 恒竖直+文字正读（D4 语义）；媒体 wall/billboard/vertical 既有语义。
- 播放 `engineReady` 前置：所有 `ann:*` 下发必须等引擎 `viewer:ready`（前端已有 engineReady 状态）。
- 引擎侧协议统一前缀 `ann:*`；回传统一走 `window.parent.postMessage(msg, '*')`。
- 契约参考（已存在，勿重发明）：`m12-entry.js` 中 `viewer.modelEntity`、`worldPointFromLocal`/`worldPointToLocal`/`worldNormalToLocal`、`mediaMeshes` 表与 `media:upsert/remove` 处理器、中央 message handler 链（`if (msgType === '...') {...return;}`）；`m09-pick.js` 的 `Picker.occluded(x, y, worldPoint)`；前端 `IframeAnnotationViewerHandle`、`editorStore.postToEngine`、`GizmoController`、`labelTextures.ts`。
- 所有新前端纯函数必须配 vitest 单测；引擎侧交付以 Playwright 断言脚本验收（写入 `tmp/ann3d-*.mjs`）。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `backend/static/supersplat-viewer26/mods/m13-ann3d.js`（新建） | 引擎内标注实体系统：`ann:sync/ann:select/ann:transform/ann:click/ann:query` 协议、实体 reconcile、每帧姿态（文字水平/双面/billboard）、世界尺寸归一、LOD 可见性、遮挡双层衰减、DOM hotspot |
| `backend/static/supersplat-viewer26/index.html` | 引入 m13（`_cb=20260909`）；m12 如改则同步升版 |
| `backend/static/supersplat-viewer26/mods/m12-entry.js` | media 渲染路径合并为 ann:sync 的 media kind（迁移后旧 `media:upsert` 保留兼容+注释） |
| `backend/static/supersplat-viewer26/CUSTOM_PATCHES.md` | 追加「改动 12」记录（协议表+机制+re-apply 提示） |
| `node_modules/web-frontend/src/components/3d/annotations/annBridge.ts`（新建） | 纯函数：annotations → `ann:sync` 载荷（`buildAnnSyncItems`）、ann 实体纹理 key、`annTransformFromPose` 等；reconcile 差量 |
| `node_modules/web-frontend/src/components/3d/annotations/annBridge.test.ts`（新建） | annBridge 单测 |
| `node_modules/web-frontend/src/components/3d/annotations/labelTextures.ts` | 新增 `badgeDataUrl/textCardDataUrl`（canvas → dataURL 供引擎纹理） |
| `node_modules/web-frontend/src/components/3d/annotations/editor/EditorCanvas.tsx` | ann:sync/ann:select/ann:transform 接线（替换 ThreeLabelOverlay 标签渲染路径；保留 Gizmo） |
| `node_modules/web-frontend/src/components/3d/annotations/PublishedModelViewer.tsx` / `AnnotationViewerOverlay.tsx` | 只读/展示页接入 ann:sync |
| `node_modules/web-frontend/src/components/3d/annotations/threeLabelOverlay.tsx` | 标签渲染退役（仅 Gizmo 宿主；文件保留，注释标注引擎渲染启用） |

---

### Task 1: m13 骨架（协议解析 + 实体管理 + pin 徽章全链路）

**Files:**
- Create: `backend/static/supersplat-viewer26/mods/m13-ann3d.js`
- Modify: `backend/static/supersplat-viewer26/index.html`（在 m12 之后加 script 标签）
- Test: `tmp/ann3d-verify-1.mjs`（Playwright，新建）

**Interfaces:**
- Consumes: `viewer.modelEntity`（`viewer.global.app`）；前端消息 `{type:'ann:sync', items:[Ann3DItem]}`。
- Produces: 引擎回传 `{type:'ann:query', items:[{id, world:[3], local:[3], visible}]}`；协议 `ann:sync` 的 `Ann3DItem = {id, kind:'pin'|'text'|'media', position:[3], rotation:{x,y,z}, worldSize:{w,h}, text?, labelStyle?, dataUrl?, mediaKind?, visible?, maxDist?, minDist?}`。

- [ ] **Step 1: 写 E2E 断言脚本**（`tmp/ann3d-verify-1.mjs`）：加载 probe-host + 引擎（`content=/static-models/c1a4e3bf49f5.sog&noui&noanim`），等 `viewer:ready` + `camera:subscribe` 后向 iframe 发：

```js
// 断言1：ann:sync 一条 pin → ann:query 回传实体世界坐标与拾取点一致（偏差<0.05）
await page.evaluate(() => {
  const f = document.getElementById('v26');
  f.contentWindow.postMessage({ type: 'ann:sync', items: [
    { id: 'ann-p1', kind: 'pin', position: [-8.6741, -5.8025, 5.7213], rotation: {x:0,y:0,z:0}, worldSize: {w:0.5,h:0.19}, text: '1', labelStyle: 'big' }
  ] }, '*');
  f.contentWindow.postMessage({ type: 'ann:query', ids: ['ann-p1'] }, '*');
});
// 等待 window.__rec.annQuery 出现 → 断言 world ≈ pick 点换算的世界坐标（见 Step 2 的校验公式）
```

- [ ] **Step 2: 运行脚本确认失败**

Run: `cd "D:/BaiduNetdiskDownload/Web3D" && node tmp/ann3d-verify-1.mjs`（先确认 8000/5173 服务在跑）
Expected: 断言失败（`ann:query` 无回传 / `ann:sync` 无反应——引擎不认识协议）。

- [ ] **Step 3: 实现 m13-ann3d.js 骨架**

```js
// ★ PATCH(2026-09-06) 方案A：标注 3D 实体渲染（引擎内，根治漂移）
// 全局作用域（与 vendor-engine/m01~m12 同域）：Entity / Mesh / MeshInstance / PlaneGeometry /
// Texture / StandardMaterial / Vec3 / Quat / Mat4 / Color / PIXELFORMAT_RGBA8 / FILTER_LINEAR 均可用。
(() => {
  const KEY_CB = '20260909';
  const annEntities = new Map(); // id -> { entity, front, back, mesh, materials, texture, spec, hotspotDom, kind }
  const annSelectId = null;
  let annReady = false;

  const buildPlaneMaterial = (texture, opts = {}) => {
    const m = new StandardMaterial();
    m.diffuse = new Color(0, 0, 0);
    m.emissive = new Color(1, 1, 1);
    m.emissiveMap = texture;
    m.opacityMap = texture;
    m.opacity = opts.opacity ?? 1;
    m.alphaTest = 0.01;
    m.transparent = opts.transparent !== false;
    m.depthTest = opts.depthTest ?? true;
    m.depthWrite = opts.depthWrite ?? true;
    m.cull = 2 /* CULLFACE_BACK */;
    m.useLighting = false;
    m.update();
    return m;
  };

  const buildEntry = (app, modelEntity, spec) => {
    const entity = new Entity('ann3d-' + spec.id);
    entity.setPosition(spec.position[0], spec.position[1], spec.position[2]);
    modelEntity.addChild(entity); // ★ 挂模型子节点 → 世界位姿由引擎层级矩阵自动计算（漂移根治点）
    const mesh = Mesh.fromGeometry(app.graphicsDevice, new PlaneGeometry({ widthSegments: 1, lengthSegments: 1 }));
    let texture = null;
    if (spec.dataUrl) {
      texture = new Texture(app.graphicsDevice, { width: 2, height: 2, format: PIXELFORMAT_RGBA8, mipmaps: false });
      texture.loadImage(spec.dataUrl).then(() => texture.update());
    } else {
      texture = new Texture(app.graphicsDevice, { width: 2, height: 2, format: PIXELFORMAT_RGBA8, mipmaps: false });
    }
    const front = MeshInstance(mesh /* 见下方 PlayCanvas API 用法 */);
    entity.addComponent('render', { meshInstances: [front] });
    return { entity, mesh, texture, spec, hotspotDom: null, kind: spec.kind, frozen: false };
  };
  // ↑ 实际 MeshInstance 构造：new MeshInstance(mesh, material)（同 m04-annotations.js:307-313 写法）

  const reconcile = (items, modelEntity, app) => {
    const seen = new Set();
    for (const it of items) {
      if (!it || it.id === undefined) continue;
      seen.add(String(it.id));
      const key = `${it.kind}|${it.text}|${it.labelStyle}|${it.dataUrl}|${it.worldSize.w}|${it.worldSize.h}`;
      const old = annEntities.get(String(it.id));
      if (old && old.key === key) { old.spec = it; continue; }
      if (old) disposeEntry(app, old);
      const e = buildEntry(app, modelEntity, it);
      e.key = key;
      annEntities.set(String(it.id), e);
    }
    for (const [id, e] of Array.from(annEntities.entries())) {
      if (!seen.has(id)) { disposeEntry(app, e); annEntities.delete(id); }
    }
  };
  const disposeEntry = (app, e) => { /* removeChild + mesh.dispose + texture.destroy + 材料 destroy（仿 m12 mediaMeshes 清理） */ };

  // 协议入口：等 viewer 可用后挂接（在 main() 末尾执行：window.__ann3dBoot(viewer)）
  window.__ann3dBoot = (viewer) => {
    if (annReady) return;
    annReady = true;
    window.addEventListener('message', (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      if (msg.type === 'ann:sync' && Array.isArray(msg.items)) {
        reconcile(msg.items, viewer.modelEntity, viewer.global.app);
      } else if (msg.type === 'ann:query') {
        const out = [];
        for (const id of (msg.ids || annEntities.keys())) {
          const e = annEntities.get(String(id));
          if (!e) continue;
          const w = e.entity.getWorldTransform().getTranslation(new Vec3());
          out.push({ id: String(id), world: [w.x, w.y, w.z], local: [e.entity.getLocalPosition().x, e.entity.getLocalPosition().y, e.entity.getLocalPosition().z], visible: e.entity.enabled });
        }
        window.parent.postMessage({ type: 'ann:query', items: out }, '*');
      }
    });
  };
})();
```

并在 `m12-entry.js` 的 `main()` 末尾（`window.parent.postMessage({type:'viewer:ready'})` 之后的 `return viewer;` 前）加一行：

```js
window.__ann3dBoot(viewer);
```

- [ ] **Step 4: index.html 引入 m13**

Run（PowerShell 编辑或用编辑器）：在 `index.html` 的 `m12-entry.js?_cb=20260908` 行后插入 `<script src="./mods/m13-ann3d.js?_cb=20260909"></script>`；同时把 m12 的 `_cb=20260908` → `20260909`（m12 已改）。

- [ ] **Step 5: 校验脚本补齐 pick 对照断言并运行**

在 `tmp/ann3d-verify-1.mjs` 中：先 `{type:'pick', x:620, y:400}` 取得 `L0`（引擎拾取），再 ann:sync 用同一 `L0` 建 pin，`ann:query` 读 `world`，校验：

```js
const R180 = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; // 本模型默认模型矩阵（经 modelWorld 广播读取更稳）
// 校验：query.world ≈ modelWorld × L0（列主序 apply）；偏差 < 0.05 即"实体与拾取点同一世界位置"
```

Run: `node tmp/ann3d-verify-1.mjs`
Expected: PASS（实体世界坐标 = pick 点世界坐标；同时截图 `tmp/ann3d-t1.png` 可见绿色/徽章渲染于模型上——用 `{type:'pick',x,y}` 已知命中点候选循环，确保面积有内容）。

- [ ] **Step 6: 提交**

```bash
git add backend/static/supersplat-viewer26/mods/m13-ann3d.js backend/static/supersplat-viewer26/index.html backend/static/supersplat-viewer26/mods/m12-entry.js tmp/ann3d-verify-1.mjs
git commit -m "feat(标柱): 引擎内标注实体骨架（ann:sync/ann:query，方案A-T1）"
```

---

### Task 2: 徽章纹理 + 每帧姿态（文字水平/双面/尺寸归一）+ LOD/遮挡 + hotspot 点击 + 选中

**Files:**
- Modify: `backend/static/supersplat-viewer26/mods/m13-ann3d.js`
- Test: `tmp/ann3d-verify-2.mjs`（新建）

**Interfaces:**
- Consumes: ann:sync 的 `Ann3DItem`（同上）；`viewer.picker.occluded(x, y, worldPoint)`（m09 已有）；引擎 `app.on('prerender')` 钩子。
- Produces: 回传 `{type:'ann:click', id}`；`{type:'ann:select', id|nul}` 监听。

- [ ] **Step 1: 写 E2E 断言**（`tmp/ann3d-verify-2.mjs`）：ann:sync 一条 pin +一条 text → 旋转相机（page.mouse 拖拽）后 `ann:query.world` 在两次查询之间**旋转前后世界坐标不变**（漂移断言：|Δworld| < 1e-6）；且 visible 随 `maxDist`（设为 5，远则隐藏）；DOM `.pc-ann3d-hotspot` 出现；脚本模拟 click 该元素 → 收到 `ann:click`。

- [ ] **Step 2: 运行确认失败**（引擎尚无这些行为）。Run: `node tmp/ann3d-verify-2.mjs` → Expected: FAIL（无 hotspot DOM/uniform 行为）。

- [ ] **Step 3: 实现每帧姿态与交互**（在 m13 内给 `buildEntry` 的 `entity` 加 front/back 双子实体 + 每帧更新回调）

```js
// ★ 每帧姿态（等价前端 T3 语义平移）：
//  - 徽章恒竖直+文字正读（D4）：世界 base 四元数 = modelQuat × localQuat(rotation) 后，
//    把文字上方向对齐「相机 up 在面片切平面上的投影」——数学同 threeLabelOverlay.uprightLabelQuat
//  - 双面（D3）：back = front × rotY(π)
//  - 尺寸归一：setLocalScale(worldSize.w / modelScaleMax, worldSize.h / modelScaleMax, 1)
say function updateOnPrerender(e, viewer) {
  const camQuat = AnnotationCamera.getRotation(); // 用 camera.entity.getRotation()
  const mQuat = new Quat().setFromMat4(viewer.modelEntity.getWorldTransform());
  const lQuat = new Quat().setFromEuler(d2r(rot.x), d2r(rot.y), d2r(rot.z), 'XYZ');
  const baseQ = mQuat.clone().multiply(lQuat);
  if (e.kind !== 'media' || e.spec.mediaOrientation === 'billboard') {
    baseQ = uprightTextQuat(baseQ, camQuat);   // 见下方纯函数
  }
  e.front.setRotation(baseQ);
  e.back.setRotation(baseQ.clone().multiply(rotY180Quat()));
  // LOD visible / 遮挡衰减（双层思路：front 正常材质 + back overlay 材质 depthTest:false, opacity 0.25 当被挡）
  ...
}
// uprightTextQuat（PC API 版，前端 uprightLabelQuat 的等价实现，供 E2E 断言世界朝向）
const uprightTextQuat = (baseQ, camQ) => { /* Vec3 数学同 T3：n=(0,0,1)applyQuat(baseQ)；up=(0,1,0)applyQuat(camQ)；
  tangent=up-(up·n)n；退化回 n×camRight；目标基底按列写入 Mat4→setFromRotationMatrix */ };
```

- [ ] **Step 4: hotspot DOM 与点击**

```js
// buildEntry 时创建：div.pc-ann3d-hotspot（同 m04 的 hotspotDom 模式，注入 CSS：position:absolute;transform:translate(-50%,-50%);pointer-events:auto;z-index:10）
// prerender 内：screenPos = AnnotationCamera.camera.worldToScreen(world); hotspotDom.style.left/top = px
// click 监听 → window.parent.postMessage({type:'ann:click', id: e.spec.id}, '*')
// 仅编辑态挂点击（后续按 ann:interactive {on:boolean} 开闭；默认 on）
```

- [ ] **Step 5: LOD 与遮挡**

```js
// 每帧（节流 1s）：dist = world.distanceTo(camPos)；visible = spec.visible !== false && dist <= (spec.maxDist||Infinity) && dist >= (spec.minDist||0)
//   visible=false → entity.enabled=false
// 遮挡（节流 250ms，同前端旧节奏）：occluded = viewer.picker.occluded(screenX, screenY, world)
//   → 双层：front 材质 opacity = occluded ? 0.35 : 1；高层 overlay mesh（depthTest:false）opacity = 0.25（可点可见）
```

- [ ] **Step 6: 运行 E2E 断言**

Run: `node tmp/ann3d-verify-2.mjs`
Expected: PASS（旋转前后世界坐标不变 / maxDist 隐藏 / ann:click 到达 / 截图 `tmp/ann3d-t2.png` 双面文字正读）。

- [ ] **Step 7: 提交**

```bash
git add backend/static/supersplat-viewer26/mods/m13-ann3d.js tmp/ann3d-verify-2.mjs
git commit -m "feat(标柱): 引擎内标注每帧姿态/双面/遮挡/hotspot点击（方案A-T2）"
```

---

### Task 3: media kind（图片/视频）并入 ann:sync

**Files:**
- Modify: `backend/static/supersplat-viewer26/mods/m13-ann3d.js`（media 分支：`dataUrl` 图或 video 元素复刻 m12 `media:upsert` 的视频纹理 upload 路径）
- Modify: `backend/static/supersplat-viewer26/mods/m12-entry.js`（旧 `media:upsert/remove` 保留兼容 + 注释指向 ann:sync；确保无重复实体）
- Test: `tmp/ann3d-verify-3.mjs`

- [ ] **Step 1: E2E 断言**：ann:sync kind=media + dataUrl（一张 8x8 jpg data URL，内置 base64）→ 截图可见媒体平面 + ann:query 正常。旧 `media:upsert` 下发 → 仅一条实体（新系统生效，旧路径不再重复渲染）。

- [ ] **Step 2: 运行确认失败**（media kind 尚无实现）。

- [ ] **Step 3: 实现 media 分支**（m13 内）——图片：`Texture.loadImage(dataUrl)`; 视频：`<video src=dataUrl>` + `app.on('framerender')` 内 `texture.upload()`（逐字复用 m12 `mediaMeshes` 的视频处理方式，抽到共用 helper `attachMediaTexture(entity, spec)`）。

- [ ] **Step 4: m12 旧 media 路径降级为兼容**

在 m12 `media:upsert` 处理器开头插一行：

```js
// ★ PATCH(2026-09-06) media 渲染已迁移至 m13 ann:sync（kind=media）；旧协议保留仅作兼容双保险
if (window.__ann3dBootMediaRedirect) return;
```

- [ ] **Step 5: 运行 E2E** → PASS（截图 `tmp/ann3d-t3.png` 媒体可见、无重复）。

- [ ] **Step 6: 提交**

```bash
git add backend/static/supersplat-viewer26/mods/m13-ann3d.js backend/static/supersplat-viewer26/mods/m12-entry.js tmp/ann3d-verify-3.mjs
git commit -m "feat(标柱): media 并入引擎内标注（方案A-T3）"
```

---

### Task 4: 前端 ann:sync/select/transform 编排 + 编辑器/只读接入

**Files:**
- Create: `node_modules/web-frontend/src/components/3d/annotations/annBridge.ts` + `annBridge.test.ts`
- Modify: `node_modules/web-frontend/src/components/3d/annotations/labelTextures.ts`（新增 toDataURL 出口）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/EditorCanvas.tsx`
- Modify: `node_modules/web-frontend/src/components/3d/annotations/PublishedModelViewer.tsx`、`AnnotationViewerOverlay.tsx`

**Interfaces:**
- Consumes: `buildAnnSyncItems(annotations): Ann3DItem[]`（纯函数，本任务定义并单测）；`postToEngine`（editorStore 已有，或 `iframe.contentWindow.postMessage`）。
- Produces: 协议载荷（与 Task1 的 Ann3DItem 完全一致）；`annTransformFromPose(localDelta, modelQuat)` 沿用现有 `worldDeltaToLocalDelta`。

- [ ] **Step 1: 写失败单测（annBridge.test.ts）**

```ts
import { buildAnnSyncItems } from './annBridge';
import { describe, it, expect } from 'vitest';
describe('buildAnnSyncItems', () => {
  it('把 pin/text/media 映射为 Ann3DItem（排除 rect/shape/measure/screen/hazard）', () => {
    const list: any[] = [
      { id: 'p1', type: 'pin', title: '1', position: [1, 2, 3], rotation: { x: 0, y: 0, z: 0 }, worldSize: { w: 0.5, h: 0.19 }, visible: true },
      { id: 't1', type: 'text', title: '文字', position: [0, 0, 0] },
      { id: 'r1', type: 'rect', title: '框', position: [0, 0, 0], corners: [[0,0,0],[1,1,1]] },
    ];
    const items = buildAnnSyncItems(list);
    expect(items.map(i => i.id)).toEqual(['p1', 't1']);
    expect(items[0].kind).toBe('pin');
    expect(items[0].worldSize).toEqual({ w: 0.5, h: 0.19 });
    expect(items[1].kind).toBe('text');
    expect(items[1].text).toBe('文字');
  });
  it('media 输出 dataUrl/媒体类型；缺源时丢弃', () => { /* ... */ });
});
```

- [ ] **Step 2: 运行确认失败**（`cd node_modules/web-frontend && node ../../node_modules/vitest/vitest.mjs run src/components/3d/annotations/annBridge.test.ts` → 模块不存在）。

- [ ] **Step 3: 实现 annBridge.ts（纯函数集中）**

```ts
import { labelKindOf } from './labelTransform';
export interface Ann3DItem { id: string; kind: 'pin'|'text'|'media'; position: [number,number,number];
  rotation: {x:number;y:number;z:number}; worldSize: {w:number;h:number};
  text?: string; labelStyle?: string; dataUrl?: string|null; mediaKind?: 'image'|'video';
  visible?: boolean; maxDist?: number; minDist?: number; }
const NON_LABEL = ['screen','measure','shape','rect','hazard'];
export function buildAnnSyncItems(annotations: readonly any[]): Ann3DItem[] { /* 按 Global Constraints 映射；media 的 dataUrl 取自 ann.media?.dataUrl || ann.mediaUrl；缺数据源的 media 丢弃 */ }
export function annItemsKey(items: Ann3DItem[]): string { /* JSON 稳定化摘要，供防抖 diff 后全量 */ }
```

（`rotation` 使用 `resolveLabelTransform(ann).rotation`；`worldSize` 同源；`visible !== false` 缺省 true；`maxDist/minDist` 透传。）

- [ ] **Step 4: labelTextures.ts 增加 dataURL 出口**

```ts
export function badgeDataUrl(spec: Parameters<typeof createBadgeTexture>[0], ann?: any): string | null {
  const t = createBadgeTexture(spec.text, spec.labelStyle, ann ? resolvePinBadgeSpec(ann) : undefined).texture as any;
  return t?.canvas?.toDataURL?.() ?? null;
}
export function textCardDataUrl(text: string): string | null { /* 同法 */ }
```

- [ ] **Step 5: 前端写入实际测试到 EditorCanvas（替换标签渲染）**

- 新增 effect（EditorCanvas）：`engineReady && handleRef` 后：

```ts
// ★ PATCH(2026-09-06) 方案A：std 标注渲染迁至引擎（ann:sync）
useEffect(() => {
  if (!engineReady) return;
  let lastKey = '';
  const unsub = useEditorStore.subscribe(
    (s) => s.annotations,
    (anns) => {
      const items = buildAnnSyncItems(anns);
      const key = annItemsKey(items);
      if (key === lastKey) return;
      lastKey = key;
      handleRef.current?.postToEngine?.({ type: 'ann:sync', items });
    },
  );
  return unsub;
}, [engineReady, currentModel?.id]);
```

（`postToEngine`：若无此 handle 方法则直接 `iframeRef.current?.contentWindow?.postMessage(...)`。）

- `handleLabelSelect` 处追加 `handleRef.current?.postToEngine?.({type:'ann:select', id: ann?.id ?? null})`；
- **ann:click 监听**（EditorCanvas 既有回传 debug 的 message 监听处追加）：

```ts
if (d.type === 'ann:click' && typeof d.id === 'string') {
  if (editing /* 用 store 的 editing 状态 */) {
    const ann = annotationsRef.current.find((a) => String(a.id) === String(d.id)) ?? null;
    if (ann) handleLabelSelect(ann);
  }
}
```

- Gizmo 拖拽：删除/绕过「ThreeLabelOverlay 附着 mesh」的交互（overlayRef 不再传 mesh），Gizmo 拖拽期间每帧 `ann:transform` 实时回写（GizmoController 现有 `worldDeltaToLocalDelta` 数学复用，用 `onDraggingChange(true)` 建立、`onTransformEnd` 终结）；
- **引擎不可用时回退 DOM 层**：EngineAnnotationLayer 的 `suppressLabelKinds={engineReady}`（而非 overlayReady）——engineReady=false 时 DOM 标签仍然渲染（§5 降级路径），true 时压制 DOM、由引擎实体渲染；
- `ThreeLabelOverlay`：仅保留 Gizmo/选中宿主与空渲染（`labelsOnly` 不再作为可见内容传入——传 `[]`）。

- [ ] **Step 6: 只读/展示页接入**（PublishedModelViewer / AnnotationViewerOverlay）：同样 `engineReady && annotations` 订阅 → `ann:sync`（无 select/transform）。

- [ ] **Step 7: 重启 vite → vitest 全量回归**

```bash
powershell Start-Process node "node_modules/vite/bin/vite.js" "node_modules/web-frontend"  ## 重启
cd node_modules/web-frontend && node ../../node_modules/vitest/vitest.mjs run src/components/3d/annotations  # 期待 222+ 全绿
```

- [ ] **Step 8: 编辑器手动 E2E（tmp/ann3d-editor.mjs）**：登录 → 编辑器 → 放置 pin（点模型）→ 旋转 → 断言页面无 `canvas` three 徽章层、截图像素处 pin 显示；`ann:query` 手动注入一条看实体。人工观察：旋转 0/45/90/180 时 pin 贴在表面不漂。

- [ ] **Step 9: 提交**

```bash
git add node_modules/web-frontend/src/components/3d/annotations/annBridge.ts node_modules/web-frontend/src/components/3d/annotations/annBridge.test.ts node_modules/web-frontend/src/components/3d/annotations/labelTextures.ts node_modules/web-frontend/src/components/3d/annotations/editor/EditorCanvas.tsx node_modules/web-frontend/src/components/3d/annotations/PublishedModelViewer.tsx node_modules/web-frontend/src/components/3d/annotations/AnnotationViewerOverlay.tsx tmp/ann3d-editor.mjs
git commit -m "feat(标柱): 前端 ann:sync 编排与编辑器/只读接入（方案A-T4）"
```

---

### Task 5: 旧渲染退役开关 + 全量回归 + 文档收尾

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/threeLabelOverlay.tsx`（文件头注释标注"引擎渲染启用后本层仅作 Gizmo 宿主"，`renderFrame` 内标签渲染提前 return——保测试可挂）
- Modify: `backend/static/supersplat-viewer26/CUSTOM_PATCHES.md`（追加「改动 12」：m13 协议表 `ann:sync/ann:select/ann:transform/ann:click/ann:query` + `_cb=20260909` + re-apply 提示）
- Test: `tmp/ann3d-drift-proof.mjs`（最终漂移结构验证）

- [ ] **Step 1: 最终结构验证脚本**（`tmp/ann3d-drift-proof.mjs`）：
  1. `ann:sync` 一条真实拾取点 pin（`{type:'pick',x:620,y:400}` 的结果 L0）；
  2. `ann:query` 读实体世界坐标 W_i；
  3. **旋转 0/90/180/270°**（4 次鼠标拖拽）每步读 W：断言所有 W 与初始 W_i 恒定（|Δ| < 1e-6 —— 引擎内实体不会因相机而动）；
  4. 期间也断言「实体屏幕位置」= 引擎 `worldToScreen` 于模型表面（即截图人工复核 pin 贴面）。

- [ ] **Step 2: 运行** → PASS（`tmp/ann3d-drift-results.md` 记录四轮数据；截图 `tmp/ann3d-final-r0/90/180.png`，人工复核：pin 始终贴在楼面上）。

- [ ] **Step 3: CUSTOM_PATCHES 改动 12 条目**（按既有格式：文件/原因/改动/协议表/re-apply 提示；标注 `★ PATCH(2026-09-06)`）。

- [ ] **Step 4: 全量回归三连**

```bash
cd node_modules/web-frontend && node ../../node_modules/vitest/vitest.mjs run src/components/3d/annotations
node ../../node_modules/typescript/bin/tsc -p tsconfig.app.json --noEmit | grep -c "EditorCanvas"   # 期望 0（本计划文件无新错误；既有错误不计）
cd "D:/BaiduNetdiskDownload/Web3D" && node tmp/ann3d-drift-proof.mjs
```

- [ ] **Step 5: 提交**

```bash
git add backend/static/supersplat-viewer26/CUSTOM_PATCHES.md node_modules/web-frontend/src/components/3d/annotations/threeLabelOverlay.tsx tmp/ann3d-drift-proof.mjs tmp/ann3d-drift-results.md
git commit -m "feat(标柱): 旧渲染退役开关+结构验证+文档（方案A-T5）"
```

---

## 实施顺序提醒

- Task 1~3 引擎侧（重启后端不需要，硬刷新即可——`_cb` 已升版；但**浏览器需 Ctrl+Shift+R**）；
- Task 4~5 前端侧（**必须重启 vite** 再手测）；
- 每个 Task 的 E2E 脚本都依赖服务在跑（8000/5173）；脚本头部统一含"服务未起则提示"。

## 验收口径（最终）

1. 结构验证：旋转 0/90/180/270° 引擎内实体世界坐标恒定（Δ<1e-6），且贴面（pick 点=实体世界点）；
2. 编辑器/发布页：pin/文字/媒体视觉=引擎实体；放置/选中/面板/Gizmo/undo/保存全部可用；
3. 回归：vitest 全绿（含新增 annBridge 用例）、tsc 无本计划新增错误、E2E 三脚本 PASS；
4. 遗留边界：`rect/shape/measure/screen/hazard` 仍走 DOM 层（若后续也要引擎化，另立项）。
