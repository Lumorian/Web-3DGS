# 发布页泼溅模型径向扩散入场动画 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 只读发布页加载完模型后，泼溅模型从中心点按半径向四周扩散显形，且标柱延迟到扩散结束后再出现。

**Architecture:** 新增引擎模块 `mods/m14-intro.js`，用引擎原生的 `gsplat.setWorkBufferModifier({glsl,wgsl})` 注入一个径向显隐着色器块，逐帧用 `setParameter()` 推半径；半径与抖动全部按 `boundRadius` 取比例以适配任意模型。配置从 `renderConfig.intro` 经后端 settings 下发，页面级由 `AnnotationLayer` 的 `intro` prop 决定加不加 URL 参数。

**Tech Stack:** PlayCanvas 引擎（viewer26，v2.20.6，vendored 到 `mods/`）、FastAPI + SQLAlchemy、React + Vitest、Playwright（探针）。

**Spec:** `docs/superpowers/specs/2026-09-15-splat-intro-reveal-design.md`

## Global Constraints

- **注入契约**：unified 模式下 `entity.gsplat.material` 是 `null`，必须走 `gsplat.setWorkBufferModifier({glsl, wgsl})` + `gsplat.setParameter(name, value)`；摘除传 `null`。**不要**设置 `workBufferUpdate`。
- **★ 坐标系**：unified 计算路径的 `modifySplatCenter` 收到的是**世界空间**坐标。圆心必须用 `viewer.sceneBound.center`（世界），半径是世界单位。
- **两个着色器块函数签名不可改**：`modifySplatCenter(inout vec3)` / `modifySplatRotationScale(vec3, vec3, inout vec4, inout vec3)` / `modifySplatColor(vec3, inout vec4)`。
- **缓存击穿双处同步**：`backend/static/supersplat-viewer26/index.html` 的模块 `?_cb=` 与 `AnnotationLayer.tsx` 的页级 `_cb`（当前 `20260947`）必须一起递增。
- **headless 逐像素对比在本场景作废**（同场景连拍差异 25~29%）：引擎侧一律用**阈值判据**（0 / 介于 / 满），禁止 `diff === 0` 这类断言。
- **改 `mods/*.js` 必须同步 `CUSTOM_PATCHES.md`**，代码里用 `★` 标记自研改动。
- 前端源码在 `node_modules/web-frontend/src/`，改完 vite **不热更**，需重启 dev + 浏览器硬刷新。
- 所有路径相对仓库根 `D:\BaiduNetdiskDownload\Web3D`。

## File Structure

| 文件 | 职责 |
|---|---|
| `backend/static/supersplat-viewer26/mods/m14-intro.js` | **新增**。入场动画全部逻辑：着色器块常量、配置规范化、状态机、注入/摘除、调试状态查询 |
| `backend/static/supersplat-viewer26/mods/m13-ann3d.js` | 改 4 处：模块级门控标记 + `window.__ann3dIntroGate` + 3 个 `entity.enabled` 赋值的 AND 条件 |
| `backend/static/supersplat-viewer26/mods/m12-entry.js` | 改 1 处：`__ann3dBoot(viewer)` 后加 `window.__introBoot(viewer)` |
| `backend/static/supersplat-viewer26/index.html` | 改 3 处：解析 `?intro`、加载 m14、m13 `_cb` 递增 |
| `backend/app/api/v1/models.py` | 改 1 处：`renderConfig.intro` 透传进 settings |
| `node_modules/web-frontend/src/components/annotation/AnnotationLayer.tsx` | 改 3 处：`intro` prop、URL 参数、页级 `_cb` |
| 各只读发布入口组件 | 传 `intro` |
| `backend/tests/test_models_api.py` | 加 3 个 viewer-settings 透传用例 |
| `node_modules/web-frontend/src/components/annotation/AnnotationLayer.intro.test.tsx` | **新增**，URL 参数单测 |
| `tmp/intro-probe/*.mjs` | **新增**（不入库）。引擎侧探针 |

## 接口契约（跨任务引用，名字不可改）

- `window.__introBoot(viewer)` — m12 调用，m14 定义。
- `window.__ann3dIntroGate(on: boolean)` — m14 调用，m13 定义。
- `window.__introState()` — 只读调试查询，返回 `{ armed, installed, phase, radius, ratio, band, center }`。
- 配置键（`renderConfig.intro`）：`enabled / delay / firstRadius / firstSpeed / phasePause / secondRadius / secondSpeed / oscillation / bandWidth / center`。前 8 项为数字，`center` 为 `[x,y,z]` 或 `null`。
- `AnnotationLayer` 新 prop：`intro?: boolean`。
- settings 响应新增键：`intro`（**仅当 `renderConfig.intro` 是 dict 时才出现**）。

---

### Task 1: 后端透传 `renderConfig.intro` → settings

**Files:**
- Modify: `backend/app/api/v1/models.py`（在 `aerial` 合并之后，约 `:627-631`）
- Test: `backend/tests/test_models_api.py`

**Interfaces:**
- Consumes: 无
- Produces: `GET /api/v1/models/{id}/viewer-settings` 响应里可能多出 `intro` 键（dict，原样透传，不消毒）

- [ ] **Step 1: 写失败测试**

追加到 `backend/tests/test_models_api.py` 末尾（该文件原本只 import pytest，需补 import）：

```python
from app.models.model import Model3D


async def _create_model_with_render_config(db_session, model_id: str, render_config: dict) -> Model3D:
    model = Model3D(
        id=model_id,
        name="Intro Test Model",
        category="test",
        format="sog",
        model_url="/static-models/test.sog",
        status="approved",
        created_by="u-intro-test",
        file_size=1024,
        metadata_json={"renderConfig": render_config},
    )
    db_session.add(model)
    await db_session.commit()
    return model


@pytest.mark.asyncio
async def test_viewer_settings_passes_intro(client, db_session):
    """renderConfig.intro 必须原样透传到 viewer-settings（引擎侧 m14 读它）"""
    await _create_model_with_render_config(
        db_session, "m-intro-1", {"intro": {"enabled": True, "delay": 0.5, "firstRadius": 0.4}}
    )
    resp = await client.get("/api/v1/models/m-intro-1/viewer-settings")
    assert resp.status_code == 200
    assert resp.json()["intro"] == {"enabled": True, "delay": 0.5, "firstRadius": 0.4}


@pytest.mark.asyncio
async def test_viewer_settings_intro_disabled_passthrough(client, db_session):
    """enabled:false 也必须透传——引擎靠它决定「不播」，被吞掉会变成静默播放"""
    await _create_model_with_render_config(db_session, "m-intro-2", {"intro": {"enabled": False}})
    resp = await client.get("/api/v1/models/m-intro-2/viewer-settings")
    assert resp.json()["intro"] == {"enabled": False}


@pytest.mark.asyncio
async def test_viewer_settings_no_intro_key_when_absent(client, db_session):
    """没配 intro 的模型不能凭空多出 intro 键"""
    await _create_model_with_render_config(db_session, "m-intro-3", {"aerial": {"enabled": True}})
    resp = await client.get("/api/v1/models/m-intro-3/viewer-settings")
    assert "intro" not in resp.json()
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd backend && python -m pytest tests/test_models_api.py -k intro -v`
Expected: 前两个用例 FAIL（`KeyError: 'intro'`），第三个 PASS。

- [ ] **Step 3: 实现**

在 `backend/app/api/v1/models.py` 的 `aerial` 合并块**之后**、`# ★ 设置正确的响应头` **之前**插入：

```python
        # ★ 2026-09-15：入场扩散动画（泼溅模型径向显隐）——编辑器「设置」落库
        #   metadata_json.renderConfig.intro；此处直传不消毒，比例/秒的规范化由引擎侧 m14 负责
        #   （与 aerial 同款约定）。enabled:false 也要透传，引擎据此不播。
        intro = render_config.get("intro")
        if isinstance(intro, dict):
            settings["intro"] = intro
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd backend && python -m pytest tests/test_models_api.py -v`
Expected: 全绿（含原有用例，确认没碰坏 aerial 分支）。

- [ ] **Step 5: Commit**

```bash
git add backend/app/api/v1/models.py backend/tests/test_models_api.py
git commit -m "feat(intro): viewer-settings 透传 renderConfig.intro"
```

---

### Task 2: 前端 `AnnotationLayer` 加 `intro` prop + 缓存击穿

**Files:**
- Modify: `node_modules/web-frontend/src/components/annotation/AnnotationLayer.tsx`
- Test: `node_modules/web-frontend/src/components/annotation/AnnotationLayer.intro.test.tsx`（新增）

**Interfaces:**
- Consumes: 无（纯前端）
- Produces: iframe URL 在 `intro === true` 时带 `intro=1`；`intro` 缺省时 URL 里**不含** `intro`

> ⚠️ **不要用 `editing` 判定**。`editing` 已被故意排除在 URL 之外（该文件 `:57` 的 S1 注释），把它加回 `useMemo` deps 会导致切换编辑器时 iframe 重建、模型"消失"。`intro` 与既有的 `pindblclick` 同款：调用方传常量 → 不引起重建。

- [ ] **Step 1: 写失败测试**

新建 `node_modules/web-frontend/src/components/annotation/AnnotationLayer.intro.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * AnnotationLayer ?intro=1 接线单测（2026-09-15 入场扩散动画）
 *
 * 断言：只读发布页传 intro → iframe URL 带 intro=1；编辑器不传 → URL 里完全不出现 intro。
 * 本组件不依赖任何 context（只 import React + i18n + apiConfig），可直接渲染读 iframe.src。
 */
import { describe, it, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { AnnotationLayer } from './AnnotationLayer';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const renderSrc = (props: Record<string, unknown>): string => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(<AnnotationLayer modelUrl="/models/a.sog" {...(props as any)} />);
  });
  const iframe = host.querySelector('iframe') as HTMLIFrameElement;
  const src = iframe ? iframe.src : '';
  act(() => root.unmount());
  host.remove();
  return src;
};

describe('AnnotationLayer intro 参数', () => {
  it('发布页传 intro 时 URL 带 intro=1', () => {
    expect(renderSrc({ intro: true })).toContain('intro=1');
  });

  it('编辑器（不传 intro）URL 里不得出现 intro', () => {
    expect(renderSrc({})).not.toContain('intro');
  });

  it('intro=1 与页级 _cb 并存（缓存击穿不能丢）', () => {
    const src = renderSrc({ intro: true });
    expect(src).toMatch(/_cb=\d+/);
    expect(src).toContain('webgl=1');
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test:run -w src/web-frontend -- src/components/annotation/AnnotationLayer.intro.test.tsx`
（若 workspace 名不对，退到 `node_modules/web-frontend` 目录下 `npx vitest run src/components/annotation/AnnotationLayer.intro.test.tsx`）
Expected: "发布页传 intro" 用例 FAIL（URL 无 `intro=1`）；"编辑器不传" 用例 PASS。

- [ ] **Step 3: 实现**

在 `AnnotationLayerProps` 接口里、`pindblclick` 声明之后加：

```tsx
  /** 入场扩散动画（只读发布页）：true = 引擎 ?intro=1，泼溅模型从中心向四周扩散显形（引擎 m14） */
  intro?: boolean;
```

在解构参数里、`pindblclick = false,` 之后加：

```tsx
  intro = false,
```

在 `params.set('pindblclick', '1');` 那一行之后加：

```tsx
    // ★ 2026-09-15 入场扩散动画：只读发布页传 intro；编辑器不传 → 不播。
    //   故意不用 editing 判定：editing 已被排除在 URL 之外（见上方 S1 注释），加回 deps 会重建 iframe。
    //   intro 与 pindblclick 同款——调用方传常量，deps 不变 → 不会触发重建。
    if (intro) params.set('intro', '1');
```

把 `_cb` 改成 `20260948`，并在其上方版本变更史里追加一行：

```tsx
    //   ★ 2026-09-15 入场扩散动画（泼溅模型径向显隐，新增 m14 + m13 标柱门控 + index.html 加载）→ 页级 20260948。
    params.set('_cb', '20260948');
```

在 `useMemo` 的 deps 数组末尾（`pindblclick` 之后）加 `intro`：

```tsx
  }, [modelUrl, modelId, isStreaming, customSettingsUrl, customPosterUrl, customCamera, customModelTransform, pindblclick, intro]);
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/components/annotation/AnnotationLayer.intro.test.tsx`（在 `node_modules/web-frontend` 下）
Expected: 3/3 PASS。

- [ ] **Step 5: 跑全量前端测试确认无回归**

Run: `npx vitest run`（在 `node_modules/web-frontend` 下）
Expected: **605 passed / 1 failed**，且唯一失败必须是 `src/__tests__/App.test.tsx > should be importable without errors`（Test timed out in 5000ms）——这是**实测的预存在失败**（2026-09-15 改动前基线，609 个用例中仅此一条红），与本次无关。除它之外的任何新失败都算回归。

- [ ] **Step 6: Commit**

```bash
git add node_modules/web-frontend/src/components/annotation/AnnotationLayer.tsx \
        node_modules/web-frontend/src/components/annotation/AnnotationLayer.intro.test.tsx
git commit -m "feat(intro): AnnotationLayer 增加 intro prop 与页级缓存击穿"
```

---

### Task 3: 引擎 m14 骨架 —— 着色器块 + 就绪即注入（静态显隐）

**Files:**
- Create: `backend/static/supersplat-viewer26/mods/m14-intro.js`
- Modify: `backend/static/supersplat-viewer26/index.html`（解析 `?intro`、加载 m14、m13 `_cb` 递增）
- Modify: `backend/static/supersplat-viewer26/mods/m12-entry.js`（挂接 `__introBoot`）

**Interfaces:**
- Consumes: `?intro=1`（URL）、`settings.intro`（Task 1 产出）
- Produces: `window.__introBoot(viewer)`；`window.__introState()` 返回 `{ armed, installed, phase, radius, ratio, band, center }`；模型实体上已注入块且 `uRevealRadius = 0`

**本任务的可交付行为**：带 `intro=1` 打开 → 模型一出现就是**完全隐藏**的（半径 0）；不带 `intro=1` 或 `settings.intro.enabled === false` → 行为与现在**完全一致**。

- [ ] **Step 1: 建探针脚本（先写成"期望失败"）**

新建 `tmp/intro-probe/probe5.mjs`。它复用 `tmp/intro-probe/serve.mjs`（仓库根起静态服务，端口 8791）：

```js
// 探针 #5：m14 注入的静态显隐（Task 3）
// 判据全部是阈值，不做逐像素相等（headless 噪声 25~29%）
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:8791';
const MODEL = '/models/converted/8f3b2a5c-8f1a-4877-a011-b4794e35eb96/output.sog';
const SETTINGS = '/tmp/intro-probe/settings.json';   // 由本脚本写入（合并自引擎真实 settings.json）
const OUT = path.resolve('tmp/intro-probe/out5');
fs.mkdirSync(OUT, { recursive: true });

/** 以引擎真实 settings.json 为底，只替换/删除 intro 键——直接用 {intro:…} 会把 tonemapping/background 等全部抹掉 */
const writeSettings = (intro) => {
    const base = JSON.parse(fs.readFileSync('backend/static/supersplat-viewer26/settings.json', 'utf8'));
    if (intro) base.intro = intro; else delete base.intro;
    fs.writeFileSync(path.resolve('tmp/intro-probe/settings.json'), JSON.stringify(base));
};

const bright = (p) => {
    const { data } = PNG.sync.read(fs.readFileSync(p));
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2] > 24) n++;
    }
    return n;
};

const url = (extra) => `${BASE}/backend/static/supersplat-viewer26/index.html`
    + `?content=${encodeURIComponent(MODEL)}&noui=1&webgl=1&nofx=1&aa=1`
    + `&settings=${encodeURIComponent(SETTINGS)}&${extra}`;

const run = async (browser, extra, label) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await page.addInitScript(() => {
        let real = null;
        Object.defineProperty(window, '__ann3dBoot', {
            configurable: true,
            get() { return (v) => { window.__probeViewer = v; return real ? real(v) : undefined; }; },
            set(fn) { real = fn; },
        });
    });
    await page.goto(url(extra), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.__probeViewer && window.__probeViewer.modelLoadedFinal), null, { timeout: 180000 });
    await new Promise(r => setTimeout(r, 4000));   // 让注入稳定（m14 轮询间隔 100ms）
    const state = await page.evaluate(() => (window.__introState ? window.__introState() : null));
    const p = path.join(OUT, `${label}.png`);
    await page.screenshot({ path: p });
    const b = bright(p);
    await page.close();
    return { label, state, bright: b };
};

const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const results = [];

writeSettings({ delay: 999 });
results.push(await run(browser, 'intro=1', 'with-intro-huge-delay'));

writeSettings({ enabled: false });
results.push(await run(browser, 'intro=1', 'intro-disabled'));

writeSettings(null);
results.push(await run(browser, 'intro=1', 'intro-default-path'));

writeSettings(null);
results.push(await run(browser, '', 'no-intro-param'));

await browser.close();
for (const r of results) console.log(r.label, 'bright=', r.bright, 'state=', JSON.stringify(r.state));

const [hidden, disabled, defpath, absent] = results;
const checks = {
    '带 intro=1 + delay 巨大 → 已注入且半径 0，画面全黑': hidden.state && hidden.state.installed === true && hidden.state.radius === 0 && hidden.bright === 0,
    // enabled:false 的语义是「完全不介入」：ctx 都不建 → __introState() 返回 null（不是 installed:false）
    'enabled:false → 完全不介入，画面正常': disabled.state === null && disabled.bright > 1000,
    // ★ 默认路径：settings 里根本没有 intro 键，但 URL 带了 intro=1 → 必须用 DEFAULTS 照常播。
    //   这是 spec 4.1 的语义（intro=1 && settings.intro?.enabled !== false），也是所有既有模型的默认路径。
    //   只断言「engaged」：__introState() 非 null（播完 phase=4 时 ctx 仍在，不会被清成 null）。
    '带 intro=1 且 settings 无 intro 键 → 用默认参数照常播（非 null）': defpath.state !== null && defpath.state.armed !== undefined,
    '无 intro 参数 → 完全不介入，画面正常': absent.state === null && absent.bright > 1000,
};
console.log(JSON.stringify(checks, null, 2));
if (Object.values(checks).some(v => !v)) { console.log('❌ Task 3 未通过'); process.exit(1); }
console.log('✅ Task 3 通过');
```

另外需要把 `backend/static/supersplat-viewer26/settings.json` 之外的 settings 路径打通——`serve.mjs` 起在仓库根，所以 `/tmp/intro-probe/settings.json` 能取到。**注意**：前端 `index.html` 里 `settings` 参数值是相对路径，浏览器按 iframe 的 URL 解析 → 传绝对路径 `/tmp/intro-probe/settings.json`。

- [ ] **Step 2: 跑探针确认失败**

```bash
node tmp/intro-probe/serve.mjs "D:/BaiduNetdiskDownload/Web3D" 8791 > tmp/intro-probe/server.log 2>&1 &
sleep 2
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe5.mjs
```
Expected: 三条全部 FAIL（`__introState` 不存在 → `state === null`，第一项 `hidden.bright` 远大于 0）。脚本以 exit 1 结束。

- [ ] **Step 3: 实现 `mods/m14-intro.js`（骨架部分）**

```js
/* ===== M14 入场扩散动画（泼溅模型径向显隐）★ 新增模块（非从原 bundle 拆分） =====
 * 加载方式: 经典 <script> 顺序加载，排在 m13 之后（index.html）
 * 改动约定: 自研文件，改动标 ★ 并同步 CUSTOM_PATCHES.md
 *
 * 契约（勿改）：
 *   - 走引擎原生 work-buffer 注入：gsplat.setWorkBufferModifier({glsl,wgsl}) + setParameter()
 *     unified 模式下 entity.gsplat.material 为 null，不能用改材质的老办法
 *   - ★ unified 计算路径的 modifySplatCenter 收到的是【世界空间】坐标（legacy 顶点路径才是局部），
 *     所以圆心用 viewer.sceneBound.center，半径是世界单位
 *   - 半径/带宽/抖动全部按比例给，运行时乘 boundRadius（或当前半径）→ 任意模型自适应
 */
(() => {
  const DEFAULTS = {
    enabled: true,
    delay: 0.3,
    firstRadius: 0.35,   // × boundRadius
    firstSpeed: 0.30,    // × boundRadius / 秒
    phasePause: 0,
    secondRadius: 1.15,  // × boundRadius
    secondSpeed: 0.23,   // × boundRadius / 秒
    oscillation: 0.02,   // × 当前半径
    bandWidth: 0.06,     // × 当前半径
    center: null,        // [x,y,z] 世界坐标，null = 用 sceneBound.center
  };

  // 与对标同构的径向显隐块（三函数签名固定，不可改）
  const CHUNK_GLSL = `
uniform float uRevealRadius;
uniform vec3  uRevealCenter;
uniform float uRevealOscillation;
uniform float uRevealTime;
uniform float uRevealDone;
uniform float uRevealBand;

void modifySplatCenter(inout vec3 center) {
    if (uRevealDone > 0.5) { return; }
    float d = length(center - uRevealCenter);
    float r = uRevealRadius + sin(uRevealTime * 3.0 + center.y * 0.5) * uRevealOscillation;
    if (d > r) { center = vec3(1e10); }
}

void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {
    if (uRevealDone > 0.5) { return; }
    float d = length(originalCenter - uRevealCenter);
    float r = uRevealRadius + sin(uRevealTime * 3.0 + originalCenter.y * 0.5) * uRevealOscillation;
    if (d > r) { scale = vec3(0.0); }
    else if (d > r - uRevealBand) { scale *= 1.0 - smoothstep(r - uRevealBand, r, d); }
}

void modifySplatColor(vec3 center, inout vec4 color) { }
`;

  const num = (v, d) => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : d);

  /** 配置规范化：返回 null 表示「显式关掉」；其余一律回落默认值。
   *  ★ 语义与 spec 4.1 一致：启动条件 = `intro=1 && settings.intro?.enabled !== false`
   *    ⇒ **配置缺席（或非对象）时必须照样播**，用 DEFAULTS；只有显式 `enabled: false` 才不播。
   *    早期版本在这里对缺席返回 null，导致「没配过 intro 的模型永远不播」——那是与需求相反的静默失效。 */
  const normalizeConfig = (raw) => {
    if (raw && typeof raw === 'object' && raw.enabled === false) return null;
    const cfg = { ...DEFAULTS };
    if (!raw || typeof raw !== 'object') return cfg;
    for (const k of ['delay', 'firstRadius', 'firstSpeed', 'phasePause', 'secondRadius', 'secondSpeed', 'oscillation', 'bandWidth']) {
      cfg[k] = num(raw[k], DEFAULTS[k]);
    }
    if (Array.isArray(raw.center) && raw.center.length === 3 && raw.center.every((n) => typeof n === 'number' && isFinite(n))) {
      cfg.center = raw.center.slice();
    }
    if (cfg.secondRadius < cfg.firstRadius) cfg.secondRadius = cfg.firstRadius;
    return cfg;
  };

  let ctx = null;   // { viewer, gsplat, cfg, boundRadius, center, phase, elapsed, radius, ... }
  let pollTimer = 0;

  const state = () => (ctx ? {
    armed: ctx.armed,
    installed: ctx.installed,
    phase: ctx.phase,
    radius: ctx.radius,
    ratio: ctx.boundRadius ? ctx.radius / ctx.boundRadius : 0,
    band: ctx.band,
    center: ctx.center,
  } : null);
  window.__introState = state;

  const install = () => {
    const gs = ctx.viewer.modelEntity.gsplat;
    gs.setWorkBufferModifier({ glsl: CHUNK_GLSL, wgsl: null });   // ★ WGSL 未验：先给 null → WebGPU 上不播也不报错
    gs.setParameter('uRevealRadius', 0);
    gs.setParameter('uRevealCenter', ctx.center);
    gs.setParameter('uRevealOscillation', 0);
    gs.setParameter('uRevealTime', 0);
    gs.setParameter('uRevealDone', 0);
    gs.setParameter('uRevealBand', ctx.band);   // = bandWidth × boundRadius（在轮询里已算好）
    ctx.gsplat = gs;
    ctx.installed = true;
    window.__ann3dIntroGate && window.__ann3dIntroGate(true);
    const app = ctx.viewer.global && ctx.viewer.global.app;
    if (app && typeof app.renderNextFrame !== 'undefined') app.renderNextFrame = true;
    console.log('[intro] 块已注入，boundRadius =', ctx.boundRadius.toFixed(3));
  };

  window.__introBoot = (viewer) => {
    if (ctx) return;
    const urlWantsIntro = !!(window.sse && window.sse.config && window.sse.config.intro);
    if (!urlWantsIntro) { console.log('[intro] 未请求入场动画，完全不介入'); return; }
    const app = viewer && viewer.global && viewer.global.app;
    if (!app || !app.systems || !app.systems.gsplat) { console.warn('[intro] 引擎无 gsplat 系统，跳过'); return; }
    Promise.resolve(window.sse && window.sse.settings).then((settings) => {
      const cfg = normalizeConfig(settings && settings.intro);
      if (!cfg) { console.log('[intro] settings.intro 未开启，不播'); return; }
      ctx = { viewer, gsplat: null, cfg, boundRadius: 0, center: [0, 0, 0], phase: 0, elapsed: 0, phaseElapsed: 0, lastAt: 0, radius: 0, band: 0, installed: false, armed: true };
      // 轮询等 modelEntity / sceneBound 就绪（流式模型 10~20s；m13 同款 100ms 轮询范式）
      let left = 600;
      pollTimer = setInterval(() => {
        const v = ctx && ctx.viewer;
        const sb = v && v.sceneBound;
        const ent = v && v.modelEntity;
        if (ent && ent.gsplat && sb && sb.halfExtents) {
          clearInterval(pollTimer); pollTimer = 0;
          ctx.boundRadius = Math.hypot(sb.halfExtents.x, sb.halfExtents.y, sb.halfExtents.z);
          ctx.center = ctx.cfg.center ? ctx.cfg.center.slice() : [sb.center.x, sb.center.y, sb.center.z];
          ctx.band = ctx.cfg.bandWidth * ctx.boundRadius;
          try { install(); } catch (e) { console.error('[intro] 注入失败，放弃动画:', e); }
          return;
        }
        if (--left <= 0) { clearInterval(pollTimer); pollTimer = 0; console.warn('[intro] 60s 未就绪，放弃'); }
      }, 100);
    }).catch((e) => console.error('[intro] settings 读取失败:', e));
  };
})();
```

`index.html` 三处改动：

1. `sseConfig` 里 `pindblclick` 那行之后加：
```js
                // ★ 2026-09-15 入场扩散动画（只读发布页由 AnnotationLayer 拼 ?intro=1；编辑器不拼）
                intro: url.searchParams.has('intro'),
```
2. `m13` 那行之后加（**并把 `_cb` 一起升到 `20260948`：m13 那行升到 20260948、**`m12-entry.js` 那行也必须升到 20260948**（它本任务被功能性改动过——加了 `__introBoot` 挂接，不升就会有人在陈旧缓存上拿到不带挂接的 m12，表现为「动画静默永不播」且无任何报错）、新增的 m14 用 20260948）：
```html
        <script src="./mods/m12-entry.js?_cb=20260948"></script>
        <script src="./mods/m13-ann3d.js?_cb=20260948"></script>
        <script src="./mods/m14-intro.js?_cb=20260948"></script>
```

`m12-entry.js` 在 `window.__ann3dBoot(viewer);` 之后加：
```js
    // ★ 2026-09-15 入场扩散动画：m14 挂接（与 m13 同款——此刻 modelEntity 可能仍为 null，m14 自行轮询）
    if (typeof window.__introBoot === 'function') window.__introBoot(viewer);
```

- [ ] **Step 4: 跑探针确认通过**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe5.mjs
```
Expected: `✅ Task 3 通过`，三项 checks 全 true。

- [ ] **Step 5: Commit**

```bash
git add backend/static/supersplat-viewer26/mods/m14-intro.js \
        backend/static/supersplat-viewer26/mods/m12-entry.js \
        backend/static/supersplat-viewer26/index.html
git commit -m "feat(intro): m14 骨架——work-buffer 注入 + 就绪即置半径 0"
```

---

### Task 4: m14 状态机 —— 两段式扩散 + 收尾摘除

**Files:**
- Modify: `backend/static/supersplat-viewer26/mods/m14-intro.js`

**Interfaces:**
- Consumes: Task 3 的 `ctx` / `install()`
- Produces: 逐帧推进的状态机；完成后 `installed === false` 且 `phase === 4`；`window.__introState().radius` 随帧单调增

- [ ] **Step 1: 写探针（先写成失败）**

新建 `tmp/intro-probe/probe6.mjs`：

```js
// 探针 #6：m14 状态机（Task 4）——两段式扩散 + 收尾摘除
// 判据全部是阈值，不做逐像素相等（headless 噪声 25~29%）
// ★ 不做墙钟时长断言：headless 下 performance.now 被虚拟化，只断言「采样序上的单调性」
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:8791';
const MODEL = '/models/converted/8f3b2a5c-8f1a-4877-a011-b4794e35eb96/output.sog';
const SETTINGS = '/tmp/intro-probe/settings.json';
const OUT = path.resolve('tmp/intro-probe/out6');
fs.mkdirSync(OUT, { recursive: true });

// 以真实 settings.json 为底（不能直接写 {intro:{}}：会抹掉 tonemapping/background）
const base = JSON.parse(fs.readFileSync('backend/static/supersplat-viewer26/settings.json', 'utf8'));
base.intro = { delay: 0.3 };            // 其余全用 DEFAULTS
delete base.intro.center;
fs.writeFileSync(path.resolve('tmp/intro-probe/settings.json'), JSON.stringify(base));

const bright = (p) => {
    const { data } = PNG.sync.read(fs.readFileSync(p));
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2] > 24) n++;
    }
    return n;
};

const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

const openPage = async (withIntro) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await page.addInitScript(() => {
        let real = null;
        Object.defineProperty(window, '__ann3dBoot', {
            configurable: true,
            get() { return (v) => { window.__probeViewer = v; return real ? real(v) : undefined; }; },
            set(fn) { real = fn; },
        });
    });
    const url = `${BASE}/backend/static/supersplat-viewer26/index.html`
        + `?content=${encodeURIComponent(MODEL)}&noui=1&webgl=1&nofx=1&aa=1`
        + `&settings=${encodeURIComponent(SETTINGS)}${withIntro ? '&intro=1' : ''}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.__probeViewer && window.__probeViewer.modelLoadedFinal), null, { timeout: 180000 });
    return page;
};

// ① 独立"满值"参照：不走入场动画跑一遍，作为 finished 的对照——不能用 finished 自己比自己（恒真断言）
const refPage = await openPage(false);
await new Promise(r => setTimeout(r, 4000));
const refPath = path.join(OUT, 'ref-full.png');
await refPage.screenshot({ path: refPath });
const fullRef = bright(refPath);
await refPage.close();
console.log('满值参照 bright =', fullRef);

// ② 正经跑一遍入场动画，逐帧采样
const page = await openPage(true);
const samples = [];
for (let i = 0; i < 16; i++) {
    const st = await page.evaluate(() => (window.__introState ? window.__introState() : null));
    const p = path.join(OUT, `s${String(i).padStart(2, '0')}.png`);
    await page.screenshot({ path: p });
    samples.push({ i, state: st, bright: bright(p) });
    if (st && st.installed === false && st.phase === 4) break;
    await new Promise(r => setTimeout(r, 400));
}
await browser.close();

for (const s of samples) {
    console.log(`#${s.i} phase=${s.state ? s.state.phase : '-'} radius=${s.state ? s.state.radius.toFixed(3) : '-'} bright=${s.bright}`);
}
const withState = samples.filter(s => s.state);
const radii = withState.map(s => s.state.radius);
const monotonic = radii.every((r, i) => i === 0 || r >= radii[i - 1] - 1e-6);
const zeroed = samples.find(s => s.state && s.state.installed === true && s.bright === 0);
const finished = samples.find(s => s.state && s.state.installed === false && s.state.phase === 4);
const mid = samples.find(s => {
    if (!s.state || s.state.installed === false) return false;
    return s.state.radius > 0 && s.bright > 0 && s.bright < fullRef;
});
const checks = {
    '满值参照本身有内容（未走动画时模型正常显形）': fullRef > 1000,
    '存在「已注入且半径 0」的采样（模型还没开始长）': !!zeroed,
    '存在「半径 > 0 且亮像素介于 0 与满之间」的采样（真的在长）': !!mid,
    '收尾：installed === false 且 phase === 4': !!finished,
    // ★ 对照独立的满值参照，不是拿 finished 比自己（否则恒真）
    '完成后亮像素 ≥ 满值参照的 70%（真的完全显形了）': finished ? finished.bright >= fullRef * 0.7 : false,
    'radius 采样序单调不减': monotonic,
};
console.log(JSON.stringify(checks, null, 2));
if (Object.values(checks).some(v => !v)) { console.log('❌ Task 4 未通过'); process.exit(1); }
console.log('✅ Task 4 通过');
```

- [ ] **Step 2: 跑探针确认失败**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe6.mjs
```
Expected: FAIL —— 半径恒为 0（状态机还没写），(b)(c) 不满足。

- [ ] **Step 3: 实现状态机**

在 `m14-intro.js` 的 `install()` 之后追加，并把 `install()` 末尾改为调用 `startTicking()`：

```js
  const app = () => (ctx && ctx.viewer && ctx.viewer.global ? ctx.viewer.global.app : null);
  // ★ 只依赖「每帧相对增量」的单调性，不对绝对时长做断言（headless 下 performance.now 被虚拟化）
  const tickNow = () => performance.now();
  let a0 = null;

  /** 推 uniform + 催帧（m10 已把 autoRender 置 false，不催帧动画会停） */
  const push = () => {
    const gs = ctx && ctx.gsplat;
    if (!gs) return;
    gs.setParameter('uRevealRadius', ctx.radius);
    gs.setParameter('uRevealOscillation', ctx.cfg.oscillation * Math.max(ctx.radius, 1e-6));
    gs.setParameter('uRevealBand', Math.max(ctx.cfg.bandWidth * ctx.radius, 1e-6));
    gs.setParameter('uRevealTime', ctx.elapsed);
    gs.setParameter('uRevealDone', 0);
    const a = app();
    if (a && typeof a.renderNextFrame !== 'undefined') a.renderNextFrame = true;
  };

  const finish = () => {
    const gs = ctx.gsplat;
    ctx.phase = 4;
    ctx.radius = ctx.cfg.secondRadius * ctx.boundRadius;
    try {
      gs.setParameter('uRevealRadius', ctx.radius);
      gs.setParameter('uRevealTime', ctx.elapsed);
      // ★ 顺序有讲究：先把块整体关掉（uRevealDone=1 → 三个函数直接 return）让本帧就无副作用，
      //   再摘除 modifier。反了会有一帧「半径未满但块已失效」的闪烁。
      gs.setParameter('uRevealDone', 1);
      const a = app();
      if (a && typeof a.renderNextFrame !== 'undefined') a.renderNextFrame = true;
      gs.setWorkBufferModifier(null);
      if (a && typeof a.renderNextFrame !== 'undefined') a.renderNextFrame = true;
    } catch (e) { console.warn('[intro] 摘除失败:', e && e.message); }
    ctx.installed = false;
    window.__ann3dIntroGate && window.__ann3dIntroGate(false);
    ctx.armed = false;
    if (a0) a0.off('framerender', tick);
    console.log('[intro] 扩散完成，已摘除');
  };

  const tick = () => {
    if (!ctx || ctx.phase === 4) return;
    const dt = Math.min(0.1, (tickNow() - ctx.lastAt) / 1000);   // ★ 单帧步长封顶：切标签页回来不会一步跳完
    ctx.lastAt = tickNow();
    ctx.elapsed += dt;
    const c = ctx.cfg;
    const R = ctx.boundRadius;
    if (ctx.phase === 0) {
      if (ctx.elapsed >= c.delay) { ctx.phase = 1; ctx.phaseElapsed = 0; }
      push();
      return;   // push 内部会催帧 → 自维持出帧，delay 期间画面保持全隐
    }
    ctx.phaseElapsed += dt;
    const firstTarget = c.firstRadius * R;
    const secondTarget = c.secondRadius * R;
    if (ctx.phase === 1) {
      // firstSpeed 单位是 ×boundRadius/秒 → 乘 R 得世界单位/秒；默认 0.35/0.30 ≈ 1.17s 到段末
      ctx.radius = Math.min(c.firstSpeed * R * ctx.phaseElapsed, firstTarget);
      if (ctx.radius >= firstTarget) {
        ctx.radius = firstTarget;
        ctx.phase = c.phasePause > 0 ? 2 : 3;
        ctx.phaseElapsed = 0;
      }
    } else if (ctx.phase === 2) {
      if (ctx.phaseElapsed >= c.phasePause) { ctx.phase = 3; ctx.phaseElapsed = 0; }
    } else if (ctx.phase === 3) {
      // 默认 (1.15-0.35)/0.23 ≈ 3.48s
      ctx.radius = Math.min(firstTarget + c.secondSpeed * R * ctx.phaseElapsed, secondTarget);
      if (ctx.radius >= secondTarget) { finish(); return; }
    }
    push();
  };

  const startTicking = () => {
    const a = app();
    if (!a) { console.warn('[intro] 无 app，放弃动画'); return; }
    a0 = a;
    ctx.lastAt = tickNow();
    ctx.phaseElapsed = 0;
    a.on('framerender', tick);
    a.renderNextFrame = true;
    console.log('[intro] 状态机启动，delay =', ctx.cfg.delay, 's');
  };
```

并在 `install()` 末尾把 `console.log('[intro] 块已注入…')` 一行之后接上 `startTicking();`。

- [ ] **Step 4: 跑探针确认通过**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe6.mjs
```
Expected: `✅ Task 4 通过`，四项判据全 true。

- [ ] **Step 5: 确认无残留（再跑一次 Task 3 的探针）**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe5.mjs
```
Expected: 仍 `✅ Task 3 通过`（`delay:999` 那档永不完成 → 仍应处于隐藏态）。

- [ ] **Step 5b: 升缓存击穿号（本任务改了 m14 的内容，必须换新号）**

`index.html` 里把 `./mods/m14-intro.js?_cb=20260948` 改成 **`?_cb=20260949`**；
`AnnotationLayer.tsx` 里页级 `params.set('_cb', '20260948')` 改成 **`'20260949'`**，并在其上方版本变更史里追加一行说明。

理由（仓库既有约定，见 `CUSTOM_PATCHES.md`）：动过的模块必须换新 `_cb`，否则已经缓存过 `m14-intro.js?_cb=20260948` 的浏览器会继续用**只有骨架、没有状态机**的旧版本——现象是「动画永远停在半径 0，模型一直不出现」且无任何报错。页级 `_cb` 必须 ≥ 引擎最新模块号。

- [ ] **Step 6: Commit**

```bash
git add backend/static/supersplat-viewer26/mods/m14-intro.js
git commit -m "feat(intro): m14 两段式扩散状态机 + 完成后摘除"
```

---

### Task 5: m13 标柱门控（抑制不强制）

**Files:**
- Modify: `backend/static/supersplat-viewer26/mods/m13-ann3d.js`

**Interfaces:**
- Consumes: `window.__ann3dIntroGate(on)`（Task 3 的 m14 已在扩散期间调用 true、结束时调用 false）
- Produces: 扩散期间标注实体 `enabled === false` 且 hotspot DOM 隐藏；结束后恢复 m13 自己的判定结果

> **关键约束**：门控只能**抑制**，不能**强制显示**。m13 自己也会因 LOD / `spec.visible` 隐藏标注，所以必须写成 AND 进它自己的判定，绝不能写成"门控结束就 `enabled = true`"。

- [ ] **Step 1: 写探针（先写成失败）**

标柱必须由一个**父页面** postMessage 注入（m13 的消息监听有 `ev.source !== window.parent` 与同 hostname 双重校验，直接在同页 `window.postMessage` 会被丢），所以先建宿主页 `tmp/intro-probe/host7.html`：

```html
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>intro-probe7-host</title>
<style>html,body{margin:0;height:100%;background:#111}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>
</head>
<body>
<iframe id="v"></iframe>
<script>
  window.__boot = (src) => { document.getElementById('v').src = src; };
  window.__frame = () => document.getElementById('v').contentWindow;
  window.__sync = (items) => window.__frame().postMessage({ type: 'ann:sync', items }, '*');
</script>
</body></html>
```

再建 `tmp/intro-probe/probe7.mjs`：

```js
// 探针 #7：m13 标柱门控（Task 5）
// 不做动画时序断言——直接驱动 __ann3dIntroGate 做单元化验证，避免依赖扩散节奏
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:8791';
const MODEL = '/models/converted/8f3b2a5c-8f1a-4877-a011-b4794e35eb96/output.sog';
const OUT = path.resolve('tmp/intro-probe/out7');
fs.mkdirSync(OUT, { recursive: true });

// 以真实 settings.json 为底 + 显式关掉入场动画（本探针只验门控，不验动画）
const base = JSON.parse(fs.readFileSync('backend/static/supersplat-viewer26/settings.json', 'utf8'));
base.intro = { enabled: false };
fs.writeFileSync(path.resolve('tmp/intro-probe/settings.json'), JSON.stringify(base));

const viewerUrl = `${BASE}/backend/static/supersplat-viewer26/index.html`
    + `?content=${encodeURIComponent(MODEL)}&noui=1&webgl=1&nofx=1&aa=1`
    + `&settings=${encodeURIComponent('/tmp/intro-probe/settings.json')}`;

const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
page.on('console', m => { if (m.text().includes('ann3d') || m.text().includes('intro')) console.log('[page]', m.text().slice(0, 200)); });
await page.goto(`${BASE}/tmp/intro-probe/host7.html`, { waitUntil: 'domcontentloaded' });
await page.evaluate((u) => window.__boot(u), viewerUrl);

// 等引擎就绪（m13 会回传 viewer:ready 给父页；这里直接等 iframe 里的 __ann3dState 可用）
const vf = () => page.frames().find(f => f.url().includes('supersplat-viewer26'));
let ready = false;
for (let i = 0; i < 120; i++) {
    const f = vf();
    if (f) { ready = await f.evaluate(() => typeof window.__ann3dState === 'function' && !!window.__ann3dHasEntity).catch(() => false); }
    if (ready) break;
    await new Promise(r => setTimeout(r, 1000));
}
if (!ready) { console.log('❌ 引擎未就绪'); process.exit(1); }
await new Promise(r => setTimeout(r, 5000));   // 等模型就绪 & m13 的 modelEntity 轮询落地

// 注入一根标柱（模型局部坐标，放在模型包围盒中心附近）
const ITEM = {
    id: 'probe-pin-1', kind: 'pin', text: '探针标柱',
    position: [0, 0, 0], rotation: { x: 0, y: 0, z: 0 },
    worldSize: { w: 1, h: 1 }, visible: true,
};
await page.evaluate((it) => window.__sync([it]), ITEM);
await new Promise(r => setTimeout(r, 3000));

const frame = vf();
const readEnabled = async () => {
    const st = await frame.evaluate(() => (window.__ann3dState ? window.__ann3dState() : null));
    return st && Array.isArray(st.entries) ? st.entries.map(e => ({ id: e.id, enabled: e.enabled })) : null;
};

const before = await readEnabled();
console.log('注入后:', JSON.stringify(before));

// ★ 催帧只用公开协议：m13 收到 ann:select 会置 app.renderNextFrame = true
//   （本探针没装 __ann3dBoot 捕获钩子，iframe 里没有 __probeViewer）
const poke = async () => {
    await page.evaluate(() => window.__frame().postMessage({ type: 'ann:select', id: 'probe-pin-1' }, '*'));
    await new Promise(r => setTimeout(r, 1500));
};

await frame.evaluate(() => window.__ann3dIntroGate(true));
await poke();
const during = await readEnabled();
console.log('门控开启:', JSON.stringify(during));

await frame.evaluate(() => window.__ann3dIntroGate(false));
await poke();
const after = await readEnabled();
console.log('门控关闭:', JSON.stringify(after));

await page.screenshot({ path: path.join(OUT, 'final.png') });
await browser.close();

const checks = {
    '标柱已注入（entries 非空）': !!before && before.length > 0,
    '注入后默认可见（无门控时零影响）': !!before && before.every(e => e.enabled === true),
    '门控开启 → 全部 enabled === false': !!during && during.length > 0 && during.every(e => e.enabled === false),
    '门控关闭 → 全部恢复 enabled === true': !!after && after.length > 0 && after.every(e => e.enabled === true),
};
console.log(JSON.stringify(checks, null, 2));
if (Object.values(checks).some(v => !v)) { console.log('❌ Task 5 未通过'); process.exit(1); }
console.log('✅ Task 5 通过');
```

> 所有断言都在 **iframe 上下文**里读（`window.__ann3dIntroGate` / `window.__ann3dState` 都是 iframe 内的全局）。`updateEntry` 由 `prerender` 驱动，静止时可能不出帧，所以每次改门控后必须催一帧——这里用 `ann:select` 协议消息（m13 内部会置 `renderNextFrame`）。若 1.5s 仍未见 `enabled` 变化，把等待加到 3s 复测。

- [ ] **Step 2: 跑探针确认失败**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe7.mjs
```
Expected: FAIL —— `window.__ann3dIntroGate` 未定义。

- [ ] **Step 3: 实现门控**

在 `m13-ann3d.js` 的 `annEntities` Map 声明附近加模块级标记：

```js
  // ★ 2026-09-15 入场扩散门控：m14 在泼溅模型扩散显形期间置真，抑制标柱上屏。
  //   只做「抑制」——绝不强制显示。m13 自己也会因 LOD/spec.visible 隐藏标注，
  //   所以下面三处都必须写成 AND 进 m13 自己的判定（写成「门控结束就 enabled=true」会覆盖掉 LOD）。
  //   未调用时恒为 false → 无入场动画的页面（编辑器）行为零变化。
  let introRevealActive = false;
  window.__ann3dIntroGate = (on) => { introRevealActive = !!on; };
```

三处 `entity.enabled` 赋值分别改成：

- `:513`（`buildEntry` 内）：`entity.enabled = spec.visible !== false && !introRevealActive;`
- `:658`（`reconcile` 同键分支）：`old.entity.enabled = it.visible !== false && !introRevealActive;`
- `:741-744`（`updateEntry` 每帧判定，**同时管 hotspot DOM**）：
```js
    const vis = spec.visible !== false && e.vis !== false;
    // ★ 入场扩散门控：抑制期间连 hotspot DOM 一起收（否则实体关了 DOM 还浮着）
    const effectiveVis = vis && !introRevealActive;
    entity.enabled = effectiveVis;
    if (!effectiveVis) {
      e.hotspotDom.style.display = 'none';
      return;
    }
```

- [ ] **Step 4: 跑探针确认通过**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe7.mjs
```
Expected: `✅ Task 5 通过`。

- [ ] **Step 5: 确认关闭态零影响**

不带 `intro=1` 再跑一次 Task 3 的探针第三条（`no-intro-param` 档），并目视确认编辑器页面（`/admin/annotation-editor`）标柱照常显示、`__introState()` 为 null。

- [ ] **Step 5b: 升缓存击穿号（本任务改了 m13 的内容）**

`index.html` 里把 `./mods/m13-ann3d.js?_cb=20260948` 改成 **`?_cb=20260950`**；
`AnnotationLayer.tsx` 里页级 `params.set('_cb', '20260949')` 改成 **`'20260950'`**，并追加一行变更史。

理由同上：不换号，已缓存过旧 m13 的浏览器会拿到**没有门控**的版本——现象是「标柱在模型扩散期间就浮在空中」。

- [ ] **Step 6: 改 `CUSTOM_PATCHES.md` + Commit**

在 `CUSTOM_PATCHES.md` 的改动清单追加一条（含 m14 新增、m13 三处门控、m12 挂接一行、index.html 加载与各模块 `_cb` 的具体值），并更新 `:24-38` 的模块映射表加一行 m14。

```bash
git add backend/static/supersplat-viewer26/mods/m13-ann3d.js \
        backend/static/supersplat-viewer26/CUSTOM_PATCHES.md
git commit -m "feat(intro): m13 标柱扩散门控（抑制不强制）"
```

---

### Task 6: 只读发布入口接线

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/PublishedModelViewer.tsx`
- Modify: 其余只读入口（逐一判定后决定）

**Interfaces:**
- Consumes: `AnnotationLayer` 的 `intro` prop（Task 2）
- Produces: `/view/:modelId` 的 iframe URL 带 `intro=1`；编辑器不带

**逐入口判定**（读各入口拼 URL 的代码后定，判定原则：只读展示就传，编辑器不传）：

| 入口 | 位置 | 是否传 `intro` |
|---|---|---|
| `/view/:modelId` | `PublishedModelViewer.tsx` | **是**（本任务必做） |
| `/showcase` | `showcase/pages/ShowcasePage.tsx` | 待判（若自带 poster 遮罩，确认遮罩消失与扩散不冲突） |
| `/gallery` | `pages/Gallery/GalleryPage.tsx` | 待判（卡片 hover 预览可能不适合播动画） |
| 首页 | `Home/HomePage.tsx` + `stream/StreamModelCard.tsx` | 待判（同上） |
| 编辑器 | `editor/EditorCanvas.tsx` | **否**（已由"不传 prop"天然满足） |

- [ ] **Step 1: 写 UI 探针（先写成失败）**

新建 `tmp/intro-probe/probe8.mjs`：

```js
// 探针 #8：只读发布页确实带上了 intro=1，编辑器确实没带（Task 6）
// 前置：后端(.venv312) + 前端 dev(5173) 都在跑；用法：node probe8.mjs <已发布模型ID>
import { chromium } from 'playwright';
import fs from 'node:fs';

const MODEL_ID = process.argv[2];
if (!MODEL_ID) { console.log('用法: node probe8.mjs <已发布模型ID>'); process.exit(2); }
const FE = 'http://127.0.0.1:5173';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

const iframeSrc = async (url, label) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // 等 iframe 出现（发布页/编辑器都会先挂 AnnotationLayer）
    await page.waitForSelector('iframe', { timeout: 60000 });
    const src = await page.$eval('iframe', (el) => el.getAttribute('src') || el.src);
    console.log(`[${label}]`, src);
    return src;
};

const viewSrc = await iframeSrc(`${FE}/view/${MODEL_ID}`, 'view');
await browser.close();

// 编辑器不做运行时断言（它的 URL 还带模型参数等，形态不稳定），
// 改用源码级守卫：编辑器渲染 AnnotationLayer 的地方不得出现 intro
const editorSrc = fs.readFileSync('node_modules/web-frontend/src/components/3d/annotations/editor/EditorCanvas.tsx', 'utf8');
const editorPassesIntro = /<AnnotationLayer[\s\S]{0,600}?\bintro\b/.test(editorSrc);

const checks = {
    '/view 的 iframe URL 带 intro=1': viewSrc.includes('intro=1'),
    '/view 的 iframe URL 带当前页级 _cb=20260951': viewSrc.includes('_cb=20260951'),
    '编辑器不传 intro（源码级守卫）': editorPassesIntro === false,
};
console.log(JSON.stringify(checks, null, 2));
if (Object.values(checks).some(v => !v)) { console.log('❌ Task 6 未通过'); process.exit(1); }
console.log('✅ Task 6 通过');
```

> 前置：后端（`backend` 用 `.venv312` 启动）与前端 dev（5173）都在跑，且有一个**已发布**模型（`/view/` 只认 `fetchPublicModels()` 里的模型）。前端源码改完 vite 不热更，探针跑之前先重启 dev server + 硬刷新。

- [ ] **Step 2: 跑探针确认失败**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe8.mjs
```
Expected: FAIL —— `/view/` 的 iframe src 无 `intro=1`。

- [ ] **Step 3: 接线**

在 `PublishedModelViewer.tsx` 渲染 `<AnnotationLayer … />` 处，加 `intro`：

```tsx
      {/* ★ 2026-09-15 入场扩散动画：只读发布页开启（编辑器不传此 prop → 不播） */}
      <AnnotationLayer
        intro
        …既有 props 保持不变
      />
```

其余入口按上表判定结果同样处理；判定为"暂不传"的入口，在 `CUSTOM_PATCHES.md` 或本计划末尾记一行原因。

- [ ] **Step 4: 跑探针确认通过**

```bash
MSYS_NO_PATHCONV=1 node tmp/intro-probe/probe8.mjs
```
Expected: `✅ Task 6 通过`（`/view/` 有 `intro=1` + 新 `_cb`；编辑器无 `intro`）。

- [ ] **Step 5: Commit**

```bash
git add node_modules/web-frontend/src/components/3d/annotations/PublishedModelViewer.tsx
git commit -m "feat(intro): /view 发布页接入入场扩散动画"
```

---

### Task 7: 真浏览器观感确认与收口

**Files:**
- Modify: `docs/superpowers/specs/2026-09-15-splat-intro-reveal-design.md`（把「待确认」项改成已定结论）
- Modify: `backend/static/supersplat-viewer26/mods/m14-intro.js`（如需要，按观感调默认值）

**Interfaces:**
- Consumes: 前面全部
- Produces: 观感确认结论 + 默认参数定稿

- [ ] **Step 1: 【必须由人来看，不要派子代理】真机（非 headless）观感确认**

用**真实浏览器**（不是 headless）打开发布页并**硬刷新**，逐条确认。本步骤与 Step 2 是整份计划里唯一无法由代理代劳的两步——headless 下软件 GL + rAF 上限 + 25~29% 帧间噪声，测不了观感与流畅度。

⚠️ **前置：必须用「承载了当前源码」的 dev server**。vite 不热更 `node_modules` 下的源码，所以要用**新起的**实例（例：`cd node_modules/web-frontend && npx vite --port 5180`），并在改过前端源码后**重启它**再硬刷新。不要用旧实例，否则看到的是旧代码。

三个入口都要看（后两个是 Task 6 审查点名补上的——弹框的海报遮罩消失与扩散起止的时序此前无人核过）：
1. `/view/{已发布模型ID}` （例：`35c1c3c2-31ae-433c-8a29-024ce2510e1d`）——首要入口
2. `/showcase` → 点卡片打开的全屏弹框
3. `/gallery` → 卡片「🔍 查看详情」的全屏弹框
   （注：`/gallery` 弹框解析到的是后端**被钉住的旧引擎副本** `/app/_clones/iframe-stable`，那里**不会播**——这是预期的，要等引擎副本按运维流程刷新后才生效。别把它当成 bug，但也别据此认为"整条链路坏了"。）

每个入口确认：
1. 模型确实从中心一点点长出来，边界有轻微波动，不是死板正圆
2. 扩散期间**没有**标柱浮在空中；扩散结束后标柱出现
3. 末尾**没有**"突然闪一下全部显示"的跳变
4. 动画期间不卡顿
5. **弹框特有**：海报/加载遮罩消失的时机与扩散起点不打架（不能出现"遮罩没了但模型还没开始长"的空白期，也不能遮罩还盖着而模型已经长完）
6. 整段节奏是否合意（太快/太慢？边缘抖动是否合适？）——不满意就进 Step 2 调

同时顺带确认**编辑器零变化**：打开 `/admin/annotation-editor`，加载无动画、标柱立即显示、保存/吸附等既有流程照常。（Task 5 已用 6/6 运行时探针验过这条，这里只是目视复核。）

- [ ] **Step 2: 按观感调默认值（若需要）**

只调 `m14-intro.js` 里 `DEFAULTS` 的数值（比例/秒），**不要**改状态机结构。每调一次必须把 `index.html` 里 `m14-intro.js` 的 `_cb` 递增，**并且**把 `AnnotationLayer.tsx` 的页级 `_cb` 同步到 ≥ 该值（页级必须 ≥ 引擎最新模块号，这是本仓库既有约定）。

- [ ] **Step 3: 确认编辑器零变化（证据已存在，本条只需复核结论）**

**运行时证据已在 Task 5 取得**：真实 `/admin/annotation-editor` 页 6/6 全过——iframe URL 无 `intro`、`window.__introState() === null`、3 根真实标柱 `enabled === true`。目视复核已并入 Step 1 末尾（不重复做）。
本条要做的只有一件事：确认这份证据仍然成立（若此后有任何任务改过 `AnnotationLayer` 的默认值或编辑器的调用点，需重跑 Task 5 的 `editor-check5` 探针）。

- [ ] **Step 4: 更新 spec 的「待确认」**

把 spec 第七节替换为最终结论（哪些入口传了 `intro`、哪些没传及原因；WGSL 是否仍为 `null` 及后续项）。

- [ ] **Step 5: 跑全部回归**

```bash
cd backend && ../.venv312/Scripts/python.exe -m pytest tests/ -q
cd /d/BaiduNetdiskDownload/Web3D/node_modules/web-frontend && npx vitest run
```
Expected: 后端全绿；前端 **605 passed / 1 failed**，唯一失败为预存在的
`src/__tests__/App.test.tsx > should be importable without errors`（超时），需在交付说明里注明。

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore(intro): 观感定稿 + spec 收口 + 回归"
```

---

## 遗留项（交付时明确说明，不要假装已完成）

- **WGSL 路径未验证**：探针跑的都是 `webgl=1`。当前 `setWorkBufferModifier({ glsl, wgsl: null })` 在 WebGPU 设备上等价于不播动画（但也不会报错）。若发现真有 WebGPU 入口需要播，需要单独写 WGSL 块并用支持 WebGPU 的真实浏览器验证。
- **性能未测**：headless 测不了帧率。每帧主成本是 `setParameter` 触发的**工作缓冲全量重算**（O(N) splats），与带宽无关 —— 第一个可调项是**降低参数推送频率（每 N 帧推一次）或缩短动画时长**；`bandWidth: 0` 只省一个 `smoothstep`，不对症。
- **`models/*.splat` 无法在 viewer26 加载**（探针发现），与本功能无关，但会挡住用 `.splat` 资产做的本地复现。
