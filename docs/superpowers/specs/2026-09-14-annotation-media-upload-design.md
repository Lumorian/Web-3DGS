# 标注媒体文件上传设计

- 日期：2026-09-14
- 状态：待评审
- 范围：新增后端媒体上传接口（图片/视频，admin-only）+ 前端统一上传封装；接入「内容卡」（`contentType: image/video`）与「媒体标注」（`media`）；存量 base64 数据**不迁移**，读路径兼容；**引擎 m13 放行同源上传前缀**（见 §1.5，`_cb` 需升版）
- 不在范围：标注定位与卡片锚定（见另一份 spec `2026-09-14-pin-content-card-anchor-design.md`）；模型文件上传（已有通路）；AI 生成图（已有 `uploads/generation` 通路）；后端数据库 schema（零改动）

---

## 0. 决策摘要（已与用户确认）

| 决策点 | 结论 |
|---|---|
| 文件存到哪 | 后端本地磁盘 `backend/static/content-uploads/`，经现有 `/app` 静态挂载对外服务 |
| 谁能传 | **仅 admin**（`require_role('admin')`） |
| 媒体标注的「假上传」 | **本次一起改** |
| 存量 base64 数据 | **不迁移**，读路径兼容（全部位于软删行，见 §1.1） |
| URL 粘贴入口 | **保留**（存量数据与外部链接仍需要） |
| **引擎 m13 SEC 白名单** | **必须放行同源上传前缀 `/app/content-uploads/`**（§1.5）。不改引擎 → 只能放弃 §3.3 媒体标注那半 |

---

## 1. 背景与现状

### 1.1 两条「上传」路径，一条真一条假

| | 媒体标注（`media`） | 内容卡（`contentType: image/video`） |
|---|---|---|
| 怎么进数据 | `AnnotationEditModal.tsx:85-117` 纯前端 `FileReader.readAsDataURL` → base64 | 用户在 `editor/PinConfigPanel.tsx:217-227` **粘贴 URL** |
| 存什么 | `media.dataUrl` = `data:image/png;base64,...`，**内联进 DB 的 JSON 列** | `contentUrl` = 外部图床链接 |
| 后端参与 | **无** | 无 |
| 实际文件 | **不存在**（只是字符串） | 在外部服务 `irc.hk.lumorian.org`（**不在本仓库任何配置内**，实测无 CORS 头） |

库内实证（`backend/web3d.db`，共 136 行 / **活跃仅 10 行 / 软删 126 行**）：`data:image` 共 **18 处**，其中 **活跃行内 0 处**；`media.dataUrl` 为 base64 的标注 **17 条，全部已软删**。

> **即：当前没有任何一条存活的 base64 媒体标注。** 软删行可被恢复（PUT 是整集替换 + 软删语义），所以读路径兼容仍然要做（见 §3.4），但它是**廉价保险，不是紧急负担**。

### 1.2 base64 内联的代价（为什么必须改）

1. **每次保存全量重传**：标注保存是 `PUT /api/v1/models/{id}/annotations` **整集替换**（`backend/app/api/v1/models.py:700`），所有 base64 每次都随请求重传一遍。
2. **无有效上限**：`AnnotationEditModal.tsx:46` 的 50MB 上限意味着单张图最大约 67MB base64 塞进一个 JSON 列。
3. **视频路径从未被验证**：DB 中 `data:video` 出现 **0 次**；且视频只存 `{type, dataUrl, size}`，**不记原始尺寸**（渲染时才用 `videoWidth/videoHeight` 探测，取不到回退 2×2 —— `labelTextures.ts:656-657`）。

### 1.3 可复用的模板

`backend/app/api/v1/tenants.py:222-262`（租户 logo 上传）是仓库里唯一「正确的文件上传」范例：类型白名单 + 大小上限 + uuid 落盘 + 返回相对 URL。本设计照抄其结构，仅把鉴权从 `get_current_active_user` 换成 `require_role('admin')`。

`require_role` 定义于 `backend/app/dependencies.py:168`。

### 1.4 静态服务已就绪（已实测）

`backend/app/main.py:343` 挂载 `/app` → `FixedMimeStaticFiles(directory=static_dir, html=True)`：

- 该类覆写 `file_response` **按扩展名修正 MIME**（`main.py:319-341`）→ 上传的 `.png` / `.mp4` 自动拿到正确 `content-type`，无需额外处理
- 底层 `starlette 1.0.0` 的 `FileResponse` 支持 **HTTP Range** → 视频可拖动进度条播放

> ⚠️ **不要把文件写到 `backend/uploads/`**。该目录**没有任何对外路由**：nginx（`backend/nginx/nginx.conf`）只有 `/app/`、`/static/`、`/static-models/`、`/generation-models/`，FastAPI（`app/main.py:343-417`）也未挂载它，`docker-compose.yml:23` 只做了卷映射。写了等于写了访问不到。**必须落 `backend/static/` 下。**

### 1.5 拦路虎：引擎 m13 的 SEC 白名单（**本 spec 初版漏判**）

`backend/static/supersplat-viewer26/mods/m13-ann3d.js` 里有一道**安全白名单**，会拒绝一切非 `data:` 协议的媒体源：

```js
// m13-ann3d.js:436-440  makeTexture
if (!du.startsWith('data:image/') && !du.startsWith('data:video/')) {
  console.warn('[ann3d] 非 data:image/data:video dataUrl 拒绝（占位纹理）:', du.slice(0, 48));
  return texture;   // 空纹理占位
}

// m13-ann3d.js:644-650  reconcile
if (it.dataUrl !== undefined && it.dataUrl !== null &&
    !String(it.dataUrl).startsWith('data:image/') && !String(it.dataUrl).startsWith('data:video/')) {
  console.warn('[ann3d] 非 data:image/data:video dataUrl 拒绝（该条不建实体）:', ...);
  const old = annEntities.get(id);
  if (old) { disposeEntry(app, old); annEntities.delete(id); }
  continue;   // ★ 该条不建实体 —— 静默消失
}
```

源码注释写明了它的来意：`SEC(2026-09-06, Task 3)……拦截 http(s) 追踪/SSRF`。

**后果**：上传得到的 `/app/content-uploads/x.png` 会被**静默丢弃**（reconcile 层连实体都不建），媒体标注在编辑器与只读页两端**直接消失**。

**影响范围是分裂的，这点很重要**：

| | 是否受白名单影响 | 原因 |
|---|---|---|
| **内容卡**（`contentUrl`） | ❌ 不受影响 | 走 DOM `<img src>` / `<video src>`，同源加载天然可行，**零引擎改动** |
| **媒体标注**（`media`） | ✅ **受影响** | 由引擎渲染为纹理，必须过白名单 |

**结论**：内容卡那半可以零引擎改动落地；媒体标注那半（§3.3）**必须改引擎**。

**改法**：把白名单从「只认 `data:`」放宽为「认 `data:` **或同源上传前缀 `/app/content-uploads/`**」。

```js
const okData = du.startsWith('data:image/') || du.startsWith('data:video/');
const okUpload = du.startsWith('/app/content-uploads/');   // 同源相对路径，无 SSRF 面
if (!okData && !okUpload) { ...拒绝... }
```

**必须用紧前缀 `/app/content-uploads/`，不得放宽为整个 `/app/`** —— 否则 `/app/` 下任意路径（含 SPA 的 HTML）都会进入纹理加载路径，等于把 SSRF 面从"任意 http(s)"换成"任意同源路径"，白名单就失去意义了。

**连带代价**：改 mods 后必须 bump `_cb`（`index.html` 的 `_cb` **与**前端 iframe 侧的 `_cb` 必须同步，踩过这个坑），并追加 `CUSTOM_PATCHES.md` 改动条目。

> **若决定不改引擎**：则 §3.3 接入点 B（媒体标注改真上传）**必须放弃**，媒体标注只能维持 base64 现状；本 spec 其余部分（后端接口 + 内容卡上传）不受影响。

---

## 2. 后端设计

### 2.1 接口契约

```
POST /api/v1/annotations/media
Content-Type: multipart/form-data
鉴权: require_role('admin')

入参: file: UploadFile
响应 200: {
  "url":  "/app/content-uploads/{uuid12}{ext}",   // 同源相对 URL
  "kind": "image" | "video",
  "size": 123456
}
错误: 400 类型不在白名单 / 413 超限 / 401 未登录 / 403 非 admin
```

**实现位置**：新建 `backend/app/api/v1/annotation_media.py`，与 `models.py` 解耦（后者已 1400+ 行）。

### 2.2 白名单与上限

| 类型 | 扩展名 | MIME 前缀 | 上限 |
|---|---|---|---|
| 图片 | `.png` `.jpg` `.jpeg` `.webp` `.gif` | `image/` | 10 MB |
| 视频 | `.mp4` `.webm` | `video/` | **90 MB** |

上限做成配置项（`app/core/config.py`），不写死。

> 视频取 90MB 而非 100MB：`backend/nginx/nginx.conf:31` 的 `client_max_body_size 100M` 限制的是**整个请求体**，multipart 有边界与头部开销，须留余量。

### 2.3 尺寸探测的分工

- **图片宽高**：**客户端**探测（`new Image()` + `naturalWidth/naturalHeight`），现有 `AnnotationEditModal.tsx:102-110` 已是此做法。避免后端引入图像库依赖。
- **视频宽高**：**客户端**探测（`<video>` 的 `loadedmetadata` 事件 + `videoWidth/videoHeight`）。纯前端，无后端依赖，**顺带修掉 §1.2 第 3 条的已知缺口**。

**尺寸真源在客户端**；接口只负责落盘与返回 URL / kind / size，**不返回尺寸**。

---

## 3. 前端设计

### 3.1 统一上传封装

**落点修正（实现期核实）**：XHR 实现放在 `api/annotationAdapter.ts`，**不是** `api/annotation.api.ts`。该文件头明确写有约束：全项目标注相关的 `buildApiUrl` **只允许出现在适配器内**（`restPlugin` / `sync.api` 等一律经适配器）。因此 `annotation.api.ts` 只做薄封装（取 `getAuthToken()` 后委托 `adapter.uploadMedia`）。

在此新增：

```ts
uploadAnnotationMedia(file: File, onProgress?: (pct: number) => void): Promise<UploadedMedia>
// UploadedMedia = { url: string; kind: 'image' | 'video'; size: number }
```

- **必须用 `XMLHttpRequest` 而非 `fetch`**：`fetch` 无上传进度。90MB 的视频没有进度条是不可用的。
- `FormData` 组装；仓库**没有**可复用的通用上传封装（`pages/Upload/upload.service.ts:9-52` 是 `delay(2000)` + `Math.random()` 的 **Mock**，不可用；真实上传只有散落的 `fetch`+`FormData`）。
- 鉴权复用 `getAuthToken()`（与 `editorStore.tsx:428` 同款 `Bearer`）。

### 3.2 接入点 A：内容卡（图片 / 视频）

在 `editor/PinConfigPanel.tsx:217-227`（媒体地址输入框）旁追加「上传文件」按钮，成功后把返回 URL 写入 `contentUrl`。

- **保留** URL 输入框（决策 §0）
- **按角色显示**：`user.role` 为 `admin` / `super_admin` 时显示（范式见 `useAdminMenu.tsx:55-56`）；非 admin 不显示。
  - 注：仓库既有约定是「宽松显示、后端兜底」（`useAdminMenu.tsx:51-52`）。此处**刻意不沿用** —— 上传是写操作，误点后吃 403 体验很差；改为按角色隐藏，**同时**对 403 给明确提示（防角色字段缺失时静默失败）。

### 3.3 接入点 B：媒体标注（`media`）

`AnnotationEditModal.tsx:85-117` 的 `FileReader.readAsDataURL` 改为调用 §3.1 的上传接口：

- 拿回 URL → 写入 **`media.url`**（新增字段），`media.width` / `media.height` 写客户端探测到的真实尺寸
- **不再写 `media.dataUrl`**

### 3.4 读路径兼容（关键）

存量 base64（18 处 `data:image`、17 条 `media.dataUrl`）**全部位于软删行，活跃行内为 0**。软删行可被恢复，恢复成本远高于保留一个取值助手，因此**仍做读路径兼容、不做数据迁移**——但这是廉价保险，不是紧急负担。

引入单一取值助手：

```ts
mediaSrc(ann) = ann.media?.url ?? ann.media?.dataUrl
```

并替换所有把 `ann.media?.dataUrl` 当作「是不是媒体标注」判据的地方。

**实现期核实：替换点比初版列的多，共 7 个文件 16 处**（漏掉任一处，存量 base64 就会在 DOM 层 / 属性面板 / 换图判定处漏判）：

- `AnnotationLayer.tsx` —— `:374`（`hasDataUrl`）、`:386`（`isMedia`）、`:403`（`isMediaOpaque`）、**`:415`（第二个 `isMedia`，初版漏）**
- `labelTransform.ts:41-43`（`labelKindOf`）
- `annBridge.ts` 组装 `dataUrl` 下发给引擎处
- **`AnnotationPin.tsx:62/140/148`**（初版漏）
- **`PropertiesPanel.tsx:268/271/273`**（初版漏）
- **`threeLabelOverlay.tsx:225`**（初版漏）
- **`editorStore.tsx:662/1015`**（初版漏）

`<img src>` 与引擎纹理加载对 data URL 与 http URL **一视同仁**，读路径无需分支。

> ⚠️ **同源约束（硬性）**：媒体标注由引擎渲染为纹理（`Image → canvas 烘焙`），**非同源且无 CORS 头的 URL 会污染 canvas，使 `texImage2D` 抛安全错误**。本次上传落在同源 `/app/...`，满足要求；但若日后允许手填外部 URL 到 `media.url`，会踩同一个坑。因此 **`media.url` 只允许由上传接口写入**，编辑器不提供手填入口 —— 列为实现约束。

---

## 4. 风险与坑

1. **`backend/uploads/` 无对外路由**（§1.4）。落 `backend/static/` 下。
2. **nginx 请求体上限**是总量而非单文件（§2.2），视频上限取 90MB。
3. **鉴权不一致**：标注保存是 `get_current_user`（任何登录用户），本接口是 `require_role('admin')` → UI 必须按角色隐藏按钮，否则普通标注者吃 403。
4. **前端角色字段可能缺失**：`useAdminMenu.tsx:59-60` 有「取不到 role 就放行」的先例 → 上传按钮的判定需要兜底 + 明确报错，不能静默。
5. **`media.dataUrl` 字段名将与内容不再对应**（存的是 URL）→ 用新字段 `media.url` + 存量回退，不污染旧字段语义。
6. **视频原始尺寸此前从未被记录** → 本次改为客户端 `loadedmetadata` 探测。
7. **孤儿文件**：标注删除或图片更换后，磁盘文件会残留 → **本次不做**，列 follow-up。
8. **vite 不热更**：前端源码在 `node_modules/web-frontend` 下，改后必须重启 dev + 浏览器硬刷新。

---

## 5. 测试计划

**预存在失败基线（2026-09-14 实测，零源码改动时）—— 共 2 个，不计入回归**：

1. `src/__tests__/App.test.tsx`（UploadPage）
2. `src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx`（车流卡 xAxis 类目数 expected 6 / received 1）

⚠️ 第 2 个就在 `annotations` 目录内：跑该目录的基线是 **456 passed / 1 failed**（36 文件，35 过 / 1 失败），**不是"全绿"**。

**后端**（`backend/tests/`，目前**无任何上传测试**）：

- 非白名单类型拒绝（`.exe` / `.svg`）→ 400
- 超过上限拒绝 → 413
- 未登录 → 401；非 admin → 403
- 成功：返回 `url` 前缀为 `/app/content-uploads/`、`kind` 正确、文件确实落盘

**前端 vitest**：

- `uploadAnnotationMedia` 的成功 / 网络失败 / 403 三个分支
- `mediaSrc()` 助手：`url` 优先、`dataUrl` 回退、两者皆无返回空
- **防回归**：读路径替换后，存量纯 base64 标注仍被判定为 media

**引擎 m13 白名单（§1.5）**：

- 放行：`/app/content-uploads/xxx.png` 走通纹理路径（不出现 `[ann3d] …拒绝` 警告、实体被建立）
- **仍拒绝**：`https://evil.example/x.png` 这类任意 http(s) 源 —— **现有 SEC 意图必须保住，不得回归**
- **仍拒绝**：`/app/` 下其他路径（如 `/app/index.html`）—— 验证前缀是**紧前缀**而非整个 `/app/`

**探针（真实浏览器）**：

Playwright 合成鼠标在 iframe 内点击不走 parent 链，**必须真实浏览器**（已踩过）。

- 上传一张图 + 一个视频 → 保存 → 刷新 → 编辑器与只读页画廊**两端都能显示 / 播放**
- 视频进度条可拖动（验证 Range 生效）
- 非 admin 账号看不到上传按钮

---

## 6. 涉及文件

**后端**

| 文件 | 改动 |
|---|---|
| `app/api/v1/annotation_media.py` | **新增**：上传接口 |
| 路由注册处 | 挂载新 router |
| `app/core/config.py` | 新增上限配置项 |

**前端**（`node_modules/web-frontend/src/components/3d/annotations/`）

| 文件 | 改动 |
|---|---|
| `api/annotation.api.ts` | 新增 `uploadAnnotationMedia` |
| `editor/PinConfigPanel.tsx` | 内容卡「上传文件」按钮 |
| `AnnotationEditModal.tsx` | `media` 改走真上传 |
| `types/ModelAnnotationTypes.ts` | 新增 `media.url` |
| `labelTransform.ts` | 新增 `mediaSrc` 助手（`labelKindOf` 改用） |
| `AnnotationLayer.tsx` | 判据与取值替换 |
| `annBridge.ts` | 下发给引擎的媒体源改用 `mediaSrc` |

**引擎 mods**（`backend/static/supersplat-viewer26/`）—— **本 spec 初版曾把这里写成"零改动"，是错的**

| 文件 | 改动 |
|---|---|
| `mods/m13-ann3d.js` | `makeTexture`（`:436-440`）与 `reconcile`（`:644-650`）的 SEC 白名单放宽为「`data:` **或** `/app/content-uploads/` 同源前缀」（§1.5） |
| `index.html` | `_cb` `20260947` → `20260948` |
| 前端 iframe 侧 `_cb` | **必须同步**（踩过这个坑：外层 `_cb` 必须与引擎一致，否则缓存命中修复不生效） |
| `CUSTOM_PATCHES.md` | 追加本次改动条目 |

**后端 DB / schema**：零改动

---

## 7. Follow-up（本次明确不做）

- 孤儿文件清理（标注删除 / 换图后的磁盘残留）
- 视频服务端转码与封面帧
- 上传断点续传
- `media.url` 的手填入口（受 §3.4 同源约束限制）
- 存量 base64 数据的批量迁移（当前策略是永久兼容，不迁）
