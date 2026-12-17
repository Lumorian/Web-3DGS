# 园区大屏（SISPARK）组件化拆分 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 SISPARK 园区大屏从「一条标注含 9 面板的全屏覆盖层」拆成 9 个可独立放置、独立定位、独立编辑内容的 HUD 卡片组件，同时保留一键放置整屏的能力，并为所有 HUD 卡片加上拖拽磁吸对齐。

**Architecture:** 拆分组件用**新**的 `screenStyle='sispark-block'` + `sisparkPanel='<key>'` 标记，因此 `isSisparkScreen()`（整屏判据）语义一字不改，块天然落进现有 `screenMode==='hud'` 卡片通路。9 块的渲染代码从 `SisparkScreenOverlay.tsx` **逐元素保真地抽取**到共享注册表 `sisparkBlocks.tsx`，整屏与单卡共用同一批块组件（单一真源，杜绝外观漂移）。对齐能力做成纯函数模块 `hudAlign.ts`，同时承担"卡片默认位置唯一真源"，消除编辑器/只读端既有的口径分叉。

**Tech Stack:** React 18 + TypeScript + zustand + echarts 6 + vitest（jsdom 用例用 `@vitest-environment jsdom` pragma），Vite dev server。

**Spec:** `docs/superpowers/specs/2026-09-12-sispark-component-split-design.md`

## Global Constraints

- **所有命令的工作目录**：`D:\BaiduNetdiskDownload\Web3D\node_modules\web-frontend`。前端源码刻意放在 `node_modules` 下并入 git，这是本项目的既有约定，**不是**笔误。
- **测试命令**：`npx vitest run <相对路径>`；跑全量用 `npx vitest run`。
- **测试文件与源文件同目录**（本仓库约定），命名 `<模块名>.test.ts(x)`。
- **jsdom 用例**：文件首行加 `// @vitest-environment jsdom`（`vitest.config.ts` 默认 `environment: 'node'`）。渲染 React 的用例必须 `vi.mock('echarts', ...)`（jsdom 无 canvas）并声明 `(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true`。
- **不触碰**：后端（`backend/`）、引擎 mods（`mods/`）、`index.html`。因此 **不 bump 任何 `_cb`**。
- **不改** `model_annotations` 表结构 / API 提交格式。
- **eslint 工具链在本机已损坏（TS7），不作为门禁**；以 vitest 结果为准。
- **注释风格**：中文，沿用现有文件的 `★` 标记与 `@date` 段落。
- **提交信息**：中文 conventional-commit（如 `feat(大屏): ...`），结尾附 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。
- **vite 不热更**：`node_modules/web-frontend` 下源码改动后必须**重启 dev server + 浏览器硬刷新**才可见。

---

## File Structure

**新建**

| 文件 | 职责 |
|---|---|
| `src/components/3d/annotations/hudAlign.ts` | HUD 卡片几何 + 磁吸对齐纯逻辑（无 React/DOM） |
| `src/components/3d/annotations/hudAlign.test.ts` | 上述模块单测 |
| `src/components/3d/annotations/sisparkBlocks.tsx` | 9 个块组件 + 注册表 + 时钟 hook（整屏与单卡共用的单一真源） |
| `src/components/3d/annotations/sisparkBlocks.test.tsx` | 块组件冒烟测试 |

**修改**

| 文件 | 改动 |
|---|---|
| `src/components/3d/annotations/sisparkScreen.ts` | 加 `SISPARK_BLOCK_STYLE` / `isSisparkBlock` / `sisparkBlockKeyOf` / `sisparkPanelTitle`；`SisparkPanelFieldDef` 加 3 字段 |
| `src/components/3d/annotations/sisparkScreen.test.ts` | 加块判定 + 回归护栏用例 |
| `src/components/3d/annotations/editor/SisparkScreenOverlay.tsx` | 改为组合注册表（**行为与外观保持**） |
| `src/components/3d/annotations/editor/editorStore.tsx` | 加 `addSisparkBlock` |
| `src/components/3d/annotations/editor/editorStore.sispark.test.ts` | 加 `addSisparkBlock` 用例 |
| `src/components/3d/annotations/editor/TwinBigScreen.tsx` | 块的渲染分支 + 对齐接线 + 参考线层 |
| `src/components/3d/annotations/editor/DataPanel.tsx` | 删顶部按钮、模板 tab 首卡、9 张块卡、块的单项内容表单、落位改 `nextFreeSlot` |
| `src/components/3d/annotations/editor/DataPanel.sispark.test.tsx` | 加 tab/卡片/单项表单用例 |
| `src/components/3d/annotations/editor/ReadonlyHudScreens.tsx` | 块的渲染分支 + `weatherModelId` prop + `hudRectsOf` |
| `src/components/3d/annotations/PublishedModelViewer.tsx:189` | 补传 `weatherModelId={modelId}` |
| `src/components/3d/annotations/AnnotationViewerOverlay.tsx:272` | 补传 `weatherModelId={modelId}` |

**任务顺序约束**：Task 3（抽取）必须早于 Task 4（整屏切换），因为 Task 3 的搬运指令引用 `SisparkScreenOverlay.tsx` 的**当前行号**，Task 4 之后行号会变。Task 4 之后不得再按行号引用该文件。

---

### Task 1: 数据模型纯逻辑层

**Files:**
- Modify: `src/components/3d/annotations/sisparkScreen.ts`
- Test: `src/components/3d/annotations/sisparkScreen.test.ts`

**Interfaces:**
- Consumes: 无（第一个任务）
- Produces:
  - `SISPARK_BLOCK_STYLE: string`（值 `'sispark-block'`）
  - `isSisparkBlock(ann: Record<string, any> | null | undefined): boolean`
  - `sisparkBlockKeyOf(ann: Record<string, any> | null | undefined): string | undefined`
  - `sisparkPanelTitle(patches: Record<string, SisparkPanelPatch> | null | undefined, panelId: string, defaultTitle: string): string`
  - `SisparkPanelFieldDef` 新增字段 `icon: string` / `defaultSize: { w: number; h: number }` / `needsWeather?: boolean`

- [ ] **Step 1: 写失败测试**

在 `src/components/3d/annotations/sisparkScreen.test.ts` 末尾（最后一个 `});` 之前）追加。先把顶部 import 改为：

```ts
import {
  SISPARK_SCREEN_STYLE,
  SISPARK_BLOCK_STYLE,
  isSisparkScreen,
  isSisparkBlock,
  sisparkBlockKeyOf,
  sisparkPanelTitle,
  findSisparkScreen,
  toggleSisparkScreen,
  buildLiveTimes,
  mergeSisparkPanels,
  serializeSisparkPanels,
  deserializeSisparkPanels,
  SISPARK_PANEL_FIELDS,
  type SisparkPanelPatch,
} from './sisparkScreen';
```

然后追加：

```ts
describe('sisparkBlock（SISPARK 拆分组件）', () => {
  const block = (id: string, panel = 'peopleFlow') => ({
    id, type: 'screen', screenMode: 'hud',
    screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: panel,
  } as any);

  it('isSisparkBlock 仅识别 screen + sispark-block + 非空 sisparkPanel', () => {
    expect(isSisparkBlock(block('a'))).toBe(true);
    // 缺 sisparkPanel / 空串 → 不是块（否则无法定位渲染哪一块）
    expect(isSisparkBlock({ type: 'screen', screenStyle: SISPARK_BLOCK_STYLE })).toBe(false);
    expect(isSisparkBlock({ type: 'screen', screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: '' })).toBe(false);
    expect(isSisparkBlock({ type: 'screen', screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: 7 })).toBe(false);
    expect(isSisparkBlock(sispark('b'))).toBe(false);
    expect(isSisparkBlock(hud('c'))).toBe(false);
    expect(isSisparkBlock(pin('d'))).toBe(false);
    expect(isSisparkBlock(undefined)).toBe(false);
    expect(isSisparkBlock(null)).toBe(false);
  });

  it('回归护栏：组件不得被 isSisparkScreen 命中（否则会被整屏渲染/替换规则吞掉）', () => {
    expect(isSisparkScreen(block('a'))).toBe(false);
    expect(findSisparkScreen([block('a')])).toBeUndefined();
  });

  it('回归护栏：放置整屏的替换语义不吞组件，组件也不吞整屏', () => {
    const { list } = toggleSisparkScreen([block('a')], () => sispark('s2'));
    expect(list).toHaveLength(2);
    expect(list.filter((a) => isSisparkBlock(a))).toHaveLength(1);
    expect(list.filter((a) => isSisparkScreen(a))).toHaveLength(1);
  });

  it('sisparkBlockKeyOf 取回面板 key，非块返回 undefined', () => {
    expect(sisparkBlockKeyOf(block('a', 'weather'))).toBe('weather');
    expect(sisparkBlockKeyOf(sispark('b'))).toBeUndefined();
    expect(sisparkBlockKeyOf(undefined)).toBeUndefined();
  });

  it('sisparkPanelTitle：patch 覆盖、缺省回退默认、空串回退默认（M-5 语义）', () => {
    expect(sisparkPanelTitle(undefined, 'peopleFlow', '默认标题')).toBe('默认标题');
    expect(sisparkPanelTitle({ peopleFlow: { title: '今日人流' } }, 'peopleFlow', '默认标题')).toBe('今日人流');
    expect(sisparkPanelTitle({ peopleFlow: { title: '' } }, 'peopleFlow', '默认标题')).toBe('默认标题');
    expect(sisparkPanelTitle({ weather: { title: '天气' } }, 'peopleFlow', '默认标题')).toBe('默认标题');
  });

  it('SISPARK_PANEL_FIELDS 每项都有 icon 与非零 defaultSize；天气三块标记 needsWeather', () => {
    for (const f of SISPARK_PANEL_FIELDS) {
      expect(f.icon.length).toBeGreaterThan(0);
      expect(f.defaultSize.w).toBeGreaterThan(0);
      expect(f.defaultSize.h).toBeGreaterThan(0);
    }
    expect(SISPARK_PANEL_FIELDS.filter((f) => f.needsWeather).map((f) => f.key))
      .toEqual(['weather', 'forecast', 'env']);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/components/3d/annotations/sisparkScreen.test.ts`
Expected: FAIL —— 导入报错（`SISPARK_BLOCK_STYLE` / `isSisparkBlock` / `sisparkBlockKeyOf` / `sisparkPanelTitle` 未导出）。

- [ ] **Step 3: 实现**

在 `src/components/3d/annotations/sisparkScreen.ts` 中，把 `SISPARK_SCREEN_STYLE` 那一段（第 14-15 行附近）后面插入：

```ts
/** 拆分组件的大屏样式标识（写在 screen 标注的 screenStyle 字段） */
export const SISPARK_BLOCK_STYLE = 'sispark-block';
```

在 `findSisparkScreen` 之后（第 27 行附近）插入：

```ts
/**
 * 是否 SISPARK 拆分组件标注（单块：type=screen + screenStyle='sispark-block' + 非空 sisparkPanel）。
 *
 * ★ 与 isSisparkScreen 语义互斥：组件用独立 style 值，因此整屏判据、整屏替换规则
 *   以及 HUD 卡片通路的排除逻辑完全不受影响。
 */
export function isSisparkBlock(ann: Record<string, any> | null | undefined): boolean {
  return !!ann
    && ann.type === 'screen'
    && ann.screenStyle === SISPARK_BLOCK_STYLE
    && typeof ann.sisparkPanel === 'string'
    && ann.sisparkPanel.length > 0;
}

/** 取组件对应的面板 key（非组件标注返回 undefined） */
export function sisparkBlockKeyOf(ann: Record<string, any> | null | undefined): string | undefined {
  return isSisparkBlock(ann) ? ((ann as any).sisparkPanel as string) : undefined;
}

/**
 * 取面板标题：patch 覆盖，缺省或空串回退默认标题（与 mergeSisparkPanels 的 M-5 语义一致）。
 * 整屏的卡片壳与单卡的标题栏共用此函数，保证两处标题永不漂移。
 *
 * ★ 出口必须用 `||` 而非 `??`：mergeSisparkPanels 内部是 `p.title ?? defaults.title`，
 *   空串不是 nullish 会原样穿透，`??` 在此**永远无法**表达「空串回退默认」这条语义。
 */
export function sisparkPanelTitle(
  patches: Record<string, SisparkPanelPatch> | null | undefined,
  panelId: string,
  defaultTitle: string,
): string {
  return mergeSisparkPanels(patches, panelId, { title: defaultTitle }).title || defaultTitle;
}
```

把 `SisparkPanelFieldDef` 改为：

```ts
/** 面板字段定义（key 与 SISPARK_PANEL_FIELDS 的 9 个面板一一对应） */
export interface SisparkPanelFieldDef {
  key: string; labelZh: string;
  /** 块在卡片/整屏上的 emoji 前缀（与整屏现有渲染一致） */
  icon: string;
  /** 块作为独立 HUD 卡片的初始尺寸 */
  defaultSize: { w: number; h: number };
  /** 该块是否消费真实天气数据（weather/forecast/env）——宿主据此门控 useModelWeather，避免无谓请求 */
  needsWeather?: boolean;
  editable: ('title' | 'values' | 'items' | 'rows' | 'text')[];
}
```

把 `SISPARK_PANEL_FIELDS` 改为（**key 与顺序一字不改**，现有测试断言精确数组）：

```ts
export const SISPARK_PANEL_FIELDS: SisparkPanelFieldDef[] = [
  { key: 'peopleFlow', labelZh: '园区当日人流数据', icon: '👥', defaultSize: { w: 320, h: 200 }, editable: ['title', 'values'] },
  { key: 'carFlow', labelZh: '园区当日车流数据', icon: '🚗', defaultSize: { w: 320, h: 200 }, editable: ['title', 'values'] },
  { key: 'industryShare', labelZh: '园区产业收入占比', icon: '💰', defaultSize: { w: 300, h: 210 }, editable: ['title', 'items'] },
  { key: 'opsStats', labelZh: '实时运营数据', icon: '📊', defaultSize: { w: 260, h: 220 }, editable: ['title', 'rows'] },
  { key: 'weather', labelZh: '今日天气', icon: '⛅', defaultSize: { w: 300, h: 180 }, needsWeather: true, editable: ['title'] },
  { key: 'forecast', labelZh: '园区未来5日日预报', icon: '📅', defaultSize: { w: 380, h: 170 }, needsWeather: true, editable: ['title'] },
  { key: 'env', labelZh: '环境实时监测', icon: '🌍', defaultSize: { w: 300, h: 180 }, needsWeather: true, editable: ['title'] },
  { key: 'alerts', labelZh: '园区实时告警', icon: '🚨', defaultSize: { w: 260, h: 200 }, editable: ['title', 'rows'] },
  { key: 'intro', labelZh: '园区介绍', icon: 'ℹ️', defaultSize: { w: 320, h: 200 }, editable: ['title', 'text'] },
];
```

注意 `sisparkPanelTitle` 用到 `mergeSisparkPanels`，后者定义在同文件下方 —— 函数声明有提升，ES 模块下无问题；若 TS 报 "used before declaration" 则把 `sisparkPanelTitle` 移到 `mergeSisparkPanels` 之后。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/components/3d/annotations/sisparkScreen.test.ts`
Expected: PASS —— 新增 6 个用例 + 原有全部用例（含 `SISPARK_PANEL_FIELDS` 的 9 key 精确数组断言）均通过。

- [ ] **Step 5: 提交**

```bash
git add src/components/3d/annotations/sisparkScreen.ts src/components/3d/annotations/sisparkScreen.test.ts
git commit -m "$(cat <<'EOF'
feat(大屏): SISPARK 拆分组件数据模型（sispark-block 判定 + 面板元数据）

- SISPARK_BLOCK_STYLE / isSisparkBlock / sisparkBlockKeyOf 新增
- isSisparkScreen 语义与整屏替换规则一字不改（回归护栏用例锁定互斥）
- SisparkPanelFieldDef 补 icon / defaultSize / needsWeather
- sisparkPanelTitle 统一整屏卡片壳与单卡标题栏的标题取值

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: HUD 卡片几何与磁吸对齐纯函数模块

**Files:**
- Create: `src/components/3d/annotations/hudAlign.ts`
- Test: `src/components/3d/annotations/hudAlign.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `interface Rect { x: number; y: number; w: number; h: number }`、`interface Size { w: number; h: number }`
  - `interface AlignGuide { axis: 'x' | 'y'; pos: number; from: number; to: number }`
  - `interface AlignResult { x: number; y: number; guides: AlignGuide[] }`
  - `ALIGN_THRESHOLD = 6`、`GUIDE_EPSILON = 0.5`、`HUD_VIRTUAL_CANVAS = { w: 1280, h: 720 }`、`HUD_DEFAULT_SIZE = { w: 300, h: 190 }`、`HUD_SLOT_GAP = 12`
  - `nextFreeSlot(rects: readonly Rect[], size: Size): { x: number; y: number }`
  - `hudRectsOf(anns: readonly any[]): Rect[]`
  - `alignRect(moving: Rect, siblings: readonly Rect[], viewport: Size, threshold?: number): AlignResult`

- [ ] **Step 1: 写失败测试**

创建 `src/components/3d/annotations/hudAlign.test.ts`：

```ts
/**
 * hudAlign 纯逻辑单元测试
 *
 * 锁定三件事：
 *  - nextFreeSlot：连放不重叠、同列优先、列满换列、画布放不下时兜底
 *  - hudRectsOf：显式 hudX/hudY 优先、缺省走空位、编辑器与只读端同输入同输出
 *  - alignRect：6 种对齐、阈值边界、视口边、多参考线、去重、X/Y 独立
 */
import { describe, it, expect } from 'vitest';
import {
  ALIGN_THRESHOLD, HUD_DEFAULT_SIZE, HUD_SLOT_GAP,
  alignRect, nextFreeSlot, hudRectsOf, type Rect,
} from './hudAlign';

const r = (x: number, y: number, w = 300, h = 190): Rect => ({ x, y, w, h });
const V = { w: 1000, h: 800 };
const xGuides = (g: { axis: string }[]) => g.filter((x) => x.axis === 'x');
const yGuides = (g: { axis: string }[]) => g.filter((x) => x.axis === 'y');

describe('alignRect 磁吸对齐', () => {
  it('阈值常量与设计一致', () => {
    expect(ALIGN_THRESHOLD).toBe(6);
    expect(HUD_DEFAULT_SIZE).toEqual({ w: 300, h: 190 });
    expect(HUD_SLOT_GAP).toBe(12);
  });

  it('X：左边缘吸兄弟左边缘（位移 -4）', () => {
    const res = alignRect(r(104, 430), [r(100, 60)], V);
    expect(res.x).toBe(100);
    expect(res.y).toBe(430);
  });

  it('X：右边缘贴兄弟左边缘', () => {
    // 被拖右边缘 = 404+300 = 704，兄弟左边缘 = 700 → 位移 -4
    const res = alignRect(r(404, 430), [r(700, 60)], V);
    expect(res.x).toBe(400);
  });

  it('X：中线吸兄弟中线', () => {
    // 兄弟中心 = 700+150 = 850；被拖中心 = x+150 → 需 x=700
    const res = alignRect(r(703, 430), [r(700, 60)], V);
    expect(res.x).toBe(700);
  });

  it('Y：上边缘吸兄弟上边缘', () => {
    const res = alignRect(r(430, 64), [r(100, 60)], V);
    expect(res.y).toBe(60);
    expect(res.x).toBe(430);
  });

  it('Y：下边缘贴兄弟上边缘', () => {
    // 被拖下边缘 = 404+190 = 594，兄弟上边缘 = 590 → 位移 -4
    const res = alignRect(r(430, 404), [r(100, 590)], V);
    expect(res.y).toBe(400);
  });

  it('无兄弟时吸视口边：左边缘 → 0', () => {
    const res = alignRect(r(3, 430), [], V);
    expect(res.x).toBe(0);
  });

  it('无兄弟时吸视口边：右边缘 → 视口宽', () => {
    // 右边缘 = 697+300 = 997，视口宽 1000 → 位移 +3
    const res = alignRect(r(697, 430), [], V);
    expect(res.x).toBe(700);
  });

  it('无兄弟时吸视口中心', () => {
    // 中心 = x+150 → 需 x=350 使中心=500
    const res = alignRect(r(353, 430), [], V);
    expect(res.x).toBe(350);
  });

  it('阈值边界：恰好 6 命中，6.5 不命中', () => {
    expect(alignRect(r(106, 430), [r(100, 60)], V).x).toBe(100);
    expect(alignRect(r(106.5, 430), [r(100, 60)], V).x).toBe(106.5);
  });

  it('超出阈值的近距离也不吸（107 → 不动）', () => {
    expect(alignRect(r(107, 430), [r(100, 60)], V).x).toBe(107);
  });

  it('X/Y 独立：X 吸附不影响 Y', () => {
    const res = alignRect(r(104, 430), [r(100, 60)], V);
    expect(res.x).toBe(100);
    expect(res.y).toBe(430);
  });

  it('多参考线：吸附后仍对齐的多条线全部收集', () => {
    // 两张兄弟卡同列：x 三锚线 100/250/400；被拖 x=104 → 吸到 100，吸附后三锚线全中
    const res = alignRect(r(104, 500), [r(100, 60), r(100, 300)], V);
    expect(res.x).toBe(100);
    expect(xGuides(res.guides).map((g: any) => g.pos).sort((a: number, b: number) => a - b))
      .toEqual([100, 250, 400]);
  });

  it('参考线去重：同 axis+pos 只出一条', () => {
    const res = alignRect(r(104, 500), [r(100, 60), r(100, 300)], V);
    const xs = xGuides(res.guides).map((g: any) => g.pos);
    expect(new Set(xs).size).toBe(xs.length);
  });

  it('参考线跨度：兄弟参与时取双方在该轴上的并集范围', () => {
    const res = alignRect(r(104, 400), [r(100, 60)], V);
    const g = xGuides(res.guides).find((x: any) => x.pos === 100) as any;
    expect(g).toBeTruthy();
    expect(g.from).toBe(60);              // min(被拖 y=400, 兄弟 y=60)
    expect(g.to).toBe(590);               // max(400+190, 60+190)
  });

  it('参考线跨度：视口边参与时跨满视口', () => {
    const res = alignRect(r(3, 430), [], V);
    const g = xGuides(res.guides).find((x: any) => x.pos === 0) as any;
    expect(g).toBeTruthy();
    expect(g.from).toBe(0);
    expect(g.to).toBe(V.h);
  });

  it('远离任何锚线时不动、无参考线', () => {
    const res = alignRect(r(430, 430), [], V);
    expect(res.x).toBe(430);
    expect(res.y).toBe(430);
    expect(res.guides).toEqual([]);
  });

  it('空 siblings + 视口中心命中时 Y 也吸附（独立于 X）', () => {
    // 视口高 800 → 中心 400；被拖 y 中心 = x+95 → y=303 时中心 398，位移 +2
    const res = alignRect(r(430, 303), [], V);
    expect(res.y).toBe(305);
    expect(res.x).toBe(430);
  });
});

describe('nextFreeSlot 放置空位', () => {
  it('空列表 → 起始位 (28, 60)', () => {
    expect(nextFreeSlot([], { w: 300, h: 190 })).toEqual({ x: 28, y: 60 });
  });

  it('同列堆叠：第二张落在第一张下方并留间距', () => {
    expect(nextFreeSlot([r(28, 60)], { w: 300, h: 190 })).toEqual({ x: 28, y: 60 + 190 + HUD_SLOT_GAP });
  });

  it('优先复用最后一张卡所在列', () => {
    expect(nextFreeSlot([r(400, 60)], { w: 300, h: 190 })).toEqual({ x: 400, y: 262 });
  });

  it('列满换列', () => {
    // 190 高 + 12 间距，720-12 下限 → 该列只能放 y=60/262/464 三张
    const col = [r(28, 60), r(28, 262), r(28, 464)];
    const slot = nextFreeSlot(col, { w: 300, h: 190 });
    expect(slot.x).toBe(28 + 300 + HUD_SLOT_GAP);
    expect(slot.y).toBe(60);
  });

  it('返回的空位与所有已有矩形都不重叠', () => {
    const existing = [r(28, 60), r(28, 262), r(28, 464), r(400, 60)];
    const slot = nextFreeSlot(existing, { w: 300, h: 190 });
    const cand = { x: slot.x, y: slot.y, w: 300, h: 190 };
    for (const e of existing) {
      const hit = cand.x < e.x + e.w && e.x < cand.x + cand.w && cand.y < e.y + e.h && e.y < cand.y + cand.h;
      expect(hit).toBe(false);
    }
  });
});

describe('hudRectsOf 位置唯一真源', () => {
  it('显式 hudX/hudY 直接采用（含显式尺寸）', () => {
    expect(hudRectsOf([{ hudX: 500, hudY: 200, hudW: 320, hudH: 200 }]))
      .toEqual([{ x: 500, y: 200, w: 320, h: 200 }]);
  });

  it('缺省位置走空位计算，缺省尺寸取 HUD_DEFAULT_SIZE', () => {
    expect(hudRectsOf([{}])).toEqual([{ x: 28, y: 60, w: 300, h: 190 }]);
  });

  it('第二张缺省卡优先复用前一列的 x', () => {
    expect(hudRectsOf([{ hudX: 100, hudY: 60, hudW: 300, hudH: 190 }, {}]))
      .toEqual([{ x: 100, y: 60, w: 300, h: 190 }, { x: 100, y: 262, w: 300, h: 190 }]);
  });

  it('确定性：同输入两次调用结果完全一致（编辑器与只读端共用同一口径）', () => {
    const input = [{ hudX: 100, hudY: 60 }, {}, { hudW: 320, hudH: 200 }];
    expect(hudRectsOf(input)).toEqual(hudRectsOf(input));
  });

  it('脏数据容错：hudX 是字符串/NaN 时视为缺省', () => {
    expect(hudRectsOf([{ hudX: '120', hudY: 90 }])[0]).toEqual({ x: 28, y: 60, w: 300, h: 190 });
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/components/3d/annotations/hudAlign.test.ts`
Expected: FAIL —— `Failed to resolve import "./hudAlign"`。

- [ ] **Step 3: 实现**

创建 `src/components/3d/annotations/hudAlign.ts`：

```ts
/**
 * hudAlign - HUD 卡片几何与磁吸对齐（纯逻辑，无 React / DOM 依赖）
 *
 * ★ 两个职责：
 *   1. hudRectsOf / nextFreeSlot —— 卡片位置的**唯一真源**。编辑器 TwinBigScreen 与
 *      只读端 ReadonlyHudScreens 共用，消除两端既有的默认位置口径分叉
 *      （曾为 28+i*24 与 24+i*24），并解决"连放多张完全重叠"的问题。
 *   2. alignRect —— 拖动中的磁吸对齐 + 参考线（Figma 式：X/Y 独立求解、多线同时命中）。
 *
 * ★ 参照系：坐标为**容器相对**（与 hudX/hudY 落库口径一致），非 window。
 *
 * @date 2026-09-12（SISPARK 组件化拆分）
 */

export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
/** 一条对齐参考线：axis 轴上坐标为 pos，沿另一轴从 from 画到 to */
export interface AlignGuide { axis: 'x' | 'y'; pos: number; from: number; to: number }
export interface AlignResult { x: number; y: number; guides: AlignGuide[] }

/** 吸附近似阈值（像素） */
export const ALIGN_THRESHOLD = 6;
/** 参考线收集容差（吸附后判定"仍对齐"的容差） */
export const GUIDE_EPSILON = 0.5;
/** 空位计算所用虚拟画布（固定，避免 resize 导致已放置卡片跳位） */
export const HUD_VIRTUAL_CANVAS: Size = { w: 1280, h: 720 };
/** 卡片缺省尺寸（标注未显式指定 hudW/hudH 时） */
export const HUD_DEFAULT_SIZE: Size = { w: 300, h: 190 };
/** 列内卡片间距 */
export const HUD_SLOT_GAP = 12;

/** 空位计算的起始原点 */
const SLOT_ORIGIN = { x: 28, y: 60 };
const EPS = 1e-6;
/** 换列推进的保护上限（防病态输入死循环） */
const MAX_ADVANCE = 64;

type Axis = 'x' | 'y';

/** 某轴上的三条锚线：起始 / 中心 / 结束 */
function anchorsOf(r: Rect, axis: Axis): number[] {
  const start = axis === 'x' ? r.x : r.y;
  const size = axis === 'x' ? r.w : r.h;
  return [start, start + size / 2, start + size];
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * 计算不与现有矩形重叠的空位（固定虚拟画布内按列堆放）。
 * 优先复用最后一张卡所在的列（同列纵向堆叠 = 放置即对齐）；列满则右移一列。
 */
export function nextFreeSlot(rects: readonly Rect[], size: Size): { x: number; y: number } {
  const bottomLimit = HUD_VIRTUAL_CANVAS.h - HUD_SLOT_GAP;
  const rightLimit = HUD_VIRTUAL_CANVAS.w - HUD_SLOT_GAP;
  let colX = rects.length ? rects[rects.length - 1].x : SLOT_ORIGIN.x;
  for (let advance = 0; advance < MAX_ADVANCE; advance++) {
    const step = size.h + HUD_SLOT_GAP;
    for (let y = SLOT_ORIGIN.y; y + size.h <= bottomLimit; y += step) {
      const cand: Rect = { x: colX, y, w: size.w, h: size.h };
      if (!rects.some((r) => overlaps(cand, r))) return { x: colX, y };
    }
    const rightMost = rects.length ? Math.max(...rects.map((r) => r.x + r.w)) : colX + size.w;
    const nextX = Math.max(colX + size.w + HUD_SLOT_GAP, rightMost + HUD_SLOT_GAP);
    if (nextX + size.w > rightLimit) break;
    colX = nextX;
  }
  // ★ 防御性兜底：画布放不下时按已放置数量级联（不依赖调用方传入索引）
  return { x: SLOT_ORIGIN.x + rects.length * 24, y: SLOT_ORIGIN.y + rects.length * 20 };
}

/**
 * 整表一次算完所有 HUD 卡片矩形（position 唯一真源，编辑器与只读端共用）。
 * 自左向右单趟：显式 hudX/hudY 直接采用；缺省则 nextFreeSlot(已解析的矩形, 该卡尺寸)。
 */
export function hudRectsOf(anns: readonly any[]): Rect[] {
  const out: Rect[] = [];
  for (const a of anns) {
    const w = typeof a?.hudW === 'number' ? a.hudW : HUD_DEFAULT_SIZE.w;
    const h = typeof a?.hudH === 'number' ? a.hudH : HUD_DEFAULT_SIZE.h;
    if (typeof a?.hudX === 'number' && typeof a?.hudY === 'number') {
      out.push({ x: a.hudX, y: a.hudY, w, h });
    } else {
      const slot = nextFreeSlot(out, { w, h });
      out.push({ x: slot.x, y: slot.y, w, h });
    }
  }
  return out;
}

interface Target { pos: number; rect?: Rect }

function targetsOf(axis: Axis, siblings: readonly Rect[], viewport: Size): Target[] {
  const ts: Target[] = [];
  for (const s of siblings) for (const pos of anchorsOf(s, axis)) ts.push({ pos, rect: s });
  const span = axis === 'x' ? viewport.w : viewport.h;
  ts.push({ pos: 0 }, { pos: span / 2 }, { pos: span });
  return ts;
}

/** 取阈值内位移最小的吸附量；命中并列时取先出现的（保证确定性） */
function solveAxis(movingAnchors: number[], targets: readonly Target[], threshold: number): number {
  let best = 0;
  let bestAbs = Infinity;
  for (const m of movingAnchors) {
    for (const t of targets) {
      const d = t.pos - m;
      const ad = Math.abs(d);
      if (ad <= threshold && ad < bestAbs - EPS) { bestAbs = ad; best = d; }
    }
  }
  return Number.isFinite(bestAbs) ? best : 0;
}

/** 吸附后重扫：收集所有仍对齐的线（多参考线），同 axis+pos 去重 */
function collectGuides(
  axis: Axis, movingAnchors: number[], targets: readonly Target[], moving: Rect, viewport: Size,
): AlignGuide[] {
  const out: AlignGuide[] = [];
  const seen = new Set<string>();
  const loKey: 'x' | 'y' = axis === 'x' ? 'y' : 'x';
  const loSize: 'w' | 'h' = axis === 'x' ? 'h' : 'w';
  const span = axis === 'x' ? viewport.h : viewport.w;
  const movingStart = axis === 'x' ? moving.y : moving.x;
  for (const m of movingAnchors) {
    for (const t of targets) {
      if (Math.abs(t.pos - m) > GUIDE_EPSILON) continue;
      const key = `${axis}:${t.pos.toFixed(3)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const from = t.rect ? Math.min(movingStart, t.rect[loKey]) : 0;
      const to = t.rect ? Math.max(movingStart + moving[loSize], t.rect[loKey] + t.rect[loSize]) : span;
      out.push({ axis, pos: t.pos, from, to });
    }
  }
  return out;
}

/**
 * 拖动中的矩形吸附到兄弟卡片与视口边（X / Y 独立求解）。
 * ★ siblings 必须已排除被拖卡片自身——本函数按矩形计算，不识别 id。
 */
export function alignRect(
  moving: Rect,
  siblings: readonly Rect[],
  viewport: Size,
  threshold: number = ALIGN_THRESHOLD,
): AlignResult {
  const tx = targetsOf('x', siblings, viewport);
  const ty = targetsOf('y', siblings, viewport);
  const x = moving.x + solveAxis(anchorsOf(moving, 'x'), tx, threshold);
  const y = moving.y + solveAxis(anchorsOf(moving, 'y'), ty, threshold);
  const snapped: Rect = { ...moving, x, y };
  return {
    x, y,
    guides: [
      ...collectGuides('x', anchorsOf(snapped, 'x'), tx, snapped, viewport),
      ...collectGuides('y', anchorsOf(snapped, 'y'), ty, snapped, viewport),
    ],
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/components/3d/annotations/hudAlign.test.ts`
Expected: PASS —— 28 个用例全通过。

若「阈值边界：6.5 不命中」失败，检查 `solveAxis` 用的是 `<=` 而非 `<`；若「多参考线」数量不对，检查 `collectGuides` 传入的是**吸附后**的锚线。

- [ ] **Step 5: 提交**

```bash
git add src/components/3d/annotations/hudAlign.ts src/components/3d/annotations/hudAlign.test.ts
git commit -m "$(cat <<'EOF'
feat(大屏): HUD 卡片几何与磁吸对齐纯函数模块

- alignRect：X/Y 独立求解 + Figma 式多参考线 + 阈值边界锁定
- hudRectsOf/nextFreeSlot：卡片位置唯一真源，编辑器与只读端共用
- 固定 1280x720 虚拟画布算空位，resize 不会让已放置卡片跳位

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: 抽取 9 个块组件到共享注册表

**Files:**
- Create: `src/components/3d/annotations/sisparkBlocks.tsx`
- Test: `src/components/3d/annotations/sisparkBlocks.test.tsx`
- 只读参照（**本任务不改它**）：`src/components/3d/annotations/editor/SisparkScreenOverlay.tsx`

**Interfaces:**
- Consumes: Task 1 的 `SISPARK_PANEL_FIELDS`、`mergeSisparkPanels`、`buildLiveTimes`、`SisparkPanelPatch`
- Produces:
  - `interface SisparkBlockProps { patch?: SisparkPanelPatch; times?: string[]; weather?: ModelWeatherState & { city?: string }; isZh?: boolean }`
  - `interface SisparkBlockDef { key: string; labelZh: string; icon: string; defaultSize: { w: number; h: number }; needsWeather: boolean; render: (p: SisparkBlockProps) => React.ReactNode }`
  - `SISPARK_BLOCKS: SisparkBlockDef[]`（顺序 = `SISPARK_PANEL_FIELDS`）
  - `getSisparkBlock(key: string): SisparkBlockDef | undefined`
  - `SISPARK_FLOW_BLOCK_KEYS: ReadonlySet<string>`（值为 `peopleFlow` / `carFlow`，供宿主门控时钟）
  - `useSisparkClock(enabled?: boolean): { hhmm: string; today: string; live8: { times: string[] }; live6: { times: string[] } }`

**搬运总则（Read this first）**

本任务是把 `SisparkScreenOverlay.tsx` 里已经存在、已上线、已通过测试的渲染代码**逐元素保真**地搬到新模块。搬运时：

- **标签、内联样式对象、DOM 顺序一字不改**。唯一允许的改动是把字面量数据来源换成块自己的合并结果（如 `pw.values` 换成块内合并出的 `pw.values`，`live8.times` 换成注入的 `times`）。
- **块组件返回 fragment（`<>...</>`），不含外卡壳、不含内边距**。卡壳与内边距由宿主提供：整屏继续用它自己的 `Panel`/`Card`（左栏 `Panel` body 无额外 padding，`opsStats` 传 `bodyStyle={{ padding: '0 12px' }}`；右栏 `Card` body 统一 `padding: '0 12px 8px'`），HUD 卡用卡片自己的 body。
- 每个块**自己**调用 `mergeSisparkPanels` 合并自己的字段（写法见下方范式），**标题不归块管**（标题在宿主的卡壳/标题栏，由 Task 1 的 `sisparkPanelTitle` 取）。

- [ ] **Step 1: 写失败测试**

创建 `src/components/3d/annotations/sisparkBlocks.test.tsx`：

```tsx
/**
 * sisparkBlocks 块组件冒烟测试
 *
 * 目标：9 个块都能独立渲染（不依赖整屏覆盖层）；块自己的 patch 生效；
 *       天气类块按注入的 weather 状态走占位/真实数据分支（绝不回退模拟值）。
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { SISPARK_BLOCKS, getSisparkBlock, useSisparkClock } from './sisparkBlocks';
import { SISPARK_PANEL_FIELDS } from './sisparkScreen';

vi.mock('echarts', () => ({
  init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} }),
  getInstanceByDom: () => null,
  graphic: { LinearGradient: class LinearGradient {} },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function mount(host: HTMLElement, node: React.ReactNode) {
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
    await new Promise((r) => setTimeout(r, 20));
  });
  return { root, unmount: () => act(() => root.unmount()) };
}

const emptyWeather = { status: 'idle', data: null } as any;

describe('SISPARK_BLOCKS 注册表', () => {
  it('9 个块与 SISPARK_PANEL_FIELDS 一一对应且顺序一致', () => {
    expect(SISPARK_BLOCKS.map((b) => b.key)).toEqual(SISPARK_PANEL_FIELDS.map((f) => f.key));
  });

  it('每项都有中文名/图标/非零默认尺寸/可渲染函数', () => {
    for (const b of SISPARK_BLOCKS) {
      expect(b.labelZh.length).toBeGreaterThan(0);
      expect(b.icon.length).toBeGreaterThan(0);
      expect(b.defaultSize.w).toBeGreaterThan(0);
      expect(b.defaultSize.h).toBeGreaterThan(0);
      expect(typeof b.render).toBe('function');
    }
  });

  it('getSisparkBlock 命中与未命中', () => {
    expect(getSisparkBlock('peopleFlow')?.labelZh).toBe('园区当日人流数据');
    expect(getSisparkBlock('nope')).toBeUndefined();
  });
});

describe('块独立渲染', () => {
  let host: HTMLElement;
  afterEach(() => { document.body.innerHTML = ''; });

  it('9 个块逐个渲染不抛错（不依赖整屏宿主）', async () => {
    for (const b of SISPARK_BLOCKS) {
      host = document.createElement('div');
      document.body.appendChild(host);
      const { unmount } = await mount(host,
        <div style={{ position: 'relative', width: 320, height: 200 }}>
          {b.render({ times: ['09:00', '10:00'], weather: emptyWeather, isZh: true })}
        </div>);
      expect(host.textContent !== undefined).toBe(true);
      unmount();
    }
  });

  it('人流块使用注入的 times（不依赖内部时钟）', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const PeopleFlow = getSisparkBlock('peopleFlow')!;
    const { unmount } = await mount(host,
      <div style={{ position: 'relative', width: 320, height: 200 }}>
        {PeopleFlow.render({ times: ['09:00', '09:30', '10:00'], isZh: true })}
      </div>);
    // 脚注直接由注入的 times 派生（X轴:起点-终点）
    expect(host.textContent || '').toContain('09:00-10:00');
    unmount();
  });

  it('介绍块渲染 patch.text', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const Intro = getSisparkBlock('intro')!;
    const { unmount } = await mount(host,
      <div style={{ position: 'relative', width: 320, height: 200 }}>
        {Intro.render({ patch: { text: '自定义介绍段落' }, isZh: true })}
      </div>);
    expect(host.textContent || '').toContain('自定义介绍段落');
    unmount();
  });

  it('天气块：无数据 → -- 占位 + 提示，且绝不出现模拟 24°C', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const Weather = getSisparkBlock('weather')!;
    const { unmount } = await mount(host,
      <div style={{ position: 'relative', width: 300, height: 180 }}>
        {Weather.render({ weather: { status: 'empty', data: null } as any, isZh: true })}
      </div>);
    const text = host.textContent || '';
    expect(text).toContain('--');
    expect(text).toContain('请为该模型设置天气地区');
    expect(text).not.toContain('24°C');
    unmount();
  });

  it('天气块：有数据 → 显示真实温度', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const Weather = getSisparkBlock('weather')!;
    const { unmount } = await mount(host,
      <div style={{ position: 'relative', width: 300, height: 180 }}>
        {Weather.render({
          weather: {
            status: 'ok', city: '苏州',
            data: {
              city: '苏州',
              current: { temperature: 24.1, humidity: 62, apparent: 25, pressure: 1013, wind_speed: 2.8, uv_index: 3, weather_code: 2, is_day: 1 },
              daily: [{ date: '2026-09-12', weather_code: 2, t_max: 26, t_min: 21 }],
              air: { aqi: 35, pm25: 12 },
            },
          } as any,
          isZh: true,
        })}
      </div>);
    const text = host.textContent || '';
    expect(text).toContain('24.1');
    expect(text).toContain('多云');
    unmount();
  });

  it('环境块：有数据 → 真实湿度/风速/气压，无数据 → 全 --', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const Env = getSisparkBlock('env')!;
    const withData = await mount(host,
      <div style={{ position: 'relative', width: 300, height: 180 }}>
        {Env.render({
          weather: {
            status: 'ok',
            data: {
              city: '苏州',
              current: { temperature: 24.1, humidity: 62, apparent: 25, pressure: 1013, wind_speed: 2.8, uv_index: 3, weather_code: 2, is_day: 1 },
              daily: [], air: { aqi: 35, pm25: 12 },
            },
          } as any,
          isZh: true,
        })}
      </div>);
    const text = host.textContent || '';
    expect(text).toContain('62%');
    expect(text).toContain('2.8m/s');
    expect(text).toContain('1013hPa');
    withData.unmount();
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    const noData = await mount(host,
      <div style={{ position: 'relative', width: 300, height: 180 }}>
        {Env.render({ weather: emptyWeather, isZh: true })}
      </div>);
    expect((host.textContent || '').match(/--/g)?.length).toBeGreaterThanOrEqual(6);
    noData.unmount();
  });

  it('useSisparkClock(enabled=false) 不推进时钟（供非时间类块门控）', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const Probe: React.FC = () => {
      const { hhmm } = useSisparkClock(false);
      return <span>{hhmm}</span>;
    };
    const { unmount } = await mount(host, <Probe />);
    const before = host.textContent;
    await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
    expect(host.textContent).toBe(before);
    unmount();
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/components/3d/annotations/sisparkBlocks.test.tsx`
Expected: FAIL —— `Failed to resolve import "./sisparkBlocks"`。

- [ ] **Step 3: 实现 —— 模块骨架（新写）**

创建 `src/components/3d/annotations/sisparkBlocks.tsx` 的头部与骨架：

```tsx
/**
 * sisparkBlocks - SISPARK 9 个面板块的共享渲染注册表（整屏与单卡共用的单一真源）
 *
 * ★ 背景：片区分拆后，同一块内容既要能作为「整屏覆盖层」左右栏里的一格渲染，
 *   也要能作为「独立 HUD 卡片」单独渲染。两份实现必然漂移，因此 9 块的渲染
 *   在此唯一化：SisparkScreenOverlay 组合它们，HudScreenCard/ReadonlyHudScreens
 *   渲染其中一块。
 * ★ 契约：块 render 返回 **fragment（内容体）**，不含外卡壳与内边距；
 *   标题不归块管（宿主用 sisparkPanelTitle 取值渲染在卡壳/标题栏上）；
 *   天气数据与实时时间轴由宿主**单次获取后注入**（useModelWeather 无缓存，
 *   逐块自取会让整屏从 1 次请求变 3 次）。
 *
 * @date 2026-09-12（SISPARK 组件化拆分）
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  PEOPLE_FLOW, CAR_FLOW, INDUSTRY_SHARE, OPS_STATS,
  PARK_ALERTS, PARK_INTRO, PANEL_FOOTNOTE,
} from './sisparkMockData';
import {
  buildLiveTimes, mergeSisparkPanels, SISPARK_PANEL_FIELDS,
  type SisparkPanelPatch,
} from './sisparkScreen';
import { weatherInfo, aqiLevel, uvLevel, type ModelWeatherState } from './useModelWeather';
```

接着**原样搬入**主题常量（源：`SisparkScreenOverlay.tsx:29-51`）：

```tsx
/* ============ 主题常量（对齐参照页 HUD：黑玻璃毛玻璃 + 白框 + 青蓝 accent） ============ */

const PANEL_BG = 'rgba(0, 0, 0, 0.3)';
const PANEL_BORDER = '1px solid rgba(255, 255, 255, 0.15)';
const PANEL_BLUR = 'blur(12px)';
const PANEL_RADIUS = 10;
const CARD_SHADOW = '0 4px 12px rgba(0,0,0,0.2)';
const TITLE_COLOR = '#ffffff';
const VALUE_COLOR = '#ffffff';
const SUB_TEXT = 'rgba(255,255,255,0.6)';
const ACCENT = '#00ccff';
/** 正常/警示值色（参照：正常 #00ffcc、状态/告警计数 #ffdd44） */
const OK_COLOR = '#00ffcc';
const WARN_COLOR = '#ffdd44';
/** 折线色：人流 #00d4ff / 车流 #4ecdc4（参照 drawHourlyLineChart） */
const FLOW_COLOR = '#00d4ff';
const CAR_COLOR = '#4ecdc4';
/** 产业占比图例兜底配色（参照 drawDonutChart：AI研发-智能制造-大数据-其他） */
const SHARE_COLORS = ['#00d4ff', '#4ecdc4', '#88ddff', '#6688cc'];
const FONT_FAMILY = "'Microsoft YaHei', 'Segoe UI', system-ui, sans-serif";
/** 产业占比兜底 items（模块级常量：引用稳定，供 shareItems useMemo 锁定引用，
 *  避免每秒 render 重建 → DonutLegend effect 每秒 setOption(notMerge) 重播动画） */
const INDUSTRY_SHARE_ITEMS = INDUSTRY_SHARE.map((x) => ({ name: x.name, value: x.value }));
```

> `PANEL_BG` / `PANEL_BORDER` / `PANEL_BLUR` / `PANEL_RADIUS` / `CARD_SHADOW` / `TITLE_COLOR` / `ACCENT` / `FONT_FAMILY` 由 SisparkScreenOverlay 继续持有（它的顶栏与卡壳要用），本模块只保留块内用到的。**实现时以 TS 的未使用变量报错为准裁剪**，不要留下未使用的常量。

再**原样搬入**块级私有件：

| 搬入 | 源（`SisparkScreenOverlay.tsx`） |
|---|---|
| `ChartNote` | 第 69-71 行 |
| `AreaChart` | 第 90-139 行 |
| `OpsRow` | 第 142-149 行 |
| `DonutLegend` | 第 373-412 行 |

（`cardShell` 54-60 / `cardHead` 63-66 / `Panel` 74-79 / `Card` 82-87 **留在 overlay**，它们是卡壳，不进本模块。）

然后写类型、时钟 hook 与注册表：

```tsx
/* ============ 类型 / 时钟 / 注册表 ============ */

export interface SisparkBlockProps {
  /** 该块的 sisparkPanels[key] */
  patch?: SisparkPanelPatch;
  /** 人流/车流：宿主注入的实时时间轴（保持"分钟级重建、防动画重播"语义） */
  times?: string[];
  /** 天气/预报/环境：宿主单次获取后注入（勿在块内调用 useModelWeather） */
  weather?: ModelWeatherState & { city?: string };
  isZh?: boolean;
}

export interface SisparkBlockDef {
  key: string;
  labelZh: string;
  icon: string;
  defaultSize: { w: number; h: number };
  needsWeather: boolean;
  render: (p: SisparkBlockProps) => React.ReactNode;
}

/** 消费实时时间轴的块（宿主据此门控时钟，避免非时间类卡片白跑 1Hz 定时器） */
export const SISPARK_FLOW_BLOCK_KEYS: ReadonlySet<string> = new Set(['peopleFlow', 'carFlow']);

/**
 * 块用时钟：1Hz 走字；live8/live6 以「分钟级 hhmm」为 memo 依赖重建，
 * 避免逐秒新建 times 数组 → 图表每秒重播动画（历史已修缺陷，勿退化）。
 * enabled=false 时不起定时器（时钟冻结在挂载时刻），供不消费时间轴的块使用。
 */
export function useSisparkClock(enabled = true) {
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, [enabled]);
  const hhmm = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
  const liveKey = hhmm;
  const live8 = useMemo(() => buildLiveTimes(8, clock), [liveKey]);
  const live6 = useMemo(() => buildLiveTimes(6, clock), [liveKey]);
  return { hhmm, today: live8.dateLabel, live8, live6 };
}

/** markArea 双段（时刻越界（0 点前单点）则跳过，不产生越界 band） */
function bandOf(times: string[], name: string, i: number, j: number): [string, string, string] | null {
  return times[i] && times[j] ? [name, times[i], times[j]] : null;
}

/** 图表脚注（参照"X轴：08-20时 | Y轴：人次"格式；实时轴 = 09:00 → 当前时刻） */
function flowNoteOf(times: string[], unit: string): string {
  return `X轴:${times[0] ?? '09:00'}-${times[times.length - 1] ?? ''} | Y轴:${unit}`;
}

const RENDERERS: Record<string, (p: SisparkBlockProps) => React.ReactNode> = {
  peopleFlow: (p) => <PeopleFlowBlock {...p} />,
  carFlow: (p) => <CarFlowBlock {...p} />,
  industryShare: (p) => <IndustryShareBlock {...p} />,
  opsStats: (p) => <OpsStatsBlock {...p} />,
  weather: (p) => <WeatherBlock {...p} />,
  forecast: (p) => <ForecastBlock {...p} />,
  env: (p) => <EnvBlock {...p} />,
  alerts: (p) => <AlertsBlock {...p} />,
  intro: (p) => <IntroBlock {...p} />,
};

/**
 * 9 块注册表（顺序 = SISPARK_PANEL_FIELDS）。
 * 中文名/图标/尺寸/needsWeather 一律从 SISPARK_PANEL_FIELDS 派生，杜绝两处漂移。
 */
export const SISPARK_BLOCKS: SisparkBlockDef[] = SISPARK_PANEL_FIELDS.map((f) => ({
  key: f.key,
  labelZh: f.labelZh,
  icon: f.icon,
  defaultSize: f.defaultSize,
  needsWeather: !!f.needsWeather,
  render: RENDERERS[f.key],
}));

export function getSisparkBlock(key: string): SisparkBlockDef | undefined {
  return SISPARK_BLOCKS.find((b) => b.key === key);
}
```

- [ ] **Step 4: 实现 —— 两个完整范式块**

`PeopleFlowBlock`（**图表类块的完整范式**：绝对定位容器 + 注入 times + 块内派生 bands/脚注）：

```tsx
/* ============ 块 1：园区当日人流数据 ============ */

export const PeopleFlowBlock: React.FC<SisparkBlockProps> = ({ patch, times = [] }) => {
  const pw = mergeSisparkPanels({ peopleFlow: patch }, 'peopleFlow', {
    title: '园区当日人流数据', values: PEOPLE_FLOW.values,
  });
  // ★ bands 由注入的 times 派生：times 仅在整分钟变更 → 不会逐秒重播动画
  const bands = useMemo(
    () => [bandOf(times, '41', 2, 3), bandOf(times, '59', 5, 6)]
      .filter((x): x is [string, string, string] => !!x),
    [times],
  );
  // ★ 脚注单位在源文件里是硬编码中文（SisparkScreenOverlay.tsx:236 的 '人次'），
  //   不得新增 isZh 分支 —— markup-faithful 只搬运源文件**已有**的分支。
  const note = flowNoteOf(times, '人次');
  return (
    <>
      {/* ★ 多根块返回 fragment，**不套 wrapper div** —— 源文件里 `position:relative` 的盒子
          是 Panel/Card 的 body、由宿主提供（SisparkScreenOverlay.tsx:77 / :85；HUD 卡侧由
          卡片 body 提供），块自造 wrapper 会让组装结果多出源文件没有的节点。
          DOM 顺序保持：图表绝对定位在前、脚注常规流在后（与拆分前逐节点一致）。 */}
      <AreaChart values={pw.values ?? PEOPLE_FLOW.values} times={times} color={FLOW_COLOR} bands={bands} />
      <ChartNote text={note} />
    </>
  );
};
```

`IntroBlock`（**普通流块的完整范式**）：

```tsx
/* ============ 块 9：园区介绍 ============ */

export const IntroBlock: React.FC<SisparkBlockProps> = ({ patch }) => {
  const iw = mergeSisparkPanels({ intro: patch }, 'intro', {
    title: '园区介绍', text: PARK_INTRO,
  });
  return (
    <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.9)', lineHeight: 1.7, textAlign: 'justify' }}>
      {iw.text ?? ''}
    </div>
  );
};
```

> `isZh` 的文案分支：拆分前整屏是纯中文硬编码（无 isZh 分支），**保持原样**，不要新增 i18n 分支——`isZh` 仅用于少数已有分支（本规范中天气提示文案已带 isZh 分支，照搬即可）。

- [ ] **Step 5: 实现 —— 其余 7 个块（照搬运表）**

每个块的结构与上面两个范式完全同形：`const x = mergeSisparkPanels({ <key>: patch }, '<key>', { title: '<labelZh>', <字段>: <mock 默认> })`，然后渲染搬运过来的 JSX。**7 个新组件全部要 `export`**（Task 4 的整屏逐个具名引用它们）。

| 块组件 | JSX 源（`SisparkScreenOverlay.tsx` 行） | 需搬入块内的派生逻辑（源行） | 注入 prop |
|---|---|---|---|
| `CarFlowBlock` | 278-279 | `bands`（231-234，改用注入 `times`）；`flowNoteOf(times, '车次')`（237） | `times`、`patch` |
| `IndustryShareBlock` | 283 | `isw` 合并（176）；`shareItems`（218-221，用 `INDUSTRY_SHARE_ITEMS` 作稳定兜底） | `patch` |
| `OpsStatsBlock` | 287-292 | `ow` 合并（177）；`opsRows`（239，含 icon 容错）；`PANEL_FOOTNOTE` 脚注（290-292） | `patch` |
| `WeatherBlock` | 300-321 | `{ status, data, city }` 取自已注入的 `weather`；`w = data ? weatherInfo(data.current.weather_code) : null`（186）；`weatherHint`（187-191）；`today`/`hhmm`（**块内自起 `useSisparkClock(true)`**，用于 `{today} {hhmm}` 那行） | `weather`、`patch`（仅标题，块内不用） |
| `ForecastBlock` | 326-336 | `forecastCells`（193-203，数据源由 `useModelWeather` 改为注入的 `weather.data`） | `weather` |
| `EnvBlock` | 341-348 | `envValues`（205-214，同样改用注入数据）；`ENV_LABELS`（215，保留为块内模块级常量） | `weather` |
| `AlertsBlock` | 353-359 | `aw` 合并（178）；渲染 `(aw.rows ?? [])` | `patch` |

搬运时的**唯一改写规则**：

1. `live8.times` → `times`（人流/车流），`live6.times` → `times`（车流）。
2. `peopleBands` / `carBands` → 块内 `bands`（用 `bandOf` 派生，依赖 `times`）。
3. `flowNote` / `carNote` → 块内 `flowNoteOf(times, '人次' | '车次')`。
4. `data`（来自 `useModelWeather`）→ `weather?.data ?? null`；`status` → `weather?.status ?? 'idle'`。
5. `pw` / `cw` / `isw` / `ow` / `aw` / `iw` 的 `mergeSisparkPanels(...)` 调用**照搬进来**，把 `panels` 换成 `{ <key>: patch }`。
6. `ww` / `fw` / `ew`（天气三块的合并）**不需要**——它们只有标题可编辑，标题由宿主渲染；块内直接读 `weather`。

搬完后 `SisparkScreenOverlay.tsx` **保持完全不动**（本任务只新增文件），因此它的现有测试必须继续全绿。

- [ ] **Step 6: 运行测试确认通过**

Run: `npx vitest run src/components/3d/annotations/sisparkBlocks.test.tsx src/components/3d/annotations/editor/SisparkScreenOverlay.test.tsx`
Expected: PASS —— 新模块 10 个用例通过，且 **SisparkScreenOverlay 的全部既有用例仍然通过**（本任务没动它，这是"零漂移"的第一道证据）。

- [ ] **Step 7: 提交**

```bash
git add src/components/3d/annotations/sisparkBlocks.tsx src/components/3d/annotations/sisparkBlocks.test.tsx
git commit -m "$(cat <<'EOF'
feat(大屏): 抽取 SISPARK 9 个面板块为共享渲染注册表

- sisparkBlocks.tsx：9 块 + 注册表 + 块用时钟 hook（整屏与单卡单一真源）
- 块返回内容 fragment；标题由宿主取；天气与时间轴由宿主注入
- 逐元素保真搬运（标签/样式/DOM 顺序不变），本任务不改整屏文件

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: 整屏覆盖层改为组合注册表（行为保持）

**Files:**
- Modify: `src/components/3d/annotations/editor/SisparkScreenOverlay.tsx`
- Test: `src/components/3d/annotations/editor/SisparkScreenOverlay.test.tsx`（**一行都不改**，作为零漂移护栏）

**Interfaces:**
- Consumes: Task 1 的 `sisparkPanelTitle`；Task 3 的 `SISPARK_BLOCKS`、`getSisparkBlock`、`useSisparkClock`
- Produces: 无新导出（`SisparkScreenOverlay` 对外 props 不变：`{ panels?, weatherModelId?, isZh? }`）

- [ ] **Step 1: 先跑一次护栏测试建立基线**

Run: `npx vitest run src/components/3d/annotations/editor/SisparkScreenOverlay.test.tsx`
Expected: PASS（实测 8 个用例）。**记下通过数**，改造后必须仍是同样的用例全绿。

- [ ] **Step 2: 改造组件体**

把 `SisparkScreenOverlay.tsx` 中：

- **删除**已搬到 `sisparkBlocks.tsx` 的内容：`ChartNote`(69-71)、`AreaChart`(90-139)、`OpsRow`(142-149)、`DonutLegend`(373-412)、以及 theme 常量里只被块使用的部分（保留顶栏/卡壳仍用的 `PANEL_BG`/`PANEL_BORDER`/`PANEL_BLUR`/`CARD_SHADOW`/`ACCENT`/`FONT_FAMILY`；是否保留以 TS 未使用报错为准）。
- **保留**：`cardShell`、`cardHead`、`Panel`、`Card`（它们是卡壳）。
- **删除**组件内的 9 处 `mergeSisparkPanels` 调用（174-182）、`shareItems`（218-221）、`peopleBands`/`carBands`（227-234）、`flowNote`/`carNote`（236-237）、`opsRows`（239）、`forecastCells`（193-203）、`envValues`/`ENV_LABELS`（205-215）、`weatherHint`/`w`（186-191）——这些全部下沉到块内。
- **保留**：顶栏时钟与 `live8`/`live6`（改用 Task 3 的 hook 或保留原有写法，**只要 memo 依赖仍是分钟级 `hhmm`**）、`today`、`hhmm`、`useModelWeather` 单次调用、`data-testid`、`pointerEvents:'none'`、移动端媒体查询。

两列容器的**结构、行号顺序、`flexGrow`、`bodyStyle` 一字不改**，只把每个卡壳的**子元素**换成块组件，标题改用 `sisparkPanelTitle`。左栏：

```tsx
{/* ===== 左列：4 块看板（16px / 280px / gap 12，参照） ===== */}
<div style={{ position: 'absolute', left: 16, top: 70, bottom: 16, width: 280, display: 'flex', flexDirection: 'column', gap: 12, zIndex: 2 }}>
  <Panel icon="👥" title={sisparkPanelTitle(panels, 'peopleFlow', '园区当日人流数据')} flexGrow={1.22}>
    <PeopleFlowBlock patch={panels.peopleFlow} times={live8.times} />
  </Panel>

  <Panel icon="🚗" title={sisparkPanelTitle(panels, 'carFlow', '园区当日车流数据')} flexGrow={1.05}>
    <CarFlowBlock patch={panels.carFlow} times={live6.times} />
  </Panel>

  <Panel icon="💰" title={sisparkPanelTitle(panels, 'industryShare', '园区产业收入占比')} flexGrow={1.28}>
    <IndustryShareBlock patch={panels.industryShare} />
  </Panel>

  <Panel icon="📊" title={sisparkPanelTitle(panels, 'opsStats', '实时运营数据')} flexGrow={1.2} bodyStyle={{ padding: '0 12px' }}>
    <OpsStatsBlock patch={panels.opsStats} />
  </Panel>
</div>
```

右栏：

```tsx
{/* ===== 右列：5 块卡片（16px / 280px / gap 12，参照） ===== */}
<div style={{ position: 'absolute', right: 16, top: 70, bottom: 16, width: 280, display: 'flex', flexDirection: 'column', gap: 12, zIndex: 2 }}>
  <Card flexGrow={0.95} icon="⛅" title={sisparkPanelTitle(panels, 'weather', '今日天气')}>
    {/* ★ 必须透传 isZh：WeatherBlock 的占位文案分支 `isZh ? 中文 : 英文`，签名无默认值 →
        不透传时 undefined 为假 → 默认中文场景会渲染成英文（既有护栏用例正断言中文）。 */}
    <WeatherBlock weather={weather} isZh={isZh} />
  </Card>

  <Card flexGrow={1.05} icon="📅" title={sisparkPanelTitle(panels, 'forecast', '园区未来5日日预报')}>
    <ForecastBlock weather={weather} />
  </Card>

  <Card flexGrow={1.08} icon="🌍" title={sisparkPanelTitle(panels, 'env', '环境实时监测')}>
    <EnvBlock weather={weather} />
  </Card>

  <Card flexGrow={1.18} icon="🚨" title={sisparkPanelTitle(panels, 'alerts', '园区实时告警')}>
    <AlertsBlock patch={panels.alerts} />
  </Card>

  <Card flexGrow={1.2} icon="ℹ️" title={sisparkPanelTitle(panels, 'intro', '园区介绍')}>
    <IntroBlock patch={panels.intro} />
  </Card>
</div>
```

其中 `weather` 变量来自组件内**唯一一次** `const weather = useModelWeather(weatherModelId);`（原第 185 行那处，改个变量名或直接复用原 `{ status, data, city }` 解构后组装成对象传入）。

`panels` 的默认值保持 `panels = {}`（原第 157 行）——块内 `mergeSisparkPanels` 与 `sisparkPanelTitle` 都能容忍 `undefined` 字段。

整屏需要的新 import（同时**剪掉**改造后不再使用的旧 import，如 `mergeSisparkPanels` —— 以 TS 未使用报错为准）：

```tsx
import { sisparkPanelTitle } from '../sisparkScreen';
import {
  PeopleFlowBlock, CarFlowBlock, IndustryShareBlock, OpsStatsBlock,
  WeatherBlock, ForecastBlock, EnvBlock, AlertsBlock, IntroBlock,
} from '../sisparkBlocks';
```

因此 Task 3 必须把 9 个块组件**逐个具名导出**（`export const PeopleFlowBlock: React.FC<SisparkBlockProps> = ...`），不能只导出注册表。

> 若把 9 个块都从 `sisparkBlocks.tsx` 具名导出显得冗长，可在该模块额外导出 `SISPARK_BLOCKS` 的 `render` 复用（`getSisparkBlock('peopleFlow')!.render({...})`）。**但推荐具名导出**：整屏的可读性优先，且类型检查能捕获 key 拼写错误。

- [ ] **Step 3: 运行护栏测试确认通过**

Run: `npx vitest run src/components/3d/annotations/editor/SisparkScreenOverlay.test.tsx`
Expected: PASS —— **与 Step 1 完全相同的用例数全绿，测试文件零改动**。这是"整屏零漂移"的核心证据。

若有失败，最可能的三个原因（按概率）：
1. `weatherHint` / `'--'` 占位文案没搬进天气块 → 检查 `WeatherBlock` 是否复刻了 `status === 'empty'` 分支；
2. 天气三块仍显示模拟值 → 检查是否误把 `WEATHER`/`FORECAST`/`ENV_MONITORING` 当兜底；
3. 顶栏 `今天 <date>` 消失 → 检查 `today` 是否仍来自 `buildLiveTimes` 的 `dateLabel`。

- [ ] **Step 4: 跑一次相关的全量测试**

Run: `npx vitest run`
Expected: PASS —— 全部既有用例 + Task 1/2/3 新增用例通过（预估 300+ 用例）。

- [ ] **Step 5: 提交**

```bash
git add src/components/3d/annotations/editor/SisparkScreenOverlay.tsx
git commit -m "$(cat <<'EOF'
refactor(大屏): 整屏覆盖层改为组合块注册表（行为与外观保持）

- 删除已下沉到 sisparkBlocks 的图表/行/图例与 9 处合并派生
- 卡壳、列结构、flexGrow、bodyStyle、指针与媒体查询一字不改
- 标题统一走 sisparkPanelTitle；天气仍单次获取后注入
- SisparkScreenOverlay.test.tsx 零改动全绿（零漂移护栏）

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: store action `addSisparkBlock`

**Files:**
- Modify: `src/components/3d/annotations/editor/editorStore.tsx`（接口声明在第 217 行附近，实现紧跟 `addSisparkScreen` 之后，约第 1166 行）
- Test: `src/components/3d/annotations/editor/editorStore.sispark.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `SISPARK_BLOCK_STYLE`、`SISPARK_PANEL_FIELDS`
- Produces: `addSisparkBlock(panelKey: string, pos?: { x: number; y: number }): void`（store action；`pos` 省略时留空 `hudX/hudY`，交给 `hudRectsOf` 的空位计算，见 Task 8）

- [ ] **Step 1: 写失败测试**

把 `src/components/3d/annotations/editor/editorStore.sispark.test.ts` 第 10 行已有的

```ts
import { isSisparkScreen } from '../sisparkScreen';
```

改为

```ts
import { isSisparkScreen, isSisparkBlock, SISPARK_BLOCK_STYLE } from '../sisparkScreen';
```

（**该文件已导入 `isSisparkScreen`，别再写第二遍**。）然后在文件末尾追加用例：

```ts
describe('editorStore.addSisparkBlock', () => {
  it('创建 SISPARK 拆分组件：hud 屏 + sispark-block + sisparkPanel，并被选中', () => {
    const s = makeStore();
    s.getState().setAnnotations([{ id: 'p1', type: 'pin', position: [0, 0, 0] } as any]);
    s.getState().addSisparkBlock('peopleFlow');
    const after = s.getState().annotations as any[];
    const blocks = after.filter((a) => isSisparkBlock(a));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      type: 'screen', screenMode: 'hud',
      screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: 'peopleFlow',
      title: '园区当日人流数据',
    });
    expect(s.getState().selectedIds.has(blocks[0].id)).toBe(true);
    expect(after).toHaveLength(2);
  });

  it('hudW/hudH 取注册表默认尺寸', () => {
    const s = makeStore();
    s.getState().setAnnotations([]);
    s.getState().addSisparkBlock('forecast');
    const b = (s.getState().annotations as any[]).find((a) => isSisparkBlock(a));
    expect(b.hudW).toBe(380);
    expect(b.hudH).toBe(170);
  });

  it('不触碰已有整屏大屏（组件与整屏互不干扰）', () => {
    const s = makeStore();
    s.getState().setAnnotations([]);
    s.getState().addSisparkScreen();
    const screenId = (s.getState().annotations as any[]).find((a) => isSisparkScreen(a)).id;
    s.getState().addSisparkBlock('intro');
    const after = s.getState().annotations as any[];
    expect(after.filter((a) => isSisparkScreen(a))).toHaveLength(1);
    expect(after.some((a) => a.id === screenId)).toBe(true);
    expect(after.filter((a) => isSisparkBlock(a))).toHaveLength(1);
  });

  it('允许重复创建同种块（与单块看板一致）', () => {
    const s = makeStore();
    s.getState().setAnnotations([]);
    s.getState().addSisparkBlock('alerts');
    s.getState().addSisparkBlock('alerts');
    const after = s.getState().annotations as any[];
    expect(after.filter((a) => isSisparkBlock(a))).toHaveLength(2);
    expect(new Set(after.map((a: any) => a.id)).size).toBe(2);
  });

  it('显式 pos 直接写入 hudX/hudY；缺省则两者都不写（留给空位计算）', () => {
    const s = makeStore();
    s.getState().setAnnotations([]);
    s.getState().addSisparkBlock('env', { x: 333, y: 222 });
    const withPos = (s.getState().annotations as any[]).find((a) => isSisparkBlock(a));
    expect(withPos.hudX).toBe(333);
    expect(withPos.hudY).toBe(222);

    s.getState().addSisparkBlock('intro');
    const noPos = (s.getState().annotations as any[]).filter((a) => isSisparkBlock(a)).pop();
    expect(noPos.hudX).toBeUndefined();
    expect(noPos.hudY).toBeUndefined();
  });

  it('未知 panelKey 不创建（防御：避免产出无法渲染的块）', () => {
    const s = makeStore();
    s.getState().setAnnotations([]);
    s.getState().addSisparkBlock('nope');
    expect(s.getState().annotations).toHaveLength(0);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/components/3d/annotations/editor/editorStore.sispark.test.ts`
Expected: FAIL —— `s.getState().addSisparkBlock is not a function`。

- [ ] **Step 3: 实现**

在 `editorStore.tsx` 的接口声明区（第 217 行 `addSisparkScreen: () => void;` 之后）加：

```ts
  addSisparkBlock: (panelKey: string, pos?: { x: number; y: number }) => void;
```

在 store 实现的 `addSisparkScreen` 之后（第 1165 行附近）加：

```ts
      /**
       * ★ 园区大屏拆分组件（SISPARK 单块）：独立 HUD 卡片，与整屏互不干扰。
       *   位置缺省时不写 hudX/hudY —— 交给 hudAlign.hudRectsOf 的空位计算（放置即对齐）。
       */
      addSisparkBlock: (panelKey, pos) => {
        const field = SISPARK_PANEL_FIELDS.find((f) => f.key === panelKey);
        if (!field) return; // 防御：未知 key 不产出无法渲染的块
        const s = get();
        const id = `sispark-block-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const ann: any = {
          id, type: 'screen', title: field.labelZh,
          screenMode: 'hud', screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: panelKey,
          hudW: field.defaultSize.w, hudH: field.defaultSize.h,
          position: [0, 0, 0], color: '#3b82f6', size: 24, visible: true, locked: false,
          status: 'todo', order: s.annotations.length, number: s.annotations.length + 1,
        };
        if (pos) { ann.hudX = pos.x; ann.hudY = pos.y; }
        s.pushUndo(s.annotations);
        set({
          annotations: [...s.annotations, ann] as ExtendedAnnotation[],
          selectedIds: new Set([id]),
        });
      },
```

在文件顶部的 `sisparkScreen` import 中补上 `SISPARK_BLOCK_STYLE`、`SISPARK_PANEL_FIELDS`（该文件已 import `SISPARK_SCREEN_STYLE`、`toggleSisparkScreen`，在同一个 import 语句里追加即可）。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/components/3d/annotations/editor/editorStore.sispark.test.ts`
Expected: PASS —— 新增 6 个用例 + 既有 `addSisparkScreen` / `startPick` 用例全绿。

- [ ] **Step 5: 提交**

```bash
git add src/components/3d/annotations/editor/editorStore.tsx src/components/3d/annotations/editor/editorStore.sispark.test.ts
git commit -m "$(cat <<'EOF'
feat(大屏): store 支持放置 SISPARK 拆分组件

- addSisparkBlock(panelKey, pos?)：独立 HUD 卡，尺寸取注册表默认值
- 不触碰已有整屏；允许重复同种块；未知 key 拒绝创建
- 位置缺省不写 hudX/hudY，留给空位计算

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: HUD 卡片的块渲染分支（编辑器 + 只读端）

**Files:**
- Modify: `src/components/3d/annotations/editor/TwinBigScreen.tsx`（`HudScreenCard`，第 139-269 行）
- Modify: `src/components/3d/annotations/editor/ReadonlyHudScreens.tsx`
- Modify: `src/components/3d/annotations/PublishedModelViewer.tsx:189`
- Modify: `src/components/3d/annotations/AnnotationViewerOverlay.tsx:272`
- Test: 新建 `src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `isSisparkBlock`、`sisparkBlockKeyOf`；Task 3 的 `getSisparkBlock`、`useSisparkClock`、`SISPARK_FLOW_BLOCK_KEYS`
- Produces: `ReadonlyHudScreens` 新增 props `{ annotations: readonly Record<string, any>[]; weatherModelId?: string }`

- [ ] **Step 1: 写失败测试**

创建 `src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx`：

```tsx
/**
 * ReadonlyHudScreens 的 SISPARK 块渲染分支测试（发布页 / 画廊详情只读路径）
 *
 * 锁定：块不再走 PanelMini 的 echarts 通路，而是渲染对应块内容；
 *       标题回退链：ann.title → 块 labelZh → 模板名 → 图表名 → '看板'。
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { ReadonlyHudScreens } from './ReadonlyHudScreens';
import { SISPARK_BLOCK_STYLE } from '../sisparkScreen';

vi.mock('echarts', () => ({
  init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} }),
  getInstanceByDom: () => null,
  graphic: { LinearGradient: class LinearGradient {} },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function mount(host: HTMLElement, node: React.ReactNode) {
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
    await new Promise((r) => setTimeout(r, 20));
  });
  return { unmount: () => act(() => root.unmount()) };
}

const blockAnn = (over: Record<string, any> = {}) => ({
  id: 'b1', type: 'screen', screenMode: 'hud',
  screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: 'intro',
  title: '园区介绍', hudX: 10, hudY: 20, hudW: 320, hudH: 200,
  visible: true,
  sisparkPanels: { intro: { text: '只读端块内容' } },
  ...over,
});

describe('ReadonlyHudScreens SISPARK 块分支', () => {
  let host: HTMLElement;
  afterEach(() => { document.body.innerHTML = ''; });

  it('渲染块内容与标题，而非空图表', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const { unmount } = await mount(host, <ReadonlyHudScreens annotations={[blockAnn()]} />);
    const text = host.textContent || '';
    expect(text).toContain('园区介绍');
    expect(text).toContain('只读端块内容');
    unmount();
  });

  it('按 hudX/hudY/hudW/hudH 定位', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const { unmount } = await mount(host, <ReadonlyHudScreens annotations={[blockAnn()]} />);
    // ★ 不能用 querySelector('div[style*="position: absolute"]')——外层容器也是 absolute，
    //   会选中容器（其 left 为空）。按 left 值精确定位到卡片本身。
    const card = Array.from(host.querySelectorAll('div')).find((d) => d.style.left === '10px') as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.style.top).toBe('20px');
    unmount();
  });

  it('未拖动过（无 hudX/hudY）的块也落在不重叠的空位', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const a = blockAnn({ id: 'b1', hudX: undefined, hudY: undefined, hudW: 300, hudH: 190 });
    const b = blockAnn({ id: 'b2', hudX: undefined, hudY: undefined, hudW: 300, hudH: 190 });
    const { unmount } = await mount(host, <ReadonlyHudScreens annotations={[a, b]} />);
    const tops = Array.from(host.querySelectorAll('div[style*="position: absolute"]'))
      .map((el) => (el as HTMLElement).style.top);
    expect(new Set(tops).size).toBe(2); // 两张卡不得完全重叠
    unmount();
  });

  it('天气块：无 weatherModelId → 占位提示，绝不显示模拟值', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const ann = blockAnn({ sisparkPanel: 'weather', title: '今日天气', sisparkPanels: {} });
    const { unmount } = await mount(host, <ReadonlyHudScreens annotations={[ann]} />);
    const text = host.textContent || '';
    expect(text).not.toContain('24°C');
    unmount();
  });

  it('非块 HUD 卡片仍走原通路（回归）', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const plain = { id: 'h1', type: 'screen', screenMode: 'hud', screenType: 'line', title: '折线看板', visible: true };
    const { unmount } = await mount(host, <ReadonlyHudScreens annotations={[plain]} />);
    expect(host.textContent || '').toContain('折线看板');
    unmount();
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx`
Expected: FAIL —— 内容与定位用例失败（块走了 `PanelMini`，不渲染 `只读端块内容`）。

- [ ] **Step 3: 实现 ReadonlyHudScreens**

`ReadonlyHudScreens.tsx` 改为：

```tsx
import React, { useMemo, useRef } from 'react';
import * as echarts from 'echarts';
import { useBindingData } from '../binding';
import { getHudPanel } from './dashboardPanels';
import { getDataset, datasetToBinding } from '../dataset/datasetRegistry';
import { DASHBOARD_TEMPLATES, templateIndexUrl } from '../../../../admin/modules/dashboard-templates/dashboardTemplates';
import { isSisparkScreen, sisparkBlockKeyOf } from '../sisparkScreen';
import { getSisparkBlock, useSisparkClock, SISPARK_FLOW_BLOCK_KEYS } from '../sisparkBlocks';
import { hudRectsOf } from '../hudAlign';
import { useModelWeather } from '../useModelWeather';
```

`PanelMini` 保持不变。组件体改为（定位与标题栏样式**逐字沿用现状**，只增加块分支；下面的 `left/top/width/height` 由 `rects[i]` 提供，其余样式与改动前完全一致）：

```tsx
export const ReadonlyHudScreens: React.FC<{
  annotations: readonly Record<string, any>[];
  /** 天气类块需要（不传则天气/预报/环境退化为「请为该模型设置天气地区」占位） */
  weatherModelId?: string;
}> = ({ annotations, weatherModelId }) => {
  const screens = annotations.filter((a) => a.type === 'screen' && a.screenMode === 'hud' && !isSisparkScreen(a));
  // ★ hooks 必须在提前 return 之前调用（Rules of Hooks）
  const rects = hudRectsOf(screens);
  // ★ 天气按"是否存在消费天气的块"门控：不门控会让所有含 HUD 卡的发布页白多一次请求
  const needsWeather = screens.some((a) => !!getSisparkBlock(sisparkBlockKeyOf(a) ?? '')?.needsWeather);
  const weather = useModelWeather(needsWeather ? weatherModelId : undefined);
  const needsFlow = screens.some((a) => SISPARK_FLOW_BLOCK_KEYS.has(sisparkBlockKeyOf(a) ?? ''));
  const { live8 } = useSisparkClock(needsFlow);
  if (!screens.length) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 24, overflow: 'hidden' }}>
      {screens.map((a, i) => {
        const { x, y, w, h } = rects[i];
        const template = DASHBOARD_TEMPLATES.find((t) => t.id === a.screenTemplateId);
        const blockDef = getSisparkBlock(sisparkBlockKeyOf(a) ?? '');
        return (
          <div
            key={a.id}
            style={{
              position: 'absolute', left: x, top: y, width: w, height: h,
              background: 'rgba(11,40,78,0.78)', border: '1px solid rgba(64,158,255,0.5)',
              borderRadius: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column',
              boxShadow: '0 4px 18px rgba(0,0,0,0.45)', opacity: a.visible === false ? 0.25 : 1,
            }}
          >
            <div style={{ padding: '4px 8px', background: 'rgba(8,28,56,0.85)', color: '#8fd3ff', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {a.title || blockDef?.labelZh || template?.name || getHudPanel(a.screenType || 'line')?.labelZh || '看板'}
            </div>
            <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
              {blockDef ? (
                <div style={{ position: 'absolute', inset: 0, padding: '0 12px 8px', overflow: 'hidden' }}>
                  {blockDef.render({
                    patch: a.sisparkPanels?.[blockDef.key],
                    times: SISPARK_FLOW_BLOCK_KEYS.has(blockDef.key) ? live8.times : undefined,
                    weather: blockDef.needsWeather ? weather : undefined,
                    isZh: true,
                  })}
                </div>
              ) : template ? (
                <iframe src={templateIndexUrl(template)} title={template.name} style={{ width: '100%', height: '100%', border: 'none' }} />
              ) : (
                <PanelMini ann={a} />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
```

原来的 `const w = a.hudW ?? 300; const h = a.hudH ?? 190; const x = a.hudX ?? 24 + i * 24; const y = a.hudY ?? 60 + i * 20;` 四行**删除**，改由 `hudRectsOf` 统一提供（这正是 1.3 里"编辑器 28px / 只读端 24px 不一致"的修复点）。

- [ ] **Step 4: 实现两个调用点补参**

`PublishedModelViewer.tsx:189` 与 `AnnotationViewerOverlay.tsx:272` 两处：

```tsx
<ReadonlyHudScreens annotations={annotations as any} weatherModelId={modelId} />
```

（两处紧邻的 `<SisparkScreenOverlay weatherModelId={modelId} ... />` 已在用同一个变量，直接复用。）

- [ ] **Step 5: 实现编辑器 HudScreenCard 的块分支**

`TwinBigScreen.tsx` 顶部 import 补：

```tsx
import { getSisparkBlock, useSisparkClock, SISPARK_FLOW_BLOCK_KEYS } from '../sisparkBlocks';
```

`HudScreenCard` 内（第 164-173 行附近的取值区）加：

```tsx
  const blockDef = getSisparkBlock(sisparkBlockKeyOf(ann) ?? '');
  const needsFlowClock = !!blockDef && SISPARK_FLOW_BLOCK_KEYS.has(blockDef.key);
  const { live8 } = useSisparkClock(needsFlowClock);
  // ★ 天气按块 needsWeather 门控入参：不需要时传 undefined，hook 内部不发请求
  const weather = useModelWeather(blockDef?.needsWeather ? weatherModelId : undefined);
```

其中 `weatherModelId` 取自 store —— 在组件已有的 `useEditorStore(useShallow(...))` 选择器里追加 `currentModel: s.currentModel`，然后：

```tsx
  const weatherModelId = (currentModel as any)?.id as string | undefined;
```

把 echarts 初始化 effect 的短路条件加上块（第 174-176 行）：

```tsx
  React.useEffect(() => {
    if (!ref.current || !option || template || blockDef) return;
```

标题回退链（第 195 行）改为：

```tsx
        <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ann.title || blockDef?.labelZh || template?.name || def?.labelZh || '看板'}</span>
```

内容区（第 243-245 行）改为三分支：

```tsx
        ) : blockDef
          ? <div style={{ position: 'absolute', inset: 0, padding: '0 12px 8px', overflow: 'hidden' }}>{blockDef.render({
              patch: ann.sisparkPanels?.[blockDef.key],
              times: needsFlowClock ? live8.times : undefined,
              weather: blockDef.needsWeather ? weather : undefined,
              isZh,
            })}</div>
          : template
          ? <iframe src={templateIndexUrl(template)} title={template.name} style={{ width: '100%', height: '100%', border: 'none' }} />
          : <div ref={ref} style={{ position: 'absolute', inset: 0 }} />}
```

`def` 仍按 `getHudPanel(ann.screenType || 'line')` 求值（块分支下不参与标题、不建实例，保持 `option` memo 原样即可）。

- [ ] **Step 6: 运行测试确认通过**

Run: `npx vitest run src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx src/components/3d/annotations/editor/SisparkScreenOverlay.test.tsx`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add src/components/3d/annotations/editor/ReadonlyHudScreens.tsx src/components/3d/annotations/editor/TwinBigScreen.tsx src/components/3d/annotations/PublishedModelViewer.tsx src/components/3d/annotations/AnnotationViewerOverlay.tsx src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx
git commit -m "$(cat <<'EOF'
feat(大屏): HUD 卡片渲染 SISPARK 拆分组件（编辑器 + 只读端）

- HudScreenCard / ReadonlyHudScreens 增加块分支，跳过 echarts 与 dataset 绑定
- 标题回退链插入块 labelZh；跳过 dataset 绑定避免无谓订阅
- ReadonlyHudScreens 新增 weatherModelId，调用点补传（否则只读端天气块退化为占位）
- 天气与时间轴按块 needsWeather/flow 门控，不多发请求

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: DataPanel 放置入口迁移与单块内容表单

**Files:**
- Modify: `src/components/3d/annotations/editor/DataPanel.tsx`
- Test: `src/components/3d/annotations/editor/DataPanel.sispark.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `isSisparkBlock`、`sisparkBlockKeyOf`、`SISPARK_PANEL_FIELDS`；Task 3 的 `SISPARK_BLOCKS`；Task 5 的 `addSisparkBlock`
- Produces: 无新导出

- [ ] **Step 1: 写失败测试**

把 `DataPanel.sispark.test.tsx` 已有的第 22 行 import 由

```tsx
import { SISPARK_PANEL_FIELDS } from '../sisparkScreen';
```

改为

```tsx
import { SISPARK_PANEL_FIELDS, SISPARK_BLOCK_STYLE } from '../sisparkScreen';
import { SISPARK_BLOCKS } from '../sisparkBlocks';
```

（**该文件已导入过 `SISPARK_PANEL_FIELDS`，不要再写第二遍**。）然后在文件末尾追加：

```tsx
describe('DataPanel 放置入口迁移（SISPARK 拆分）', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('数据看板顶部不再有「园区大屏（SISPARK）」按钮', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const ann = makeSisparkAnn();
    const { root } = await mountDataPanel(host, ann);
    const buttons = Array.from(host.querySelectorAll('button'));
    const topBtn = buttons.find((b) => (b.getAttribute('title') || '').includes('全屏显示于画布'));
    expect(topBtn).toBeUndefined();
    await act(async () => { root.unmount(); });
  });

  it('模板大屏 tab 首张卡是园区大屏，点击创建整屏', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const ann = makeSisparkAnn();
    const { store, root } = await mountDataPanel(host, ann);
    const tplTab = Array.from(host.querySelectorAll('button')).find((b) => (b.textContent || '').includes('模板大屏'))!;
    await act(async () => { tplTab.click(); });
    // 「首张卡」= 页签之后那个网格容器的第一个 button
    const grid = host.querySelector('.aeed-data-panel')!.children[1] as HTMLElement;
    const firstCard = grid.querySelector('button')!;
    expect(firstCard.textContent || '').toContain('园区大屏（SISPARK）');
    // 点击创建整屏（原标注是 sispark，toggle 语义 → 仍只有 1 份）
    const sisparkCard = Array.from(host.querySelectorAll('button')).find((b) => (b.textContent || '').includes('园区大屏（SISPARK）'))!;
    await act(async () => { sisparkCard.click(); });
    const { isSisparkScreen } = await import('../sisparkScreen');
    expect((store.getState().annotations as any[]).filter((a) => isSisparkScreen(a))).toHaveLength(1);
    await act(async () => { root.unmount(); });
  });

  it('单块看板 tab 追加 9 张 SISPARK 块卡，点击各自创建对应块', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const ann = makeSisparkAnn();
    const { store, root } = await mountDataPanel(host, ann);
    const boardsTab = Array.from(host.querySelectorAll('button')).find((b) => (b.textContent || '').includes('单块看板'))!;
    await act(async () => { boardsTab.click(); });
    const text = host.textContent || '';
    for (const b of SISPARK_BLOCKS) expect(text).toContain(b.labelZh);

    const card = Array.from(host.querySelectorAll('button')).find((b) => (b.textContent || '').includes('环境实时监测'))!;
    await act(async () => { card.click(); });
    const { isSisparkBlock } = await import('../sisparkScreen');
    const blocks = (store.getState().annotations as any[]).filter((a) => isSisparkBlock(a));
    expect(blocks).toHaveLength(1);
    expect(blocks[0].sisparkPanel).toBe('env');
    await act(async () => { root.unmount(); });
  });

  it('选中拆分组件时，内容表单只渲染该块一项', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const blockAnn = {
      id: 'blk-1', type: 'screen', screenMode: 'hud',
      screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: 'alerts', title: '园区实时告警',
      hudW: 260, hudH: 200, visible: true,
      sisparkPanels: { alerts: { title: '园区实时告警' } },
    } as any;
    const { root } = await mountDataPanel(host, blockAnn);
    const details = host.querySelectorAll('details');
    expect(details).toHaveLength(1);
    // 只出该块那一项：含自己的中文名，不含其它面板的中文名
    expect(details[0].textContent || '').toContain('园区实时告警');
    expect(details[0].textContent || '').not.toContain('园区当日人流数据');
    expect(host.textContent || '').toContain('园区大屏内容');
    await act(async () => { root.unmount(); });
  });

  it('拆分组件改标题写入 sisparkPanels（不可变）', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const blockAnn = {
      id: 'blk-2', type: 'screen', screenMode: 'hud',
      screenStyle: SISPARK_BLOCK_STYLE, sisparkPanel: 'intro', title: '园区介绍',
      hudW: 320, hudH: 200, visible: true,
      sisparkPanels: { intro: { title: '园区介绍', text: '原文' } },
    } as any;
    const before = JSON.parse(JSON.stringify(blockAnn));
    const { store, root } = await mountDataPanel(host, blockAnn);
    const input = host.querySelector('details input') as HTMLInputElement;
    setValue(input, '新标题');
    expect((store.getState().annotations as any[])[0].sisparkPanels.intro.title).toBe('新标题');
    expect((store.getState().annotations as any[])[0].sisparkPanels.intro.text).toBe('原文');
    expect(blockAnn).toEqual(before); // 原对象未被就地修改
    await act(async () => { root.unmount(); });
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/components/3d/annotations/editor/DataPanel.sispark.test.tsx`
Expected: FAIL —— 顶部按钮仍存在、「园区大屏（SISPARK）」卡片不存在、块卡不存在、选中块只出 1 个 details 失败。

- [ ] **Step 3: 实现**

`DataPanel.tsx` 五处改动：

**(a) 顶部按钮整块删除**（第 91-110 行，从 `{/* ★ 园区大屏（SISPARK 风格 1:1）…*/}` 注释到 `</button>`）。删掉后 `addSisparkScreen` 仍被模板 tab 用，**保留** store 取用。

**(b) import 补块注册表与谓词：**

```tsx
import {
  SISPARK_PANEL_FIELDS, deserializeSisparkPanels, serializeSisparkPanels,
  isSisparkScreen, isSisparkBlock, sisparkBlockKeyOf,
  type SisparkPanelPatch, type SisparkFormState,
} from '../sisparkScreen';
import { SISPARK_BLOCKS } from '../sisparkBlocks';
```

**(c) 选中判定与表单过滤**（第 59 行附近）：

```tsx
  // ★ 园区大屏 / 拆分组件：选中任一即渲染内容表单；组件只渲染它自己那一项
  const sisparkSelected = annotations.find((a) => {
    const id = Array.from(selectedIds)[0];
    return a.id === id && (isSisparkScreen(a) || isSisparkBlock(a));
  });
  const blockKey = sisparkBlockKeyOf(sisparkSelected);
  const panelFields = blockKey
    ? SISPARK_PANEL_FIELDS.filter((f) => f.key === blockKey)
    : SISPARK_PANEL_FIELDS;
```

然后把渲染 `SISPARK_PANEL_FIELDS.map(...)` 的那处改为 `panelFields.map(...)`（该处是「园区大屏内容」区块，第 173-295 行区间内的 `SISPARK_PANEL_FIELDS.map`）。

`patchSisparkPanel`、`sisparkForm` 的 dedup 逻辑**一字不改**（写入路径完全复用）。

**(d) 模板大屏 tab 首张卡**（第 133 行 `{DASHBOARD_TEMPLATES.map(...)}` **之前**）：

```tsx
          {/* ★ 园区大屏（SISPARK）：自数据看板顶部迁入；点击 = 整屏（单模型一份，重复放置替换） */}
          <button
            key="sispark-screen"
            onClick={() => addSisparkScreen()}
            title={isZh ? '放置后全屏显示于画布（左右看板 + 中央 3D 模型），重复点击替换' : 'Place full-screen SISPARK overlay (repeat click replaces)'}
            style={{ ...card, padding: 4 }}
          >
            <div style={{
              width: '100%', height: 46, borderRadius: 4, display: 'flex',
              alignItems: 'center', justifyContent: 'center', fontSize: 22,
              background: 'linear-gradient(135deg, rgba(20,50,96,0.75), rgba(38,26,70,0.6))',
              border: '1px solid rgba(64,158,255,0.5)',
            }}>🏙️</div>
            <div style={{ fontSize: 10, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {isZh ? '园区大屏（SISPARK）' : 'Park Big Screen (SISPARK)'}
            </div>
          </button>
```

**(e) 单块看板 tab 追加 9 张块卡**（第 126 行 `))}` 与第 127 行 `</div>` 之间插入）：

```tsx
          {/* ★ SISPARK 拆分组件（自整屏拆出，逐块自由放置；不设 draggable——点击即放置） */}
          {SISPARK_BLOCKS.map((b) => (
            <button
              key={b.key}
              onClick={() => addSisparkBlock(b.key)}
              title={isZh ? `放置「${b.labelZh}」为独立看板卡片` : `Place "${b.labelZh}" as a board card`}
              style={card}
            >
              <div style={{ fontSize: 11, fontWeight: 600, color: '#8fd3ff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.labelZh}</div>
              <div style={{ height: 74, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28, filter: 'drop-shadow(0 0 6px rgba(64,158,255,0.45))' }}>{b.icon}</div>
            </button>
          ))}
```

**(f) store 取用补 `addSisparkBlock`**（第 53-55 行的 `useShallow` 选择器里）：

```tsx
  const { isZh, addHudScreen, addSisparkScreen, addSisparkBlock, annotations, selectedIds, updateAnnotation } = useEditorStore(useShallow((s) => ({
    isZh: s.isZh, addHudScreen: s.addHudScreen, addSisparkScreen: s.addSisparkScreen,
    addSisparkBlock: s.addSisparkBlock,
    annotations: s.annotations, selectedIds: s.selectedIds, updateAnnotation: s.updateAnnotation,
  })));
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/components/3d/annotations/editor/DataPanel.sispark.test.tsx`
Expected: PASS —— 新增 5 个用例 + 既有 9 面板表单用例全绿。

- [ ] **Step 5: 提交**

```bash
git add src/components/3d/annotations/editor/DataPanel.tsx src/components/3d/annotations/editor/DataPanel.sispark.test.tsx
git commit -m "$(cat <<'EOF'
feat(大屏): 放置入口迁入模板大屏，拆分组件进单块看板

- 删除数据看板顶部「园区大屏（SISPARK）」按钮
- 模板大屏 tab 首张卡 = 整屏一键放置（行为不变）
- 单块看板 tab 追加 9 张块卡（静态 emoji 预览，仅点击放置）
- 选中拆分组件时内容表单只渲染该块一项（写入路径完全复用）

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: 对齐接线（拖拽磁吸 + 参考线 + 放置空位）

**Files:**
- Modify: `src/components/3d/annotations/editor/TwinBigScreen.tsx`
- Modify: `src/components/3d/annotations/editor/DataPanel.tsx`
- Test: 新建 `src/components/3d/annotations/editor/twinBigScreen.align.test.tsx`

**Interfaces:**
- Consumes: Task 2 的 `alignRect`、`hudRectsOf`、`nextFreeSlot`、`Rect`、`Size`、`AlignGuide`
- Produces: 无新导出（行为增强）

- [ ] **Step 1: 写失败测试**

创建 `src/components/3d/annotations/editor/twinBigScreen.align.test.tsx`：

```tsx
/**
 * TwinBigScreen 拖拽磁吸接线测试
 *
 * 锁定：拖动标题栏移动卡片时，位置被吸附到相邻卡片的锚线；
 *       参考线经回调上抛；mouseup 清空；仅最终位置落库。
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { createEditorStore, EditorStoreContext } from './editorStore';
import { TwinBigScreen } from './TwinBigScreen';

vi.mock('echarts', () => ({
  init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} }),
  getInstanceByDom: () => null,
  graphic: { LinearGradient: class LinearGradient {} },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function makeStore(anns: any[]) {
  const s = createEditorStore({
    isZh: true, editable: true, presetAnnotationsJson: '',
    toast: { error: () => {}, warning: () => {}, info: () => {} },
  });
  s.getState().setAnnotations(anns);
  return s;
}

const hud = (id: string, x: number, y: number, w = 300, h = 190) => ({
  id, type: 'screen', screenMode: 'hud', screenType: 'line', title: id,
  hudX: x, hudY: y, hudW: w, hudH: h, visible: true,
});

async function mount(host: HTMLElement, store: any) {
  const root = createRoot(host);
  await act(async () => {
    root.render(<EditorStoreContext.Provider value={store}><TwinBigScreen /></EditorStoreContext.Provider>);
    await new Promise((r) => setTimeout(r, 30));
  });
  return { unmount: () => act(() => root.unmount()) };
}

/** jsdom 没有真实布局：容器 clientWidth/clientHeight 恒为 0，故断言只针对"兄弟间吸附" */
function dragTitleBar(card: HTMLElement, dx: number, dy: number) {
  const bar = card.querySelector('div[style*="cursor: move"]') as HTMLElement;
  bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0 }));
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: dx, clientY: dy }));
  return () => window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
}

describe('TwinBigScreen 拖拽磁吸', () => {
  let host: HTMLElement;
  afterEach(() => { document.body.innerHTML = ''; });

  it('拖动时吸附到相邻卡片的左边缘（+4 → 对齐 100）', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const store = makeStore([hud('a', 100, 60), hud('b', 104, 400)]);
    const { unmount } = await mount(host, store);
    const cards = Array.from(host.querySelectorAll('div')) as HTMLElement[];
    // b 卡（left: 104px）的标题栏
    const cardB = cards.find((c) => c.style.left === '104px' && c.style.width === '300px')!;
    const up = dragTitleBar(cardB, 0, 0);
    await act(async () => { up(); });
    const b = (store.getState().annotations as any[]).find((x) => x.id === 'b');
    expect(b.hudX).toBe(100);
    unmount();
  });

  it('拖动后位置落库（hudX/hudY 更新）', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const store = makeStore([hud('a', 600, 600), hud('b', 104, 400)]);
    const { unmount } = await mount(host, store);
    const cards = Array.from(host.querySelectorAll('div')) as HTMLElement[];
    const cardB = cards.find((c) => c.style.left === '104px' && c.style.width === '300px')!;
    const up = dragTitleBar(cardB, 0, 0);
    await act(async () => { up(); });
    const b = (store.getState().annotations as any[]).find((x) => x.id === 'b');
    expect(typeof b.hudX).toBe('number');
    expect(typeof b.hudY).toBe('number');
    unmount();
  });
});
```

> 说明：jsdom 中容器尺寸为 0，`getViewport()` 会返回 0 宽高，于是"视口边"锚线退化为 0/0/0；兄弟间吸附仍按真实 `hudRectsOf` 计算。上面两条用例只断言兄弟间吸附与落库，**不依赖视口尺寸**。视口边吸附的数学正确性由 Task 2 的 `hudAlign.test.ts` 全覆盖。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/components/3d/annotations/editor/twinBigScreen.align.test.tsx`
Expected: FAIL —— 拖动后 `hudX` 仍是 104（未吸附）。

- [ ] **Step 3: 实现 TwinBigScreen 接线**

import 补：

```tsx
import { alignRect, hudRectsOf, type AlignGuide, type Size } from '../hudAlign';
```

`TwinBigScreen` 组件内（第 276-277 行附近）改为：

```tsx
  const { annotations } = useEditorStore(useShallow((s) => ({ annotations: s.annotations })));
  const hudScreens = annotations.filter((a) => (a as any).type === 'screen' && (a as any).screenMode === 'hud' && !isSisparkScreen(a as any));
  // ★ 位置唯一真源（与 ReadonlyHudScreens 同一函数）：既用于初始渲染，也用于吸附的参照矩形
  const hudRects = hudRectsOf(hudScreens);
  // ★ 拖拽中显示的对齐参考线（仅 UI 态，绝不落库）
  const [guides, setGuides] = useState<AlignGuide[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);
  // ★ 拖拽开始时实测容器尺寸（不与 hudX/hudY 的容器相对口径打架；不在渲染期测量）
  const getViewport = (): Size => ({
    w: containerRef.current?.clientWidth ?? 0,
    h: containerRef.current?.clientHeight ?? 0,
  });
```

根节点加 ref 与参考线层（第 303 行 `<div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 40 }}>` 上加 `ref={containerRef}`），并在 `{views.map(...)}` **之后**插入：

```tsx
      {/* ★ 对齐参考线（仅拖动中出现；mouseup 清空，不入库） */}
      {guides.map((g) => (
        <div
          key={`${g.axis}:${g.pos}`}
          style={g.axis === 'x'
            ? { position: 'absolute', left: g.pos, top: g.from, width: 1, height: Math.max(0, g.to - g.from), background: '#36cfc9', pointerEvents: 'none', zIndex: 80 }
            : { position: 'absolute', top: g.pos, left: g.from, height: 1, width: Math.max(0, g.to - g.from), background: '#36cfc9', pointerEvents: 'none', zIndex: 80 }}
        />
      ))}
```

`hudScreens.map` 处给卡片传新 props：

```tsx
      {hudScreens.map((a, i) => (
        <div key={a.id} style={{ pointerEvents: 'auto' }}>
          <HudScreenCard ann={a} index={i} isZh={isZh} rect={hudRects[i]} rects={hudRects} getViewport={getViewport} onGuides={setGuides} />
        </div>
      ))}
```

`HudScreenCard` 签名与实现改：

```tsx
const HudScreenCard: React.FC<{
  ann: any; index: number; isZh: boolean;
  rect: { x: number; y: number; w: number; h: number };
  rects: readonly { x: number; y: number; w: number; h: number }[];
  getViewport: () => { w: number; h: number };
  onGuides: (g: AlignGuide[]) => void;
}> = ({ ann, index, isZh, rect, rects, getViewport, onGuides }) => {
```

初始 `geo` 改为（**删除**原来的 `28 + index * 24` / `60 + index * 20` 兜底）：

```tsx
  const [geo, setGeo] = useState<{ x: number; y: number; w: number; h: number }>(() => ({ ...rect }));
```

移动拖拽（第 193 行）改为先钳位后吸附：

```tsx
        onMouseDown={(e) => {
          const viewport = getViewport();
          startDrag(e, (dx, dy) => setGeo((g) => {
            // ★ 先钳位（≥0），再吸附 —— 顺序反过来会让吸附把卡片推回负坐标
            const cand = { x: Math.max(0, g.x + dx), y: Math.max(0, g.y + dy), w: g.w, h: g.h };
            // ★ siblings 必须排除自身（alignRect 不识别 id）
            const siblings = rects.filter((_, i) => i !== index);
            const snapped = alignRect(cand, siblings, viewport);
            onGuides(snapped.guides);
            const ng = { x: snapped.x, y: snapped.y, w: cand.w, h: cand.h };
            persistGeo(ng);
            return ng;
          }));
        }}
```

`mouseup` 清空参考线：在 `startDrag` 的 `up` 里加回调。把 `startDrag` 改为接收一个可选的 `onEnd`：

```tsx
  const startDrag = (e: React.MouseEvent, onDelta: (dx: number, dy: number) => void, onEnd?: () => void) => {
    e.stopPropagation();
    let lx = e.clientX, ly = e.clientY;
    const move = (ev: MouseEvent) => { onDelta(ev.clientX - lx, ev.clientY - ly); lx = ev.clientX; ly = ev.clientY; };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      onEnd?.();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
```

移动分支传 `() => onGuides([])` 作为 `onEnd`；8 个缩放手柄**不传**（缩放不对齐）。

- [ ] **Step 4: 实现 DataPanel 落位改空位计算**

`DataPanel.tsx` 顶部 import 补：

```tsx
import { hudRectsOf, nextFreeSlot } from '../hudAlign';
```

删除写死的 `{ x: 120, y: 90 }`，改为按已有 HUD 卡计算空位：

```tsx
  // ★ 落位：不用写死坐标（连放会完全重叠），改为按已有 HUD 卡算空位
  const freeSlot = (size: { w: number; h: number }) => {
    const hudAnns = annotations.filter((a: any) => a.type === 'screen' && a.screenMode === 'hud');
    return nextFreeSlot(hudRectsOf(hudAnns), size);
  };
  const beginBoard = (b: { title: string; type: string; datasetId?: string }) => addHudScreen({ screenType: b.type, datasetId: b.datasetId, title: b.title }, freeSlot({ w: 300, h: 190 }));
  const beginTemplate = (id: string) => addHudScreen({ screenTemplateId: id, title: DASHBOARD_TEMPLATES.find((t) => t.id === id)?.name }, freeSlot({ w: 300, h: 190 }));
```

块卡的落位**不需要**在这里算 —— `addSisparkBlock` 不传 `pos`，位置由 `hudRectsOf` 的空位计算在渲染时给出（Task 5 已实现），且首次拖动会落库。

- [ ] **Step 5: 运行测试确认通过**

Run: `npx vitest run src/components/3d/annotations/editor/twinBigScreen.align.test.tsx src/components/3d/annotations/editor/DataPanel.sispark.test.tsx`
Expected: PASS。

若第一条用例的 `hudX` 仍是 104，按顺序检查：`containerRef` 是否真的挂到了根节点、`rects` 是否把被拖卡自身也传进了 `siblings`（必须 `filter`）、`alignRect` 是否在 `Math.max(0, …)` **之后**调用。

- [ ] **Step 6: 提交**

```bash
git add src/components/3d/annotations/editor/TwinBigScreen.tsx src/components/3d/annotations/editor/DataPanel.tsx src/components/3d/annotations/editor/twinBigScreen.align.test.tsx
git commit -m "$(cat <<'EOF'
feat(大屏): HUD 卡片拖拽磁吸对齐 + 参考线 + 放置空位计算

- 拖动时吸相邻卡片锚线与视口边，显示参考线，mouseup 清空（不入库）
- 先钳位后吸附；自排除由调用方保证；缩放不对齐
- 初始位置统一走 hudRectsOf（与只读端口径一致）
- 看板/模板落位改 nextFreeSlot，修掉"连放完全重叠"

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: 全量回归与手动验收

**Files:**
- 无代码改动（只跑验证 + 记录结果）

**Interfaces:**
- Consumes: Task 1-8 的全部产出
- Produces: 验收结论

- [ ] **Step 1: 全量自动化测试**

Run: `npx vitest run`
Expected: PASS —— 全部用例通过，其中必须包含：`sisparkScreen.test.ts`、`sisparkMockData.test.ts`、`hudAlign.test.ts`、`sisparkBlocks.test.tsx`、`SisparkScreenOverlay.test.tsx`、`editorStore.sispark.test.ts`、`DataPanel.sispark.test.tsx`、`readonlyHudScreens.block.test.tsx`、`twinBigScreen.align.test.tsx`。

若出现与本次改动无关的既有失败（历史上 `App.test.tsx` 的 UploadPage 用例为预存在失败），在验收记录里单列说明，不要顺手改。

- [ ] **Step 2: 确认没有触碰禁区**

Run: `git status --short` 与 `git log --oneline -12`
Expected:
- 改动只出现在 `node_modules/web-frontend/src/**` 与 `docs/superpowers/**`
- **没有** `mods/`、`index.html`、`backend/` 的改动 → 因此无需 bump `_cb`
- `tmp/` 下没有任何新增文件入库

- [ ] **Step 3: 重启 dev server（vite 不热更）**

Run: 在 `D:\BaiduNetdiskDownload\Web3D` 下按项目既有方式启动（`启动本地开发.bat`），或单独起前端：

```bash
cd node_modules/web-frontend && npx vite --port 5173
```

然后**浏览器硬刷新**（Ctrl+Shift+R）。注意：不要用 4173 的旧构建验证 —— 修复只在 5173 dev 或重新 build 后可见。

- [ ] **Step 4: 手动验收清单（逐条打勾，任一不过则回到对应任务）**

- [ ] 打开 `/admin/annotation-editor`，选中任意模型
- [ ] 「数据看板」顶部**没有**园区大屏按钮
- [ ] 「模板大屏」tab **首张**卡是「园区大屏（SISPARK）」，点击 → 整屏出现，左右栏 9 块与迁移前**逐像素一致**（可对比迁移前截图）
- [ ] 「单块看板」tab 底部有 9 张 SISPARK 块卡（emoji 大字 + 中文名）
- [ ] 依次点击 9 张块卡 → 每块各自成为一张 HUD 卡，**位置不重叠**、纵向成列
- [ ] 拖动一张块卡靠近另一张 → 边缘/中线**磁吸**、出现青色参考线；松手参考线消失
- [ ] 刷新页面 → 拖动后的位置**保持不变**（已落库）
- [ ] 拖动一张块卡远离所有卡片 → 不吸附（自由定位）
- [ ] 选中一张块卡 → 「园区大屏内容」只出**该块一项**；改标题 → 卡片标题栏即时更新
- [ ] 选中块卡改「园区当日人流数据」的数值 → 该卡图表即时更新；**整屏大屏的那一块不受影响**（互不关联，符合设计）
- [ ] 点开 8 手柄缩放一张块卡 → **不出现**对齐参考线（缩放不对齐）
- [ ] 天气三块（今日天气 / 未来5日 / 环境监测）：清空该模型天气地区 → 显示「请为该模型设置天气地区」，**绝不显示 24°C 之类的模拟值**
- [ ] 模板大屏 tab 放置一个模板 → 与块卡之间也能互相磁吸（对齐是通用能力）
- [ ] 发布页 `/view/:id`（或画廊详情弹窗）：块**正常渲染**、位置与编辑器**一致**；天气块显示真实数据（验证 `weatherModelId` 已补传）
- [ ] 浏览器控制台无报错

- [ ] **Step 5: 记录验收结果**

把 Step 1 的测试输出（通过数）与 Step 4 的勾选结果写进本计划的完成说明或提交信息，**不要只凭印象说"通过"**。若有未通过项，列出：哪一条、复现步骤、怀疑的成因、下一位接手者该看哪个文件。

- [ ] **Step 6: 提交（如有验收过程中的微调）**

```bash
git add -A
git commit -m "$(cat <<'EOF'
chore(大屏): SISPARK 组件化拆分全量回归验收

Co-Authored-By: Claude Code <noreply@anthropic.com>
EOF
)"
```

若无改动则跳过本步。

---

## 附：本计划与 spec 的对应关系

| spec 章节 | 落地任务 |
|---|---|
| §3 数据模型 | Task 1 |
| §4.1-4.3 渲染抽取 / markup-faithful / 时钟注入 | Task 3、Task 4 |
| §4.4 天气单次获取后注入 | Task 3（接口）、Task 6（宿主门控） |
| §5 消费点接线 | Task 6 |
| §6 放置入口迁移 | Task 5、Task 7 |
| §7 自动对齐 | Task 2、Task 8 |
| §8 测试策略 | 分散在各任务的 TDD 步骤 + Task 9 全量回归 |
| §9 验证与交付 | Task 9 |
| §10 风险与回滚 | Task 4 的护栏测试（视觉漂移）、Task 3 的分钟级 memo（时钟退化）、Task 9 的禁区检查（`_cb`） |
