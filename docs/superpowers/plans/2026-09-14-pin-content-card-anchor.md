# 热点图片卡锚定重做 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把只读页「点击热点弹出的内容卡」（`PinContentPopup`）从「屏幕空间自动选边 + 实测高度重定边」改为「世界锚定（`position + popupOffset` 投影）+ 锚点即卡片中心」，并在编辑器里给同一张卡加上拖拽（写 `popupOffset`）与角点缩放（写 `popupWidth`），使「位置乱移动」这一族缺陷结构性消失（不再是补丁）。

**Architecture:** 新增纯逻辑层 `contentCard.ts`（锚点/宽度/缺省偏移/拖拽换算/rAF 写入 + `data-resizing` 锁，全部可单测）；卡体渲染抽成共享 `ContentCardBody`（只读页与编辑器同一份）；只读页 `AnnotationViewerOverlay` 每帧投影 `position + popupOffset` 得到锚点 → `PinContentPopup` 以锚点为卡片中心渲染；编辑器新增 `ContentCardPreview`，位置**直接消费** `AnnotationLayer` 已算好的 `projCache.popupX/popupY/popupDist`（零新增投影代码），交互回调交给 `EditorCanvas`（复用其相机基向量换算，写 `popupOffset` / `popupWidth`）。引擎 mods 与后端零改动。

**Tech Stack:** React 18 + zustand（源码位于 `node_modules/web-frontend`）；three（`Vector3/Matrix4/PerspectiveCamera`，仅数学）；vitest（`// @vitest-environment jsdom` 手搓 `createRoot + act` —— 本仓库约定手搓 `createRoot`，`@testing-library/react` 与 `jest-dom` 实际**已安装**（`src/__tests__/setup.ts` 有引用），只是**未接入** `vitest.config.ts`）；Playwright（真实浏览器探针，脚本落 `tmp/`）。

**Spec:** docs/superpowers/specs/2026-09-14-pin-content-card-anchor-design.md

## Global Constraints

- **只动这些目录/文件**：`node_modules/web-frontend/src/components/3d/annotations/` 下的 `PinContentPopup.tsx`、`AnnotationViewerOverlay.tsx`、`AnnotationLayer.tsx`、`renderers/AnnotationCardChrome.tsx`、`editor/EditorCanvas.tsx`、`editor/editorStore.tsx`、`types/ModelAnnotationTypes.ts`、`editor/editorTypes.ts`，以及新增的 `contentCard.ts` / `ContentCardBody.tsx` / `ContentCardPreview.tsx` 与其测试。
  - 另有**两处一行级**改动（本计划明确授权，除此之外不改这两个文件）：`labelTransform.ts`（把既有 `positiveOr` 加 `export` —— 供 `contentCard.ts` 复用，杜绝第二份逐字副本）、`cardMenuRegistry.tsx`（新增 `NOOP_CARD_MENU_ACTIONS` 常量 —— 供 `ContentCardPreview` 与 `AnnotationLayer` 共用）。
- **同名文件陷阱（别改错）**：`src/components/annotation/AnnotationLayer.tsx` 是 viewer26 iframe 包装器；`src/components/3d/annotations/editor/canvas/EditorCanvas.tsx` 是页面布局编辑器。本计划只改 `src/components/3d/annotations/` 下的那一份 `AnnotationLayer.tsx` 与 `editor/EditorCanvas.tsx`。
- **引擎 mods 零改动**（`backend/static/supersplat-viewer26/**` 一行不改，**无 `_cb` 变更**）；**后端零改动**（`AnnotationBulkUpdate = List[Dict[str, Any]]` 宽松透传，`Annotation.to_payload()` 原样回放 `data`，新字段自动往返 —— 见 `backend/app/models/annotation.py:61-80`）。
- 数据口径（不得改语义）：`position` / `popupOffset` = **模型局部坐标**；`popupWidth` = 卡片宽度 **px**（缺省 280）；**不新增 `popupHeight`**（高度由内容派生，image 按原图比例，口径同 `labelTransform.mediaCardSize`）。
- 缺省 `popupOffset` **必须按标柱自身世界尺寸派生**（`defaultPopupOffset`），**禁止**再出现 `[0.5, 0.3, 0]` 常量（该常量对 splat 模型 `worldSize.h≈0.0198` 失配 25 倍）。
- **锚点 = 卡片中心**：`left = anchor.x − w/2`；纵向 `top = anchor.y` + CSS `translateY(-50%)`（数学上与 `top = anchor.y − h/2` 等价，但**不引用实测高度**）。**定位公式**不得引用实测高度（`offsetHeight` / `getBoundingClientRect().height`）—— 约束对象是**定位公式**（`contentCardLayout` / `writeContentCardTransform` / rAF 写入链）；`ContentCardPreview.getSize()` 只为**缩放基线**读 `offsetHeight`（不参与定位）**不在此列**。
- **单写入者铁律**：内容卡根元素的 `left/top/transform/opacity` 只有 `AnnotationLayer` 的 rAF 写（rAF 遇到 `data-resizing` 属性整帧跳过）；`width` 只有 React 写。拖拽的视觉跟随写在**内层** div 的 transform 上。
- **undo 快照必须独立**：新增的 popup 拖拽/缩放各自用**新的 ref**（`popupDragSnapshotRef` / `popupResizeSnapshotRef`），**不得**复用 `EditorCanvas.tsx:54/56` 的 `resizeSnapshotRef` / `moveSnapshotRef`（两者已被媒体卡移动与大屏缩放共用，交替会互相清空）。
- **两处「卡壳」需同步（接受重复实现）**：`PinContentPopup` 的锚定卡（Task 3）与 `ContentCardPreview`（Task 5）各内联一份卡壳（标题栏 + 关闭/编辑按钮 + 配色/圆角/阴影）——**刻意保留重复实现**（不额外抽共享组件），但**改卡壳样式必须两处同改**；两处实现文件头均有同样提示，评审时按此口径预期两处一致。
- **只读页保持行为**：`anchor === null`（不可投影 / 非 3D 投影场景）时**居中遮罩弹窗分支一字不改**；投影不可用时**保持上一次 anchor 不置 null**（现状 `AnnotationViewerOverlay.tsx:192-193` 语义保留）。
- **vite 不热更**：源码在 `node_modules/web-frontend` 下，改后必须**重启 dev + 浏览器硬刷新**才可见。启动命令（仓库根）：`node node_modules/vite/bin/vite.js node_modules/web-frontend`（5173）。
- 测试命令：`cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/<文件>`；jsdom 用例文件头必须写 `// @vitest-environment jsdom`。
- **预存在失败基线（2026-09-14 实测，本分支零源码改动时）**——共 **2 个**，均不计入本次回归：
  1. `src/__tests__/App.test.tsx`（UploadPage）
  2. `src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx`（车流卡 xAxis 类目数：expected 6 / received 1；该文件 14 passed / 1 failed）
  - ⚠️ **第 2 个就在 `annotations` 目录内**。因此 Task 8 跑 `src/components/3d/annotations` 时，**基线是 `456 passed / 1 failed`（36 文件：35 通过 / 1 失败），不是"全绿"**。把"全绿"当预期会导致误判回归失败。
- 探针脚本一律落 `tmp/`（`.gitignore:213` 已忽略 `/tmp/`，**不入库**；`git add` 命令里不出现 tmp 路径）。
- 提交信息结尾必须带 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

---

## 文件结构

| 文件 | 职责 | 状态 |
|---|---|---|
| `src/components/3d/annotations/contentCard.ts` | **纯逻辑层（唯一真源）**：内容卡宽度/距离因子/锚点布局/`popupWidth` 解析、缺省 `popupOffset` 派生、锚点局部坐标、只读页投影（含 dist）、拖拽换算系数与 `popupOffset` 结果、rAF 写入 + `data-resizing` 锁、`hasContentOf` | 新建 |
| `src/components/3d/annotations/contentCard.test.ts` | 上表全部函数单测（含「定位不引用实测高度」「`data-resizing` 锁」） | 新建 |
| `src/components/3d/annotations/ContentCardBody.tsx` | 卡体共享渲染（text/image/video/url 四种内容）——只读锚定卡、只读居中弹窗、编辑器预览**同一份** | 新建 |
| `src/components/3d/annotations/ContentCardBody.test.tsx` | 卡体四种内容渲染（jsdom） | 新建 |
| `src/components/3d/annotations/ContentCardPreview.tsx` | 编辑器内容卡预览：卡壳 + 拖拽把手 + 复用 `AnnotationCardChrome`（px 缩放）；**不写定位**（rAF 写），`width` 由 React 写 | 新建 |
| `src/components/3d/annotations/ContentCardPreview.test.tsx` | 拖拽回调（屏幕 delta）/ `data-resizing` 属性/缩放写宽度（jsdom） | 新建 |
| `src/components/3d/annotations/PinContentPopup.tsx` | 删自动选边 + 测高 + 硬编码；锚点居中；宽度取 `popupWidth ?? 280`；卡体改调 `ContentCardBody` | 修改 |
| `src/components/3d/annotations/PinContentPopup.test.tsx` | 删作废用例；保留 Rules-of-Hooks/new-window/外点关闭/Esc/居中；新增 居中定位、图片加载前后不变、`popupWidth`、距离因子 | 修改 |
| `src/components/3d/annotations/AnnotationViewerOverlay.tsx` | 锚点投影目标改 `position + popupOffset`（`projectContentAnchor`），anchor 状态带 `dist` | 修改 |
| `src/components/3d/annotations/AnnotationViewerOverlay.contentCard.test.tsx` | 只读页锚点**接线**单测：句柄 `projectLocalPoint` 实收 `position + popupOffset`（jsdom + 受控 rAF + 重依赖 mock） | 新建 |
| `src/components/3d/annotations/AnnotationLayer.tsx` | 新增内容卡预览：`projCache` → rAF 定位（零新增投影）；6 个交互回调透传；与 `AnnotationPopup` 互斥；`popupOffsetOf` 替换 `POPUP_DEFAULT_OFFSET` | 修改 |
| `src/components/3d/annotations/AnnotationLayer.contentCard.test.tsx` | 集成单测：选中 → 预览卡出现 → rAF 定位到 `popupX/popupY` → `data-resizing` 期间不覆写（jsdom + 受控 rAF） | 新建 |
| `src/components/3d/annotations/renderers/AnnotationCardChrome.tsx` | `scaleMode` 增加 `'px'`；新增 `lockElRef`（锁元素可由调用方指定）；反缩放条件覆盖 px | 修改 |
| `src/components/3d/annotations/editor/EditorCanvas.tsx` | 独立快照 ref + 拖拽/缩放回调接线（相机基向量换算走 `contentCard.popupDragBasis`） | 修改 |
| `src/components/3d/annotations/editor/editorStore.tsx` | `placeAnnotationAt` 显式落 `popupWidth` 缺省（`popupOffset` 保持渲染期派生） | 修改 |
| `src/components/3d/annotations/editor/editorStore.popupCard.test.ts` | 落库往返 / 写 `popupOffset` / 写 `popupWidth` / 独立快照 undo（node 环境） | 新建 |
| `src/components/3d/annotations/types/ModelAnnotationTypes.ts` | 新增 `popupWidth?: number` | 修改 |
| `src/components/3d/annotations/editor/editorTypes.ts` | `ExtendedAnnotation` 显式透传 `popupWidth` | 修改 |
| `tmp/pin-content-card-anchor-probe.mjs` | 真实浏览器探针：静置不跳 + 0/90/180/270° 转视角 + 截图 | 新建（不入库） |
| `tmp/pin-content-card-persist.mjs` | 持久化探针：公开 GET 读回 `popupOffset`/`popupWidth`（后端零改动验证） | 新建（不入库） |

---

### Task 1: `contentCard.ts` 纯逻辑层（锚点/宽度/缺省偏移/拖拽换算/rAF 锁）

**Files:**
- Create: `node_modules/web-frontend/src/components/3d/annotations/contentCard.ts`
- Test: `node_modules/web-frontend/src/components/3d/annotations/contentCard.test.ts`
- Modify: `node_modules/web-frontend/src/components/3d/annotations/labelTransform.ts`（**仅一处**：把既有 `:103` 的 `function positiveOr(...)` 改成 `export function positiveOr(...)` —— 本任务复用而不复制，见 (3b)）

**Interfaces:**
- Consumes: `labelTransform.ts` 的 `LABEL_DEFAULT_SIZE`、`labelKindOf`（`:22-31`、`:41-43`）、`positiveOr`（`:103-106`，本任务把该函数加 `export` 后 import）；`three`（仅 `Vector3`）。
- Produces（后续任务按签名精确调用）:
  - `CONTENT_CARD_DEFAULT_WIDTH: number`（= 280）
  - `DEFAULT_POPUP_OFFSET_Y_FACTOR: number`（= 1.2，调参项）
  - `contentCardWidth(ann: any): number`
  - `contentCardDistanceFactor(dist?: number): number`
  - `contentCardLayout(anchor: { x: number; y: number; dist?: number }, width: number): ContentCardLayout`
  - `contentCardTransform(layout: { scale: number }): string`
  - `writeContentCardTransform(el: HTMLElement | null, layout: ContentCardLayout): boolean`
  - `hasContentOf(ann: any): boolean`
  - `badgeWorldHeightOf(ann: any): number` / `defaultPopupOffset(ann: any): [number,number,number]` / `popupOffsetOf(ann: any): [number,number,number]`
  - `contentCardAnchorLocal(ann: any): [number,number,number] | null`
  - `popupAnchorDistance(handle, local): number`
  - `projectContentAnchor(handle, ann, iframeRect?): { x: number; y: number; dist: number } | null`
  - `PopupDragBasis` / `popupDragBasis(handle, ann): PopupDragBasis | null`
  - `popupOffsetAfterDrag(startOffset: [number, number, number], dx: number, dy: number, basis: PopupDragBasis): [number, number, number]`
    —— ★ base 是**调用方显式传入的「拖拽起点」偏移**（不是从 `ann` 现取当前值）；拖拽中每帧传**同一个**起点偏移 + **累计** `dx/dy`（下游 Task 7 的调用点见 T7 (3d)）。

- [ ] **Step 1: 写失败单测 `contentCard.test.ts`**

```ts
// @vitest-environment jsdom
/**
 * contentCard 纯逻辑单测（2026-09-14 内容卡锚定重做）
 *
 * 覆盖 spec §7.1 验收：锚点居中定位 / popupWidth 生效与缺省回退 / 缺省 popupOffset 派生 /
 * 拖拽写 popupOffset 的换算 / rAF 写入的 data-resizing 锁。
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  CONTENT_CARD_DEFAULT_WIDTH,
  DEFAULT_POPUP_OFFSET_Y_FACTOR,
  contentCardWidth,
  contentCardDistanceFactor,
  contentCardLayout,
  contentCardTransform,
  writeContentCardTransform,
  hasContentOf,
  badgeWorldHeightOf,
  defaultPopupOffset,
  popupOffsetOf,
  contentCardAnchorLocal,
  popupAnchorDistance,
  projectContentAnchor,
  popupDragBasis,
  popupOffsetAfterDrag,
} from './contentCard';

describe('contentCardWidth', () => {
  it('popupWidth 生效；缺省/非法回退 280', () => {
    expect(contentCardWidth({ popupWidth: 420 })).toBe(420);
    expect(contentCardWidth({})).toBe(CONTENT_CARD_DEFAULT_WIDTH);
    expect(contentCardWidth({ popupWidth: 0 })).toBe(CONTENT_CARD_DEFAULT_WIDTH);
    expect(contentCardWidth({ popupWidth: -5 })).toBe(CONTENT_CARD_DEFAULT_WIDTH);
    expect(contentCardWidth({ popupWidth: Number.NaN })).toBe(CONTENT_CARD_DEFAULT_WIDTH);
    expect(contentCardWidth(null)).toBe(CONTENT_CARD_DEFAULT_WIDTH);
  });
});

describe('contentCardDistanceFactor（同 AnnotationLayer.tsx:732 口径）', () => {
  it('clamp(3.5/dist, 0.55, 1.0)；dist 缺失/非法 → 1.0（全尺寸）', () => {
    expect(contentCardDistanceFactor(3.5)).toBeCloseTo(1, 6);
    expect(contentCardDistanceFactor(7)).toBeCloseTo(0.55, 6);   // 0.5 → 钳下限
    expect(contentCardDistanceFactor(20)).toBeCloseTo(0.55, 6);
    expect(contentCardDistanceFactor(1)).toBeCloseTo(1, 6);      // 3.5 → 钳上限
    expect(contentCardDistanceFactor(undefined)).toBe(1);
    expect(contentCardDistanceFactor(0)).toBe(1);
    expect(contentCardDistanceFactor(Number.NaN)).toBe(1);
  });
});

describe('contentCardLayout（锚点 = 卡片中心）', () => {
  it('left = anchor.x − w/2；top = anchor.y（纵向居中由 translateY(-50%) 承担）；dist 取上钳', () => {
    // ★ dist = 3：3.5/3 = 1.167 ≥ 上限 1.0 → 钳到 1.000（口径同 AnnotationLayer.tsx:732 的 3.5/dist）
    const l = contentCardLayout({ x: 500, y: 400, dist: 3 }, 280);
    expect(l.left).toBe(360);
    expect(l.top).toBe(400);
    expect(l.width).toBe(280);
    expect(l.scale).toBeCloseTo(1, 6);
    // 视觉中心 = 锚点：left + width/2 === anchor.x（h 不参与 ⇒ 图片加载不影响定位）
    expect(l.left + l.width / 2).toBe(500);
  });
  it('dist 取下钳：dist 7 → 3.5/7 = 0.5 → 钳到 0.55（同一口径的另半边）', () => {
    const l = contentCardLayout({ x: 500, y: 400, dist: 7 }, 280);
    expect(l.scale).toBeCloseTo(0.55, 6);
    expect(l.left).toBe(360);   // 缩放只乘在 transform 的 scale 上，不参与 left/top
    expect(l.top).toBe(400);
  });
  it('宽度非法 → 回退缺省 280（布局不塌）', () => {
    expect(contentCardLayout({ x: 0, y: 0 }, 0).width).toBe(CONTENT_CARD_DEFAULT_WIDTH);
  });
  it('★ 定位不引用实测高度：卡片高度（加载前 0 / 加载后 900）不改变任何定位输出', () => {
    const anchor = { x: 500, y: 400, dist: 7 };
    const before = contentCardLayout(anchor, 280);
    // 造一个「实测高 900px」的卡（旧实现会在图片加载完成时按 offsetHeight 重定边 → 跳位 386/589px）
    const el = document.createElement('div');
    el.style.width = '280px';
    Object.defineProperty(el, 'offsetHeight', { value: 900, configurable: true });
    writeContentCardTransform(el, before);
    const after = contentCardLayout(anchor, 280);
    expect(after).toEqual(before);                                                   // h 不是入参 ⇒ 逐字段相同
    expect(Object.keys(before).sort()).toEqual(['left', 'scale', 'top', 'width']);   // 结构上无 h/height 字段
    expect(el.style.top).toBe('400px');                                              // 写出的 top 与 offsetHeight=900 无关（★ CSSOM 序列化去掉尾随 .0，见下）
    expect(el.style.transform).toBe('translateY(-50%) scale(0.550)');                // 纵向居中只靠 translateY(-50%)
  });
});

describe('contentCardTransform', () => {
  it('translateY(-50%) + scale(3 位小数)（transformOrigin 由调用方固定 50% 50%）', () => {
    expect(contentCardTransform({ scale: 0.7 })).toBe('translateY(-50%) scale(0.700)');
    expect(contentCardTransform({ scale: 1 })).toBe('translateY(-50%) scale(1.000)');
  });
});

> ★ **CSSOM 序列化（2026-09-14 实测于 Task 1 实现期，独立复核确认）**：给 `el.style.left` 赋 `'360.0px'`，读回**恒为** `'360px'` —— 尾随 `.0` 被去掉；`'360.5px'` 原样保留，`'12.30px'` → `'12.3px'`。jsdom 与浏览器一致。
> 因此**任何** `expect(el.style.<prop>).toBe('<整数>.0px')` 都**不可被任何实现满足**（实现即使真写 `toFixed(1)` 也过不了）。
> 断言 px 读取时用 CSSOM 规范形式（`'360px'`）；若要锁「写了 1 位小数」，请断言 `contentCardTransform(...)` 的**字符串**输出，或断言 `--content-card-scale` 这类**自定义属性**（自定义属性不经数值规范化）。

describe('writeContentCardTransform（rAF 单帧写入 + data-resizing 锁）', () => {
  it('未加锁：写 left/top/transform/--content-card-scale，返回 true', () => {
    const el = document.createElement('div');
    const layout = contentCardLayout({ x: 500, y: 400, dist: 7 }, 280);
    expect(writeContentCardTransform(el, layout)).toBe(true);
    expect(el.style.left).toBe('360px');
    expect(el.style.top).toBe('400px');
    expect(el.style.transform).toBe('translateY(-50%) scale(0.550)');
    expect(el.style.getPropertyValue('--content-card-scale')).toBe('0.55');
  });
  it('★ data-resizing 锁生效：置锁后返回 false 且样式一字不改（拖拽/缩放不被下一帧抹掉）', () => {
    const el = document.createElement('div');
    const layout = contentCardLayout({ x: 500, y: 400, dist: 7 }, 280);
    writeContentCardTransform(el, layout);
    const snapshot = { left: el.style.left, top: el.style.top, tf: el.style.transform, sc: el.style.getPropertyValue('--content-card-scale') };
    el.setAttribute('data-resizing', '1');
    // 逐帧调用（模拟 rAF 循环）——全部被跳过
    for (let i = 0; i < 3; i++) {
      expect(writeContentCardTransform(el, contentCardLayout({ x: 900, y: 900, dist: 2 }, 600))).toBe(false);
    }
    expect(el.style.left).toBe(snapshot.left);
    expect(el.style.top).toBe(snapshot.top);
    expect(el.style.transform).toBe(snapshot.tf);
    expect(el.style.getPropertyValue('--content-card-scale')).toBe(snapshot.sc);
    // 解锁后恢复正常写入
    el.removeAttribute('data-resizing');
    expect(writeContentCardTransform(el, layout)).toBe(true);
    expect(el.style.left).toBe('360px');
  });
  it('元素缺失 → false（未渲染时零动作）', () => {
    expect(writeContentCardTransform(null, contentCardLayout({ x: 0, y: 0 }, 280))).toBe(false);
  });
});

describe('hasContentOf（只读弹窗 / autoPopup / 编辑器预览共用口径）', () => {
  it('contentType=none 或内容为空 → false；text 看 contentText、其余看 contentUrl', () => {
    expect(hasContentOf({ contentType: 'none', contentUrl: 'x' })).toBe(false);
    expect(hasContentOf({ contentType: 'image', contentUrl: '' })).toBe(false);
    expect(hasContentOf({ contentType: 'image', contentUrl: 'https://x/a.png' })).toBe(true);
    expect(hasContentOf({ contentType: 'image', contentUrl: '   ' })).toBe(false);
    expect(hasContentOf({ contentType: 'text', contentText: '一段文字' })).toBe(true);
    expect(hasContentOf({ contentType: 'text', contentText: '  ' })).toBe(false);
    expect(hasContentOf({ contentType: 'url', contentUrl: 'https://x.cn' })).toBe(true);
    expect(hasContentOf(null)).toBe(false);
  });
});

describe('缺省 popupOffset（spec §3.1：按标柱自身世界尺寸派生，不抄 [0.5, 0.3, 0]）', () => {
  it('badgeWorldHeightOf：显式 worldSize.h 优先，缺省按标签类别（pin 0.02 / text 0.019）', () => {
    expect(badgeWorldHeightOf({ worldSize: { w: 0.04, h: 0.0198 } })).toBeCloseTo(0.0198, 8);
    expect(badgeWorldHeightOf({ type: 'pin' })).toBeCloseTo(0.02, 8);
    expect(badgeWorldHeightOf({ type: 'text' })).toBeCloseTo(0.019, 8);
  });
  it('★ 真实 splat 数据（标牌 h≈0.0198）→ Y = h × DEFAULT_POPUP_OFFSET_Y_FACTOR，不再是 0.5（25 倍失配已消除）', () => {
    const off = defaultPopupOffset({ type: 'pin', worldSize: { w: 0.04, h: 0.0198 } });
    expect(off[0]).toBe(0);
    expect(off[1]).toBeCloseTo(0.0198 * DEFAULT_POPUP_OFFSET_Y_FACTOR, 8);
    expect(off[2]).toBe(0);
    expect(off[1]).toBeLessThan(0.05);
    expect(off[1]).not.toBe(0.3);
  });
  it('popupOffsetOf：显式三数数组优先（用户拖拽后的值），非法才派生', () => {
    expect(popupOffsetOf({ popupOffset: [1, 2, 3] })).toEqual([1, 2, 3]);
    expect(popupOffsetOf({ popupOffset: ['1', '2', '3'] })).toEqual([1, 2, 3]);
    const dflt = popupOffsetOf({ type: 'pin' });
    expect(dflt[1]).toBeCloseTo(0.02 * DEFAULT_POPUP_OFFSET_Y_FACTOR, 8);
    // ★ 不写死 1.2/0.024：断言用常量符号（Task 8 Step 4 调参后本文件无需改动）
    expect(popupOffsetOf({ popupOffset: [1, 2] })[1]).toBeCloseTo(0.02 * DEFAULT_POPUP_OFFSET_Y_FACTOR, 6);
  });
});

describe('contentCardAnchorLocal / 只读页投影', () => {
  it('锚点局部坐标 = position + popupOffset', () => {
    expect(contentCardAnchorLocal({ position: [1, 2, 3], popupOffset: [0.5, 0.3, 0] })).toEqual([1.5, 2.3, 3]);
    expect(contentCardAnchorLocal({ position: [1, 2] })).toBeNull();
    expect(contentCardAnchorLocal({ position: [1, 2, Number.NaN] })).toBeNull();
    expect(contentCardAnchorLocal(null)).toBeNull();
  });
  it('popupAnchorDistance：局部 → 世界 → 与相机距离；信息缺失 → 0（因子取 1.0）', () => {
    const model = new THREE.Object3D();
    model.position.set(1, 0, 0);
    model.updateMatrixWorld(true);
    const cam = { position: new THREE.Vector3(0, 0, 0) };
    const handle = { getModel: () => model, getCamera: () => cam };
    expect(popupAnchorDistance(handle, [2, 0, 0])).toBeCloseTo(3, 6);
    expect(popupAnchorDistance(null, [0, 0, 0])).toBe(0);
    expect(contentCardDistanceFactor(popupAnchorDistance(null, [0, 0, 0]))).toBe(1);
  });
  it('projectContentAnchor：投影 + iframe 视口偏移 + dist；不可投影 → null（调用方保持上次 anchor）', () => {
    const model = new THREE.Object3D();
    model.updateMatrixWorld(true);
    const cam = { position: new THREE.Vector3(0, 0, 4) };
    const handle = {
      getModel: () => model,
      getCamera: () => cam,
      projectLocalPoint: (l: [number, number, number]) => ({ x: 100 + l[0], y: 50 + l[1], z: 0.5 }),
    };
    const a = projectContentAnchor(handle, { position: [1, 2, 3], popupOffset: [0.5, 0.3, 0] }, { left: 48, top: 10 })!;
    expect(a.x).toBe(149.5);                                   // 100 + 1.5 + 48
    expect(a.y).toBeCloseTo(62.3, 6);                          // 50 + 2.3 + 10
    expect(a.dist).toBeCloseTo(Math.hypot(1.5, 2.3, 3 - 4), 6); // 锚点世界坐标到相机 (0,0,4)
    expect(projectContentAnchor(handle, { position: [1, 2, 3] }, null)!.x).toBe(101);
    expect(projectContentAnchor({ ...handle, projectLocalPoint: () => null }, { position: [0, 0, 0] })).toBeNull();
    expect(projectContentAnchor(null, { position: [0, 0, 0] })).toBeNull();
    expect(projectContentAnchor(handle, { position: null })).toBeNull();
  });
});

describe('拖拽换算（屏幕 delta → popupOffset，照抄 EditorCanvas.tsx:532-548 数学）', () => {
  const basis = { right: [1, 0, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number], pixelsPerUnit: 100, modelScale: 1 };
  it('水平 +50px → X +0.5；竖直 −20px（向上）→ Y +0.2；起点偏移被完整保留', () => {
    expect(popupOffsetAfterDrag([0, 0, 0], 50, 0, basis)).toEqual([0.5, 0, 0]);
    const up20 = popupOffsetAfterDrag([0, 0, 0], 0, -20, basis);
    expect(up20[0]).toBeCloseTo(0, 8);
    expect(up20[1]).toBeCloseTo(0.2, 8);
    expect(up20[2]).toBeCloseTo(0, 8);
    // ★ base 是「起点偏移」而非零：非零起点上叠加同样的位移
    const fromNonZero = popupOffsetAfterDrag([1, 2, 3], 50, -20, basis);
    expect(fromNonZero[0]).toBeCloseTo(1.5, 8);
    expect(fromNonZero[1]).toBeCloseTo(2.2, 8);
    expect(fromNonZero[2]).toBeCloseTo(3, 8);
    expect(popupOffsetAfterDrag([1, 2, 3], 0, 0, basis)).toEqual([1, 2, 3]);
  });
  it('★ 回归：连续两次累计 delta 只累加一次（base 固定为拖拽起点偏移，不指数发散）', () => {
    // 拖拽起点：缺省派生的 popupOffset（真实场景里 = 拖拽开始时写入快照的那条 ann 的 popupOffsetOf(...)）
    const startOffset = popupOffsetOf({ type: 'pin' });
    const d1 = popupOffsetAfterDrag(startOffset, 50, 0, basis);    // 第 1 次 pointermove（自起点累计 50px）
    const d2 = popupOffsetAfterDrag(startOffset, 100, 0, basis);   // 第 2 次 pointermove（自起点累计 100px）
    expect(d1[0]).toBeCloseTo(0.5, 6);
    expect(d2[0]).toBeCloseTo(1.0, 6);                            // 相对起点 → +1.0（★ 不是 0.5 + 1.0 = 1.5）
    expect(d2[1]).toBeCloseTo(startOffset[1], 6);                 // 起点偏移的非零 Y 轴分量被完整保留
    // 写进库再读回来（T7 的失败形态）：把**上一帧结果**当 base 再叠累计 delta ⇒ 每帧重复累加、位移发散
    expect(popupOffsetAfterDrag(d1, 100, 0, basis)[0]).toBeCloseTo(1.5, 6);
    expect(d2[0]).not.toBeCloseTo(popupOffsetAfterDrag(d1, 100, 0, basis)[0], 6);
    // ★ 起点偏移不被就地改写（纯函数）
    expect(startOffset).toEqual(popupOffsetOf({ type: 'pin' }));
  });
  it('modelScale ≠ 1 时除以 modelScale；相机基向量斜置时按基分解', () => {
    const s2 = popupOffsetAfterDrag([0, 0, 0], 50, 0, { ...basis, modelScale: 2 });
    expect(s2[0]).toBeCloseTo(0.25, 8);
    const diag = popupOffsetAfterDrag([0, 0, 0], 100, 0, {
      right: [0.5, 0, 0.8660254038], up: [0, 1, 0], pixelsPerUnit: 100, modelScale: 1,
    });
    expect(diag[0]).toBeCloseTo(0.5, 6);
    expect(diag[2]).toBeCloseTo(0.8660254, 6);
  });
  it('popupDragBasis：句柄缺相机/模型 → null（拖拽被忽略而非崩）', () => {
    expect(popupDragBasis(null, { position: [0, 0, 0] })).toBeNull();
    expect(popupDragBasis({ getCamera: () => null }, { position: [0, 0, 0] })).toBeNull();
  });
  it('popupDragBasis：正交相机正对 +Z 时 pixelsPerUnit = h /(2·tan(fov/2)·dist)、modelScale 取最大轴', () => {
    const cam = new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 100);
    cam.position.set(0, 0, 5);
    cam.updateMatrixWorld(true);
    const model = new THREE.Object3D();
    model.scale.set(2, 2, 2);
    model.updateMatrixWorld(true);
    // popupOffset 取 [0,0,0] → 锚点局部 = [0,0,0] → 与相机距离恰为 5（断言可精确比对）
    const b = popupDragBasis({ getCamera: () => cam, getModel: () => model, getSize: () => ({ width: 800, height: 600 }) }, { position: [0, 0, 0], popupOffset: [0, 0, 0] })!;
    expect(b.right[0]).toBeCloseTo(1, 6);
    expect(b.up[1]).toBeCloseTo(1, 6);
    expect(b.pixelsPerUnit).toBeCloseTo(600 / (2 * Math.tan((50 * Math.PI / 180) / 2) * 5), 6);
    expect(b.modelScale).toBe(2);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/contentCard.test.ts
```
Expected: FAIL —— `Failed to resolve import "./contentCard" from "src/components/3d/annotations/contentCard.test.ts". Does the file exist?`（模块尚未建立）。

- [ ] **Step 3: 实现（(3a) `labelTransform.ts` 导出 `positiveOr`；(3b) `contentCard.ts` 完整文件）**

(3a) `labelTransform.ts:103` —— 把 `function positiveOr(v: unknown, def: number): number {` 一行改为下面这样（**只加 `export` 关键字**，函数体一字不改）：

```ts
/** 正数回退（NaN/0/负/缺省 → 默认值）—— ★ 2026-09-14：导出供 contentCard.ts 复用（避免第二份逐字副本） */
export function positiveOr(v: unknown, def: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : def;
}
```

(3b) `contentCard.ts`（完整文件；`positiveOr` 由 `labelTransform` 导入，本文件**不再自带副本**）：

```ts
/**
 * contentCard —— 热点「内容卡」定位/尺寸/交互换算的纯逻辑层（2026-09-14 内容卡锚定重做）
 *
 * ★ 对应 spec：docs/superpowers/specs/2026-09-14-pin-content-card-anchor-design.md
 * - 锚点 = 卡片中心：left = anchor.x − w/2；纵向用 CSS translateY(-50%) 等价承担
 *   `top = anchor.y − h/2`（h 不参与定位 ⇒ 图片加载前后无重定位 ⇒ 跳位根因结构性消失）。
 * - 宽度 w = popupWidth ?? 280，对 image/text/video/url 一律生效；高度由内容派生。
 * - 距离因子 clamp(3.5/dist, 0.55, 1.0)（与 AnnotationLayer.tsx:732 同口径）。
 * - 缺省 popupOffset 按标柱自身世界尺寸派生（浮在标牌上方一点），不抄死 [0.5, 0.3, 0]
 *   —— 该常量对 splat 模型（标牌 worldSize.h ≈ 0.0198）失配 25 倍（spec §3.1）。
 * - 本文件零 React 依赖；writeContentCardTransform 只对已存在的元素做属性写入。
 *
 * @version 1.0.0
 */
import * as THREE from 'three';
// ★ positiveOr 复用 labelTransform 的既有实现（已加 export）—— 不再保留第二份逐字副本，避免两处漂移
import { LABEL_DEFAULT_SIZE, labelKindOf, positiveOr } from './labelTransform';

/** 内容卡缺省宽度（px，spec §3） */
export const CONTENT_CARD_DEFAULT_WIDTH = 280;
/** 距离因子上下限（同 AnnotationLayer.tsx:732） */
export const CONTENT_CARD_MIN_SCALE = 0.55;
export const CONTENT_CARD_MAX_SCALE = 1.0;
/** 距离因子参考距离（world 单位）：scale = clamp(REF / dist, MIN, MAX) */
export const CONTENT_CARD_SCALE_REF = 3.5;
/**
 * ★ 调参项（spec §3.1）：缺省 popupOffset 的 Y 系数 × 标柱世界高 h。
 *   1.2 ≈ 徽章上沿再让 0.2h 的间隙（「浮在标牌上方一点」，同 bilibili toy 观感）。
 *   标定方法见 Task 8 探针：真实模型上让卡片底边与徽章上沿留一条细缝即合适；
 *   改这一个常量即可整体调整（不要改 defaultPopupOffset 的结构）。
 */
export const DEFAULT_POPUP_OFFSET_Y_FACTOR = 1.2;

/** 正数回退（NaN/0/负/缺省 → 默认值）—— ★ 复用 labelTransform.positiveOr（本任务给它加了 export） */

/** 内容卡宽度（px）：popupWidth ?? 280（image/text/video/url 一律生效） */
export function contentCardWidth(ann: any): number {
  return positiveOr(ann?.popupWidth, CONTENT_CARD_DEFAULT_WIDTH);
}

/** 距离因子：相机拉远整卡等比缩小；dist 缺失/非法 → 1.0（全尺寸，零副作用） */
export function contentCardDistanceFactor(dist?: number): number {
  const d = Number(dist);
  if (!Number.isFinite(d) || d <= 0) return CONTENT_CARD_MAX_SCALE;
  return Math.max(CONTENT_CARD_MIN_SCALE, Math.min(CONTENT_CARD_MAX_SCALE, CONTENT_CARD_SCALE_REF / Math.max(0.5, d)));
}

export interface ContentCardLayout {
  /** 卡片宽度（px，设计尺寸，未乘距离因子） */
  width: number;
  /** 卡片盒左上角 X（视口/容器坐标） */
  left: number;
  /** 卡片盒左上角 Y —— 视觉中心靠 transform translateY(-50%) 落在 anchor.y 上 */
  top: number;
  /** 距离因子（乘在 transform 的 scale 上） */
  scale: number;
}

/**
 * 锚点 → 卡片盒布局。
 * ★ 关键性质：只依赖 anchor 与 width ⇒ 卡片高度变化（图片加载/内容变多）不影响定位。
 */
export function contentCardLayout(anchor: { x: number; y: number; dist?: number }, width: number): ContentCardLayout {
  const w = positiveOr(width, CONTENT_CARD_DEFAULT_WIDTH);
  return { width: w, left: anchor.x - w / 2, top: anchor.y, scale: contentCardDistanceFactor(anchor.dist) };
}

/** 卡片 transform（与 contentCardLayout 配对；transformOrigin 恒 50% 50%） */
export function contentCardTransform(layout: { scale: number }): string {
  return `translateY(-50%) scale(${Number(layout.scale).toFixed(3)})`;
}

/**
 * rAF 单帧写入（AnnotationLayer 的 rAF 是 left/top/transform 的唯一写入者；width 归 React）。
 * ★ data-resizing 期间返回 false 且**不写任何样式** —— 拖拽/缩放中的卡片不被下一帧抹掉（spec §5.5）。
 * @returns true=已写入；false=元素缺失或被锁跳过
 */
export function writeContentCardTransform(el: HTMLElement | null, layout: ContentCardLayout): boolean {
  if (!el || el.hasAttribute('data-resizing')) return false;
  el.style.left = `${layout.left.toFixed(1)}px`;
  el.style.top = `${layout.top.toFixed(1)}px`;
  el.style.transform = contentCardTransform(layout);
  el.style.setProperty('--content-card-scale', String(layout.scale));
  return true;
}

/** 内容有效判定（contentType ≠ none 且有内容）—— 只读弹窗 / autoPopup / 编辑器预览共用同一口径 */
export function hasContentOf(ann: any): boolean {
  const ct = String(ann?.contentType ?? 'none');
  if (ct === 'none') return false;
  if (ct === 'text') return String(ann?.contentText ?? '').trim().length > 0;
  return String(ann?.contentUrl ?? '').trim().length > 0;
}

/** 标柱世界高（labelTransform 口径：显式 worldSize.h 优先，缺省按标签类别） */
export function badgeWorldHeightOf(ann: any): number {
  const kind = labelKindOf(ann);
  return positiveOr(ann?.worldSize?.h, LABEL_DEFAULT_SIZE[kind]?.h ?? LABEL_DEFAULT_SIZE.pin.h);
}

/** 缺省 popupOffset（模型局部）：浮在标牌上方一点；按标柱自身世界尺寸派生（spec §3.1） */
export function defaultPopupOffset(ann: any): [number, number, number] {
  return [0, badgeWorldHeightOf(ann) * DEFAULT_POPUP_OFFSET_Y_FACTOR, 0];
}

/** 读 popupOffset：显式三数数组优先（用户拖拽后的值），否则派生缺省 */
export function popupOffsetOf(ann: any): [number, number, number] {
  const o = ann?.popupOffset;
  if (Array.isArray(o) && o.length === 3 && o.every((v) => Number.isFinite(Number(v)))) {
    return [Number(o[0]), Number(o[1]), Number(o[2])];
  }
  return defaultPopupOffset(ann);
}

/** 内容卡锚点的「模型局部坐标」= position + popupOffset（与 AnnotationLayer.tsx:338-343 同口径） */
export function contentCardAnchorLocal(ann: any): [number, number, number] | null {
  const p = ann?.position;
  if (!Array.isArray(p) || p.length < 3) return null;
  if (![p[0], p[1], p[2]].every((v) => Number.isFinite(Number(v)))) return null;
  const off = popupOffsetOf(ann);
  return [Number(p[0]) + off[0], Number(p[1]) + off[1], Number(p[2]) + off[2]];
}

/** 锚点到相机的世界距离（供距离因子）；信息缺失 → 0（→ 因子取上限 1.0） */
export function popupAnchorDistance(
  handle: { getModel?: () => any; getCamera?: () => any } | null | undefined,
  local: [number, number, number],
): number {
  const model = handle?.getModel?.();
  const camPos = handle?.getCamera?.()?.position;
  if (!model || !camPos) return 0;
  const v = new THREE.Vector3(local[0], local[1], local[2]);
  model.localToWorld(v);
  return v.distanceTo(camPos);
}

/**
 * 只读页每帧锚点：投影 position + popupOffset（handle.projectLocalPoint 内部已做 localToWorld），
 * 并加 iframe 视口偏移（3D 展厅弹框的 iframe 不在视口原点，2026-09-09 实测偏 48px）。
 * @returns null = 当前不可投影（调用方保持上一次 anchor，绝不置 null —— 现状语义）
 */
export function projectContentAnchor(
  handle: {
    projectLocalPoint?: (l: [number, number, number]) => { x: number; y: number; z: number } | null;
    getModel?: () => any;
    getCamera?: () => any;
  } | null | undefined,
  ann: any,
  iframeRect?: { left: number; top: number } | null,
): { x: number; y: number; dist: number } | null {
  const local = contentCardAnchorLocal(ann);
  if (!local || !handle?.projectLocalPoint) return null;
  const p = handle.projectLocalPoint(local);
  if (!p) return null;
  return {
    x: p.x + (iframeRect?.left ?? 0),
    y: p.y + (iframeRect?.top ?? 0),
    dist: popupAnchorDistance(handle, local),
  };
}

/** 拖拽换算系数（照抄 EditorCanvas.tsx:532-548 的相机基向量近似法；拖拽开始记录一次） */
export interface PopupDragBasis {
  right: [number, number, number];
  up: [number, number, number];
  pixelsPerUnit: number;
  modelScale: number;
}

/** 拖拽起点记录换算系数（相机移动期间不更新，与媒体卡拖拽同约定） */
export function popupDragBasis(
  handle: { getCamera?: () => any; getModel?: () => any; getSize?: () => { width: number; height: number } } | null | undefined,
  ann: any,
): PopupDragBasis | null {
  const local = contentCardAnchorLocal(ann);
  const cam = handle?.getCamera?.();
  const model = handle?.getModel?.();
  const size = handle?.getSize?.();
  if (!local || !cam || !model || !size) return null;
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
  const worldPos = new THREE.Vector3(local[0], local[1], local[2]).applyMatrix4(model.matrixWorld);
  const distance = Math.max(0.1, cam.position.distanceTo(worldPos));
  const fovRad = ((cam.fov || 50) * Math.PI) / 180;
  const pixelsPerUnit = size.height / (2 * Math.tan(fovRad / 2) * distance);
  const modelScale = (model.scale && Math.max(model.scale.x, model.scale.y, model.scale.z)) || 1;
  return { right: [right.x, right.y, right.z], up: [up.x, up.y, up.z], pixelsPerUnit, modelScale };
}

/**
 * 屏幕位移 → 新 popupOffset（模型局部）。
 * worldDelta = right·(dx/ppu) + up·(−dy/ppu)，再除 modelScale —— 与 EditorCanvas.tsx:536-547
 * 的 position 拖拽同一数学，落点从 position 换成 popupOffset（基向量拖拽语义一致）。
 *
 * ★★ 2026-09-14（最严重的一条，务必按签名调用）：`startOffset` 必须是**调用方显式传入的
 *    「拖拽起点」偏移**，**不是**「从 ann 现取的当前值」。原因：拖拽过程中 store 里的
 *    popupOffset 每帧都在变（会被写回），而 dx/dy 是**自拖拽起点累计**的屏幕位移 ——
 *    若在这里 `popupOffsetOf(ann)` 取当前值再叠加累计位移，每次 pointermove 都会把
 *    上一次的结果再叠一遍 ⇒ 位移指数发散（卡片飞走），并会被保存进库（静默数据污染）。
 *    与媒体卡拖拽同约定：EditorCanvas.tsx:556-570 也是在拖拽起点记录 `startPos`，
 *    之后每帧都相对**起点**算（不是相对上一帧）。
 *
 * @param startOffset 拖拽起点的 popupOffset（模型局部）—— Task 7 传 `popupOffsetOf(拖拽起点快照里那条 ann)`
 * @param dx,dy       自拖拽起点累计的屏幕位移（px）
 */
export function popupOffsetAfterDrag(
  startOffset: [number, number, number],
  dx: number,
  dy: number,
  basis: PopupDragBasis,
): [number, number, number] {
  const base: [number, number, number] = Array.isArray(startOffset) && startOffset.length === 3
    ? ([
        Number.isFinite(Number(startOffset[0])) ? Number(startOffset[0]) : 0,
        Number.isFinite(Number(startOffset[1])) ? Number(startOffset[1]) : 0,
        Number.isFinite(Number(startOffset[2])) ? Number(startOffset[2]) : 0,
      ] as [number, number, number])
    : [0, 0, 0];
  const inv = 1 / Math.max(1e-6, basis.pixelsPerUnit);
  const kx = dx * inv;
  const ky = -dy * inv;
  const s = Math.max(1e-6, basis.modelScale);
  return [
    base[0] + (basis.right[0] * kx + basis.up[0] * ky) / s,
    base[1] + (basis.right[1] * kx + basis.up[1] * ky) / s,
    base[2] + (basis.right[2] * kx + basis.up[2] * ky) / s,
  ];
}
```

- [ ] **Step 4: 运行确认通过**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/contentCard.test.ts
```
Expected: PASS（`Tests  N passed`，仅本文件运行）。

- [ ] **Step 5: 提交**

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/contentCard.ts node_modules/web-frontend/src/components/3d/annotations/contentCard.test.ts node_modules/web-frontend/src/components/3d/annotations/labelTransform.ts && git commit -m "feat(标注): 内容卡定位纯逻辑层（锚点居中/派生缺省偏移/拖拽换算/rAF锁）" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: `ContentCardBody` 共享卡体（从 `PinContentPopup.renderBody` 抽出）

**Files:**
- Create: `node_modules/web-frontend/src/components/3d/annotations/ContentCardBody.tsx`
- Test: `node_modules/web-frontend/src/components/3d/annotations/ContentCardBody.test.tsx`
- 来源（不改动，仅参照）：`PinContentPopup.tsx:92-100` 的 `renderBody`

**Interfaces:**
- Consumes: `contentCard.ts` 的 `hasContentOf`（Task 1）。
- Produces: `ContentCardBody: React.FC<{ ann: any; compact?: boolean; isZh?: boolean }>`（compact 缺省 `true`）。只读页与编辑器预览共用；`compact=false` 保持旧居中弹窗样式。

- [ ] **Step 1: 写失败单测 `ContentCardBody.test.tsx`**

```tsx
// @vitest-environment jsdom
/**
 * ContentCardBody 单测（2026-09-14）：四种内容类型渲染 + 锚定档宽度语义。
 * 本仓库约定手搓 createRoot：react-dom/client createRoot + act（★ 事实澄清：@testing-library/react 与
 * jest-dom **实际已安装**、src/__tests__/setup.ts 亦有引用，只是**未接入 vitest.config.ts** —— 本目录测试一律手搓）。
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { ContentCardBody } from './ContentCardBody';

const dispose: (() => void)[] = [];
const mount = (el: React.ReactElement): HTMLElement => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(el));
  dispose.push(() => { act(() => root.unmount()); host.remove(); });
  return host;
};

afterEach(() => { for (const fn of dispose.splice(0, dispose.length)) fn(); });

describe('ContentCardBody', () => {
  it('image：img 铺满卡宽（width:100%）+ 原比例自适应高度上限', () => {
    const host = mount(<ContentCardBody ann={{ id: 'a', title: 'T', contentType: 'image', contentUrl: 'https://x/a.png' }} compact isZh />);
    const img = host.querySelector('img') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.getAttribute('src')).toBe('https://x/a.png');
    expect(img.style.width).toBe('100%');
    expect(img.style.maxHeight).toBe('34vh');
  });
  it('text：pre-wrap 多行文字', () => {
    const host = mount(<ContentCardBody ann={{ id: 'a', contentType: 'text', contentText: '第一行\n第二行' }} compact isZh />);
    const p = host.querySelector('p') as HTMLParagraphElement;
    expect(p.textContent).toBe('第一行\n第二行');
    expect(p.style.whiteSpace).toBe('pre-wrap');
  });
  it('video：video 带控件 + 铺满卡宽；url：iframe 铺满卡宽', () => {
    const v = mount(<ContentCardBody ann={{ id: 'a', contentType: 'video', contentUrl: 'https://x/v.mp4' }} compact isZh />);
    const video = v.querySelector('video') as HTMLVideoElement;
    expect(video.getAttribute('src')).toBe('https://x/v.mp4');
    expect(video.hasAttribute('controls')).toBe(true);
    expect(video.style.width).toBe('100%');
    const u = mount(<ContentCardBody ann={{ id: 'b', title: 'U', contentType: 'url', contentUrl: 'https://x.cn' }} compact isZh />);
    const fr = u.querySelector('iframe') as HTMLIFrameElement;
    expect(fr.getAttribute('src')).toBe('https://x.cn');
    expect(fr.style.width).toBe('100%');
  });
  it('compact=false（旧居中弹窗档）：img 保持 maxWidth:100%（不改变旧观感）', () => {
    const host = mount(<ContentCardBody ann={{ id: 'a', contentType: 'image', contentUrl: 'https://x/a.png' }} compact={false} />);
    const img = host.querySelector('img') as HTMLImageElement;
    expect(img.style.maxWidth).toBe('100%');
    expect(img.style.width).toBe('');
  });
  it('无内容 → 渲染 null（不抛错）', () => {
    const host = mount(<ContentCardBody ann={{ id: 'a', contentType: 'none' }} compact isZh />);
    expect(host.firstChild).toBeNull();
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/ContentCardBody.test.tsx
```
Expected: FAIL —— `Failed to resolve import "./ContentCardBody"`。

- [ ] **Step 3: 实现 `ContentCardBody.tsx`（完整文件）**

```tsx
/**
 * ContentCardBody —— 内容卡「卡体」共享渲染（只读弹窗与编辑器预览同一份，杜绝第三条图片展示链）
 *
 * 从 PinContentPopup.renderBody（2026-09-14 前的 :93-100）抽出；只负责「内容类型 → 媒体 DOM」，
 * 不含卡壳（标题栏/关闭按钮/交互层——那些由各自调用方提供）。
 * ★ 宽度语义：compact=true（锚定卡 / 编辑器预览）时媒体铺满卡宽（width:100%），
 *   使 popupWidth 对 image/text/video/url 四种内容「一律生效」（spec §4.3）；
 *   compact=false（旧的居中遮罩弹窗）保持原 maxWidth:100% 观感不变。
 *
 * @version 1.0.0
 */
import React from 'react';
import { hasContentOf } from './contentCard';

export interface ContentCardBodyProps {
  ann: any;
  /** true（默认）= 锚定小卡 / 编辑器预览；false = 旧的居中遮罩大弹窗 */
  compact?: boolean;
  isZh?: boolean;
}

export const ContentCardBody: React.FC<ContentCardBodyProps> = ({ ann, compact = true, isZh }) => {
  const ct = ann?.contentType ?? 'none';
  const url = String(ann?.contentUrl ?? '').trim();
  const text = String(ann?.contentText ?? '').trim();
  const title = ann?.title ?? (isZh ? '标柱内容' : 'Pin content');
  if (!hasContentOf(ann)) return null;
  const mediaStyle: React.CSSProperties = {
    ...(compact ? { width: '100%' } : { maxWidth: '100%' }),
    maxHeight: compact ? '34vh' : '72vh',
    display: 'block',
    borderRadius: 6,
  };
  return (
    <>
      {ct === 'text' && (
        <p style={{ whiteSpace: 'pre-wrap', color: '#d6ecff', fontSize: compact ? 12 : 13, lineHeight: 1.7, margin: 0, maxHeight: compact ? '40vh' : '60vh', overflow: 'auto' }}>{text}</p>
      )}
      {ct === 'image' && <img src={url} alt={title} style={mediaStyle} />}
      {ct === 'video' && <video src={url} controls autoPlay muted={false} style={mediaStyle} />}
      {ct === 'url' && (
        <iframe src={url} title={title} style={{ width: '100%', height: compact ? '46vh' : '70vh', border: 'none', borderRadius: 6, background: '#0a0f18' }} />
      )}
    </>
  );
};

export default ContentCardBody;
```

- [ ] **Step 4: 运行确认通过**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/ContentCardBody.test.tsx
```
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/ContentCardBody.tsx node_modules/web-frontend/src/components/3d/annotations/ContentCardBody.test.tsx && git commit -m "feat(标注): 抽出共享内容卡卡体 ContentCardBody" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: `PinContentPopup` 锚点居中重做（删自动选边/测高/硬编码）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/PinContentPopup.tsx`（整文件替换：`:12-13` 导入、`:28-30` props、`:41-48` hooks、`:80-85` 测高 effect 删除、`:92-100` renderBody 删除、`:102-150` 锚定分支重写、`:152-182` 居中分支只换卡体）
- Test: `node_modules/web-frontend/src/components/3d/annotations/PinContentPopup.test.tsx`（删 `:84-106` 方向锁定用例 + `:61-83` 用例改写；保留 `:107-183` 各用例）

**Interfaces:**
- Consumes: `contentCard.ts` 的 `contentCardWidth` / `contentCardLayout` / `contentCardTransform` / `hasContentOf`（Task 1）；`ContentCardBody`（Task 2）。
- Produces: `PinContentPopup: React.FC<{ ann: any; isZh?: boolean; onClose: () => void; anchor?: { x: number; y: number; dist?: number } | null }>`（`data-testid="pin-content-popup"` 保持，锚定卡宽度 = `popupWidth ?? 280`，锚点 = 卡片中心）；`pickAutoPopupAnn` 签名不变。只读页 `AnnotationViewerOverlay.tsx:302-307` 传 `anchor={annAnchor}`（Task 4 会带上 `dist`）。

- [ ] **Step 1: 改写 `PinContentPopup.test.tsx` 的 `anchor 锚定模式` describe（写失败测试）**

把现有 `:60-155` 的 `describe('PinContentPopup anchor 锚定模式', ...)` **整块替换**为下面这段（`pickAutoPopupAnn` 的 `:33-58` 与 `:156-183` 的 new-window describe 原样保留）：

```tsx
describe('PinContentPopup anchor 锚定模式', () => {
  it('★ 锚点即卡片中心：left = anchor.x − w/2；纵向居中由 translateY(-50%) 承担', () => {
    const onClose = vi.fn();
    mount(
      <PinContentPopup
        ann={{ id: 'a', title: 'G1', contentType: 'text', contentText: '描述文字' }}
        isZh onClose={onClose} anchor={{ x: 500, y: 400, dist: 3 }}
      />,
    );
    const card = document.body.querySelector('[data-testid="pin-content-popup"]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('G1');
    expect(card.textContent).toContain('描述文字');
    expect(card.style.left).toBe('360px');   // 500 − 280/2
    expect(card.style.top).toBe('400px');    // 视觉中心 = anchor.y（h 不参与）
    expect(card.style.width).toBe('280px');
    expect(card.style.transform).toContain('translateY(-50%)');
    expect(card.style.transformOrigin).toBe('50% 50%');
    // 视觉中心 = 锚点（left + width/2 === anchor.x）
    expect(parseFloat(card.style.left) + parseFloat(card.style.width) / 2).toBe(500);
    // 无遮罩：不渲染 role=dialog 全屏覆盖
    expect(document.body.querySelector('div[role="dialog"]')).toBeNull();
  });

  it('★ 跳位根因回归：卡片高度变化（图片加载完成）后位置一字不变', () => {
    // 旧实现：anchor 每帧变化 + 首测高（cardH>0）触发一次「重定边」→ 图片加载改变 offsetHeight
    // 恰好命中该窗口 → 卡片翻边跳一次（386/589px）。新实现定位不引用实测高度 ⇒ 结构性不可复发。
    const onClose = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = (anchor: { x: number; y: number; dist: number }) => act(() => {   // ★ dist 固定 3（3.5/3 ≥ 1 → scale 1.000，与下方断言一致）
      root.render(
        <PinContentPopup
          ann={{ id: 'a', title: 'T', contentType: 'image', contentUrl: 'https://x/a.png', popupWidth: 300 }}
          onClose={onClose} anchor={{ ...anchor }}
        />,
      );
    });
    render({ x: 500, y: 400, dist: 3 });
    const card = () => document.body.querySelector('[data-testid="pin-content-popup"]') as HTMLElement;
    const left1 = card().style.left;
    const top1 = card().style.top;
    expect(left1).toBe('350px');
    expect(top1).toBe('400px');
    // 模拟图片加载完成：卡片实测高度 0 → 900（旧实现此处 top 会跳到 400−914）
    Object.defineProperty(card(), 'offsetHeight', { value: 900, configurable: true });
    const img = card().querySelector('img')!;
    act(() => { img.dispatchEvent(new Event('load')); });
    // anchor 每帧都是新对象（真实调用方如此），强制一轮重渲染
    render({ x: 500, y: 400, dist: 3 });
    expect(card().style.left).toBe(left1);
    expect(card().style.top).toBe(top1);
    expect(card().style.transform).toContain('scale(1.000)');
    act(() => root.unmount());
    host.remove();
  });

  it('popupWidth 生效（width 与 left 同步）；缺省回退 280', () => {
    mount(
      <PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'image', contentUrl: 'https://x/a.png', popupWidth: 420 }} onClose={() => {}} anchor={{ x: 600, y: 300, dist: 4 }} />,
    );
    const card = document.body.querySelector('[data-testid="pin-content-popup"]') as HTMLElement;
    expect(card.style.width).toBe('420px');
    expect(card.style.left).toBe('390px');   // 600 − 210
  });

  it('缺省无 popupWidth → 280', () => {
    mount(
      <PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'image', contentUrl: 'https://x/a.png' }} onClose={() => {}} anchor={{ x: 600, y: 300 }} />,
    );
    const card = document.body.querySelector('[data-testid="pin-content-popup"]') as HTMLElement;
    expect(card.style.width).toBe('280px');
    expect(card.style.left).toBe('460px');   // 600 − 140
  });

  it('★ 四种内容类型（image/text/video/url）宽度一律取 popupWidth，且卡体媒体铺满该宽度', () => {
    // ★ 只断言外层卡宽是恒真的（四次循环输入完全相同）——必须同时断言「卡体媒体真的铺满卡宽」，
    //   否则这条用例测不出「宽度对内容生效」（ContentCardBody 的 width:100% 档）
    const cases: { ann: Record<string, any>; mediaSel: string; mediaWidth?: string }[] = [
      { ann: { contentType: 'image', contentUrl: 'https://x/a.png' }, mediaSel: 'img', mediaWidth: '100%' },
      { ann: { contentType: 'text', contentText: '文字' }, mediaSel: 'p' },
      { ann: { contentType: 'video', contentUrl: 'https://x/v.mp4' }, mediaSel: 'video', mediaWidth: '100%' },
      { ann: { contentType: 'url', contentUrl: 'https://x.cn' }, mediaSel: 'iframe', mediaWidth: '100%' },
    ];
    for (const c of cases) {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      act(() => {
        root.render(
          <PinContentPopup ann={{ id: 'a', title: 'T', ...c.ann, popupWidth: 333 }} onClose={() => {}} anchor={{ x: 400, y: 300, dist: 4 }} />,
        );
      });
      const card = document.body.querySelector('[data-testid="pin-content-popup"]') as HTMLElement;
      expect(card.style.width).toBe('333px');
      expect(card.style.left).toBe('234px');   // 400 − 166.5 → Math.round 233.5 = 234（HTML 取整口径）
      const media = card.querySelector(c.mediaSel) as HTMLElement | null;
      expect(media).toBeTruthy();
      if (c.mediaWidth) expect(media!.style.width).toBe(c.mediaWidth);
      act(() => root.unmount());
      host.remove();
    }
  });

  it('整卡按距离因子缩放：clamp(3.5/dist, 0.55, 1.0)；dist 缺失 → 1.0', () => {
    const tf = (anchor: any) => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      act(() => {
        root.render(<PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'text', contentText: 'x' }} onClose={() => {}} anchor={anchor} />);
      });
      const v = (document.body.querySelector('[data-testid="pin-content-popup"]') as HTMLElement).style.transform;
      act(() => root.unmount());
      host.remove();
      return v;
    };
    expect(tf({ x: 100, y: 100, dist: 7 })).toContain('scale(0.550)');   // 0.5 → 钳下限
    expect(tf({ x: 100, y: 100, dist: 1 })).toContain('scale(1.000)');   // 3.5 → 钳上限
    expect(tf({ x: 100, y: 100, dist: 20 })).toContain('scale(0.550)');
    expect(tf({ x: 100, y: 100 })).toContain('scale(1.000)');            // dist 缺失
  });

  it('★ Rules-of-Hooks：内容类型从可渲染（image）切到 none（提前 return）不崩溃（hooks 全部前置）', () => {
    // 旧实现 cardRef/useState/测高 effect/方向锁 ref 曾位于 early-return 之后 → 同实例切换类型时
    // hook 数量变化 → React 抛「Rendered fewer/more hooks」。本用例为 2026-09-09 修复的回归锁。
    const onClose = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    let threw: Error | null = null;
    act(() => root.render(
      <PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'image', contentUrl: 'https://x/a.png' }} onClose={onClose} anchor={{ x: 100, y: 100 }} />,
    ));
    try {
      act(() => root.render(
        <PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'none' }} onClose={onClose} anchor={{ x: 100, y: 100 }} />,
      ));
    } catch (e) { threw = e as Error; }
    expect(threw).toBeNull();
    expect(document.body.querySelector('[data-testid="pin-content-popup"]')).toBeNull();
    act(() => root.unmount());
    host.remove();
  });

  it('点击卡片外 → onClose；点击卡片内 → 不关闭', () => {
    const onClose = vi.fn();
    mount(
      <PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'text', contentText: 'x' }} onClose={onClose} anchor={{ x: 100, y: 100 }} />,
    );
    const card = document.body.querySelector('[data-testid="pin-content-popup"]') as HTMLElement;
    act(() => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => { card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Esc → onClose', () => {
    const onClose = vi.fn();
    mount(
      <PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'text', contentText: 'x' }} onClose={onClose} anchor={{ x: 100, y: 100 }} />,
    );
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('无 anchor → 居中遮罩模式（role=dialog，无 data-testid 小卡片）—— 分支保持不变', () => {
    mount(
      <PinContentPopup ann={{ id: 'a', title: 'T', contentType: 'image', contentUrl: 'https://x/a.png' }} onClose={() => {}} />,
    );
    expect(document.body.querySelector('div[role="dialog"]')).toBeTruthy();
    expect(document.body.querySelector('[data-testid="pin-content-popup"]')).toBeNull();
  });
});
```

同时把文件头第 3 行的描述改为：`* PinContentPopup anchor：锚点即卡片中心（世界锚定）/ popupWidth / 外点关闭 / Esc 关闭 / 无遮罩 / 跳位回归`。

> ★ **距离因子（`dist`）取值口径（预检裁定 R1）**：实现口径 `clamp(3.5/dist, 0.55, 1.0)` **不动**（与 `AnnotationLayer.tsx:732` 一致），凡**断言 `scale`** 的用例都必须落在钳位区：
> - `dist: 3` → `3.5/3 = 1.167` → 钳上限 `scale(1.000)`（「锚点即卡片中心」「跳位根因回归」两处已按此改）
> - `dist: 7` → `0.5` → 钳下限 `scale(0.550)`（距离因子用例）
> - 其余只断言 `left/top/width`（不看 `scale`）的用例，`dist` 取任何值都不影响其口径，保持原值不变（如 `dist: 4`）。
> 反例（**必须避免**）：`dist: 4` 上断言 `scale(1.000)` —— 实现给 `0.875`，断言必失败，且会让 Task 6 Step 4 的 PASS 判据不可达。

- [ ] **Step 2: 运行确认失败**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/PinContentPopup.test.tsx
```
Expected: FAIL（多条）—— 典型报错：`expected '294px' to be '360px'`（仍是旧的 `anchor.x + W + margin`）、`expected '530px' to be '400px'`（仍是旧的 `anchor.y + VERT`）。

- [ ] **Step 3: 实现新 `PinContentPopup.tsx`（整文件替换）**

```tsx
/**
 * PinContentPopup —— 标柱内容弹窗（内容设置对标，2026-09-04；世界锚定重做，2026-09-14）
 *
 * 点击标柱后按 contentType 打开：
 *   text → 弹窗内描述文字（contentText，pre-wrap 多行）
 *   image/video → 弹窗内媒体（video 自带控件播放）
 *   url+modal → 弹窗内 iframe；url+new-window → window.open 新窗口（弹窗关闭）
 *   none / 无内容（无 contentUrl 且无 contentText）→ 不弹（调用方按原生弹卡行为处理）
 *
 * ★ anchor: 给定时为「世界锚定小卡片」——无全屏遮罩，**锚点即卡片中心**：
 *   left = anchor.x − w/2；纵向由 CSS translateY(-50%) 等价承担「top = anchor.y − h/2」
 *   ⇒ 定位不引用卡片实测高度 ⇒ 图片加载/内容变高都不会重定位（跳位根因结构性消失）。
 *   锚点由调用方每帧投影 `position + popupOffset` 得到；ESC / 点击卡片外关闭。
 * ★ 2026-09-14 重做（spec 2026-09-14-pin-content-card-anchor-design）：
 *   删除 lockRef 自动选边（旧 :107-123）、cardH 测高 effect 与 hKnownRef（旧 :80-85）、
 *   W=280/VERT=130/margin=14 硬编码（旧 :103-105）；宽度取 popupWidth ?? 280；
 *   卡体改调共享 ContentCardBody。
 * 无 anchor 时保持居中遮罩弹窗（autoPopup 等现状，布局与行为一字不改）。
 *
 * ★★ 卡壳重复实现提示（2026-09-14 明确接受重复，不抽共享组件）：下面的「锚定卡壳」
 *   （标题栏 + ✕ 关闭按钮 + background/border/borderRadius/padding/boxShadow 配色）
 *   与 `ContentCardPreview.tsx` 内联的那份是**两份独立实现**（见 Global Constraints 同名条目）
 *   —— 改卡壳样式（配色/圆角/间距/按钮）**必须两处同改**，否则只读页与编辑器观感分叉。
 */
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ContentCardBody } from './ContentCardBody';
import { contentCardLayout, contentCardWidth, contentCardTransform, hasContentOf } from './contentCard';

/** ★ autoPopup 自动弹窗候选（评审 #5）：仅 autoPopup=true 且 contentType≠none 且内容非空的标柱
 *    （内容 = contentUrl（url/image/video）或 contentText（text），2026-09-08 补文字类型） */
export function pickAutoPopupAnn(list: any[]): any | null {
  return list.find((a) => a?.autoPopup === true && hasContentOf(a)) ?? null;
}

export const PinContentPopup: React.FC<{
  ann: any; isZh?: boolean; onClose: () => void; anchor?: { x: number; y: number; dist?: number } | null;
}> = ({ ann, isZh, onClose, anchor }) => {
  const ct = ann?.contentType ?? 'none';
  const url = String(ann?.contentUrl ?? '').trim();
  const openMode = ann?.openMode ?? 'modal';
  const title = ann?.title ?? (isZh ? '标柱内容' : 'Pin content');

  // ★ 2026-09-09 修复（Rules-of-Hooks，探针实测「内容类型切换崩溃」）：本组 hooks 必须全部置于
  //   下方 early-return（none / new-window）之前 —— 否则同实例在「可渲染 ↔ none/new-window」间
  //   切换时 hook 数量变化 → React 抛「Rendered fewer/more hooks」→ 子树被 ErrorBoundary 清掉。
  //   ★ 2026-09-14：测高/方向锁 hooks 已删除（定位不再需要实测高度），仅保留 cardRef（外点关闭判定）。
  const cardRef = useRef<HTMLDivElement | null>(null);

  // ESC 关闭
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // ★ url+new-window：不渲染弹窗 —— 直接 window.open 新窗口并 onClose（弹窗关闭语义）。
  //   2026-09-08 修复：此前只 return null，从未真正打开链接（3D 展厅单击无响应）。
  //   onClose 触发后组件卸载 → 再次点击可重新打开；onClose 每次渲染是新引用，不入 deps 防重复打开。
  useEffect(() => {
    if (ct === 'url' && openMode === 'new-window' && url) {
      window.open(url, '_blank', 'noopener');
      onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ct, openMode, url]);

  // ★ 锚定模式：点击卡片外关闭（无遮罩 → document 级判断；卡片内 mousedown 冒泡不关）
  //   ★ 2026-09-08：引擎(viewer26 m01-input)在 canvas 上 stopPropagation 拦截冒泡 →
  //     必须用**捕获阶段**(true)才能在外点命中(捕获先于目标监听)；回调仍只关卡片外。
  useEffect(() => {
    if (!anchor) return undefined;
    const onDown = (e: MouseEvent) => {
      if (!cardRef.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [anchor, onClose]);

  if (ct === 'none' || !hasContentOf(ann)) return null;
  if (ct === 'url' && openMode === 'new-window') return null;

  if (anchor) {
    // ★ 2026-09-14：锚点 = 卡片中心。left 只依赖 anchor 与宽度；纵向居中交给 translateY(-50%)
    //   —— 二者都不含卡片实测高度 ⇒ 内容变化不重定位（跳位根因结构性消失）。
    const layout = contentCardLayout(anchor, contentCardWidth(ann));
    return createPortal(
      <div
        ref={cardRef}
        data-testid="pin-content-popup"
        style={{
          position: 'fixed', zIndex: 2000, width: layout.width, pointerEvents: 'auto',
          background: '#0d1420', border: '1px solid rgba(120,180,255,0.75)', borderRadius: 10,
          padding: 10, boxShadow: '0 8px 32px rgba(0,0,0,0.45)',
          left: Math.round(layout.left), top: Math.round(layout.top),
          transform: contentCardTransform(layout), transformOrigin: '50% 50%',
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 6 }}>
          <span style={{ color: '#d6ecff', fontSize: 12, fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
          <button
            aria-label="close" title={isZh ? '关闭' : 'Close'}
            style={{ flexShrink: 0, border: '1px solid rgba(255,107,107,0.5)', background: 'rgba(255,107,107,0.12)', color: '#ff6b6b', cursor: 'pointer', fontSize: 11, width: 20, height: 20, borderRadius: 4, lineHeight: '16px' }}
            onClick={onClose}
          >✕</button>
        </div>
        <ContentCardBody ann={ann} compact isZh={isZh} />
      </div>,
      document.body,
    );
  }

  // 居中弹窗（无 anchor；含 text 的多行文段）—— 布局与行为保持不变
  const width = ct === 'text' ? 'min(560px, 92vw)' : ct === 'url' ? 'min(860px, 92vw)' : 'auto';
  return createPortal(
    <div
      role="dialog" aria-modal="true"
      style={{
        position: 'fixed', inset: 0, zIndex: 2000,
        background: 'rgba(4,8,15,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        style={{
          position: 'relative', maxWidth: 'min(860px, 92vw)', width,
          background: '#0d1420', border: '1px solid rgba(120,160,255,0.35)', borderRadius: 10,
          padding: 14, boxShadow: '0 12px 48px rgba(0,0,0,0.5)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
          <span style={{ color: '#d6ecff', fontSize: 14, fontWeight: 600 }}>{title}</span>
          <button
            aria-label="close" title={isZh ? '关闭' : 'Close'}
            style={{ border: '1px solid rgba(255,107,107,0.5)', background: 'rgba(255,107,107,0.12)', color: '#ff6b6b', cursor: 'pointer', fontSize: 14, width: 24, height: 24, borderRadius: 4, lineHeight: '20px' }}
            onClick={onClose}
          >✕</button>
        </div>
        <ContentCardBody ann={ann} compact={false} isZh={isZh} />
      </div>
    </div>,
    document.body,
  );
};

export default PinContentPopup;
```

> 注：`pickAutoPopupAnn` 用 `hasContentOf` 重写了内部判定（语义与旧实现完全一致：`contentType≠none` 且 `contentUrl` 或 `contentText` 非空），因此 `:33-58` 的既有用例无需改动。

- [ ] **Step 4: 运行确认通过**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/PinContentPopup.test.tsx
```
Expected: PASS（含 `★ 跳位根因回归` 与 `★ Rules-of-Hooks` 两条关键用例）。

- [ ] **Step 5: 提交**

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/PinContentPopup.tsx node_modules/web-frontend/src/components/3d/annotations/PinContentPopup.test.tsx && git commit -m "fix(标注): 内容卡改锚点居中定位——删自动选边/测高依赖，跳位根因结构性消除" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: 只读页锚点改为 `position + popupOffset`（`AnnotationViewerOverlay`）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/AnnotationViewerOverlay.tsx`（`:14-27` 导入区加一行；`:174-197` 锚点 rAF effect 重写；`:301-308` 传参不改）
- Create: `node_modules/web-frontend/src/components/3d/annotations/AnnotationViewerOverlay.contentCard.test.tsx`（本任务的接线单测 —— 只读页是 spec 的首要目标页，接线不能只靠人工浏览器复核）
  - ★ 清单订正：`contentCard.test.ts` 属 **Task 1**，本任务**不修改**它、也不以「重跑它通过」作为本任务的通过判据（此前把它列为 Modify 与步骤自相矛盾）。

**Interfaces:**
- Consumes: `contentCard.ts` 的 `projectContentAnchor` / `contentCardAnchorLocal`（Task 1）；`AnnotationViewerHandle.projectLocalPoint / getModel / getCamera`（既有）。
- Produces: `annAnchor` 状态类型 `{ x: number; y: number; dist: number } | null` → 传给 `PinContentPopup` 的 `anchor`（Task 3 的 props 已接受 `dist?`）。

- [ ] **Step 1: 写失败接线单测 `AnnotationViewerOverlay.contentCard.test.tsx`**

```tsx
// @vitest-environment jsdom
/**
 * AnnotationViewerOverlay 内容卡锚点**接线**单测（2026-09-14）
 *
 * 断言的是「接线」而不是「数学」：只读页锚点 rAF 必须把 **position + popupOffset**
 * （= `contentCardAnchorLocal(ann)`）交给句柄的 `projectLocalPoint` —— 旧实现投影的是裸 `position`，
 * 因此本用例在实现前**必然失败**（Step 2 的失败即由此产生）。
 *
 * ★ 重依赖隔离（本用例只验证本组件的接线，不验证它渲染的整棵子树）：
 *   - mock `./IframeAnnotationViewerHandle`（iframe 句柄桥）→ 换成会记录调用的假句柄；
 *   - mock `./api/annotationAdapter`（标注后端）→ 直接给一条含 contentUrl 的 pin；
 *   - mock `./threeLabelOverlay`（WebGL 标签层）→ jsdom 无 WebGL，与本用例无关。
 * ★ 受控 rAF：手动 flush（jsdom 的 rAF 由事件循环驱动，时序不可控）。
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { AnnotationViewerOverlay } from './AnnotationViewerOverlay';
import { contentCardAnchorLocal, contentCardWidth } from './contentCard';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const H = vi.hoisted(() => {
  const ANN = {
    id: 'ann-c1', type: 'pin', title: 'T', position: [1, 2, 3], popupOffset: [0.5, 0.3, 0],
    contentType: 'image', contentUrl: 'https://x/a.png', visible: true,
  };
  return { ANN, projectLocalPoint: vi.fn((_l: [number, number, number]) => ({ x: 500, y: 400, z: 0.5 })) };
});

vi.mock('./IframeAnnotationViewerHandle', () => ({
  createIframeAnnotationViewerHandle: () => ({
    getModel: () => null,
    getCamera: () => null,
    getSize: () => ({ width: 800, height: 600 }),
    projectLocalPoint: H.projectLocalPoint,
  }),
}));
vi.mock('./api/annotationAdapter', () => ({
  getAnnotationApiAdapter: () => ({
    fetchPublished: async () => null,
    listAnnotations: async () => [H.ANN],
  }),
}));
vi.mock('./threeLabelOverlay', () => ({ ThreeLabelOverlay: () => null }));

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  H.projectLocalPoint.mockClear();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => { vi.unstubAllGlobals(); });

const flush = (n = 3) => {
  for (let i = 0; i < n; i++) {
    const q = frames;
    frames = [];
    for (const cb of q) cb(performance.now());
  }
};

describe('AnnotationViewerOverlay 内容卡锚点接线', () => {
  it('★ 锚点 rAF 实收 position + popupOffset（不是裸 position）；投影结果成为弹窗 anchor', async () => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    await act(async () => {
      root.render(
        <AnnotationViewerOverlay
          modelId="m-1"
          isStreaming
          getIframeEl={() => iframe}
          getBaseRef={() => null}
          getContainerEl={() => host}
        />,
      );
    });
    // 标注就绪（适配器 promise 已 resolve）→ 右键 hotspot 的等价物：ann:click 消息打开内容卡
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'ann:click', id: 'ann-c1' } }));
    });
    await act(async () => { flush(3); });

    // ★ 接线断言：实收的局部坐标 = position + popupOffset = contentCardAnchorLocal(ann)
    const local = contentCardAnchorLocal(H.ANN)!;
    expect(local[0]).toBeCloseTo(1.5, 8);
    expect(local[1]).toBeCloseTo(2.3, 8);
    expect(local[2]).toBeCloseTo(3, 8);
    expect(H.projectLocalPoint).toHaveBeenCalled();
    const calls = H.projectLocalPoint.mock.calls;
    const got = calls[calls.length - 1][0];
    expect(got[0]).toBeCloseTo(local[0], 8);
    expect(got[1]).toBeCloseTo(local[1], 8);
    expect(got[2]).toBeCloseTo(local[2], 8);
    expect(got[1]).not.toBeCloseTo(H.ANN.position[1], 8);   // ★ 回归锁：绝不是裸 position（旧实现）

    // 投影结果（+ iframe 视口偏移，jsdom 下 getBoundingClientRect 恒为 0）→ 弹窗 anchor：锚点即卡片中心
    const card = document.querySelector('[data-testid="pin-content-popup"]') as HTMLElement;
    expect(card).toBeTruthy();
    const w = contentCardWidth(H.ANN);
    expect(parseFloat(card.style.left)).toBe(500 - w / 2);
    expect(parseFloat(card.style.top)).toBe(400);
    expect(card.style.transform).toContain('translateY(-50%)');
    act(() => root.unmount());
    host.remove();
    iframe.remove();
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/AnnotationViewerOverlay.contentCard.test.tsx
```
Expected: FAIL —— 接线仍是旧实现：`projectLocalPoint` 实收**裸 position** `[1, 2, 3]`，而断言要求实收 `position + popupOffset`（`[1.5, 2.3, 3]`）⇒ `got[1]`（2）与 `2.3` 差 0.3、且 `not.toBeCloseTo(position[1])` 直接失败。

- [ ] **Step 3: 实现（(3a) 加导入；(3b) 重写锚点 rAF effect）**

(3a) 在 `AnnotationViewerOverlay.tsx:23` 之后插入：

```ts
import { projectContentAnchor } from './contentCard';
```

(3b) 重写锚点 rAF effect（替换 `:174-197` 整块）

```tsx
  // ★ 2026-09-14 内容卡锚定重做（spec §4.1）：锚点 = `position + popupOffset`（模型局部）的投影。
  //   —— popupOffset 缺省时由 contentCard.popupOffsetOf 按标柱自身世界尺寸派生（浮在标牌上方一点），
  //      不再使用对 splat 尺度失配 25 倍的 [0.5, 0.3, 0] 常量。
  //   —— dist（锚点世界距离）随锚点一起回传，供 PinContentPopup 的整卡距离因子 clamp(3.5/dist,0.55,1.0)。
  //   —— iframe 视口偏移（2026-09-09 修复「整卡偏位 48px」）保留：projectLocalPoint 返回画布局部坐标，
  //      弹窗以 position:fixed 定位 → 必须加 iframe rect 偏移。
  //   —— 不可投影时**不置 null**（保持上一次 anchor）：旧逻辑中途置 null 会让弹窗闪跳回居中遮罩。
  const [annAnchor, setAnnAnchor] = useState<{ x: number; y: number; dist: number } | null>(null);
  useEffect(() => {
    if (!contentAnn) { setAnnAnchor(null); return; }
    let raf = 0;
    let last = '';
    const tick = () => {
      raf = window.requestAnimationFrame(tick);
      const ifr = getIframeEl ? getIframeEl() : null;
      const r = ifr && typeof ifr.getBoundingClientRect === 'function' ? ifr.getBoundingClientRect() : null;
      const a = projectContentAnchor(handleRef.current, contentAnn, r ? { left: r.left, top: r.top } : null);
      const key = a ? `${a.x.toFixed(1)}|${a.y.toFixed(1)}|${a.dist.toFixed(3)}` : '';
      if (a && key !== last) { last = key; setAnnAnchor(a); }
      else if (!a) { last = '-'; }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [contentAnn, getIframeEl]);
```

（原 `:174-197` 中的 `const pos: [number, number, number] | null = ...` 与 `h.projectLocalPoint(pos)` 整段删除 —— 投影目标改由 `projectContentAnchor` 内的 `contentCardAnchorLocal` 承担。）

- [ ] **Step 4: 运行确认通过 + 类型检查 + 只读页回归**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/AnnotationViewerOverlay.contentCard.test.tsx
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npx tsc -p tsconfig.app.json --noEmit 2>&1 | grep -E "AnnotationViewerOverlay|PinContentPopup|contentCard" | head
node "D:/BaiduNetdiskDownload/Web3D/node_modules/vite/bin/vite.js" "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend"
```
Expected: 第一条 **PASS（1 条用例：接线实收 `position + popupOffset`）**；第二条**无本计划相关文件**的错误输出；第三条**重启 vite**（`node_modules` 下源码不热更），随后浏览器硬刷新 **`http://localhost:5173/showcase`**，右键含图片内容的热点 → 卡片出现且**贴住标牌上方**（不再出现「屏幕右上角浮层」观感）。

> ★ **复核 URL 订正（Task 4 评审发现，2026-09-14）**：此处原写 `http://localhost:5173/view/35c1c3c2-…`，**是错的、且会误导复核者得出假阴性**。`/view/:modelId` 路由到 `PublishedViewerPage` → `PublishedModelViewer`，而**该页面从不挂载 `AnnotationViewerOverlay`**（它渲染的是 `Viewer26Iframe` + `AnnotationLayer`）；spec 自身也写明「只读页 = Gallery / Showcase / SuperSplat，发布页 `PublishedModelViewer` 不弹内容卡」。被测组件的全部挂载点只有三处：`GalleryPage.tsx:1530`、`SuperSplatGalleryPage.tsx:628`、`ShowcasePage.tsx:1126`。照原 URL 复核会看到「没有内容卡」，从而**把一份正确的实现误判为未修**。
>
> ★ **另需选流式模型**：`GalleryPage.tsx:1531` 传 `isStreaming={detailIsStreaming}`；非流式模型走 `Base3DViewer` 包装句柄（**无 `projectLocalPoint`**）⇒ `anchor` 恒为 `null`、卡片按设计仍是居中遮罩 —— 这是既有行为，**不是回归**，但会让复核者误判。

- [ ] **Step 5: 提交**

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/AnnotationViewerOverlay.tsx node_modules/web-frontend/src/components/3d/annotations/AnnotationViewerOverlay.contentCard.test.tsx && git commit -m "fix(标注): 只读页内容卡锚点改 position+popupOffset 世界锚定" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: `AnnotationCardChrome` px 语义 + `ContentCardPreview` 编辑器预览卡

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/renderers/AnnotationCardChrome.tsx`（`:26-46` props：`scaleMode` 联合类型加 `'px'`、新增 `lockElRef`；`:82-89` 解构；`:123-139` 起点读取缩放与置锁；`:141-146` 位移换算；`:172` 解锁；`:202-205` 反缩放；`:219`/`:235` 反缩放条件）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/cardMenuRegistry.tsx`（**仅新增一个常量**：在 `CardMenuActions`（`:30-36`）之后导出 `NOOP_CARD_MENU_ACTIONS` —— 见 (3j)；供本任务的 `ContentCardPreview` 与 Task 6 的 `AnnotationLayer` 共用，杜绝两份手抄空方法）
- Create: `node_modules/web-frontend/src/components/3d/annotations/ContentCardPreview.tsx`
- Test: `node_modules/web-frontend/src/components/3d/annotations/ContentCardPreview.test.tsx`

**Interfaces:**
- Consumes: `AnnotationCardChrome`（`scaleMode: 'screen'|'world'|'px'`、`lockElRef?: { current: HTMLElement | null }`、既有 `onResizeStart/onResize/onResizeEnd/getSize/actions/isZh`）；`ContentCardBody`（Task 2）；`contentCard.ts` 的 `contentCardWidth`（Task 1）。
- Produces:
  - `AnnotationCardChromeProps.lockElRef?: { current: HTMLElement | null }`（缺省沿用 `handlesRef.parentElement`，既有两个调用点零改动）
  - `ContentCardPreview: React.FC<ContentCardPreviewProps>`，props 为
    `{ ann, isZh, rootRef: React.MutableRefObject<HTMLDivElement | null>, onEdit?, onDragStart?, onDragDelta?, onDragEnd?, onResizeStart?, onResize?: (id, width) => void, onResizeEnd? }`，
    根元素 `data-testid="content-card-preview"` + `className="ann-content-card"`（宽度由 React 写，left/top/transform/opacity 由 rAF 写）；常量 `PREVIEW_MIN_W = 60`、`PREVIEW_MAX_W = 1200`。

- [ ] **Step 1: 写失败单测 `ContentCardPreview.test.tsx`**

```tsx
// @vitest-environment jsdom
/**
 * ContentCardPreview 单测（2026-09-14）：拖拽回调（屏幕 delta）/ data-resizing 锁属性 / 缩放写宽度。
 * ★ jsdom 无 PointerEvent（旧版本）→ 用 PointerEvent ?? MouseEvent 合成，事件类型串决定 React 走哪个 handler。
 * ★ rAF 不依赖 jsdom 计时器：本文件内不 stub rAF（拖拽的最终提交在 pointerup 同步补齐，确定性最强）。
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { ContentCardPreview } from './ContentCardPreview';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const PE: any = (globalThis as any).PointerEvent ?? MouseEvent;
const pointer = (type: string, opts: Record<string, any>) => new PE(type, { bubbles: true, cancelable: true, ...opts });
const mouse = (type: string, opts: Record<string, any>) => new MouseEvent(type, { bubbles: true, cancelable: true, ...opts });

const dispose: (() => void)[] = [];
const mount = (el: React.ReactElement): HTMLElement => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(el));
  dispose.push(() => { act(() => root.unmount()); host.remove(); });
  return host;
};
afterEach(() => { for (const fn of dispose.splice(0, dispose.length)) fn(); });

const IMG_ANN = { id: 'ann-c1', title: '内容卡', contentType: 'image', contentUrl: 'https://x/a.png', popupWidth: 320 };

describe('ContentCardPreview', () => {
  it('渲染标题 + 卡体（image） + 8 角缩放手柄；宽度取 popupWidth', () => {
    const rootRef: any = React.createRef<HTMLDivElement>();
    const host = mount(
      <ContentCardPreview ann={IMG_ANN} isZh rootRef={rootRef} />,
    );
    const card = host.querySelector('[data-testid="content-card-preview"]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.style.width).toBe('320px');
    expect(card.textContent).toContain('内容卡');
    expect(host.querySelector('img')!.getAttribute('src')).toBe('https://x/a.png');
    expect(host.querySelectorAll('[data-card-dir]').length).toBe(8);
  });

  it('★ 拖拽：标题栏按下 → 置 data-resizing 锁 → 位移回传（屏幕 delta）→ 抬起解锁并提交终态', () => {
    const onDragStart = vi.fn();
    const onDragDelta = vi.fn();
    const onDragEnd = vi.fn();
    const rootRef: any = React.createRef<HTMLDivElement>();
    const host = mount(
      <ContentCardPreview ann={IMG_ANN} isZh rootRef={rootRef} onDragStart={onDragStart} onDragDelta={onDragDelta} onDragEnd={onDragEnd} />,
    );
    const card = host.querySelector('[data-testid="content-card-preview"]') as HTMLElement;
    const inner = host.querySelector('[data-testid="content-card-preview-inner"]') as HTMLElement;
    act(() => { inner.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 100, pointerId: 1 })); });
    expect(onDragStart).toHaveBeenCalledWith('ann-c1');
    // ★ 锁：Layer 的 rAF 每帧覆写 transform，不加锁会被下一帧抹掉
    expect(card.getAttribute('data-resizing')).toBe('1');
    act(() => { inner.dispatchEvent(pointer('pointermove', { clientX: 160, clientY: 130, pointerId: 1 })); });
    act(() => { inner.dispatchEvent(pointer('pointerup', { clientX: 160, clientY: 130, pointerId: 1 })); });
    expect(onDragDelta).toHaveBeenCalledWith('ann-c1', 60, 30);
    expect(onDragEnd).toHaveBeenCalledWith('ann-c1');
    expect(card.hasAttribute('data-resizing')).toBe(false);
    expect(inner.style.transform).toBe('');
  });

  it('★ 卡体上的媒体元素不触发拖拽（img/video/iframe/手柄）', () => {
    const onDragStart = vi.fn();
    const rootRef: any = React.createRef<HTMLDivElement>();
    const host = mount(<ContentCardPreview ann={IMG_ANN} isZh rootRef={rootRef} onDragStart={onDragStart} />);
    act(() => {
      host.querySelector('img')!.dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10, pointerId: 1 }));
    });
    expect(onDragStart).not.toHaveBeenCalled();
  });

  it('★ 角点缩放（scaleMode=px）：拖 e 手柄 +60px → onResize 写新的 px 宽度（60~1200 钳制）', () => {
    const onResize = vi.fn();
    const onResizeStart = vi.fn();
    const onResizeEnd = vi.fn();
    const rootRef: any = React.createRef<HTMLDivElement>();
    const host = mount(
      <ContentCardPreview ann={IMG_ANN} isZh rootRef={rootRef} onResize={onResize} onResizeStart={onResizeStart} onResizeEnd={onResizeEnd} />,
    );
    const card = host.querySelector('[data-testid="content-card-preview"]') as HTMLElement;
    const handleE = host.querySelector('[data-card-dir="e"]') as HTMLElement;
    act(() => { handleE.dispatchEvent(mouse('pointerdown', { clientX: 200, clientY: 200, pointerId: 1 })); });
    expect(onResizeStart).toHaveBeenCalledWith('ann-c1');
    expect(card.getAttribute('data-resizing')).toBe('1');   // ★ 锁置在根元素（lockElRef）
    act(() => { window.dispatchEvent(mouse('pointermove', { clientX: 260, clientY: 200, pointerId: 1 })); });
    act(() => { window.dispatchEvent(mouse('pointerup', { clientX: 260, clientY: 200, pointerId: 1 })); });
    expect(onResize).toHaveBeenCalled();
    const last = onResize.mock.calls[onResize.mock.calls.length - 1];
    expect(last[0]).toBe('ann-c1');
    expect(last[1]).toBe(380);                              // 320 + 60（f=1，无 --content-card-scale）
    expect(onResizeEnd).toHaveBeenCalledWith('ann-c1');
    expect(card.hasAttribute('data-resizing')).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/ContentCardPreview.test.tsx
```
Expected: FAIL —— `Failed to resolve import "./ContentCardPreview"`；若先改 `AnnotationCardChrome` 则第二条失败为 `lockElRef` 未定义（TS 报错 / 锁置到了内层元素 → `card.getAttribute('data-resizing')` 为 null）。

- [ ] **Step 3: 修改 `AnnotationCardChrome.tsx`（(3a)-(3i) 精确改动）+ `cardMenuRegistry.tsx`（(3j)）**

(3a) `:34`：

```ts
  scaleMode?: 'screen' | 'world';
```
改为
```ts
  /** ★ 2026-09-14：'px' = 内容卡预览（尺寸语义=px，读 --content-card-scale 做位移换算与手柄反缩放） */
  scaleMode?: 'screen' | 'world' | 'px';
```

(3b) 在 `scaleContainerRef?: { current: HTMLElement | null };`（`:35`）后插入：

```ts
  /** ★ 2026-09-14：`data-resizing` 锁的目标元素（rAF 覆写的那个元素）。
   *  缺省 = 手柄容器父元素（既有两个调用点行为不变）；内容卡预览的定位元素是 chrome 的祖先 → 必须显式指定。 */
  lockElRef?: { current: HTMLElement | null };
```

(3c) 解构（`:82-89`）加 `lockElRef`：

```ts
export const AnnotationCardChrome: React.FC<AnnotationCardChromeProps> = ({
  ann, active, editable, getSize,
  onResizeStart, onResize, onResizeEnd,
  scaleMode = 'screen', scaleContainerRef, lockElRef,
  minW = 16, minH = 16,
  showHandles = true, showMenu = true,
  isZh, actions, menuExtras,
}) => {
```

(3d) 在 `const dragRef = useRef<...>(null);`（`:92`）后插入读取缩放的唯一入口：

```ts
  /** scaleMode → 卡片自身缩放因子（world 读 --ann-scale；px 读内容卡 --content-card-scale；screen 恒 1） */
  const readCardScale = () => {
    if (scaleMode !== 'world' && scaleMode !== 'px') return 1;
    const el = scaleContainerRef?.current ?? null;
    const varName = scaleMode === 'world' ? '--ann-scale' : '--content-card-scale';
    const v = el ? parseFloat(el.style.getPropertyValue(varName)) : NaN;
    return Number.isFinite(v) && v > 0.001 ? v : 1;
  };
```

(3e) `:129-138` 的容器读取与置锁：

```ts
    const containerEl = handlesRef.current?.parentElement || null;
```
保持不变；`:138`：

```ts
    if (containerEl) containerEl.setAttribute('data-resizing', '1');
```
改为
```ts
    // ★ 锁元素可由调用方指定（lockElRef）：内容卡预览的定位元素是 chrome 的祖先而非父元素
    const lockEl = lockElRef?.current ?? containerEl;
    if (lockEl) lockEl.setAttribute('data-resizing', '1');
```

(3f) `:141-146` 的位移换算：

```ts
      // 实时屏→设计坐标换算（scaleMode='world' 需除以 --ann-scale）
      const scale = scaleMode === 'world'
        ? (scaleContainerRef?.current ? (parseFloat(scaleContainerRef.current.style.getPropertyValue('--ann-scale')) || 1) : 1)
        : 1;
```
改为
```ts
      // 实时屏→设计坐标换算（world 除 --ann-scale；px 除 --content-card-scale，使 1:1 跟手）
      const scale = readCardScale();
```

(3g) `:172` 解锁：

```ts
      if (containerEl) containerEl.removeAttribute('data-resizing');
```
改为
```ts
      if (lockEl) lockEl.removeAttribute('data-resizing');
```

(3h) `:202-205` 反缩放：

```ts
  // ★ world 模式下读取 --ann-scale，对 8 角做反向缩放（保持手柄屏幕恒定尺寸可点击）
  const worldScale = scaleMode === 'world'
    ? (scaleContainerRef?.current ? (parseFloat(scaleContainerRef.current.style.getPropertyValue('--ann-scale')) || 1) : 1)
    : 1;
  const invScale = worldScale > 0.001 ? Math.min(4, 1 / worldScale) : 1;
```
改为
```ts
  // ★ world / px 模式下读取卡片缩放因子，对 8 角做反向缩放（保持手柄屏幕恒定尺寸可点击）
  const worldScale = readCardScale();
  const invScale = worldScale > 0.001 ? Math.min(4, 1 / worldScale) : 1;
  /** ★ 2026-09-14：反缩放对手柄容器与菜单按钮同时生效（px 档的卡片也被 scale 缩放） */
  const inverseHandles = (scaleMode === 'world' || scaleMode === 'px') && invScale !== 1;
```

(3i) `:219` 与 `:235` 的条件替换：

```ts
            ...(scaleMode === 'world' && invScale !== 1 ? { transform: `scale(${invScale})`, transformOrigin: 'center center' } : {}),
```
→
```ts
            ...(inverseHandles ? { transform: `scale(${invScale})`, transformOrigin: 'center center' } : {}),
```
```ts
            transform: `translateY(-50%)${scaleMode === 'world' && invScale !== 1 ? ` scale(${invScale})` : ''}`,
```
→
```ts
            transform: `translateY(-50%)${inverseHandles ? ` scale(${invScale})` : ''}`,
```

(3j) `cardMenuRegistry.tsx`：在 `CardMenuActions` 接口（`:30-36`）之后、`CardMenuContext` 之前插入共享常量（**只新增，不改既有导出**）：

```ts
/** ★ 2026-09-14：卡片菜单的空操作集 —— 内容卡预览（ContentCardPreview）等只读宿主复用，
 *   避免各处手抄同一组空方法；AnnotationLayer 的 NOOP_EDITOR_STATE 也 spread 本常量（Task 6 (3k)）。 */
export const NOOP_CARD_MENU_ACTIONS: CardMenuActions = {
  duplicateSelected: () => {}, focusAnnotation: () => {}, requestRightTab: () => {},
  updateAnnotation: () => {}, deleteAnnotation: () => {},
};
```

- [ ] **Step 4: 实现 `ContentCardPreview.tsx`（完整文件）**

```tsx
/**
 * ContentCardPreview —— 编辑器「选中含内容标注」时的内容卡预览（2026-09-14 内容卡锚定重做）
 *
 * ★ 位置归属（单写入者铁律）：
 *   - left / top / transform / opacity：由 AnnotationLayer 的 rAF 按 projCache
 *     （popupX/popupY/popupDist）每帧写入 —— 本组件**不写定位**，零新增投影代码；
 *   - width：由 React 写（缩放时实时生效，不受 rAF 的 data-resizing 锁影响）。
 * ★ 拖拽：卡体按下 → 在根元素置 data-resizing（rAF 整帧跳过，否则下一帧抹掉）→ 屏幕位移回传调用方
 *   （EditorCanvas 用相机基向量换算成模型局部 popupOffset）；视觉跟随写在内层 div 的 transform
 *   （除以距离因子，抵消根元素 scale，做到 1:1 跟手）。
 * ★ 缩放：复用 AnnotationCardChrome（8 手柄 + rAF 节流 + data-resizing 锁），scaleMode='px' → 写 popupWidth。
 * ★★ 卡壳重复实现提示（2026-09-14 明确接受重复，不抽共享组件）：下面的「卡壳」
 *   （标题栏 + ✎ 编辑按钮 + background/border/borderRadius/padding/boxShadow 配色）
 *   与 `PinContentPopup.tsx` 锚定卡内联的那份是**两份独立实现**（见 Global Constraints 同名条目）
 *   —— 改卡壳样式（配色/圆角/间距/按钮）**必须两处同改**，否则编辑器与只读页观感分叉。
 *
 * @version 1.0.0
 */
import React, { useRef } from 'react';
import { AnnotationCardChrome } from './renderers/AnnotationCardChrome';
import { ContentCardBody } from './ContentCardBody';
import { contentCardWidth } from './contentCard';
import { NOOP_CARD_MENU_ACTIONS } from './cardMenuRegistry';

/** 预览卡宽度钳制（px，设计尺寸） */
export const PREVIEW_MIN_W = 60;
export const PREVIEW_MAX_W = 1200;
/** 拖拽提交节流（ms，同 AnnotationPin.tsx:116-118；抬起时同步补齐终态） */
const DRAG_THROTTLE_MS = 16;
/** 卡体上不触发拖拽的元素（媒体 / 表单 / chrome 手柄与菜单） */
const NO_DRAG_SELECTOR = 'img,video,iframe,button,a,input,textarea,[data-card-dir],.ann-card-trigger,.ann-card-menu';

/** 内容卡预览不提供卡片菜单（避免与 AnnotationPopup 的编辑入口重复）—— 用共享空操作集，
 *  ★ 不再在本文件手抄一份（该集合由 cardMenuRegistry 导出，AnnotationLayer 的 NOOP_EDITOR_STATE 也复用它） */

export interface ContentCardPreviewProps {
  ann: any;
  isZh: boolean;
  /** 外层定位元素 ref（AnnotationLayer 的 rAF 唯一写入目标；data-resizing 也置在它上） */
  rootRef: React.MutableRefObject<HTMLDivElement | null>;
  /** 标题栏 ✎ → 打开标注编辑弹窗（替代 AnnotationPopup 的「编辑标注」入口） */
  onEdit?: (ann: any) => void;
  onDragStart?: (annId: string) => void;
  onDragDelta?: (annId: string, dx: number, dy: number) => void;
  onDragEnd?: (annId: string) => void;
  onResizeStart?: (annId: string) => void;
  /** 新的卡片宽度（px，设计尺寸，已钳制 [60,1200]） */
  onResize?: (annId: string, width: number) => void;
  onResizeEnd?: (annId: string) => void;
}

export const ContentCardPreview: React.FC<ContentCardPreviewProps> = ({
  ann, isZh, rootRef, onEdit, onDragStart, onDragDelta, onDragEnd, onResizeStart, onResize, onResizeEnd,
}) => {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ sx: number; sy: number; dx: number; dy: number; f: number; lastTs: number; pending: boolean } | null>(null);
  const title = ann?.title ?? (isZh ? '标柱内容' : 'Pin content');
  const id = String(ann?.id ?? '');

  /** 距离因子（由 rAF 写在根元素的 --content-card-scale；未就绪 → 1） */
  const readFactor = () => {
    const el = rootRef.current;
    const f = el ? parseFloat(el.style.getPropertyValue('--content-card-scale')) : NaN;
    return Number.isFinite(f) && f > 0.01 ? f : 1;
  };

  /** 视觉跟随 + （可选）终态提交 */
  const flush = (commit: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    if (innerRef.current) {
      // 除以 f：内层在已 scale 的根元素内，补偿后位移与指针 1:1
      innerRef.current.style.transform = `translate3d(${(d.dx / d.f).toFixed(1)}px, ${(d.dy / d.f).toFixed(1)}px, 0)`;
    }
    if (commit && d.pending) {
      d.pending = false;
      onDragDelta?.(id, d.dx, d.dy);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement | null;
    if (t?.closest?.(NO_DRAG_SELECTOR)) return; // 媒体/手柄/按钮按下不拖卡
    e.stopPropagation();
    e.preventDefault();
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* jsdom/旧浏览器无实现 */ }
    // ★ 锁：rAF 是 left/top/transform 的唯一写入者，不加锁会被下一帧抹掉（spec §5.5）
    rootRef.current?.setAttribute('data-resizing', '1');
    dragRef.current = { sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, f: readFactor(), lastTs: 0, pending: false };
    onDragStart?.(id);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    d.dx = e.clientX - d.sx;
    d.dy = e.clientY - d.sy;
    d.pending = true;
    const now = performance.now();
    if (now - d.lastTs < DRAG_THROTTLE_MS) return;
    d.lastTs = now;
    flush(true); // ★ 节流实时提交（16ms，同 AnnotationPin.tsx:116-118）：store 实时跟随 + 内层视觉跟随
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
    flush(true); // 终态提交（节流丢掉的最后一帧在此补齐）
    if (innerRef.current) innerRef.current.style.transform = '';
    rootRef.current?.removeAttribute('data-resizing');
    dragRef.current = null;
    onDragEnd?.(id);
  };

  return (
    <div
      ref={rootRef}
      className="ann-content-card"
      data-testid="content-card-preview"
      // ★ 只声明恒定值与 width：left/top/transform/opacity 由 rAF 独占（React 不覆写它们）
      style={{ position: 'absolute', left: 0, top: 0, width: contentCardWidth(ann), opacity: 0, pointerEvents: 'auto' }}
    >
      <div
        ref={innerRef}
        data-testid="content-card-preview-inner"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          background: '#0d1420', border: '1px solid rgba(120,180,255,0.75)', borderRadius: 10,
          padding: 10, boxShadow: '0 8px 32px rgba(0,0,0,0.45)', cursor: 'move', touchAction: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 6 }}>
          <span style={{ color: '#d6ecff', fontSize: 12, fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {onEdit && (
              <button
                type="button" aria-label="edit" title={isZh ? '编辑标注' : 'Edit'}
                style={{ border: '1px solid rgba(120,180,255,0.5)', background: 'rgba(120,180,255,0.12)', color: '#d6ecff', cursor: 'pointer', fontSize: 11, height: 20, borderRadius: 4, padding: '0 6px' }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); onEdit(ann); }}
              >✎</button>
            )}
            <span style={{ color: 'rgba(214,236,255,0.5)', fontSize: 10, whiteSpace: 'nowrap' }}>{isZh ? '拖动移动 / 角点缩放' : 'Drag / resize'}</span>
          </span>
        </div>
        <ContentCardBody ann={ann} compact isZh={isZh} />
        {/* ★ 共享交互层：8 角缩放（px 语义 → onResize 写 popupWidth）；锁置在根元素（lockElRef） */}
        <AnnotationCardChrome
          ann={ann}
          active
          editable
          isZh={isZh}
          actions={NOOP_CARD_MENU_ACTIONS}
          showMenu={false}
          scaleMode="px"
          scaleContainerRef={rootRef}
          lockElRef={rootRef}
          minW={PREVIEW_MIN_W}
          minH={40}
          getSize={() => {
            const w = contentCardWidth(ann);
            const h = innerRef.current?.offsetHeight ?? 0;
            return { w, h: h > 0 ? h : Math.round(w * 0.6) };
          }}
          onResizeStart={() => onResizeStart?.(id)}
          onResize={(w) => onResize?.(id, Math.round(Math.max(PREVIEW_MIN_W, Math.min(PREVIEW_MAX_W, w))))}
          onResizeEnd={() => onResizeEnd?.(id)}
        />
      </div>
    </div>
  );
};

export default ContentCardPreview;
```

- [ ] **Step 5: 运行确认通过**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/ContentCardPreview.test.tsx src/components/3d/annotations/ContentCardBody.test.tsx
```
Expected: PASS（若 `pointer` 合成事件在 jsdom 上因 `PointerEvent` 缺失报错，`PE` 回退 `MouseEvent` 已覆盖）。

- [ ] **Step 6: 提交**

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/ContentCardPreview.tsx node_modules/web-frontend/src/components/3d/annotations/ContentCardPreview.test.tsx node_modules/web-frontend/src/components/3d/annotations/renderers/AnnotationCardChrome.tsx node_modules/web-frontend/src/components/3d/annotations/cardMenuRegistry.tsx && git commit -m "feat(标注): 编辑器内容卡预览（拖拽/角点缩放 + px 语义 scaleMode + data-resizing 锁）" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 6: `AnnotationLayer` 接线（rAF 消费 projCache 定位预览卡 + 回调透传）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/AnnotationLayer.tsx`
  - `:30-45` 导入区（多加一行 `cardMenuRegistry` 的 `NOOP_CARD_MENU_ACTIONS`）
  - `:38` 删除 `POPUP_DEFAULT_OFFSET`；`:339` 改用 `popupOffsetOf(ann)`
  - `:47-87` props 接口（新增 6 个回调）
  - `:116-141` 解构（新增 6 个回调）
  - `:98-106` `NOOP_EDITOR_STATE` 的空操作集改 spread 共享常量 `NOOP_CARD_MENU_ACTIONS`（见 (3k)，与 Task 5 (3j) 配套）
  - `:150` 之后新增 `contentCardElRef`
  - `:782` 之后新增 `updateContentCard`（`updatePopup` 的 useCallback 末尾）
  - `:819-822` rAF 内追加调用；`:829` effect deps 追加
  - `:869-870` `handleLayerClick` 的 `closest(...)` 白名单
  - `:1024-1034` `AnnotationPopup` 加互斥条件 + 其后新增预览卡 JSX
- Test: `node_modules/web-frontend/src/components/3d/annotations/AnnotationLayer.contentCard.test.tsx`（新建，3 条用例：定位+锁 / 无内容不渲染 / 非编辑态不渲染）

**Interfaces:**
- Consumes: `contentCard.ts` 的 `contentCardLayout` / `contentCardWidth` / `writeContentCardTransform` / `hasContentOf` / `popupOffsetOf`（Task 1）；`ContentCardPreview`（Task 5）。
- Produces（`AnnotationLayerProps` 新增，供 Task 7 的 `EditorCanvas` 消费）:
  - `onPopupDragStart?: (annId: string) => void`
  - `onPopupDragDelta?: (annId: string, dx: number, dy: number) => void`
  - `onPopupDragEnd?: (annId: string) => void`
  - `onPopupResizeStart?: (annId: string) => void`
  - `onPopupResize?: (annId: string, width: number) => void`
  - `onPopupResizeEnd?: (annId: string) => void`

- [ ] **Step 1: 写失败集成单测 `AnnotationLayer.contentCard.test.tsx`**

```tsx
// @vitest-environment jsdom
/**
 * AnnotationLayer 内容卡预览接线单测（2026-09-14）
 *
 * 断言：选中含内容标注 → 预览卡出现 → rAF 把它定位到 projCache 的 popupX/popupY（= position+popupOffset 投影）
 * → 置 data-resizing 后 rAF **整帧跳过**（拖拽/缩放不被下一帧抹掉）。
 * ★ 受控 rAF：手动 flush（jsdom/vitest 的 rAF 由事件循环驱动，时序不可控）。
 * ★ 本文件只 import AnnotationLayer + contentCard ⇒ 渲染注册表（registry.ts）为空 → pin 走内置
 *   projectAnnotation 分支，projCache 会被填充（若日后有模块在此文件内注册 pin 渲染器，该用例需相应调整）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import * as THREE from 'three';
import { AnnotationLayer } from './AnnotationLayer';
import { contentCardAnchorLocal, contentCardWidth } from './contentCard';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => { vi.unstubAllGlobals(); });

const flush = (n = 3) => {
  for (let i = 0; i < n; i++) {
    const q = frames;
    frames = [];
    for (const cb of q) cb(performance.now());
  }
};

const SIZE = { width: 800, height: 600 };
const CAM = new THREE.PerspectiveCamera(50, SIZE.width / SIZE.height, 0.1, 100);
CAM.position.set(0, 0, 5);
CAM.updateMatrixWorld(true);
const MODEL = new THREE.Object3D();
MODEL.updateMatrixWorld(true);

const ANN: any = {
  id: 'ann-c1', type: 'pin', title: '内容', position: [0, 0, 0],
  contentType: 'image', contentUrl: 'https://x/a.png', popupWidth: 300,
  worldSize: { w: 0.04, h: 0.02 }, visible: true,
};

const handle: any = {
  getModel: () => MODEL,
  getCamera: () => CAM,
  getSize: () => SIZE,
  getModelScale: () => 1,
  pickPoint: () => null,
  onFrame: () => () => {},
  projectLocalPoint: (local: [number, number, number]) => {
    const v = new THREE.Vector3(local[0], local[1], local[2]);
    MODEL.localToWorld(v);
    v.project(CAM);
    return { x: (v.x * 0.5 + 0.5) * SIZE.width, y: (-v.y * 0.5 + 0.5) * SIZE.height, z: v.z };
  },
};

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

describe('AnnotationLayer 内容卡预览', () => {
  it('选中含内容标注 → 预览卡出现并被 rAF 定位到 position+popupOffset 的投影；data-resizing 期间不再覆写', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <AnnotationLayer
          annotations={[ANN]}
          onGetViewer={() => handle}
          editable
          enableOcclusion={false}
          enableBackfaceCull={false}
          maxDisplayDistance={0}
          pinSize={28}
          pinColor="#3b82f6"
          showNumbers
        />,
      );
    });
    flush(3); // 投影一轮（建立 projCache）
    // 未选中 → 无预览卡
    expect(host.querySelector('[data-testid="content-card-preview"]')).toBeNull();
    // 点选 pin → 预览卡出现
    act(() => { (host!.querySelector('.ann-pin') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const card = () => host!.querySelector('[data-testid="content-card-preview"]') as HTMLElement | null;
    expect(card()).toBeTruthy();
    flush(3);
    // 位置 = projCache 的 popupX/popupY（= position + popupOffset 的投影），锚点即卡片中心
    const p = handle.projectLocalPoint(contentCardAnchorLocal(ANN)!)!;
    const w = contentCardWidth(ANN);
    expect(parseFloat(card()!.style.left)).toBeCloseTo(p.x - w / 2, 1);
    expect(parseFloat(card()!.style.top)).toBeCloseTo(p.y, 1);
    expect(card()!.style.transform).toContain('translateY(-50%)');
    expect(card()!.style.visibility).toBe('visible');
    // ★ 锁：置 data-resizing 后 rAF 整帧跳过（位置/transform 不被下一帧抹掉）
    card()!.setAttribute('data-resizing', '1');
    card()!.style.left = '-999px';
    const tf = card()!.style.transform;
    flush(3);
    expect(card()!.style.left).toBe('-999px');
    expect(card()!.style.transform).toBe(tf);
    // 解锁 → 恢复写入
    card()!.removeAttribute('data-resizing');
    flush(1);
    expect(card()!.style.left).not.toBe('-999px');
  });

  it('无内容（contentType=none）→ 不渲染预览卡', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <AnnotationLayer
          annotations={[{ ...ANN, contentType: 'none' }]}
          onGetViewer={() => handle}
          editable
          enableOcclusion={false}
          enableBackfaceCull={false}
          maxDisplayDistance={0}
          pinSize={28}
          pinColor="#3b82f6"
          showNumbers
        />,
      );
    });
    flush(3);
    act(() => { (host!.querySelector('.ann-pin') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    flush(2);
    expect(host.querySelector('[data-testid="content-card-preview"]')).toBeNull();
  });

  it('非编辑态（editable=false）即使含内容、且点击后进入选中 → 也不渲染预览卡', () => {
    // ★ 用例名另一半条件的独立覆盖：内容卡预览只属于编辑器
    //   （显示条件 `contentCardAnn = editable && selected && hasContentOf(selected)`）
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <AnnotationLayer
          annotations={[ANN]}
          onGetViewer={() => handle}
          editable={false}
          enableOcclusion={false}
          enableBackfaceCull={false}
          maxDisplayDistance={0}
          pinSize={28}
          pinColor="#3b82f6"
          showNumbers
        />,
      );
    });
    flush(3);
    // 只读态下点 pin 仍会进入选中（handleSelect 不判 editable）
    act(() => { (host!.querySelector('.ann-pin') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    flush(3);
    // ★ 先证明「选中确实成立」（pin 带 active 类）——本用例因此**不是恒真**（否则删掉 editable 门槛也能过）
    expect(host.querySelector('.ann-pin-active')).toBeTruthy();
    expect(host.querySelector('[data-testid="content-card-preview"]')).toBeNull();
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/AnnotationLayer.contentCard.test.tsx
```
Expected: FAIL —— `expected null to be truthy`（预览卡尚未渲染：`AnnotationLayer` 还没接线）。

- [ ] **Step 3: 实现 `AnnotationLayer.tsx` 接线**

(3a) 导入（`:39-45` 一带，紧跟 `import AnnotationPopup from './AnnotationPopup';` 之后）：

```ts
import { ContentCardPreview } from './ContentCardPreview';
import { contentCardLayout, contentCardWidth, writeContentCardTransform, hasContentOf, popupOffsetOf } from './contentCard';
import { NOOP_CARD_MENU_ACTIONS } from './cardMenuRegistry';
```

(3b) 删除 `:32-38` 的 `POPUP_DEFAULT_OFFSET` 常量块（保留注释里的语义说明改为指向 `contentCard.popupOffsetOf`），并把 `:339`：

```ts
    const off = ann.popupOffset || POPUP_DEFAULT_OFFSET;
```
改为
```ts
    // ★ 2026-09-14：缺省偏移按标柱自身世界尺寸派生（contentCard.defaultPopupOffset），
    //   不再用对 splat 模型失配 25 倍的常量 [0.5, 0.3, 0]（spec §3.1）
    const off = popupOffsetOf(ann);
```

(3c) props 接口（`:86` `suppressLabelKinds?: boolean;` 之后）新增：

```ts
  /** ★ 2026-09-14 内容卡预览（编辑器选中含内容标注时显示）：拖拽写 popupOffset / 缩放写 popupWidth。
   *  回调由宿主（EditorCanvas）实现——本层只做「渲染 + 每帧定位 + 交互回调透传」。 */
  onPopupDragStart?: (annId: string) => void;
  onPopupDragDelta?: (annId: string, dx: number, dy: number) => void;
  onPopupDragEnd?: (annId: string) => void;
  onPopupResizeStart?: (annId: string) => void;
  onPopupResize?: (annId: string, width: number) => void;
  onPopupResizeEnd?: (annId: string) => void;
```

(3d) 解构（`:140` `suppressLabelKinds = false,` 之后）：

```ts
  onPopupDragStart,
  onPopupDragDelta,
  onPopupDragEnd,
  onPopupResizeStart,
  onPopupResize,
  onPopupResizeEnd,
```

(3e) ref（`:150` `const popupElRef = ...` 之后）：

```ts
  /** ★ 2026-09-14 内容卡预览根元素（rAF 的定位目标；null = 当前未渲染 → rAF 零动作） */
  const contentCardElRef = useRef<HTMLDivElement | null>(null);
```

(3f) 在 `updatePopup`（`:657-782`）之后新增定位函数（放在 rAF effect `:785` 之前）：

```ts
  /**
   * ★ 2026-09-14 内容卡预览每帧定位（spec §5.2）：直接消费 projectAnnotation 已算好的
   *   popupX / popupY / popupDist —— **零新增投影代码**。
   * - 元素不存在（非编辑态 / 未选中 / 无内容）→ 零动作；
   * - data-resizing（拖拽/缩放中）→ 整帧跳过，绝不覆写（否则下一帧抹掉用户操作）；
   * - width 由 React 拥有，此处不写 width。
   */
  const updateContentCard = useCallback((selectedIdStr: string | null) => {
    const el = contentCardElRef.current;
    if (!el) return;
    if (el.hasAttribute('data-resizing')) return;
    const proj = selectedIdStr ? projCacheRef.current.get(selectedIdStr) : null;
    const ann = selectedIdStr ? annotationsRef.current.find((a) => String(a.id) === String(selectedIdStr)) : null;
    if (!proj || !ann || !proj.popupVisible) {
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      return;
    }
    el.style.visibility = 'visible';
    el.style.opacity = proj.popupBehind ? '0.7' : (proj.popupOccluded ? '0.15' : '1');
    writeContentCardTransform(
      el,
      contentCardLayout({ x: proj.popupX, y: proj.popupY, dist: proj.popupDist }, contentCardWidth(ann)),
    );
  }, []);
```

(3g) rAF 调用点（`:819-822`）：

```ts
        // ★ 弹窗每帧跟随（从 ref 读 selectedId）
        updatePopup(selectedIdRef.current);
```
改为
```ts
        // ★ 弹窗每帧跟随（从 ref 读 selectedId）
        updatePopup(selectedIdRef.current);
        // ★ 2026-09-14 内容卡预览每帧跟随（同一 projCache；元素未渲染时零动作）
        updateContentCard(selectedIdRef.current);
```
并把 effect 依赖（`:829`）补上 `updateContentCard`：

```ts
  }, [onGetViewer, projectAnnotation, projectRect, projectExternal, updatePopup, updateContentCard, setProjCache]);
```

(3h) 点击空白守卫（`:869-870`）：

```ts
    if ((e.target as HTMLElement).closest('.ann-pin, .ann-popup, .ann-rect')) return;
```
改为
```ts
    if ((e.target as HTMLElement).closest('.ann-pin, .ann-popup, .ann-rect, .ann-content-card')) return;
```

(3i) JSX：把 `:1024-1034` 的弹窗块改为（加互斥）并在其后插入预览卡：

```tsx
      {/* ★ 弹窗：screen 类型（看板/大屏）在 world 模式下由右侧面板编辑，此弹窗多余，隐藏。
          ★ 2026-09-14：内容丰富的标注改显「内容卡预览」（同一锚点，两卡叠放会互相遮挡）——
             编辑入口移到预览卡标题栏的 ✎ 按钮（onEdit 透传）。 */}
      {selected && selected.type !== 'screen' && !contentCardAnn && (
        <AnnotationPopup
          innerRef={setPopupRef}
          annotation={selected}
          language={language}
          onClose={() => setSelectedId(null)}
          editable={editable}
          onEdit={onEdit}
        />
      )}

      {/* ★ 2026-09-14 内容卡预览（编辑器选中含内容标注时）：位置由本层 rAF 按 projCache 写入
          （left/top/transform/opacity 单一写入者）；拖拽/缩放回调交由宿主实现 → 写 popupOffset / popupWidth */}
      {contentCardAnn && (
        <ContentCardPreview
          ann={contentCardAnn}
          isZh={isZh}
          rootRef={contentCardElRef}
          onEdit={onEdit}
          onDragStart={onPopupDragStart}
          onDragDelta={onPopupDragDelta}
          onDragEnd={onPopupDragEnd}
          onResizeStart={onPopupResizeStart}
          onResize={onPopupResize}
          onResizeEnd={onPopupResizeEnd}
        />
      )}
```

(3j) 在 `const selected = useMemo(...)`（`:833-836`）之后新增：

```ts
  /** ★ 2026-09-14 内容卡预览的显示条件：编辑态 + 选中 + 内容非空（未选中/无内容不渲染 → 画面不杂乱） */
  const contentCardAnn = editable && selected && hasContentOf(selected) ? selected : null;
```

(3k) `NOOP_EDITOR_STATE`（`:98-106`）改用共享空操作集（与 Task 5 (3j) 的 `NOOP_CARD_MENU_ACTIONS` 配套 —— 消除两份手抄的空方法）：

```ts
const NOOP_EDITOR_STATE = {
  annotations: [],
  selectedIds: new Set(),
  ...NOOP_CARD_MENU_ACTIONS,
};
```

（`annotations` / `selectedIds` 留在字面量里：它们属于 store 门面，不属于 `CardMenuActions`；使用点 `:923` 是 `NOOP_EDITOR_STATE as any`，spread 后形状与行为完全不变。）

- [ ] **Step 4: 运行确认通过**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/AnnotationLayer.contentCard.test.tsx src/components/3d/annotations/PinContentPopup.test.tsx
```
Expected: PASS —— 本文件 **3 条用例**（定位正确 + 锁生效 / 无内容不渲染 / 非编辑态不渲染）+ `PinContentPopup.test.tsx` **全绿**。
> ★ 该 Expected 依赖 Task 3 已按预检裁定 R1 把距离因子相关断言改用 `dist: 3`（`3.5/3 ≥ 1` → 钳上限 `scale(1.000)`）与 `dist: 7`（→ 钳下限 `0.55`）；若 T3 仍写 `dist: 4`，实现给的是 `0.875`，`PinContentPopup.test.tsx` 会恒有 1 条失败，本步的 PASS 判据不可达。

- [ ] **Step 5: 提交**

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/AnnotationLayer.tsx node_modules/web-frontend/src/components/3d/annotations/AnnotationLayer.contentCard.test.tsx && git commit -m "feat(标注): 编辑器选中态内容卡预览接线（rAF 消费 projCache 定位 + data-resizing 跳过）" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 7: `EditorCanvas` 接线（独立快照 ref + 拖拽/缩放写库）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/EditorCanvas.tsx`
  - `:19-27` 导入区加 `contentCard` 导入（`popupDragBasis` / `popupOffsetAfterDrag` / `PopupDragBasis` / `popupOffsetOf`）
  - `:53-58` ref 声明区新增两个 popup 快照 ref + 一个 basis ref
  - `:487-565` `EngineAnnotationLayer` 的 props 新增 6 个回调（插在 `:511` `onResizeEndScreen={...}` 之后）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.tsx`（`:38` 后加导入；`:944-946` baseAnn 字面量加 `popupWidth` —— 插在 `...(derived as Record<string, any>),`（`:944`）与 `...(defaults),`（`:945`）**之间**，即 `...(defaults)` **之前**）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/types/ModelAnnotationTypes.ts`（`:148` 后加 `popupWidth?: number`）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/editorTypes.ts`（`:123` 后显式透传 `popupWidth?: number`）
- Test: `node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.popupCard.test.ts`（新建）

**Interfaces:**
- Consumes: `contentCard.ts` 的 `popupDragBasis` / `popupOffsetAfterDrag` / `popupOffsetOf` / `CONTENT_CARD_DEFAULT_WIDTH`（Task 1）；`AnnotationLayerProps.onPopup*`（Task 6）；`editorStore.updateAnnotation` / `pushUndo`（既有，`editorStore.tsx:1009-1020`、`:391-392`）。
- Produces: `EditorCanvas` 实现 `onPopupDragStart/Delta/End`（写 `popupOffset`）与 `onPopupResizeStart/Resize/End`（写 `popupWidth`），快照走独立 ref；`placeAnnotationAt` 落 `popupWidth: 280`。
  - ★ 拖拽 base 口径：每条 `onPopupDragDelta` 都从 **`popupDragSnapshotRef`（拖拽起点快照）里那条标注**取 `popupOffsetOf(...)` 当 base —— 不是从实时 `annotationsRef` 现取（后者每帧都被写回，会与累计 delta 双重累加）。

- [ ] **Step 1: 写失败单测 `editorStore.popupCard.test.ts`**

```ts
/**
 * 内容卡字段（popupWidth / popupOffset）落库与撤销单测（2026-09-14）
 *
 * 覆盖 spec §7.1：拖拽写 popupOffset / 缩放写 popupWidth / 数据 JSON 往返（后端整集替换 + 软删，
 * 新字段必须能经 GET 原样回放，见 backend/app/models/annotation.py:61-80）。
 * ★ 另覆盖两条 Global Constraint：拖拽 base = **拖拽起点**偏移（写入链路，非每帧现取）、
 *   undo 快照**独立**（交替场景两次 undo 各自正确 + EditorCanvas 新 ref 的源码级锁定）。
 * 不触网（不调 loadAnnotations/save）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createEditorStore } from './editorStore';
import { CONTENT_CARD_DEFAULT_WIDTH, DEFAULT_POPUP_OFFSET_Y_FACTOR, popupOffsetAfterDrag, popupOffsetOf, type PopupDragBasis } from '../contentCard';

const stubToast = { error() {}, success() {}, info() {}, warning() {} } as any;
const makeStore = () =>
  createEditorStore({ isZh: false, toast: stubToast, editable: true, presetAnnotationsJson: '', defaultModelId: undefined });

const BASIS: PopupDragBasis = { right: [1, 0, 0], up: [0, 1, 0], pixelsPerUnit: 100, modelScale: 1 };

describe('内容卡字段', () => {
  it('placeAnnotationAt 落 popupWidth 缺省（280）；popupOffset 不在放置时固化（渲染期派生）', () => {
    const store = makeStore();
    store.getState().placeAnnotationAt([1, 2, 3]);
    const ann = store.getState().annotations[0] as any;
    expect(ann.popupWidth).toBe(CONTENT_CARD_DEFAULT_WIDTH);
    expect(ann.popupOffset).toBeUndefined();
  });

  it('★ 拖拽换算结果写 popupOffset（base = 拖拽起点偏移；整集 JSON 往返不丢字段）', () => {
    const store = makeStore();
    store.getState().placeAnnotationAt([1, 2, 3]);
    const id = store.getState().annotations[0].id;
    // ★ base 取「拖拽起点」的偏移（与 EditorCanvas 接法一致：起点快照里那条 ann 的 popupOffsetOf(...)）
    //   —— 绝不是「实时 ann 的当前值」（那会每帧重复累加累计 delta，位移指数发散）
    const startOffset = popupOffsetOf(store.getState().annotations[0]);
    const next = popupOffsetAfterDrag(startOffset, 50, -20, BASIS);
    store.getState().updateAnnotation(id, { popupOffset: next } as any);
    const off = (store.getState().annotations[0] as any).popupOffset as number[];
    expect(off[0]).toBeCloseTo(0.5, 6);
    // 缺省 Y（标牌 h=0.02 × DEFAULT_POPUP_OFFSET_Y_FACTOR，**不写死 1.2**）+ 向上 0.2
    expect(off[1]).toBeCloseTo(0.02 * DEFAULT_POPUP_OFFSET_Y_FACTOR + 0.2, 6);
    expect(off[2]).toBeCloseTo(0, 6);
    // ★ 整集 JSON 往返（后端 PUT 整集替换、GET 原样回放 data）：字段不得丢失
    const round = JSON.parse(JSON.stringify(store.getState().annotations));
    expect(round[0].popupOffset[0]).toBeCloseTo(0.5, 6);
    expect(round[0].popupWidth).toBe(CONTENT_CARD_DEFAULT_WIDTH);
  });

  it('★ 缩放写 popupWidth；pushUndo(起点快照) → undo 回到缩放前', () => {
    const store = makeStore();
    store.getState().placeAnnotationAt([0, 0, 0]);
    const id = store.getState().annotations[0].id;
    // 模拟 EditorCanvas：开始存快照 → 交互中实时写 → 结束 pushUndo(快照)
    const snapshot = store.getState().annotations.slice();
    store.getState().updateAnnotation(id, { popupWidth: 400 } as any);
    store.getState().pushUndo(snapshot);
    expect((store.getState().annotations[0] as any).popupWidth).toBe(400);
    store.getState().undo();
    // 回到交互前（缺省 280）——旧值被恢复而不是 400
    expect((store.getState().annotations[0] as any).popupWidth).toBe(CONTENT_CARD_DEFAULT_WIDTH);
  });

  it('popupWidth / popupOffset 与其它字段互不干扰（媒体互斥逻辑不误伤）', () => {
    const store = makeStore();
    store.getState().placeAnnotationAt([0, 0, 0]);
    const id = store.getState().annotations[0].id;
    store.getState().updateAnnotation(id, { popupWidth: 350, popupOffset: [1, 2, 3], title: 'T2' } as any);
    const ann = store.getState().annotations[0] as any;
    expect(ann.title).toBe('T2');
    expect(ann.popupWidth).toBe(350);
    expect(ann.popupOffset).toEqual([1, 2, 3]);
  });

  it('★ 独立快照（源码级锁定）：popup 的快照 ref 绝不复用 resizeSnapshotRef / moveSnapshotRef', () => {
    // 为什么是源码级：EditorCanvas 依赖 three / 引擎句柄，无法在 jsdom（node 环境）里挂载，
    // 其内部 ref 也无法从外部读取 ⇒ 「两个新 ref 与媒体卡旧 ref 互不共享」这条 Global Constraint
    // 用「各自 useRef 声明 + 绝不被赋值为旧 ref」的文本断言锁定（行为侧由下一条交替用例承担）。
    const src = readFileSync(new URL('./EditorCanvas.tsx', import.meta.url), 'utf8');
    expect(src).toContain('const popupDragSnapshotRef = useRef<ReturnType<typeof annotations.slice> | null>(null);');
    expect(src).toContain('const popupResizeSnapshotRef = useRef<ReturnType<typeof annotations.slice> | null>(null);');
    for (const name of ['popupDragSnapshotRef', 'popupResizeSnapshotRef']) {
      // 任一方向的别名赋值都判失败（共用同一槽位 = 交替操作时互相清空，spec §6.1 点名的坑）
      expect(src).not.toMatch(new RegExp(`${name}\\s*=\\s*(resizeSnapshotRef|moveSnapshotRef)\\b`));
      expect(src).not.toMatch(new RegExp(`(resizeSnapshotRef|moveSnapshotRef)\\s*=\\s*${name}\\b`));
    }
  });

  it('★ 交替场景：内容卡拖拽 → 媒体卡缩放 交替后两次 undo 各自正确（快照互不覆盖）', () => {
    const store = makeStore();
    store.getState().placeAnnotationAt([0, 0, 0]);
    const id = store.getState().annotations[0].id;
    // ① 内容卡拖拽：起点快照 A → 实时写 → 结束 pushUndo(A)
    const snapA = store.getState().annotations.slice();
    const startOffset = popupOffsetOf(snapA[0]);
    store.getState().updateAnnotation(id, { popupOffset: popupOffsetAfterDrag(startOffset, 50, 0, BASIS) } as any);
    store.getState().pushUndo(snapA);
    // ② 媒体卡缩放（另一个槽位）：起点快照 B → 实时写 → 结束 pushUndo(B)
    const snapB = store.getState().annotations.slice();
    store.getState().updateAnnotation(id, { popupWidth: 500 } as any);
    store.getState().pushUndo(snapB);
    // undo #1：只回退媒体卡缩放（宽度回缺省 280，拖拽写入的 popupOffset 保留）
    store.getState().undo();
    const after1 = store.getState().annotations[0] as any;
    expect(after1.popupWidth).toBe(CONTENT_CARD_DEFAULT_WIDTH);
    expect(after1.popupOffset[0]).toBeCloseTo(0.5, 6);
    expect(after1.popupOffset[1]).toBeCloseTo(startOffset[1], 6);
    // undo #2：回退内容卡拖拽（popupOffset 回到「未固化」状态；渲染期派生出的仍是同一个缺省值）
    store.getState().undo();
    const after2 = store.getState().annotations[0] as any;
    expect(after2.popupOffset).toBeUndefined();
    expect(popupOffsetOf(after2)).toEqual(startOffset);
    expect(after2.popupWidth).toBe(CONTENT_CARD_DEFAULT_WIDTH);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/editor/editorStore.popupCard.test.ts
```
Expected: FAIL —— `expected undefined to be 280`（`placeAnnotationAt` 尚未写 `popupWidth`）。

- [ ] **Step 3: 实现（四处源码改动）**

(3a) `types/ModelAnnotationTypes.ts`：在 `:148` 的 `popupOffset?: [number, number, number];` 之后、`}` 之前插入：

```ts
  /**
   * ★ 内容卡宽度（px，2026-09-14 新增）。缺省 280，对 image / text / video / url 四种内容一律生效。
   *   高度**不单独存**（由内容派生：image 按图片原始宽高比，口径同 labelTransform.mediaCardSize）——
   *   不要再造「写了不生效的第二高度字段」（教训：mediaHeight 在有原图尺寸时被忽略）。
   *   由编辑器内容卡预览的角点缩放写入（ContentCardPreview → EditorCanvas → updateAnnotation）。
   */
  popupWidth?: number;
```

(3b) `editor/editorTypes.ts`：在 `:123`（`geo?: ModelGeo;` 之前）插入：

```ts
  /** ★ 2026-09-14 内容卡宽度（px）：ModelAnnotation.popupWidth 的显式透传（编辑器内容卡预览写入） */
  popupWidth?: number;
```

(3c) `editor/editorStore.tsx`：`:38` 之后插入导入：

```ts
import { CONTENT_CARD_DEFAULT_WIDTH } from '../contentCard';
```
并在 `baseAnn` 字面量（`:944-946`）的 **`...(derived as Record<string, any>),`（`:944`）之后、`...(defaults),`（`:945`）之前**插入（★ 必须落在 `...(defaults)` **之前**：本行的语义是「缺省显式落库」，插在 `...(defaults)` 之后会**压死** schema / `toolDefaults` 里将来任何 `popupWidth` 默认值）：

```ts
          // ★ 2026-09-14 内容卡：宽度缺省显式落库（280）；置于 ...(defaults) 之前 ——
          //   可被类型默认值 / toolDefaults 覆盖（不压死）。popupOffset 不在此固化 ——
          //   由 contentCard.popupOffsetOf 在渲染期按标柱世界尺寸派生（spec §3.1），
          //   用户拖拽后才写入具体值。
          popupWidth: CONTENT_CARD_DEFAULT_WIDTH,
```

(3d) `editor/EditorCanvas.tsx`：

导入区（`:27` 之后）加：
```ts
import { popupDragBasis, popupOffsetAfterDrag, popupOffsetOf, type PopupDragBasis } from '../contentCard';
```

ref 声明区（`:58` 之后）加：
```ts
  // ★ 2026-09-14 内容卡预览的 undo 快照（**独立 ref**，绝不复用 resizeSnapshotRef/moveSnapshotRef ——
  //   那两个已被媒体卡缩放 / 媒体卡移动 / 世界大屏缩放共用，交替会互相清空）。
  const popupDragSnapshotRef = useRef<ReturnType<typeof annotations.slice> | null>(null);
  const popupResizeSnapshotRef = useRef<ReturnType<typeof annotations.slice> | null>(null);
  // ★ 内容卡拖拽换算系数（拖拽开始由 contentCard.popupDragBasis 记录；相机移动期间不更新）
  const popupDragBasisRef = useRef<PopupDragBasis | null>(null);
```

props 区（`:511` `onResizeEndScreen={...}` 之后）插入：
```tsx
              // ★ 2026-09-14 内容卡预览：拖拽写 popupOffset / 角点缩放写 popupWidth。
              //   undo 快照走独立 ref；换算照抄媒体卡拖拽（contentCard.popupDragBasis）。
              onPopupDragStart={(id) => {
                // ★ 这份起点快照同时是两条链路的真源：undo 回退 + 拖拽 base（onPopupDragDelta 从它取 popupOffsetOf）
                popupDragSnapshotRef.current = annotations.slice();
                const ann = annotationsRef.current.find((a) => a.id === id) ?? null;
                popupDragBasisRef.current = ann ? popupDragBasis(handleRef.current, ann) : null;
              }}
              onPopupDragDelta={(id, dx, dy) => {
                const basis = popupDragBasisRef.current;
                // ★★ base 取**拖拽起点快照**里那条标注（`popupDragSnapshotRef`），不是实时 ann：
                //    dx/dy 是「自拖拽起点累计」的屏幕位移，若每帧从实时 ann 现取已被写回的当前值
                //    再叠累计位移 ⇒ 每次 pointermove 重复累加，位移指数发散并落库（静默数据污染）。
                const startAnn = popupDragSnapshotRef.current?.find((a) => String(a.id) === String(id)) ?? null;
                if (!basis || !startAnn) return; // 句柄 / 起点快照未就绪 → 忽略本次拖拽（不崩）
                updateAnnotation(id, { popupOffset: popupOffsetAfterDrag(popupOffsetOf(startAnn), dx, dy, basis) } as any);
              }}
              onPopupDragEnd={() => {
                if (popupDragSnapshotRef.current) {
                  pushUndo(popupDragSnapshotRef.current);
                  popupDragSnapshotRef.current = null;
                }
                popupDragBasisRef.current = null;
              }}
              onPopupResizeStart={() => { popupResizeSnapshotRef.current = annotations.slice(); }}
              onPopupResize={(id, w) => updateAnnotation(id, { popupWidth: w } as any)}
              onPopupResizeEnd={() => {
                if (popupResizeSnapshotRef.current) {
                  pushUndo(popupResizeSnapshotRef.current);
                  popupResizeSnapshotRef.current = null;
                }
              }}
```

- [ ] **Step 4: 运行确认通过 + 重启 vite**

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations/editor/editorStore.popupCard.test.ts
node "D:/BaiduNetdiskDownload/Web3D/node_modules/vite/bin/vite.js" "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend"
```
Expected: 测试 PASS（**6 条**：放置落 `popupWidth` / 拖拽写 `popupOffset` / 缩放 + undo / 其它字段互不干扰 / 独立快照源码级锁定 / 交替场景两次 undo）；vite 重启后用**硬刷新**打开编辑器 `/admin/annotation-editor`（真实入口）→ 选中含内容的标柱 → 预览卡出现 → 标题栏拖动可移动（**松手后位置保持，且越拖越远不会发散飞走**）→ 角点拖动可缩放 → `Ctrl+Z` 可整体回退（`popupOffset`/`popupWidth` 一并回退）。

- [ ] **Step 5: 提交**

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/editor/EditorCanvas.tsx node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.tsx node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.popupCard.test.ts node_modules/web-frontend/src/components/3d/annotations/types/ModelAnnotationTypes.ts node_modules/web-frontend/src/components/3d/annotations/editor/editorTypes.ts && git commit -m "feat(标注): 编辑器内容卡拖拽/缩放写 popupOffset+popupWidth（独立 undo 快照，类型透传）" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 8: 全量回归 + 探针（真实浏览器）

**Files:**
- Test: 全量 vitest + 类型检查 + `tmp/pin-content-card-anchor-probe.mjs`（新建，不入库）+ `tmp/pin-content-card-persist.mjs`（新建，不入库）
- Modify: 无源码改动（本任务只做验证与收尾；发现缺陷则回到对应 Task 修复）

**Interfaces:**
- Consumes: 前 7 个任务的全部产物。
- Produces: 验收证据（截图 + 探针输出）；无新接口。

- [ ] **Step 1: 全量回归（vitest + tsc）**

```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npm run test:run -- src/components/3d/annotations
```
Expected: **`511 passed / 1 failed / 42 文件`**（确定三元组，不再写公式）。

> ★ **订正（2026-09-14，执行期实测）**：此处原写 `500 / 1 / 42`，是**按计划原始清单**算的旧账 —— 各任务在执行期通过修复轮补了 11 条用例（T3 补强 +1、T3 修复轮 +1、T4 修复轮 +1、T5 补强 +1、T5 修复轮 +2、T6 修复轮 +2、T7 补强 +1、T7 修复轮 +3…合计净增至 511），**文件数不变（42）**。以实测的 `511 / 1 / 42` 为准；若实际数字再变，以「基线 + 净增」复算，**不要把新增用例的失败当成回归**。
- 那 1 个 failed 是 **`editor/readonlyHudScreens.block.test.tsx`**（车流卡 xAxis 类目数：expected 6 / received 1）—— **预存在基线**（本分支零源码改动时实测即是，`456 passed / 1 failed / 36 文件`），**不是回归**。
- 数字怎么来的（逐项可核）：基线 `456 passed / 36 文件` + 本次 **6 个新测试文件**（T1 `contentCard.test.ts`、T2 `ContentCardBody.test.tsx`、T4 `AnnotationViewerOverlay.contentCard.test.tsx`、T5 `ContentCardPreview.test.tsx`、T6 `AnnotationLayer.contentCard.test.tsx`、T7 `editorStore.popupCard.test.ts`）⇒ **42 文件**；净增 **44** 条用例 = T1 21 + T2 5 + T3 净 +4 + T4 1 + T5 4 + T6 3 + T7 6 ⇒ `456 + 44 = 500`。
- ★ 预检裁定 R14 给的 `494 / 1 / 41` 是按**未含**本轮修订新增用例（R2 的拖拽 base 回归、R4 的接线用例、R6 的非编辑态用例、R9 的高度无关断言、R5 的独立快照 + 交替 undo）的原始清单算的；本计划已按新增用例重算为 **`500 / 1 / 42`**。若某任务实际少写/多写了用例，以「基线 + 本次净增」复算后再判定，**不要**把新增用例的失败当成回归。
- 判据：**除那 1 条预存失败之外全绿**（若出现第 2 个失败文件，先按 R1 口径核对：**断言 `scale` 的用例不得挂在 `dist: 4`** —— 该值实现给 `0.875`；钳位区取 `dist: 3`（上限）/ `dist: 7`（下限））。

```bash
cd "D:/BaiduNetdiskDownload/Web3D/node_modules/web-frontend" && npx tsc -p tsconfig.app.json --noEmit 2>&1 | grep -E "contentCard|ContentCard|AnnotationLayer|PinContentPopup|EditorCanvas|AnnotationCardChrome" | head -20
```
Expected: **无本计划相关文件的错误**（既有历史错误不计）。

- [ ] **Step 2: 写探针脚本 `tmp/pin-content-card-anchor-probe.mjs`（真实浏览器：静置不跳 + 0/90/180/270° 转视角）**

```js
// pin-content-card-anchor-probe.mjs —— 内容卡世界锚定取证（2026-09-14 内容卡锚定重做）
// A) 静置不跳：弹窗出现即开始采样 2s（覆盖图片加载窗口），卡片中心最大偏移应 < 2px
//    （旧实现「首测高重定边」会在这段时间翻边跳位 386/589px —— 本断言是跳位根因的回归）
// B) 转视角：4 次水平拖拽 ≈ 0°/90°/180°/270°，每步停稳后
//    b1) 卡片中心与 hotspot 屏幕中心的**距离** < 260px（卡片贴住标牌，不飞走）
//    b2) —— 见下方 ★★ 订正：原「方向随 yaw 旋转 ≥ 60°」判据经实测为**假阴性**，已废弃，
//        改用 B3/B4（随俯仰/变距的长度变化）。
//
// ★★ 订正（2026-09-14，Task 8 实测发现；本条是预检 R11 的疏漏）：
//    预检 R11 把「距离随角度变化」换成「**方向**随角度变化」，理由是缺省 popupOffset 是
//    纯模型局部 +Y、绕 yaw 旋转时屏幕距离本来就近似恒定（原判据假阴性）。
//    **但方向对纯 +Y 同样恒定** —— 绕 yaw 旋转时纯 +Y 的世界向量在屏幕上仍指向「上」，
//    实测四机位最大夹角仅 5.1°，远低于 ≥60° 的判据 ⇒ **换来的是一条同样假阴性的判据**。
//    **采纳的替代判据（实测 PASS，且比原判据更能区分）**：
//      · B3 俯仰后「卡片中心↔hotspot 屏幕中心」长度应显著变化（实测 76.7 → 112.8px，+47%）
//      · B4 变距后同长度应继续变化（实测 112.8 → 150.7px，+34%）
//      · 四机位该长度 max/min = 1.54 ≠ 1.00
//    原理：**屏幕钉死**的实现把卡片钉在 hotspot 的固定像素偏移处 ⇒ 上述长度**恒定**；
//    世界锚定才会随俯仰（前缩）与变距（透视）改变。故 B3/B4 是「世界锚定 vs 屏幕钉死」的
//    有效区分器。具体实现见 `task-8-report.md` 与其 `tmp/` 探针脚本。
// C) 截图 tmp/pin-card-r{0,90,180,270}.png 供人工复核
import { chromium } from 'playwright';

const MODEL_ID = '35c1c3c2-31ae-433c-8a29-024ce2510e1d';
const TARGET_HOTSPOT = Number(process.env.TARGET_HOTSPOT ?? 4); // 首选图片内容 hotspot；打不开时按候选表逐个回退（同 anchor-jitter-probe）
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

await page.goto('http://localhost:5173/showcase', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('.showcase-card', { timeout: 30000 });
const cards = await page.$$('.showcase-card');
let opened = false;
for (const c of cards) {
  const t = ((await c.textContent()) || '').trim();
  if (/Splat/.test(t) && !/SOG|sog/.test(t)) { opened = true; await c.click(); break; }
}
if (!opened) await cards[0].click();
await page.waitForSelector('.sg-modal-iframe', { timeout: 30000 });
const iframeEl = await page.$('.sg-modal-iframe');

// 等引擎就绪（m13 挂接完成）+ hotspot 可见（同 anchor-jitter-probe 判据）
let fw = null;
for (let i = 0; i < 240; i++) {
  await page.waitForTimeout(500);
  fw = await iframeEl.contentFrame().catch(() => null);
  if (fw && (await fw.evaluate(() => (window.__ann3dState ? 'yes' : 'no')).catch(() => 'no')) === 'yes') break;
}
for (let i = 0; i < 60; i++) {
  const n = await fw.evaluate(() => Array.from(document.querySelectorAll('.ann3d-hotspot')).filter((el) => el.style.display !== 'none').length).catch(() => 0);
  if (n > 0) break;
  await page.waitForTimeout(500);
}
await page.waitForTimeout(3000); // 等相机恢复动画结束

// 右键目标 hotspot → 打开内容卡（★ 照抄 tmp/anchor-jitter-probe.mjs 的取证顺序：
//   首选 TARGET_HOTSPOT，打不开就逐个试候选；且 `[role="dialog"]` 也算「打开」——
//   首帧 anchor 尚未就绪时弹窗会先以居中档渲染，只等 pin-content-popup 会超时误判「未实现」）
let clickedIdx = -1;
let popupSel = 'pin-content-popup';
const candidates = [TARGET_HOTSPOT, ...[0, 1, 2, 3, 5, 6, 7, 8, 9].filter((i) => i !== TARGET_HOTSPOT)];
for (const i of candidates) {
  const dispatched = await fw.evaluate((idx) => {
    const el = document.querySelectorAll('.ann3d-hotspot')[idx];
    if (!el) return 'missing';
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    return 'ok';
  }, i).catch((e) => 'evalfail:' + e.message.slice(0, 60));
  console.log('contextmenu dispatch on hotspot #', i, '→', dispatched);
  const anchored = await page.waitForSelector('[data-testid="pin-content-popup"]', { timeout: 4000 }).catch(() => null);
  if (anchored) { clickedIdx = i; popupSel = 'pin-content-popup'; break; }
  const dialog = await page.waitForSelector('[role="dialog"]', { timeout: 1000 }).catch(() => null);
  if (dialog) {
    // 居中档：anchor 还没就绪 —— 再给锚定卡一次机会（正常下一帧就该出现）
    const late = await page.waitForSelector('[data-testid="pin-content-popup"]', { timeout: 5000 }).catch(() => null);
    if (late) { clickedIdx = i; popupSel = 'pin-content-popup'; break; }
    clickedIdx = i; popupSel = 'dialog';
    console.log('[WARN] hotspot #', i, '只有居中弹窗（anchor 未就绪）—— 后续 B 段断言会 FAIL（真阴性）');
    break;
  }
}
if (clickedIdx < 0) {
  console.log('[FATAL] 没有任何 hotspot 能打开内容卡（检查引擎就绪 / hotspot 是否配了内容）');
  await page.screenshot({ path: 'tmp/pin-card-nopopup.png' });
  await browser.close();
  process.exit(3);
}
console.log('popup opened on hotspot #', clickedIdx, '元素:', popupSel);

const sample = () => page.evaluate((sel) => {
  // ★ 按实际打开的档位取样：锚定卡（pin-content-popup）或居中兜底档（dialog）
  const card = sel === 'dialog'
    ? document.querySelector('div[role="dialog"]')
    : document.querySelector('[data-testid="pin-content-popup"]');
  if (!card) return null;
  const r = card.getBoundingClientRect();
  const ifr = document.querySelector('.sg-modal-iframe');
  const ir = ifr ? ifr.getBoundingClientRect() : { left: 0, top: 0 };
  const f = ifr && ifr.contentWindow ? ifr.contentWindow.document.querySelectorAll('.ann3d-hotspot') : null;
  return {
    cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height,
    ifr: { left: ir.left, top: ir.top },
  };
}, popupSel);
const hotspotCenter = (idx) => fw.evaluate((i) => {
  const el = document.querySelectorAll('.ann3d-hotspot')[i];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, idx).catch(() => null);

// A) 静置 2s 采样（20 × 100ms）—— 覆盖图片加载窗口
const xs = [];
for (let i = 0; i < 20; i++) { const s = await sample(); if (s) xs.push(s); await page.waitForTimeout(100); }
const spread = (arr, k) => Math.max(...arr.map((v) => v[k])) - Math.min(...arr.map((v) => v[k]));
const jitterX = spread(xs, 'cx');
const jitterY = spread(xs, 'cy');
const first = xs[0], last = xs[xs.length - 1];
const sizeDelta = xs.length ? Math.max(...xs.map((v) => v.w)) - Math.min(...xs.map((v) => v.w)) : 0;
console.log('[A] 静置 2s 卡片中心抖动:', jitterX.toFixed(2), jitterY.toFixed(2), 'px；宽度变化:', sizeDelta.toFixed(2), 'px');
console.log('[A] 图片加载前后尺寸/位置:', JSON.stringify({ w0: first.w, h0: first.h, w1: last.w, h1: last.h, cx0: first.cx, cx1: last.cx, cy0: first.cy, cy1: last.cy }));
console.log('[A] 断言 中心抖动 < 2px:', jitterX < 2 && jitterY < 2 ? 'PASS' : 'FAIL（图片加载引发重定位 = 跳位根因复发）');

// B) 转视角 0/90/180/270°：水平拖拽 iframe 画布
const ir = await iframeEl.boundingBox();
const vecs = [];   // 每步记录：卡片中心相对 hotspot 屏幕中心的位移向量（含方向）
for (let step = 0; step < 4; step++) {
  if (step > 0) {
    const cx = ir.x + ir.width / 2, cy = ir.y + ir.height / 2;
    await page.mouse.move(cx - 180, cy);
    await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(cx - 180 + (360 * k) / 10, cy); // 360px ≈ 90°
    await page.mouse.up();
  }
  await page.waitForTimeout(1500);
  const s = await sample();
  const hc = await hotspotCenter(clickedIdx);   // ★ 用实际打开的那个 hotspot，不假定 TARGET_HOTSPOT
  if (!s || !hc) { vecs.push(null); console.log(`[B] yaw step ${step}（≈${step * 90}°）取样失败`); continue; }
  const vx = s.cx - (hc.x + s.ifr.left);
  const vy = s.cy - (hc.y + s.ifr.top);
  const deg = (Math.atan2(vy, vx) * 180) / Math.PI;   // 位移向量方向（屏幕坐标，y 轴向下）
  vecs.push({ vx, vy, d: Math.hypot(vx, vy), deg });
  console.log(`[B] yaw step ${step}（≈${step * 90}°）距离: ${Math.hypot(vx, vy).toFixed(1)} px，位移向量方向: ${deg.toFixed(1)}°`);
  await page.screenshot({ path: `tmp/pin-card-r${step * 90}.png` });
}
const gotVec = vecs.filter((v) => v && Number.isFinite(v.deg));
console.log('[B] b1 距离始终 < 260px（卡片贴住标牌）:', gotVec.length > 0 && gotVec.every((v) => v.d < 260) ? 'PASS' : 'FAIL');
// b2（★ 方向判据）：四机位位移向量方向两两最大夹角 ≥ 60° —— 屏幕钉死的实现该夹角 ≈ 0°
let maxDiff = 0;
for (let i = 0; i < gotVec.length; i++) {
  for (let j = i + 1; j < gotVec.length; j++) {
    let diff = Math.abs(gotVec[i].deg - gotVec[j].deg) % 360;
    if (diff > 180) diff = 360 - diff;
    if (diff > maxDiff) maxDiff = diff;
  }
}
console.log('[B] b2 位移向量方向随 yaw 旋转的最大夹角:', maxDiff.toFixed(1), '°（判据 ≥ 60°）');
console.log('[B] b2 世界锚定（方向随 yaw 旋转）:', gotVec.length >= 2 && maxDiff >= 60 ? 'PASS' : 'FAIL');
await browser.close();
console.log('截图: tmp/pin-card-r0.png / r90.png / r180.png / r270.png（人工复核：四机位卡片都挂在标牌上、相对位置合理）');
```

Run:
```bash
cd "D:/BaiduNetdiskDownload/Web3D" && node tmp/pin-content-card-anchor-probe.mjs
```
Expected: `[A] 断言 中心抖动 < 2px: PASS`（图片加载窗口内位置/中心不变，只有 `h` 可能变化）；`[B] b1 PASS`（距离始终 < 260px）+ `[B] b2 PASS`（**位移向量方向**随 yaw 旋转的最大夹角 ≥ 60°）；四张截图人工复核卡片始终挂在标牌上方、四个机位都不跳位、不翻边。
> 若输出里出现 `[WARN] hotspot #n 只有居中弹窗（anchor 未就绪）`：说明锚定链路没生效（先查 Task 4 的接线与引擎是否就绪），**不要**当成「探针写坏了」；`[FATAL] 没有任何 hotspot 能打开内容卡` 同理。

- [ ] **Step 3: 探针（真实浏览器）—— 持久化验证**

先在真实浏览器（人工）完成一次写入：硬刷新编辑器 → 选中含图片内容的标柱（模型 `35c1c3c2-31ae-433c-8a29-024ce2510e1d`，标注 `ann-1788847548373-lbpr`）→ 拖动预览卡到新位置 → 角点缩放到新宽度 → 保存（`PinConfigPanel` 的「💾 保存标柱」或 `Ctrl+S`）→ **刷新页面**（`F5`）→ 卡片位置与宽度保持（不回跳）。

然后用公开 GET 复核已落库（该接口**无需鉴权**，`backend/app/api/v1/models.py:683-698`）：

```bash
cd "D:/BaiduNetdiskDownload/Web3D" && node -e "fetch('http://localhost:8000/api/v1/models/35c1c3c2-31ae-433c-8a29-024ce2510e1d/annotations').then(r=>r.json()).then(j=>{for(const a of (j.data||[])){if(a.contentType&&a.contentType!=='none')console.log(a.id,'popupOffset=',JSON.stringify(a.popupOffset),'popupWidth=',a.popupWidth);}})"
```
Expected: 目标标注打印出**非 undefined** 的 `popupOffset` 与 `popupWidth`，且与拖拽后的屏幕表现一致（`popupOffset` 为模型局部三数数组；`popupWidth` 为角点缩放后的 px）。若打印 `undefined` → 说明整集 PUT 把它丢了（回到 Task 7 检查 `updateAnnotation` 的 patch 与保存路径）。

- [ ] **Step 4: 调参项标定（`DEFAULT_POPUP_OFFSET_Y_FACTOR`）**

在同一模型的**未设过 `popupOffset`** 的标柱上复核观感：卡片底边应与徽章上沿留一条细缝（「浮在标牌上方一点」，同 bilibili toy）。偏压/偏挤时只改 `contentCard.ts` 的 `DEFAULT_POPUP_OFFSET_Y_FACTOR`（当前 1.2），重跑 Step 1~2 与本步直至合适；**不要**用改结构或加常量的方式调。

- [ ] **Step 5: 提交（探针脚本不入库；本任务如无源码改动则无需提交）**

若 Step 4 调整了常量：
```bash
cd "D:/BaiduNetdiskDownload/Web3D" && git add node_modules/web-frontend/src/components/3d/annotations/contentCard.ts && git commit -m "chore(标注): 标定缺省 popupOffset Y 系数（真实模型实测）" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## 探针（真实浏览器）

> Playwright 合成鼠标在 iframe 内点击**不走 parent 链**（已踩过），故内容卡打开、拖拽、缩放一律在**真实浏览器**里人工验证；探针只负责**可自动化的取证**（采样坐标、截图、HTTP 读库）。

1. **准备**：重启 dev（`node node_modules/vite/bin/vite.js node_modules/web-frontend`，5173）→ 浏览器 **Ctrl+Shift+R 硬刷新**（源码在 `node_modules` 下，vite 不热更；缓存曾把探针骗过去）。后端 8000 需在跑。
2. **静置不跳（跳位根因回归）**：`node tmp/pin-content-card-anchor-probe.mjs` 的 `[A]` 段 —— 从弹窗出现即开始 2s 采样（覆盖图片加载窗口），断言卡片中心抖动 `< 2px`、且 `cx/cy` 在图片高度变化前后**完全一致**（旧实现会在此窗口翻边跳位 386/589px）。
3. **0°/90°/180°/270° 转视角不跳位**：同脚本 `[B]` 段 —— 每步停稳后取「卡片中心 ↔ hotspot 屏幕中心」的位移向量：`b1` 距离始终 `< 260px`（卡片贴住标牌）；`b2` 该**位移向量的方向**随 yaw 旋转（四机位两两最大夹角 `≥ 60°`），证明是**世界锚定**而非屏幕钉死（转 180° 时卡片应自然滑到标牌另一侧，与 `AnnotationLayer` 既有 popup 同款视差）—— ★ 判据不取「距离随角度变化」：缺省偏移是纯 +Y，旋转时该距离本来就近似恒定，会把正确实现判成 FAIL（假阴性）；配套截图 `tmp/pin-card-r{0,90,180,270}.png` 人工复核「四个机位都挂在标牌上、不翻边、不瞬跳」。
   - 探针打开内容卡时会逐个候选 hotspot 重试，并把居中 `[role="dialog"]` 也视为「已打开」（首帧 anchor 未就绪的正常过渡）——避免只等 `pin-content-popup` 而超时误判「未实现」。
4. **持久化（整集 PUT + 软删缺失项，新字段必须往返）**：人工在编辑器拖动 + 角点缩放 → 保存 → 刷新页面位置/大小保持；随后用公开 GET 复核落库（`node -e "...fetch(...annotations)"` 见 Task 8 Step 3），断言 `popupOffset` / `popupWidth` 非 `undefined` 且与操作一致。
5. **零回归（引擎/后端）**：`git status` 应**不含** `backend/static/supersplat-viewer26/**` 与 `backend/app/**` 的任何改动 ⇒ 无 `_cb` 变更、无后端迁移；`m13` 的 `ann:sync` 载荷未变（本计划不碰 `annBridge.ts`）。

## 验收口径（最终）

1. **单测（vitest，`src/components/3d/annotations/**`）：`511 passed / 1 failed / 42 文件`**（★ 已按执行期实测订正，见 Task 8 Step 1；那 1 failed = 预存基线 `editor/readonlyHudScreens.block.test.tsx`，不计入），且下列断言逐条存在并通过：
   - 锚点即卡片中心定位（`left = anchor.x − w/2`，视觉中心 = 锚点）—— `contentCard.test.ts` + `PinContentPopup.test.tsx`
   - **图片加载前后卡片位置不变**（`offsetHeight` 变化后 `left/top` 一字不改）—— `PinContentPopup.test.tsx`「★ 跳位根因回归」
   - `popupWidth` 生效与缺省回退 280（含 image/text/video/url 四种内容，且卡体媒体铺满卡宽）—— `PinContentPopup.test.tsx` + `contentCard.test.ts`
   - 拖拽写 `popupOffset`（屏幕 delta → 模型局部，含 `modelScale`/斜基向量）—— `contentCard.test.ts` + `editorStore.popupCard.test.ts`
   - **拖拽 base = 拖拽起点偏移**（连续两次累计 delta 只累加一次，不重复累加）—— `contentCard.test.ts`（R2）
   - **只读页锚点接线**（句柄 `projectLocalPoint` 实收 `position + popupOffset`，不是裸 `position`）—— `AnnotationViewerOverlay.contentCard.test.tsx`（R4）
   - **undo 快照独立**（新 ref 与 `resizeSnapshotRef`/`moveSnapshotRef` 互不共享 + 拖拽/媒体缩放交替后两次 undo 各自正确）—— `editorStore.popupCard.test.ts`（R5）
   - **预览卡只属于编辑器**（`editable=false` 即使选中也不渲染；`contentType=none` 不渲染）—— `AnnotationLayer.contentCard.test.tsx`（R6）
   - **定位不引用实测高度**（`offsetHeight` 0↔900 不改变定位输出）—— `contentCard.test.ts`（R9）
   - 缩放写 `popupWidth`（px 语义、钳制 [60,1200]）—— `ContentCardPreview.test.tsx` + `editorStore.popupCard.test.ts`
   - `data-resizing` 锁生效（加锁期间 rAF 不覆写）—— `contentCard.test.ts` + `AnnotationLayer.contentCard.test.tsx`
   - Rules-of-Hooks 用例保留（`contentType` 切到 `none` 不崩）—— `PinContentPopup.test.tsx`
2. **探针（真实浏览器）**：静置 2s 不跳、0/90/180/270° 四机位卡片贴住标牌且无瞬跳（`tmp/pin-content-card-anchor-probe.mjs` + 四张截图）；`popupOffset`/`popupWidth` 经保存刷新与公开 GET 双向确认。
3. **零改动面**：引擎 mods 无 diff（无 `_cb` 变更）、后端无 diff；`anchor` 为空时的居中遮罩弹窗分支行为不变；未选中/无内容时编辑器不渲染预览卡。
   附带决策（Task 6 落地）：预览卡与 `AnnotationPopup` **互斥显示**（两者锚点相同，叠放会互相遮挡）——被互斥掉的那条编辑入口由预览卡标题栏的 `✎`（`onEdit` 透传）补齐，功能不丢。
4. **已知边界**：预存在失败 2 个、均不计入 —— ① `src/__tests__/App.test.tsx`（UploadPage，不在本目录命令的作用域内）；② `editor/readonlyHudScreens.block.test.tsx`（车流卡 xAxis 类目数 expected 6 / received 1，**就在本次命令的作用域内**，故判据是 `511 passed / 1 failed / 42 文件` 而不是「全绿」）。另：`url + new-window` 内容仍走 `window.open`（不在本次范围）。
