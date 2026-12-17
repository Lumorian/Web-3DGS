# 标签 3D 世界空间化 + 标柱橙框 1:1 复刻 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 标柱（Pin）/文字标牌/图片视频标签改造为 3D 世界空间面片对象（贴图材质、XYZ 位移/旋转 Gizmo、位姿随标注保存），标柱样式 1:1 复刻对标橙色半透明圆角标注框，架构性修复「图片标柱位置漂移」与「尺寸不随视距缩放」。

**Architecture:** 独立同步 WebGL 叠加层（`ThreeLabelOverlay`）：透明 canvas 覆盖 viewer26 iframe，每帧复用 IframeAnnotationViewerHandle 的 threeCamera/threeModel 矩阵，在本地 three 场景把标签渲染为面片（CanvasTexture/ImageTexture/VideoTexture），painter 排序 + 双面渲染；编辑态挂 TransformControls Gizmo；3D 层激活时旧 DOM 标签渲染压制（初始化失败回落）。几何标注/数据屏不动。

**Tech Stack:** React 18 + THREE + three/addons TransformControls + jsdom-vitest + Playwright；无新 npm 依赖。

**Spec:** `docs/superpowers/specs/2026-08-30-label-3d-overlay-design.md`（本计划从其论证；冲突时以 spec 为准）

## Global Constraints

- **非 git 仓库**：无 commit 步骤；完成 = 文件落盘 + 测试证据。
- **vite 不热更**：改 `node_modules/web-frontend` 后必须重启 vite 才生效（测试/验证前先重启 5174）。
- 测试命令：`cd D:\BaiduNetdiskDownload\Web3D\node_modules\web-frontend && npx vitest run <path>`；类型 `npx tsc --noEmit -p tsconfig.app.json`；后端本轮无改动。
- 交互/数据约定：`rotation:{x,y,z}`（度）、`worldSize:{w,h}`、`labelStyle:'big'|'small'` 写入标注；旧数据缺失 → 默认（rotation=0，worldSize 按类型基准，朝向=有 normal→贴墙否则 billboard，labelStyle='big'）。
- 位姿存储为**模型局部坐标**（与既有 position 同语义）；gizmo 拖拽期间 store 仅拖拽结束写一次（pushUndo 时机沿用）。
- 3D 层渲染面片 `DoubleSide` + `depthWrite:false` + 按相机距离降序（painter）；遮挡/背面剔除不启用（与现状一致）。
- 标柱框视觉规格（1:1 基准）：大框 260×90 设计像素，圆角 12，`rgba(244,148,58,0.55)` 填充，`rgba(255,166,87,0.95)` 内描边 2px，外框 `rgba(255,166,87,0.85)` 1px（留 8px 边距），白色粗体 26px 居中水阴影；小卡 200×56，`rgba(20,24,32,0.62)` + 橙描边 `rgba(255,166,87,0.8)`，白字 22px。
- 世界尺寸换算：media 世界尺寸 = `mediaWidth/Height × 0.01` 模型单位；pin 默认 `worldSize {w:2.4,h:0.9}`；text 默认 `{w:2.2,h:1.0}`（按 decorFontSize 缩放因子可后调）。
- 视频纹理：THREE.VideoTexture；未就绪占位深灰 `#1a1a22`；unmount dispose 全部纹理/几何/材质。
- 叠加层 canvas：`alpha:true; antialias:true`；pointer-events 策略：编辑态选中后 gizmo 区域拦截、其余穿透（TransformsControls 标准行为）；只读态整体穿透。

---

## 文件结构

**新增（均在 `node_modules/web-frontend/src/components/3d/annotations/` 下）**
- `labelTransform.ts` + `labelTransform.test.ts` — 纯逻辑：类型默认/merge/序列化/世界↔局部换算（可单测）
- `labelTextures.ts` + `labelTextures.test.ts` — CanvasTexture 工厂（大框/小卡/文字牌）与参数常量
- `threeLabelOverlay.tsx` + `threeLabelOverlay.test.tsx` — 叠加层组件（rAF 循环、场景构建、painter 排序、命中、抑制 prop）
- `GizmoController.tsx` — TransformControls 封装（模式切换/事件桥接/world→local 回写）
- `labelOverlayState.ts`（可选合并进 labelTransform）— 选中/模式状态

**修改**
- `editor/EditorCanvas.tsx` — 注入叠加层（editable + gizmo）+ AnnotationLayer 抑制标签类型
- `AnnotationLayer.tsx` — 新 prop `suppressLabelKinds?: boolean`：为真时跳过 type∈{pin,text} 的 DOM 渲染（media 属 pin）
- `AnnotationViewerOverlay.tsx`、`PublishedModelViewer.tsx` — 只读叠加层接入
- `editor/PropertiesPanel.tsx` — 「三维位姿」分组（位置/旋转/世界尺寸数字输入 + labelStyle 选择 + 旋转模式勾选）
- `editor/editorTypes.ts` — ExtendedAnnotation 增加 `rotation`/`worldSize`/`labelStyle` 可选字段

---

## Task 1: `labelTransform.ts` 纯逻辑（TDD）

**Files:** Create `labelTransform.ts`、`labelTransform.test.ts`

**Interfaces:**
- Produces:
  - `type LabelRotation = { x: number; y: number; z: number }`；`type LabelWorldSize = { w: number; h: number }`；`type LabelStyle = 'big' | 'small'`
  - `LABEL_DEFAULT_SIZE: Record<'pin'|'text'|'media', LabelWorldSize>` = { pin:{w:2.4,h:0.9}, text:{w:2.2,h:1.0}, media:{w:1.2,h:0.9} }（media 基准 120×90 逻辑 px）
  - `labelKindOf(ann) -> 'pin'|'text'|'media'`：`ann.media?.dataUrl||ann.mediaUrl ? 'media' : ann.type==='text' ? 'text' : 'pin'`
  - `resolveLabelTransform(ann): { rotation, worldSize, labelStyle, text }` — 旧数据回退默认；media 用 `ann.mediaWidth/Height`（或 mediaBaseSize 结果）换算；text 取 `ann.title || '文字'`
  - `serializeLabelTransform(ann, partial): Record<string, any>` — 只输出已定义字段（round-trip 测试）
  - `worldDeltaToLocalDelta(dx, dy, dz, modelQuat: [x,y,z,w]): [x,y,z]` — 世界增量→模型局部增量（用逆四元数旋转变换；供 Gizmo 回写纯函数）
  - `normalToEuler(normal: [x,y,z] | undefined, mediaOrientation): { x, y, z }` — 初始朝向：mediaOrientation==='wall' 且 normal 存在 → 面板法线朝向 euler（Yaw=Pitch 用 `lookAt` 语义：欧拉取 `atan2(n.x, n.z)`/`asin(n.y)`）；'vertical' → {x:0,y:0,z:0}；'billboard'/缺省 → {x:0,y:0,z:0}（由渲染层忽略旋转走面向相机——billboard 语义在 mesh 循环里特判，见 T3）——纯函数 + 2 断言（normal [0,0,1] → {x:0,y:0,z:0}；normal [1,0,0] → y≈90）
  - `worldDirToLocalEuler(worldEulerDeg, modelQuat)` — 供旋转回写

- [ ] **Step 1: 写失败测试**（`labelTransform.test.ts`，node 环境即可，无 DOM）：

```ts
import { describe, it, expect } from 'vitest';
import {
  resolveLabelTransform, serializeLabelTransform, labelKindOf,
  worldDeltaToLocalDelta, LABEL_DEFAULT_SIZE,
} from './labelTransform';

describe('resolveLabelTransform', () => {
  it('旧数据：默认 rotation/labelStyle/尺寸（pin）', () => {
    const ann = { type: 'pin', title: 'G1' } as any;
    const t = resolveLabelTransform(ann);
    expect(t.rotation).toEqual({ x: 0, y: 0, z: 0 });
    expect(t.labelStyle).toBe('big');
    expect(t.worldSize).toEqual(LABEL_DEFAULT_SIZE.pin);
    expect(t.text).toBe('G1');
  });
  it('media：size 来自 mediaWidth/Height×0.01，text 回退标题', () => {
    const ann = { type: 'pin', title: '海报', media: { dataUrl: 'data:image/png;base64,x' }, mediaWidth: 300, mediaHeight: 200 } as any;
    const t = resolveLabelTransform(ann);
    expect(t.worldSize).toEqual({ w: 3, h: 2 });
    expect(t.kind).toBe('media');
  });
  it('text 无标题回退「文字」', () => {
    const t = resolveLabelTransform({ type: 'text' } as any);
    expect(t.text).toBe('文字');
    expect(t.worldSize).toEqual(LABEL_DEFAULT_SIZE.text);
  });
  it('已有 rotation/worldSize 原样保留', () => {
    const t = resolveLabelTransform({ type: 'pin', rotation: { x: 30, y: 0, z: 0 }, worldSize: { w: 5, h: 2 }, labelStyle: 'small' } as any);
    expect(t.rotation.x).toBe(30);
    expect(t.worldSize.w).toBe(5);
    expect(t.labelStyle).toBe('small');
  });
});

describe('serialize round-trip', () => {
  it('只输出已定义字段', () => {
    const out = serializeLabelTransform({ type: 'pin' } as any, { rotation: { x: 1, y: 2, z: 3 }, worldSize: { w: 4, h: 4 } });
    expect(out).toEqual({ rotation: { x: 1, y: 2, z: 3 }, worldSize: { w: 4, h: 4 } });
  });
});

describe('worldDeltaToLocalDelta', () => {
  it('恒等四元数 → 原样', () => {
    expect(worldDeltaToLocalDelta(1, 2, 3, [0, 0, 0, 1])).toEqual([1, 2, 3]);
  });
  it('绕 Y 90° 旋转后 world X → 局部 -Z', () => {
    const q = [0, Math.SQRT1_2, 0, Math.SQRT1_2]; // axis Y, 90°
    const d = worldDeltaToLocalDelta(1, 0, 0, q);
    expect(d[0]).toBeCloseTo(0, 5);
    expect(d[2]).toBeCloseTo(-1, 5);
  });
});

describe('labelKindOf', () => {
  it('media/文字/标柱', () => {
    expect(labelKindOf({ media: { dataUrl: 'x' } } as any)).toBe('media');
    expect(labelKindOf({ type: 'text' } as any)).toBe('text');
    expect(labelKindOf({ type: 'pin' } as any)).toBe('pin');
  });
});
```

- [ ] **Step 2: RUN RED** — `cd D:\BaiduNetdiskDownload\Web3D\node_modules\web-frontend && npx vitest run src/components/3d/annotations/labelTransform.test.ts`（模块不存在 → fail）
- [ ] **Step 3: 实现**（要点代码；其余按测试签名补齐）：

```ts
export type LabelRotation = { x: number; y: number; z: number };
export type LabelWorldSize = { w: number; h: number };
export type LabelStyle = 'big' | 'small';
export const LABEL_DEFAULT_SIZE: Record<'pin' | 'text' | 'media', LabelWorldSize> = {
  pin: { w: 2.4, h: 0.9 }, text: { w: 2.2, h: 1.0 }, media: { w: 1.2, h: 0.9 },
};
export function labelKindOf(ann: any): 'pin' | 'text' | 'media' { ... }
export function resolveLabelTransform(ann: any) {
  const kind = labelKindOf(ann);
  let worldSize: LabelWorldSize;
  if (kind === 'media') {
    const w = (ann.mediaWidth ?? 120) * 0.01, h = (ann.mediaHeight ?? (w * 0.75)) * 0.01;
    worldSize = { w, h };
  } else worldSize = ann.worldSize ?? LABEL_DEFAULT_SIZE[kind];
  const rot = ann.rotation ?? { x: 0, y: 0, z: 0 };
  return {
    kind, text: ann.title || (kind === 'text' ? '文字' : String(ann.number ?? '')),
    rotation: { x: rot.x ?? 0, y: rot.y ?? 0, z: rot.z ?? 0 },
    worldSize: { w: worldSize.w ?? LABEL_DEFAULT_SIZE[kind].w, h: worldSize.h ?? LABEL_DEFAULT_SIZE[kind].h },
    labelStyle: (ann.labelStyle ?? 'big') as LabelStyle,
  };
}
export function serializeLabelTransform(ann: any, partial: { rotation?: LabelRotation; worldSize?: LabelWorldSize; labelStyle?: LabelStyle }) { ...仅已定义键... }
export function worldDeltaToLocalDelta(dx: number, dy: number, dz: number, q: [number, number, number, number]): [number, number, number] {
  // v' = q^-1 * v * q（纯向量）
  const [qx, qy, qz, qw] = q;
  const ex = (dx, dy, dz) => { ... }; // 用 THREE.Quaternion 亦可（three 已是依赖）：new THREE.Quaternion(...).invert().applyVector? 实现用三.js:
  import * as THREE from 'three';
  const v = new THREE.Vector3(dx, dy, dz);
  return v.applyQuaternion(new THREE.Quaternion(qx, qy, qz, qw).invert()).toArray();
}
```

- [ ] **Step 4: GREEN** — vitest 单文件全绿

---

## Task 2: `labelTextures.ts` 纹理工厂（TDD，jsdom + 2D Context stub）

**Files:** Create `labelTextures.ts`、`labelTextures.test.ts`

**Interfaces:**
- Produces:
  - `BADGE_SPEC`（常量，见 Global Constraints 数值）
  - `createBadgeTexture(text: string, style: LabelStyle): { texture: THREE.Texture; aspect: number }` — canvas 2D 绘制（大框/小卡），aspect = w/h（big=260/90，small=200/56）
  - `createTextCardTexture(text, fontPx, bg): { texture; aspect }`（文字标牌用：透明底/深色圆角，复用现有 decorBg 默认 `rgba(15,17,23,0.92)`）
  - `createMediaTexture(src, kind: 'image'|'video'): { texture: THREE.Texture; ready: Promise<boolean>; dispose(): void }`
  - `disposeTexture(tex)` 统一释放

- [ ] **Step 1: 失败测试**（jsdom；canvas.getContext 在 jsdom 返回 null → 测试内 stub）：

```ts
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// jsdom 无真实 2D context —— 记录绘制调用即可
function stubCtx() {
  const calls: string[] = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, font: '', textAlign: '', textBaseline: '',
    shadowColor: '', shadowBlur: 0, globalAlpha: 1,
    roundRect: (...a: any[]) => { calls.push('roundRect'); },
    fill: () => calls.push('fill'), stroke: () => calls.push('stroke'),
    fillText: (t: string) => calls.push(`fillText:${t}`),
    setTransform: () => calls.push('setTransform'),
  };
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = (function () { return ctx as any; }) as any;
  return { calls, restore: () => { HTMLCanvasElement.prototype.getContext = original; } };
}

vi.mock('three', async (importOriginal) => {
  const mod = await importOriginal<typeof import('three')>();
  return { ...mod, CanvasTexture: class { image: any; needsUpdate = true; dispose() {} } };
});

import { createBadgeTexture, createTextCardTexture, BADGE_SPEC } from './labelTextures';

describe('createBadgeTexture', () => {
  let stub: any;
  beforeEach(() => { stub = stubCtx(); });
  afterEach(() => stub.restore());

  it('大框：fillRoundRect + 外框描边 + 白字 + aspect', () => {
    const { aspect } = createBadgeTexture('G1', 'big');
    expect(aspect).toBeCloseTo(260 / 90, 3);
    expect(stub.calls.filter((c) => c === 'roundRect').length).toBeGreaterThanOrEqual(2);
    expect(stub.calls).toContain('fillText:G1');
  });
  it('小卡：深色底 + 白字', () => {
    const { aspect } = createBadgeTexture('D3', 'small');
    expect(aspect).toBeCloseTo(200 / 56, 3);
    expect(stub.calls).toContain('fillText:D3');
  });
  it('BADGE_SPEC 数值与对标规格一致', () => {
    expect(BADGE_SPEC.big.fill).toBe('rgba(244,148,58,0.55)');
    expect(BADGE_SPEC.big.stroke).toBe('rgba(255,166,87,0.95)');
  });
});
```

- [ ] **Step 2: RED → Step 3: 实现**（BADGE_SPEC 常量化；绘制按 Global Constraints 数值；`texture.needsUpdate = true`；canvas 宽高=规格像素）
- [ ] **Step 4: GREEN**

---

## Task 3: `threeLabelOverlay.tsx` 叠加层核心

**Files:** Create `threeLabelOverlay.tsx`、`threeLabelOverlay.test.tsx`

**Interfaces:**
- Consumes: `createIframeAnnotationViewerHandle` 返回的 handle（`getCamera()/getModel()/getSize()`）；`resolveLabelTransform`（T1）；`createBadgeTexture/createTextCardTexture/createMediaTexture`（T2）
- Produces:
  - `ThreeLabelOverlay({ viewer, annotations, editable, selectedId, onSelect, onTransformEnd, mode, className? })`
    其中 `onTransformEnd(annId, { position(model-local), rotation, worldSize })`；`mode: 'translate'|'rotate'|null`（null=无 gizmo）
  - 内部：canvas 挂载 → WebGLRenderer({ canvas, alpha:true, antialias:true }) → rAF 循环：同步 camera 矩阵（拷贝 handle 相机 proj/matrixWorldInverse + model matrixWorld）→ 更新每标签 mesh 位姿（world = model.localToWorld(local)；quat = modelQuat × localQuat）→ painter 排序（按世界距离降序）→ render
  - `suppressLabelKinds` 逐标签类型抑制（媒体/文字/标柱 → 本层渲染；层禁用时 nothing）
  - 命中：pointerdown 时 Raycaster（对象=面片集合，recursive false），editable 才发 onSelect；点击空处 onSelect(null)
  - 生命周期：unmount 时 dispose renderer/几何/材质/纹理

- [ ] **Step 1: 纯函数先行**（测试放在本文件 testing 段）：

```ts
import { sortByDistance, meshOf } from './threeLabelOverlay';
import * as THREE from 'three';
describe('painter 排序/网格构建（纯函数）', () => {
  it('sortByDistance：远→近', () => {
    const items = [{ id: 'a', d: 5 }, { id: 'b', d: 2 }, { id: 'c', d: 9 }];
    expect(sortByDistance(items).map((i) => i.id)).toEqual(['c', 'a', 'b']);
  });
  it('meshOf：PlaneGeometry 尺寸=worldSize、材质 DoubleSide+depthWrite=false', () => {
    const m = meshOf({ id: 'p1', w: 2.4, h: 0.9, texture: {}, billboard: false } as any);
    expect(m.geometry).toBeInstanceOf(THREE.PlaneGeometry);
    expect((m.material as THREE.MeshBasicMaterial).side).toBe(THREE.DoubleSide);
    expect((m.material as THREE.MeshBasicMaterial).depthWrite).toBe(false);
  });
});
```

- [ ] **Step 2: RED**（模块不存在）→ **Step 3: 实现**（组件部分实现要点：每帧 `camera.matrixWorldInverse.copy(handle.getCamera().matrixWorldInverse)`、`camera.projectionMatrix.copy(...)`、model：`group.matrixWorld` 同步——**不重建 renderer** 于每帧；annotation→mesh 映射用 `Map<id, Mesh>` 增量更新（新增/删除/参数变更重建 mesh，不变沿用引用——保证 gizmo 拖拽不丢）
- [ ] **Step 4: GREEN**

---

## Task 4: `GizmoController.tsx` TransformControls 封装

**Files:** Create `GizmoController.tsx`、`GizmoController.test.ts`

**Interfaces:**
- Consumes: handle（相机/模型）、`worldDeltaToLocalDelta`（T1）
- Produces: `GizmoController({ camera, model, object(THREE.Object3D|null), mode: 'translate'|'rotate'|null, onDragging(bool), onTransformEnd(annId, {positionLocal, rotationLocal, worldSize}) })`
  - 行为：mode 切换 `transformControls.setMode(mode)`；`object` 变化 attach/detach；dragging 开始/结束调 onDragging 与 onTransformEnd（dragEnd 时把 mesh 世界位姿换回模型局部：position=model.worldToLocal(mesh.worldPos)；rotation=localQuat→Euler(度)；worldSize 不变）
  - 纯函数：`worldToLocalPose(meshWorldPos, meshWorldQuat, modelMat): { position: [x,y,z]; rotation: {x,y,z} }`（用 model.matrixWorld 逆矩阵：pos 用 worldToLocal；quat 用 modelQuat.invert()*meshQuat）

- [ ] **Step 1: 失败测试**（node 环境，纯数学）：

```ts
import { worldToLocalPose } from './GizmoController';
import * as THREE from 'three';
describe('worldToLocalPose', () => {
  it('模型绕Y转90°：mesh 世界点(0,0,-1) → 局部(1,0,0)；旋转反向', () => {
    const model = new THREE.Object3D();
    model.rotation.y = Math.PI / 2;
    model.updateMatrixWorld();
    // R·L = W：rotY90 下 world(0,0,-1) 的局部应为 L = R⁻¹·W = (1,0,0)
    const res = worldToLocalPose(new THREE.Vector3(0, 0, -1), new THREE.Quaternion(), model);
    expect(res.position[0]).toBeCloseTo(1, 4);
    expect(res.position[2]).toBeCloseTo(0, 4);
  });
  it('无旋转模型：原样', () => {
    const model = new THREE.Object3D(); model.updateMatrixWorld();
    const res = worldToLocalPose(new THREE.Vector3(2, 0, 1), new THREE.Quaternion(), model);
    expect(res.position).toEqual([2, 0, 1]);
  });
});
```

- [ ] **Step 2: RED → Step 3: 实现**（`import { TransformControls } from 'three/addons/controls/TransformControls.js'`——项目已有 three/addons 用法；`controls.addEventListener('dragging-changed')` 桥接；`objectChange` 仅实时预览，不写 store；结尾时 `onTransformEnd`）
- [ ] **Step 4: GREEN**

---

## Task 5: 编辑器接入（EditorCanvas/AnnotationLayer 抑制/属性面板/字段类型）

**Files:** Modify `editor/EditorCanvas.tsx`、`AnnotationLayer.tsx`、`editor/PropertiesPanel.tsx`、`editor/editorTypes.ts`

**Interfaces:**
- `AnnotationLayer` 新增 prop `suppressLabelKinds?: boolean`——`annotations.filter(a => !(suppressLabelKinds && (a.type === 'pin' || a.type === 'text')))` 之后（在现有 sort 前）过滤；media 属 pin 一并抑制
- `ExtendedAnnotation` 增加 `rotation?: { x: number; y: number; z: number }`、`worldSize?: { w: number; h: number }`、`labelStyle?: 'big' | 'small'`
- EditorCanvas 渲染排序：`<EngineAnnotationLayer ... suppressLabelKinds={overlayReady} />` + `{overlayReady && <ThreeLabelOverlay viewer={handleRef.current} annotations={labelsOnly} editable={editing} selectedId selectedMode onSelect onTransformEnd />}`；`overlayReady` = 首次 mount 且 webgl context 建立成功状态；`labelsOnly = annotations.filter(isLabelKind)`（⚠ 勿用 `filterLabelKinds(annotations, true)`——其契约 = 剔除标签类，选出的是非标签类）
- onTransformEnd → `updateAnnotation(id, { position, rotation, worldSize })` + 拖拽前 pushUndo（沿用 moveSnapshotRef 时机：down 时快照、end 提交）
- PropertiesPanel：新分组「三维位姿」（位置 XYZ step0.05、旋转 XYZ° step5、尺寸 W×H step0.1、labelStyle Select big/small、勾选「旋转 Gizmo 模式」→ set overlay mode）；值来自选中的标签类标注

- [ ] **Step 1: 类型与过滤**：`editorTypes.ts` 加字段；`AnnotationLayer` 加 `suppressLabelKinds` 过滤（在组件内 sort 之前）——补测试到 `AnnotationLayer.test`?（现有无该文件——把过滤逻辑提为纯函数 `filterForRender(annotations, suppress)` 导入自 `threeLabelOverlay.tsx` 实测；或直接放 labelTransform.ts：`filterLabelKinds(list, suppress)` + 2 个断言）
- [ ] **Step 2: tsc + 既有 vitest 回归**（`npx vitest run src/components/3d/annotations` 全绿）
- [ ] **Step 3: EditorCanvas wiring**（按接口）；**Step 4: PropertiesPanel 分组**（antd InputNumber/Slider 或原生 input 与既有风格一致——跟随 right-panel 组件既有样式；串接 store selector 增 `selectedLabel`）
- [ ] **Step 5: tsc 0 错误 + 全量 annotations 测试**

---

## Task 6: 只读接入（发布页/画廊/展示页）

**Files:** Modify `AnnotationViewerOverlay.tsx`、`PublishedModelViewer.tsx`

- 两处：在 EngineAnnotationLayer 之后注入 `<ThreeLabelOverlay viewer={handleRef.current} annotations={labelsOnly} editable={false} />`（readonly：无 gizmo、无 onSelect）；`suppressLabelKinds` 同传给 EngineAnnotationLayer
- `labelsOnly = annotations.filter(isLabelKind)`（保留标签类 pin/text/media；⚠ 勿用 `filterLabelKinds(annotations, true)`——其契约 = 剔除标签类，选出的是非标签类 → 真标签两层皆不渲染）；`overlayReady` 状态同 T5（初始化失败则叠层空转、DOM 层照常）
- [ ] **Step 1: 实现 → Step 2: tsc + vitest 回归**

---

## Task 7: Bug 专项（旧链路复现 + 新链路验证）

**Files:** 临时 `bug-repro.tmp.mjs`（跑完即删）+ 依据验证写 `docs/superpowers/plans` 附件不做；产出记录进 `任务报告`

- [ ] **Step 1: 旧链路复现**（重启 5174 后；Playwright：编辑器选 Splat → 高级添图（用 `page.setInputFiles` 传一张本地 jpg 到图片上传 input；若菜单路径复杂，用 store 直注入 `updateAnnotation` 添加 `media.dataUrl` 标柱）→ 旋转相机（drag canvas）→ 每 60° 截屏记录位置 → 断言漂移存在）
- [ ] **Step 2: 根因记录**：定位到（候选：normal 法线在相机旋转后未重组/锚点 offset 仅在首帧/拖拽世界换算用过期 modelScale）——以代码证据为准写在报告
- [ ] **Step 3: 新链路验证**：叠加层开启后同一场景旋转相机 → 图片标柱位姿恒定（rotation world→local 一致）；远/近拉近 → 面片尺寸随透视缩放；发布页/画廊复测
- [ ] **Step 4: 截图存档**（`C:/Users/111/AppData/Local/Temp/label-3d-verify-*.png`）

---

## Task 8: E2E + 全量回归（终验）

**Files:** 临时 `label-e2e.tmp.mjs`（跑完即删）

- [ ] **Step 1: 断言链**（Playwright，新代码 5174 + 8010 后端沿用既有流程注意点）：
  1. 编辑器选模型 → 添加标柱 → 选中 → 位移 Gizmo 存在且可拖（拖后位置变化 → 保存 → 刷新 → 位置保持）
  2. 属性面板「三维位姿」数值输入 → 旋转 45° → 保存 → 刷新旋转保持
  3. 远/近缩放：截图对比标柱框尺寸（拉远→变小）
  4. 橙框样式：截图与对标 #15/#20 目测比对（填充/描边/白字/透视）
  5. 图片标柱：setInputFiles 或注入 media 标柱 → 旋转相机 3 角度 → 位姿恒定；尺寸随视距
  6. 发布页/画廊弹窗 → 标签 3D 面片可见且位姿一致（只读无 gizmo）
  7. 既有回归：vitest 全量 annotations + tsc 0
- [ ] **Step 2: 清理**：rm 临时文件；截图归档路径写明

---

## 任务间契约速查

| 任务 | 产出 → 消费 |
|---|---|
| T1 | `resolveLabelTransform/serializeLabelTransform/labelKindOf/worldDeltaToLocalDelta/LABEL_DEFAULT_SIZE` → T3/T4/T5/T6 |
| T2 | `createBadgeTexture/createTextCardTexture/createMediaTexture/disposeTexture/BADGE_SPEC` → T3 |
| T3 | `ThreeLabelOverlay/sortByDistance/meshOf` → T5/T6 |
| T4 | `GizmoController/worldToLocalPose` → T5 |
| T5 | EditorCanvas 接入 + `suppressLabelKinds` → T6 复用 |
