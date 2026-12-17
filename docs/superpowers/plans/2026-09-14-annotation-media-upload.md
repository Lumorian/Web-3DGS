# 标注媒体文件上传 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把标注媒体（图片/视频）从「前端 base64 内联进 DB JSON 列」改为「上传到后端磁盘 + 存同源相对 URL」：新增 `POST /api/v1/annotations/media`（admin-only）与前端统一上传封装，接入「内容卡 `contentUrl`」与「媒体标注 `media.url`」两个写入口，**存量 21 处 base64 不迁移、读路径兼容**。

**Architecture:** 后端新增独立 router `app/api/v1/annotation_media.py`（与 1400+ 行的 `models.py` 解耦），落盘 `backend/static/content-uploads/{uuid12}{ext}`，经既有 `mount("/app", FixedMimeStaticFiles(...))` 对外服务（自带 MIME 修正 + HTTP Range）。前端 `annotation.api.ts` 暴露 `uploadAnnotationMedia`（XMLHttpRequest，带上传进度），实现收敛在 `annotationAdapter.ts`（`buildApiUrl` 红线）；新增 `mediaUpload.ts` 承载「格式/大小预检 → 上传 → 客户端尺寸探测 → 角色门控 → 错误文案」；读路径引入唯一取值助手 `mediaSrc(ann) = media.url ?? media.dataUrl ?? ann.mediaUrl`，替换全部「把 dataUrl 当媒体判据」的位置。

**Tech Stack:** FastAPI + SQLAlchemy(AsyncSession) + pydantic-settings（后端，Python 3.12 venv `.venv312`）；React 18 + zustand + TypeScript；vitest（前端单测，jsdom 用例需文件头 `// @vitest-environment jsdom`）；Playwright（真实浏览器探针，脚本落 `tmp/*.mjs`）；引擎 PlayCanvas viewer26 `mods/m13-ann3d.js`（经典 `<script>` 全局作用域）。

**Spec:** docs/superpowers/specs/2026-09-14-annotation-media-upload-design.md

**前置**：本计划假定 `docs/superpowers/plans/2026-09-14-pin-content-card-anchor.md`（F1 锚定重做）**已先落地**——两者都会改 `AnnotationLayer.tsx` / `labelTransform.ts` / `types/ModelAnnotationTypes.ts`，两个计划必须串行执行，不可并行。（据 F1 计划实际内容，其改动集为 `AnnotationLayer.tsx`、`types/ModelAnnotationTypes.ts`、`editor/editorStore.tsx`、`PinContentPopup.tsx`、`AnnotationViewerOverlay.tsx`、`renderers/AnnotationCardChrome.tsx`、`editor/EditorCanvas.tsx` + 新增 `contentCard.ts` / `ContentCardBody.tsx` / `ContentCardPreview.tsx`；与本计划的交集是 **`AnnotationLayer.tsx` / `types/ModelAnnotationTypes.ts` / `editor/editorStore.tsx`** 三处，执行 Task 4 时这三处必须按 F1 落地后的实际内容重新定位 `old_string`。）

**偏离说明（执行前必读，1 项）**：spec §3.4 断言「`<img src>` 与引擎纹理对 data URL / http URL 一视同仁，读路径无需分支」并据此声明「引擎 mods 零改动（无 `_cb` 变更）」——**该断言与现状不符，必须修正**。实测 `backend/static/supersplat-viewer26/mods/m13-ann3d.js:436`（`makeTexture`）与 `:644-650`（`reconcile`）存在 SEC 白名单：`dataUrl` 不以 `data:image/` 或 `data:video/` 开头即拒绝，reconcile 层是**整条不建实体**（`continue`）。因此若不动引擎，上传得到的 `/app/content-uploads/xxx.png` 会被静默丢弃 → **编辑器与只读页两端都看不到上传的图/视频**（spec §5 的探针验收项直接失败）。本计划把「最小面放行同源相对路径 + `_cb` 升版」作为 **Task 2** 落地（约 15 行改动，`CUSTOM_PATCHES.md` 追加「改动 16」）。若评审决定坚决不改引擎，则本计划的接入点 B（Task 6）必须放弃（媒体标注继续 base64），并在 spec 中修订「媒体标注走真上传」的决策——**不要**在放弃 Task 2 的情况下继续执行 Task 5/6。

**另一处与 spec 的措辞差异（非偏离，按现状执行）**：spec §2.2 写「上限做成配置项（`app/core/config.py`）」——仓库**不存在** `app/core/config.py`，配置真源是 `backend/app/config.py`（`Settings` + 模块级路径常量 `STATIC_DIR` 都在此文件）。

## Global Constraints

- **行号基准**：本计划的行号以当前 HEAD（`5b0febd`）为准。F1 计划落地后行号会漂移，**执行时一律用 `Edit` 的唯一文本匹配（`old_string` 逐字取自本计划的代码块），不要依赖行号**；同一文件内多处修改**从下往上**改，避免自身行号漂移。
- **测试命令（前后端各一条，已实测可用）**：
  - 前端：`cd node_modules/web-frontend && npm run test:run -- <路径>`（vitest 3.2.7；jsdom 用例文件头必须加 `// @vitest-environment jsdom`，默认环境是 `node`）。
  - 后端：`cd backend && ../.venv312/Scripts/python.exe -m pytest tests/<文件> -v`（系统 `python` 指向 `C:\Python314`，**没有**本项目依赖；仓库 venv 在 `D:/BaiduNetdiskDownload/Web3D/.venv312`）。
- **回归基线（改动前先记录，改动后逐项对齐）**：`npm run test:run -- src/components/3d/annotations` → 36 文件 / **456 passed, 1 failed**；唯一失败 = `src/components/3d/annotations/editor/readonlyHudScreens.block.test.tsx > ReadonlyHudScreens flow 块轴一致性 > 车流卡 xAxis 类目数 = 车流值个数（6），人流 = 8` —— **预存在失败，与本计划无关，不计入回归**。另 `src/__tests__/App.test.tsx`（UploadPage）同为预存在失败。
- **前端源码在 `node_modules/web-frontend` 下，vite 不热更**：任何前端改动后必须**重启 vite**（仓库根：`node node_modules/vite/bin/vite.js node_modules/web-frontend`）**并硬刷新浏览器**；否则看到的是旧模块（历史上多次把探针骗过去）。
- **引擎改动必须升 `_cb`**：`backend/static/supersplat-viewer26/index.html` 中 `<script src="./mods/m13-ann3d.js?_cb=20260947">` → `_cb=20260948`（当前最高版本号是 m13 的 20260947），否则浏览器缓存旧文件，Task 2 的修复"看起来没生效"。升版后只需浏览器 Ctrl+Shift+R，无需重启后端。
- **落盘目录铁律**：媒体文件只能落 `backend/static/content-uploads/`。**绝对不要写 `backend/uploads/`** —— 该目录没有任何对外路由：nginx（`backend/nginx/nginx.conf`）只代理 `/app/`、`/static/`、`/static-models/`、`/generation-models/`，FastAPI（`app/main.py:343+`）也未挂载它（`docker-compose.yml` 只做卷映射）→ 写了等于写了访问不到。
- **视频上限 90MB 而非 100MB**：`backend/nginx/nginx.conf:31` 的 `client_max_body_size 100M` 限制的是**整个请求体**，multipart 有边界串与头部开销，必须留余量，否则 100MB 文件在 nginx 层被 413（后端根本收不到，前端拿不到可读错误）。图片 10MB、视频 90MB，两值都做成 `Settings` 配置项（`ANNOTATION_MEDIA_IMAGE_MAX_BYTES` / `ANNOTATION_MEDIA_VIDEO_MAX_BYTES`），**不写死**。
- **`media.url` 只允许由上传接口写入（硬性）**：编辑器**不提供**手填 URL 入口。媒体标注由引擎渲染为纹理（`Image → canvas → getImageData → texImage2D` 烘焙，见 m13 `makeTexture`），**非同源且无 CORS 头的 URL 会污染 canvas，使 `texImage2D` 抛安全错误**；引擎侧 SEC 白名单也只放行 `/app/content-uploads/` 前缀。
- **鉴权不一致是刻意的**：标注保存是 `get_current_user`（任何登录用户），上传接口是 `require_role('admin')`。因此 UI 必须**按角色隐藏**上传按钮（`user.role` ∈ {`admin`, `super_admin`}），且对 403 给明确报错。注意仓库既有约定是「宽松显示、后端兜底」（`admin/core/menu/useAdminMenu.tsx:51-60`：取不到 role 就放行）——**此处刻意不沿用**：上传是写操作，误点吃 403 体验差。
- **角色字段可能缺失**：`localStorage.user_info` 只在**后台登录**（`admin/core/providers/authProvider.ts:88`）时写入；前台 `pages/Auth/AuthPage.tsx:26,52` 只写 `auth_token`。→ 角色取不到时**一律不放行**（隐藏按钮），但在面板上给一行兜底提示，**绝不静默**。
- **存量兼容，零迁移**：`media.dataUrl` 字段名将与内容不再对应（新数据存 URL）→ 用**新字段 `media.url`** + 存量回退，不污染旧字段语义，**不做数据迁移**（实测 `backend/web3d.db`：`model_annotations.data` 中 `data:image` 出现 18 次，`data:video` 出现 **0** 次）。
- **孤儿文件清理本次不做**（标注删除/换图后磁盘残留）→ 列 follow-up，见本计划末节。
- **`tmp/` 目录已被 `.gitignore:213` 忽略（`git ls-files tmp` = 0）**：探针脚本落 `tmp/*.mjs` **不入库**，提交步骤**不要** `git add tmp/...`（需要存档时手动 `git add -f`）。
- **引擎 mods 其余部分不动**：本计划只改 m13 的媒体源白名单（Task 2），m12 旧 `media:upsert` 兼容路径、`m13FlowMath.test.ts` 抽取的 `ann3d-flow-pure` 块均不动。
- **服务前提**：后端 `localhost:8000`（`cd backend && ../.venv312/Scripts/python.exe -m uvicorn app.main:app --port 8000`），前端 dev `localhost:5173`。开发态 vite 已配 `/api` 与 `/app` 代理到 8000（`node_modules/web-frontend/vite.config.ts` server.proxy），故返回的**同源相对 URL `/app/content-uploads/…` 在 5173 与 8000 两个 origin 下都可达**；生产态 nginx 的 `^~ /app/` 前缀优先于图片正则块，同样可达。
- 提交信息结尾固定加 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

## 文件结构

| 文件 | 职责 |
|---|---|
| `backend/app/config.py`（改） | 新增 `ANNOTATION_MEDIA_IMAGE_MAX_BYTES` / `ANNOTATION_MEDIA_VIDEO_MAX_BYTES` 两个配置项（上限单一真源） |
| `backend/app/api/v1/annotation_media.py`（新建） | 上传接口：扩展名白名单 → 分块读 + 超限即断 → uuid12 落盘 → 返回 `{url, kind, size}`（**不返回尺寸**） |
| `backend/app/main.py`（改） | 注册新 router：`prefix="/api/v1/annotations"` |
| `backend/tests/test_annotation_media_upload.py`（新建） | 后端接口测试：400/413/401/403/200 + 落盘实证 + 目录守卫 |
| `.gitignore`（改） | 忽略 `backend/static/content-uploads/`（用户上传内容不入库） |
| `backend/static/supersplat-viewer26/mods/m13-ann3d.js`（改） | 媒体源 SEC 白名单放行同源 `/app/content-uploads/` 前缀（含可被单测抽取求值的标记块） |
| `backend/static/supersplat-viewer26/index.html`（改） | m13 `_cb` 20260947 → 20260948 |
| `backend/static/supersplat-viewer26/CUSTOM_PATCHES.md`（改） | 追加「改动 16」（原因/改动/re-apply 提示） |
| `node_modules/web-frontend/src/components/3d/annotations/api/annotationAdapter.ts`（改） | 新增 `UploadedMedia` / `UploadMediaOptions` / `AnnotationMediaUploadError` / `uploadMedia?` 与 XHR 默认实现（`buildApiUrl` 红线唯一落点） |
| `node_modules/web-frontend/src/components/3d/annotations/api/annotation.api.ts`（改） | 新增 `uploadAnnotationMedia(file, onProgress?)`（鉴权复用 `getAuthToken()`） |
| `node_modules/web-frontend/src/components/3d/annotations/mediaUpload.ts`（新建） | 上传编排（预检→上传→尺寸探测）、白名单/上限常量、角色门控、错误文案 |
| `node_modules/web-frontend/src/components/3d/annotations/labelTransform.ts`（改） | 新增 `mediaSrcOf(media)` / `mediaSrc(ann)`；`labelKindOf` 改用 `mediaSrc` |
| `node_modules/web-frontend/src/components/3d/annotations/types/ModelAnnotationTypes.ts`（改） | `media` 新增 `url?`，`dataUrl` 改可选并标注为存量兼容字段 |
| `node_modules/web-frontend/src/components/3d/annotations/AnnotationLayer.tsx`（改） | 4 处媒体判据改用 `mediaSrc` |
| `node_modules/web-frontend/src/components/3d/annotations/AnnotationPin.tsx`（改） | 1 处判据 + 2 处 `src` 改用 `mediaSrc` |
| `node_modules/web-frontend/src/components/3d/annotations/threeLabelOverlay.tsx`（改） | DOM/three 兜底路径 `mediaSrc` 改用助手 |
| `node_modules/web-frontend/src/components/3d/annotations/annBridge.ts`（改） | 缺源判定与下发源的取值改用 `mediaSrc` |
| `node_modules/web-frontend/src/components/3d/annotations/editor/PropertiesPanel.tsx`（改） | 属性面板媒体预览 3 处改用 `mediaSrc` |
| `node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.tsx`（改） | 「换图」判定与「媒体/看板互斥」判定改用助手 |
| `node_modules/web-frontend/src/components/3d/annotations/editor/PinConfigPanel.tsx`（改） | 内容区「上传文件」按钮（角色门控 + 进度 + 403 文案）；保留 URL 输入框 |
| `node_modules/web-frontend/src/components/3d/annotations/AnnotationEditModal.tsx`（改） | `handleMediaFile` 由 `FileReader` 改走真上传 → 写 `media.url` |
| `node_modules/web-frontend/src/components/3d/annotations/mediaUpload.test.ts`（新建） | mediaUpload 纯函数与编排单测 |
| `node_modules/web-frontend/src/components/3d/annotations/api/annotation.api.upload.test.ts`（新建） | `uploadAnnotationMedia` 成功/403/网络失败三分支（stub 全局 XHR） |
| `node_modules/web-frontend/src/components/3d/annotations/m13MediaSec.test.ts`（新建） | 抽取 m13 白名单块求值（真实现，非副本） |
| `node_modules/web-frontend/src/components/3d/annotations/labelTransform.test.ts`（改） | `mediaSrc` 三态 + 防回归（纯 base64 仍是 media） |
| `node_modules/web-frontend/src/components/3d/annotations/annBridge.test.ts`（改） | `media.url` 优先 + 存量 dataUrl 仍下发 |
| `node_modules/web-frontend/src/components/3d/annotations/editor/PinConfigPanel.upload.test.tsx`（新建） | 上传按钮角色门控 + 选中文件后写入 `contentUrl` |
| `node_modules/web-frontend/src/components/3d/annotations/AnnotationEditModal.upload.test.tsx`（新建） | 选中文件后写 `media.url`（且不再写 `media.dataUrl`） |
| `tmp/ann-media-upload-probe.mjs`（新建，**不入库**） | 真实浏览器探针：引擎直测 + 端到端 + Range + 非 admin |

---

### Task 1: 后端媒体上传接口（白名单 / 上限 / 落盘 / 鉴权）

**Files:**
- Create: `backend/app/api/v1/annotation_media.py`
- Modify: `backend/app/config.py`（在 `MODEL_CACHE_DIR: str = str(BACKEND_DIR / "cache" / "models")` 之后插入）
- Modify: `backend/app/main.py`（在 `application.include_router(weather.router, tags=["天气"])` 之后插入）
- Modify: `.gitignore`（在 `uploads/` 之后插入）
- Test: `backend/tests/test_annotation_media_upload.py`（新建）

**Interfaces:**
- Consumes: `app.config.STATIC_DIR`（= `backend/static/`，与 `main.py` 的 `mount("/app", …)` 同一物理目录）、`app.config.settings`（新增两个上限配置项）、`app.dependencies.require_role("admin")`。
- Produces:
  - `POST /api/v1/annotations/media`（`multipart/form-data`，字段名 `file`）→ `200 {"url": "/app/content-uploads/{uuid12}{ext}", "kind": "image"|"video", "size": int}`；错误 `400`（扩展名不在白名单 / 空文件）、`413`（超上限）、`401`（未登录）、`403`（非 admin）。
  - `app/api/v1/annotation_media.py` 模块级常量：`IMAGE_EXTS: set[str]`、`VIDEO_EXTS: set[str]`、`CONTENT_UPLOAD_DIR: Path`。

- [ ] **Step 1: 写失败测试**（完整文件，新建 `backend/tests/test_annotation_media_upload.py`）

```python
"""
标注媒体上传接口测试（POST /api/v1/annotations/media，★ 2026-09-14）

覆盖（spec §5）：
  非白名单类型 400（.exe / .svg / 无扩展名）/ 空文件 400
  超上限 413（图片与视频各一）且**不落残file**
  未登录 401 / 非 admin（editor、user）403
  成功 200：url 前缀 /app/content-uploads/、文件名 {12位hex}{ext}、kind、size、
            文件确实落盘且内容一致、**响应不含尺寸字段**（尺寸真源在客户端）

前置：`cd backend && ../.venv312/Scripts/python.exe -m pytest tests/test_annotation_media_upload.py -v`
"""
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.main import app
from app.dependencies import get_current_user
from app.config import settings
from app.api.v1.annotation_media import CONTENT_UPLOAD_DIR

URL = "/api/v1/annotations/media"
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 24
MP4_BYTES = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 24


def login_as(role: str) -> None:
    """把 get_current_user 覆盖为指定角色（require_role 内部依赖它 → 一并生效）。
    不调用 = 走真鉴权路径：无 Authorization 头 → OAuth2PasswordBearer 严格模式 401。"""
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=f"test-{role}", username=role, role=role, status="active"
    )


def listing() -> set:
    """当前落盘目录中的文件名集合（用于断言"超限不落残file"）"""
    return set(p.name for p in CONTENT_UPLOAD_DIR.glob("*")) if CONTENT_UPLOAD_DIR.exists() else set()


@pytest.mark.asyncio
async def test_reject_non_whitelist_extensions(client):
    login_as("admin")
    for name in ("a.exe", "b.svg", "noext"):
        resp = await client.post(URL, files={"file": (name, b"x", "application/octet-stream")})
        assert resp.status_code == 400, f"{name} -> {resp.status_code} {resp.text}"
        assert "Unsupported file extension" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_reject_empty_file(client):
    login_as("admin")
    before = listing()
    resp = await client.post(URL, files={"file": ("empty.png", b"", "image/png")})
    assert resp.status_code == 400, resp.text
    assert listing() == before, "空文件不应落盘"


@pytest.mark.asyncio
async def test_reject_over_image_limit_and_no_partial_file(client, monkeypatch):
    login_as("admin")
    monkeypatch.setattr(settings, "ANNOTATION_MEDIA_IMAGE_MAX_BYTES", 64)  # 上限配置项可覆盖（不写死的证明）
    before = listing()
    resp = await client.post(URL, files={"file": ("big.png", b"0" * 65, "image/png")})
    assert resp.status_code == 413, resp.text
    assert listing() == before, "超限请求必须清掉半截文件"


@pytest.mark.asyncio
async def test_reject_over_video_limit(client, monkeypatch):
    login_as("admin")
    monkeypatch.setattr(settings, "ANNOTATION_MEDIA_VIDEO_MAX_BYTES", 64)
    before = listing()
    resp = await client.post(URL, files={"file": ("big.mp4", b"0" * 65, "video/mp4")})
    assert resp.status_code == 413, resp.text
    assert listing() == before, "超限请求必须清掉半截文件"


@pytest.mark.asyncio
async def test_unauthorized_without_token(client):
    """不注入 get_current_user 覆盖 → 真鉴权：无 Authorization 头 → 401"""
    resp = await client.post(URL, files={"file": ("a.png", PNG_BYTES, "image/png")})
    assert resp.status_code == 401, resp.text


@pytest.mark.asyncio
@pytest.mark.parametrize("role", ["editor", "user"])
async def test_forbidden_for_non_admin(client, role):
    login_as(role)
    resp = await client.post(URL, files={"file": ("a.png", PNG_BYTES, "image/png")})
    assert resp.status_code == 403, resp.text
    assert "Insufficient permissions" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_upload_image_ok(client):
    login_as("admin")
    resp = await client.post(URL, files={"file": ("pic.png", PNG_BYTES, "image/png")})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["url"].startswith("/app/content-uploads/")
    assert data["kind"] == "image"
    assert data["size"] == len(PNG_BYTES)
    # ★ 接口不返回尺寸：尺寸真源在客户端（图片 naturalWidth / 视频 loadedmetadata）
    assert "width" not in data and "height" not in data

    name = data["url"].rsplit("/", 1)[-1]
    assert re.fullmatch(r"[0-9a-f]{12}\.png", name), name
    path = CONTENT_UPLOAD_DIR / name
    try:
        assert path.is_file(), f"返回了 URL 但文件没落盘: {path}"
        assert path.read_bytes() == PNG_BYTES
    finally:
        path.unlink(missing_ok=True)


@pytest.mark.asyncio
async def test_upload_video_ok(client):
    login_as("admin")
    resp = await client.post(URL, files={"file": ("clip.mp4", MP4_BYTES, "video/mp4")})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["kind"] == "video"
    assert data["url"].startswith("/app/content-uploads/")
    name = data["url"].rsplit("/", 1)[-1]
    assert re.fullmatch(r"[0-9a-f]{12}\.mp4", name), name
    (CONTENT_UPLOAD_DIR / name).unlink(missing_ok=True)


def test_upload_dir_is_under_static_not_uploads():
    """★ 坑 1 守卫：backend/uploads/ 没有任何对外路由（nginx 与 FastAPI 均未挂载）→ 必须落 backend/static/ 下"""
    p = Path(CONTENT_UPLOAD_DIR).resolve()
    assert p.name == "content-uploads"
    assert p.parent.name == "static", f"落盘目录必须在 backend/static 下，实际 {p}"
    assert "uploads" not in p.parts, "禁止写入 backend/uploads/（无对外路由，写了访问不到）"
```

- [ ] **Step 2: 运行确认失败**

Run: `cd backend && ../.venv312/Scripts/python.exe -m pytest tests/test_annotation_media_upload.py -v`

Expected: 收集期报错（模块还不存在），形如：

```
ERROR tests/test_annotation_media_upload.py - ModuleNotFoundError: No module named 'app.api.v1.annotation_media'
!!!!! Interrupted: 1 error during collection !!!!!
```

- [ ] **Step 3: 新增配置项**（`backend/app/config.py`，在 `MODEL_CACHE_DIR` 之后插入）

```python
    # ==================== 标注媒体上传（★ 2026-09-14）====================
    # 单文件上限（字节）。白名单：图片 .png/.jpg/.jpeg/.webp/.gif；视频 .mp4/.webm。
    # ★ 视频取 90MB 而非 100MB：nginx（backend/nginx/nginx.conf:31）的
    #   `client_max_body_size 100M` 限制的是【整个请求体】，multipart 有边界串/头部/其它字段开销，
    #   必须留余量；否则 100MB 文件在 nginx 层就被 413，后端根本收不到、前端也拿不到可读错误。
    ANNOTATION_MEDIA_IMAGE_MAX_BYTES: int = 10 * 1024 * 1024   # 10 MB
    ANNOTATION_MEDIA_VIDEO_MAX_BYTES: int = 90 * 1024 * 1024   # 90 MB
```

- [ ] **Step 4: 实现上传接口**（新建 `backend/app/api/v1/annotation_media.py`，完整文件）

```python
"""
标注媒体文件上传 API（图片 / 视频，admin-only）★ 2026-09-14

为什么单独一个模块：`app/api/v1/models.py` 已 1400+ 行，且该接口与模型 CRUD 无耦合
（只依赖 settings + 一个静态目录），单开文件便于升级与回归。

契约
----
POST /api/v1/annotations/media    multipart/form-data，字段名 file
  鉴权: require_role('admin')      ← 注意与标注保存（get_current_user，任何登录用户）不同
  200 : {"url": "/app/content-uploads/{uuid12}{ext}", "kind": "image"|"video", "size": 123456}
  400 : 扩展名不在白名单 / 空文件
  413 : 超过 settings.ANNOTATION_MEDIA_{IMAGE,VIDEO}_MAX_BYTES
  401 : 未登录        403 : 非 admin

落盘
----
`backend/static/content-uploads/`（= STATIC_DIR / "content-uploads"），经 `app/main.py:343`
的 `mount("/app", FixedMimeStaticFiles(directory=static_dir, html=True))` 对外服务：
  - 该类覆写 file_response 按扩展名修正 content-type（.png/.mp4 自动正确，无需额外处理）；
  - 底层 starlette FileResponse 支持 HTTP Range → 视频进度条可拖动。

★ 绝对不要改写落到 `backend/uploads/`：该目录没有任何对外路由（nginx 与 FastAPI 均未挂载，
  docker-compose 只做卷映射）→ 写了等于写了访问不到。本模块的 CONTENT_UPLOAD_DIR 由
  STATIC_DIR 派生，且 tests/test_annotation_media_upload.py 有目录守卫断言。

★ 接口不返回尺寸：尺寸真源在客户端（图片 `new Image()` 的 naturalWidth/naturalHeight、
  视频 `<video>` loadedmetadata 的 videoWidth/videoHeight），避免后端引入图像库依赖。
"""
import os
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from loguru import logger

from app.config import STATIC_DIR, settings
from app.dependencies import require_role
from app.models.user import User

router = APIRouter()

# 扩展名白名单（与前端 mediaUpload.ts 的 MEDIA_KIND_EXTS 必须一致；前端只是"早失败早提示"的预检，
# 真校验在后端这里）
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
VIDEO_EXTS = {".mp4", ".webm"}

# 落盘目录：backend/static/content-uploads/（见模块 docstring 的"落盘"段）
CONTENT_UPLOAD_DIR = STATIC_DIR / "content-uploads"

# 分块读大小（1MB）：避免 90MB 视频一次性 read() 进内存
_CHUNK = 1024 * 1024


def _kind_and_ext(filename: str) -> tuple[str, str]:
    """按扩展名判定媒体类别。返回 (kind, ext)；不在白名单 → 400。"""
    ext = os.path.splitext(filename or "")[1].lower()
    if ext in IMAGE_EXTS:
        return "image", ext
    if ext in VIDEO_EXTS:
        return "video", ext
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=(
            f"Unsupported file extension: {ext or '(none)'}. "
            f"Allowed images: {', '.join(sorted(IMAGE_EXTS))}; "
            f"videos: {', '.join(sorted(VIDEO_EXTS))}"
        ),
    )


@router.post("/media")
async def upload_annotation_media(
    file: UploadFile = File(..., description="标注媒体文件（图片 ≤10MB / 视频 ≤90MB）"),
    current_user: User = Depends(require_role("admin")),
):
    """
    上传标注媒体文件 → 返回同源相对 URL（前端写入 `media.url` 或内容卡 `contentUrl`）。
    """
    kind, ext = _kind_and_ext(file.filename or "")
    limit = (
        settings.ANNOTATION_MEDIA_IMAGE_MAX_BYTES
        if kind == "image"
        else settings.ANNOTATION_MEDIA_VIDEO_MAX_BYTES
    )

    CONTENT_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    # uuid12：12 位十六进制短 id（与 spec §2.1 一致）
    filename = f"{uuid.uuid4().hex[:12]}{ext}"
    dest = CONTENT_UPLOAD_DIR / filename

    total = 0
    try:
        with open(dest, "wb") as fp:
            while True:
                chunk = await file.read(_CHUNK)
                if not chunk:
                    break
                total += len(chunk)
                # ★ 先判上限再写：超限立即中断，不必把 90MB 全收完
                if total > limit:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=(
                            f"File too large: {total} bytes > {limit} bytes "
                            f"({kind} limit; image 10MB / video 90MB)"
                        ),
                    )
                fp.write(chunk)
        if total == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Empty file",
            )
    except HTTPException:
        # 半截/空文件不留盘（with 退出时文件已关闭）
        try:
            dest.unlink(missing_ok=True)
        except OSError:  # pragma: no cover - 极端权限问题不掩盖原始错误
            pass
        raise
    except Exception as e:
        try:
            dest.unlink(missing_ok=True)
        except OSError:  # pragma: no cover
            pass
        logger.error(f"[AnnotationMedia] upload failed: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to save media file: {e}",
        )

    url = f"/app/content-uploads/{filename}"
    logger.info(
        f"[AnnotationMedia] user={current_user.id} uploaded {kind} {filename} ({total} bytes) -> {url}"
    )
    return {"url": url, "kind": kind, "size": total}
```

- [ ] **Step 5: 注册路由**（`backend/app/main.py`，在 `application.include_router(weather.router, tags=["天气"])` 之后插入）

```python
    # 标注媒体上传（图片/视频，admin-only；落 backend/static/content-uploads/）
    # ★ 与标注保存（需登录即可）不同：本接口是写磁盘的写操作，限 admin（前端按角色隐藏入口）。
    from app.api.v1 import annotation_media as annotation_media_router
    application.include_router(
        annotation_media_router.router, prefix="/api/v1/annotations", tags=["标注媒体"]
    )
```

- [ ] **Step 6: 忽略上传落盘目录**（`.gitignore`，在 `uploads/` 那一行之后插入）

```gitignore
# ★ 2026-09-14：标注媒体上传落盘目录（backend/static/content-uploads/）
#    用户上传的图片/视频，属运行期数据不入库（与 backend/uploads/ 同理，但物理位置必须在 static 下）
backend/static/content-uploads/
```

- [ ] **Step 7: 运行测试确认通过**

Run: `cd backend && ../.venv312/Scripts/python.exe -m pytest tests/test_annotation_media_upload.py -v`

Expected: `10 passed`（`test_forbidden_for_non_admin` 参数化 2 例 + 其余 8 例）。若 `test_upload_*` 报 401/403，检查 `login_as()` 是否在请求前调用（覆盖的是 `get_current_user`，`require_role` 内部依赖它，故一并生效——已实测）。

- [ ] **Step 8: 提交**

```bash
git add backend/app/api/v1/annotation_media.py backend/app/config.py backend/app/main.py backend/tests/test_annotation_media_upload.py .gitignore
git commit -m "feat(标注): 媒体文件上传接口（admin-only，落 backend/static/content-uploads/）"
```

---

### Task 2: 引擎 m13 放行同源媒体源（+ `_cb` 升版 + 文档）

> **这一章是本计划对 spec「引擎零改动」的唯一偏离，原因见开头「偏离说明」。不做本任务，Task 5/6 上传后的媒体在编辑器与只读页两端都不会显示。**

**Files:**
- Modify: `backend/static/supersplat-viewer26/mods/m13-ann3d.js`（① 头部注释第 48 行；② `let annReady = false;` 之后插入白名单块；③ `makeTexture` 内的 SEC 判断；④ `reconcile` 内的 SEC 判断）
- Modify: `backend/static/supersplat-viewer26/index.html`（`m13-ann3d.js?_cb=20260947` → `20260948`）
- Modify: `backend/static/supersplat-viewer26/CUSTOM_PATCHES.md`（追加「改动 16」）
- Test: `node_modules/web-frontend/src/components/3d/annotations/m13MediaSec.test.ts`（新建）

**Interfaces:**
- Consumes: 无（纯函数 + 两处调用点）。
- Produces: m13 内部函数 `isAllowedMediaSrc(src: unknown): boolean`，被 `mods/m13-ann3d.js` 的 `makeTexture` 与 `reconcile` 共用；标记块 `/* ann3d-media-sec:begin */ … /* ann3d-media-sec:end */` 供 `m13MediaSec.test.ts` 抽取求值（与既有 `ann3d-flow-pure` 块同法）。

- [ ] **Step 1: 写失败测试**（新建 `node_modules/web-frontend/src/components/3d/annotations/m13MediaSec.test.ts`）

```ts
/**
 * m13MediaSec.test.ts —— 引擎侧媒体源 SEC 白名单（★ 2026-09-14 上传媒体接入）单测
 *
 * 引擎 mods/m13-ann3d.js 是经典 <script> 加载的普通 JS，前端无法 import ——
 * 同 m13FlowMath.test.ts 的做法：按标记块 ann3d-media-sec:begin/end 抽取源码求值，
 * 跑【真正上线的实现】而不是另抄一份副本。
 *
 * 断言的是「上传后的同源相对 URL 被放行、跨源/异常协议仍被拒」：
 *   放行：data:image/*、data:video/*、/app/content-uploads/…
 *   拒绝：http(s)://、协议相对 //、blob:、同前缀混淆 /app2/content-uploads/、空/null
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const M13_PATH = fileURLToPath(new URL('../../../../../../backend/static/supersplat-viewer26/mods/m13-ann3d.js', import.meta.url));

function loadMediaSec(): { isAllowedMediaSrc: (src: unknown) => boolean } {
  const src = readFileSync(M13_PATH, 'utf8');
  const m = /ann3d-media-sec:begin[^\n]*\n([\s\S]*?)\n[^\n]*ann3d-media-sec:end/.exec(src);
  if (!m) throw new Error('m13-ann3d.js 缺 ann3d-media-sec 标记块（同源媒体源白名单）');
  const block = m[1];
  if (/[`]|\$\{/.test(block)) throw new Error('ann3d-media-sec 块出现模板串/反引号（不支持，请用普通字符串）');
  // eslint-disable-next-line no-new-func
  return new Function(`${block}\nreturn { isAllowedMediaSrc };`)() as any;
}

describe('★ m13 媒体源 SEC 白名单（ann3d-media-sec 块）', () => {
  const { isAllowedMediaSrc } = loadMediaSec();

  it('放行上传接口返回的同源相对 URL（/app/content-uploads/…）', () => {
    expect(isAllowedMediaSrc('/app/content-uploads/ab12cd34ef56.png')).toBe(true);
    expect(isAllowedMediaSrc('/app/content-uploads/ab12cd34ef56.mp4')).toBe(true);
    expect(isAllowedMediaSrc('/app/content-uploads/ab12cd34ef56.webm')).toBe(true);
  });

  it('放行存量 base64（data:image / data:video）—— 存量不迁移，读路径必须继续可用', () => {
    expect(isAllowedMediaSrc('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isAllowedMediaSrc('data:video/mp4;base64,AAAA')).toBe(true);
  });

  it('拒绝跨源与异常协议（防 SSRF / canvas 污染 / 追踪）', () => {
    expect(isAllowedMediaSrc('http://evil.example/x.png')).toBe(false);
    expect(isAllowedMediaSrc('https://cdn.example/x.png')).toBe(false);
    expect(isAllowedMediaSrc('//evil.example/x.png')).toBe(false);
    expect(isAllowedMediaSrc('blob:http://localhost:5173/abc')).toBe(false);
    expect(isAllowedMediaSrc('javascript:alert(1)')).toBe(false);
  });

  it('拒绝前缀混淆与空值', () => {
    expect(isAllowedMediaSrc('/app2/content-uploads/x.png')).toBe(false);
    expect(isAllowedMediaSrc('/evil/app/content-uploads/x.png')).toBe(false);
    expect(isAllowedMediaSrc('')).toBe(false);
    expect(isAllowedMediaSrc(null)).toBe(false);
    expect(isAllowedMediaSrc(undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/m13MediaSec.test.ts`

Expected: FAIL —— `Error: m13-ann3d.js 缺 ann3d-media-sec 标记块（同源媒体源白名单）`（测试文件 1 failed）。

- [ ] **Step 3: 在 m13 中实现白名单块**（`backend/static/supersplat-viewer26/mods/m13-ann3d.js`，在 `let annReady = false;` 之后插入）

```js
  /* ====================================================================
   * ★ PATCH(2026-09-14) 媒体源 SEC 白名单 —— 放行同源相对上传路径
   * 背景：标注媒体上传接口（backend/app/api/v1/annotation_media.py）返回的是**同源相对 URL**
   *   （/app/content-uploads/{uuid12}{ext}），不再把文件 base64 内联进 DB。
   *   旧白名单只认 data:image/ 与 data:video/ → 上传后的图片/视频会被整条拒绝（reconcile 层
   *   不建实体），表现为"上传成功但标注不显示"，编辑器与只读页两端一致。
   * 放行口径（最小面）：仅同源相对路径 /app/content-uploads/ 前缀；http(s)/blob/协议相对一律拒绝。
   * 安全前提不变：非同源且无 CORS 头的 URL 会污染 canvas 使 texImage2D 抛安全错误
   *   （图片走 Image → canvas → getImageData 烘焙路径，见 makeTexture）。
   * ★ 本块被前端 m13MediaSec.test.ts 按标记抽取求值（改逻辑请同步该测试；块内不得出现反引号/模板串）。
   * ==================================================================== */
  /* ann3d-media-sec:begin */
  const isAllowedMediaSrc = (src) => {
    const s = String(src == null ? '' : src);
    if (!s) return false;
    if (s.indexOf('data:image/') === 0) return true;
    if (s.indexOf('data:video/') === 0) return true;
    if (s.indexOf('//') === 0) return false; // 协议相对 = 跨源，拒
    return s.indexOf('/app/content-uploads/') === 0;
  };
  /* ann3d-media-sec:end */
```

- [ ] **Step 4: 替换 makeTexture 内的 SEC 判断**

把（原第 434-439 行）：

```js
    // ★ SEC(2026-09-06, Task 3)：仅接受 data:image/ 与 data:video/ 数据协议（拦截 http(s) 追踪/SSRF；
    //   Ruling：首版媒体仅支持 dataUrl 数据（图片+视频），异常数据源 → warn + 空纹理占位（reconcile 层已整条丢弃）
    if (!du.startsWith('data:image/') && !du.startsWith('data:video/')) {
      console.warn('[ann3d] 非 data:image/data:video dataUrl 拒绝（占位纹理）:', du.slice(0, 48));
      return texture;
    }
```

换成：

```js
    // ★ SEC(2026-09-06, Task 3 / ★ 2026-09-14 扩展)：仅接受 data:image/、data:video/ 与
    //   同源上传路径 /app/content-uploads/（见 isAllowedMediaSrc；拦截 http(s) 追踪/SSRF/canvas 污染）。
    //   异常数据源 → warn + 空纹理占位（reconcile 层已整条丢弃）
    if (!isAllowedMediaSrc(du)) {
      console.warn('[ann3d] 非白名单媒体源拒绝（占位纹理）:', du.slice(0, 48));
      return texture;
    }
```

- [ ] **Step 5: 替换 reconcile 内的 SEC 判断**

把（原第 642-650 行）：

```js
      // ★ SEC(2026-09-06, Task 3)：dataUrl 仅接受 data:image/ 或 data:video/（拦截 http(s) 追踪/SSRF；
      //   Ruling：媒体首版仅支持 dataUrl 数据（图片+视频）；异常数据源 → warn + 该项跳过（降级为删除）
      if (it.dataUrl !== undefined && it.dataUrl !== null &&
          !String(it.dataUrl).startsWith('data:image/') && !String(it.dataUrl).startsWith('data:video/')) {
        console.warn('[ann3d] 非 data:image/data:video dataUrl 拒绝（该条不建实体）:', String(it.dataUrl).slice(0, 48));
        const old = annEntities.get(id);
        if (old) { disposeEntry(app, old); annEntities.delete(id); }
        continue;
      }
```

换成：

```js
      // ★ SEC(2026-09-06, Task 3 / ★ 2026-09-14 扩展)：媒体源仅接受 data:image/、data:video/
      //   与同源上传路径 /app/content-uploads/（见 isAllowedMediaSrc）；异常数据源 → warn + 该项跳过（降级为删除）
      if (it.dataUrl !== undefined && it.dataUrl !== null && !isAllowedMediaSrc(it.dataUrl)) {
        console.warn('[ann3d] 非白名单媒体源拒绝（该条不建实体）:', String(it.dataUrl).slice(0, 48));
        const old = annEntities.get(id);
        if (old) { disposeEntry(app, old); annEntities.delete(id); }
        continue;
      }
```

- [ ] **Step 6: 同步头部注释**（同文件，把 Task 3 说明里的 SEC 那一行改掉）

把：

```js
 *   - SEC 白名单扩展：dataUrl 仅接受 data:image/ 或 data:video/（http(s)/blob 异常源 → warn + 该项跳过）。
```

换成：

```js
 *   - SEC 白名单：dataUrl 接受 data:image/、data:video/ 与同源上传路径 /app/content-uploads/
 *     （★ 2026-09-14 扩展；http(s)/blob/协议相对异常源 → warn + 该项跳过，见 isAllowedMediaSrc）。
```

- [ ] **Step 7: 升 `_cb`**（`backend/static/supersplat-viewer26/index.html`）

把：

```html
        <script src="./mods/m13-ann3d.js?_cb=20260947"></script>
```

换成：

```html
        <script src="./mods/m13-ann3d.js?_cb=20260948"></script>
```

- [ ] **Step 8: 运行测试确认通过**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/m13MediaSec.test.ts`

Expected: `4 passed`。同时跑既有抽取式测试确认没写坏 m13 文件结构：`npm run test:run -- src/components/3d/annotations/m13FlowMath.test.ts` → `9 passed`。

- [ ] **Step 9: 文档「改动 16」**（`backend/static/supersplat-viewer26/CUSTOM_PATCHES.md`，追加在「改动 15」之后、`## 本地二开即时生效流程（物理拆分后）` 之前）

```markdown
### 改动 16：标注媒体源 SEC 白名单放行同源上传路径（★ 2026-09-14）

**文件**：`mods/m13-ann3d.js`（新增 `ann3d-media-sec` 标记块 `isAllowedMediaSrc` + 两处调用点）+ `index.html`（m13 `_cb` `20260947`→`20260948`）

**原因**：标注媒体由「前端 base64 内联进 DB」改为「上传到后端磁盘 + 存同源相对 URL」（新增接口 `POST /api/v1/annotations/media`，落 `backend/static/content-uploads/`）。m13 原有 SEC 白名单（改动 12/Task 3）只认 `data:image/` 与 `data:video/`，`reconcile` 层对不匹配项 `continue`（整条不建实体）→ 上传后的图片/视频在编辑器与只读页两端都不显示。

**改动**：新增纯函数 `isAllowedMediaSrc(src)`：放行 `data:image/`、`data:video/`、以 `/app/content-uploads/` 开头的同源相对路径；`//` 协议相对、`http(s)://`、`blob:` 等一律拒绝。`makeTexture`（占位纹理分支）与 `reconcile`（整条跳过分支）改用该函数。

**边界**：仅放行这一个同源前缀，不放行任意相对路径（防前缀混淆/SSRF）；非同源 URL 仍禁（图片走 `Image → canvas → getImageData` 烘焙，跨源会污染 canvas 使 `texImage2D` 抛安全错误）。

**re-apply 提示**：升级 bundle 重新物理拆分后 ① 确认 `mods/m13-ann3d.js` 含 `ann3d-media-sec:begin/end` 标记块与 `isAllowedMediaSrc`；② 确认 `makeTexture`/`reconcile` 两处 SEC 判断调用的是 `isAllowedMediaSrc` 而非硬编码的 `startsWith('data:image/')`；③ 前端 `src/components/3d/annotations/m13MediaSec.test.ts` 会抽取该块求值，缺块即红。
```

- [ ] **Step 10: 提交**

```bash
git add backend/static/supersplat-viewer26/mods/m13-ann3d.js backend/static/supersplat-viewer26/index.html backend/static/supersplat-viewer26/CUSTOM_PATCHES.md node_modules/web-frontend/src/components/3d/annotations/m13MediaSec.test.ts
git commit -m "feat(标注): 引擎放行同源上传媒体源（m13 SEC 白名单 + _cb=20260948，改动 16）"
```

---

### Task 3: 前端上传封装（XHR + 进度 + 预检 + 尺寸探测 + 角色门控）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/api/annotationAdapter.ts`（导入行；`AnnotationApiAdapter` 接口；`defaultAnnotationApiAdapter` 内新增 `uploadMedia`）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/api/annotation.api.ts`（追加 `uploadAnnotationMedia`）
- Create: `node_modules/web-frontend/src/components/3d/annotations/mediaUpload.ts`
- Test: `node_modules/web-frontend/src/components/3d/annotations/api/annotation.api.upload.test.ts`（新建）、`node_modules/web-frontend/src/components/3d/annotations/mediaUpload.test.ts`（新建）

**Interfaces:**
- Consumes: `utils/apiConfig` 的 `buildApiUrl` / `getAuthToken`；后端 `POST /api/v1/annotations/media`（Task 1）。
- Produces:
  - `annotationAdapter.ts`：`interface UploadedMedia { url: string; kind: 'image' | 'video'; size: number }`、`interface UploadMediaOptions { token?: string; onProgress?: (pct: number) => void; timeoutMs?: number }`、`class AnnotationMediaUploadError extends Error { readonly status: number }`、`AnnotationApiAdapter.uploadMedia?(file, opts?): Promise<UploadedMedia>`。
  - `annotation.api.ts`：`uploadAnnotationMedia(file: File, onProgress?: (pct: number) => void): Promise<UploadedMedia>`。
  - `mediaUpload.ts`：`MEDIA_KIND_EXTS`、`MEDIA_UPLOAD_LIMIT_BYTES`、`MEDIA_UPLOAD_ACCEPT`、`mediaKindOfFile(fileName: string): 'image' | 'video' | null`、`mediaUploadLimitBytes(kind): number`、`currentUserRole(): string`、`canUploadAnnotationMedia(role?: string): boolean`、`uploadErrorMessage(err: unknown, isZh: boolean): string`、`interface ProbeDeps { createImage?; createVideo?; timeoutMs? }`、`probeMediaSize(src, kind, deps?): Promise<{width:number;height:number} | null>`、`interface UploadedMediaInfo { url: string; kind: 'image'|'video'; size: number; width?: number; height?: number }`、`uploadMediaFile(file, opts?): Promise<UploadedMediaInfo>`。

- [ ] **Step 1: 写失败测试 A —— 上传三分支**（新建 `api/annotation.api.upload.test.ts`）

```ts
// @vitest-environment jsdom
/**
 * annotation.api.upload.test.ts —— uploadAnnotationMedia 三分支单测（★ 2026-09-14）
 *
 * 为什么 stub 全局 XMLHttpRequest 而不是 fetch mock：上传必须走 XHR（fetch 无上传进度），
 * 实现内部 `new XMLHttpRequest()` 在调用时取全局 → 用 vi.stubGlobal 换掉即可测真实实现。
 *
 * 覆盖：成功（POST + multipart + Bearer + 进度回调 + 返回值）/ 403（非 admin 不能静默）/
 *       网络失败（后端没起）/ 400（后端白名单拒绝时把 detail 带出来）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { uploadAnnotationMedia } from './annotation.api';
import { defaultAnnotationApiAdapter, setAnnotationApiAdapter, AnnotationMediaUploadError } from './annotationAdapter';

const OK_BODY = JSON.stringify({ url: '/app/content-uploads/ab12cd34ef56.png', kind: 'image', size: 3 });

class FakeXHR {
  static instances: FakeXHR[] = [];
  static plan: { status: number; body: string } | { error: true } = { status: 200, body: OK_BODY };
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: any = null;
  status = 0;
  responseText = '';
  timeout = 0;
  upload: { onprogress: ((e: any) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  open(m: string, u: string) { this.method = m; this.url = u; }
  setRequestHeader(k: string, v: string) { this.headers[k] = v; }
  send(b: any) { this.body = b; FakeXHR.instances.push(this); }
  /** 测试驱动：进度 → 完成 */
  finish() {
    const plan = FakeXHR.plan as any;
    if (plan.error) { this.onerror?.(); return; }
    this.status = plan.status;
    this.responseText = plan.body;
    this.onload?.();
  }
}

const fire = async (file: File, onProgress?: (p: number) => void) => {
  const p = uploadAnnotationMedia(file, onProgress);
  const xhr = FakeXHR.instances[FakeXHR.instances.length - 1];
  return { xhr, promise: p };
};

let lastProgress: number[] = [];

beforeEach(() => {
  FakeXHR.instances = [];
  FakeXHR.plan = { status: 200, body: OK_BODY };
  lastProgress = [];
  localStorage.clear();
  vi.stubGlobal('XMLHttpRequest', FakeXHR);
  setAnnotationApiAdapter(defaultAnnotationApiAdapter);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('uploadAnnotationMedia', () => {
  it('成功：POST /api/v1/annotations/media + multipart 字段名 file + Bearer + 进度 + 返回 {url,kind,size}', async () => {
    localStorage.setItem('access_token', 'TOKEN-X');
    const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });
    const { xhr, promise } = await fire(file, (p) => lastProgress.push(p));
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('/api/v1/annotations/media');
    expect(xhr.headers.Authorization).toBe('Bearer TOKEN-X');
    // ★ 不手写 Content-Type：浏览器要给 multipart 补 boundary
    expect(xhr.headers['Content-Type']).toBeUndefined();
    expect(xhr.body).toBeInstanceOf(FormData);
    expect((xhr.body as FormData).get('file')).toBe(file);

    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
    expect(lastProgress).toEqual([50]);

    xhr.finish();
    await expect(promise).resolves.toEqual({ url: '/app/content-uploads/ab12cd34ef56.png', kind: 'image', size: 3 });
  });

  it('403（非 admin）：抛 AnnotationMediaUploadError 且 status=403、带后端 detail —— 绝不静默', async () => {
    FakeXHR.plan = { status: 403, body: JSON.stringify({ detail: 'Insufficient permissions. Required roles: admin' }) };
    const { xhr, promise } = await fire(new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }));
    xhr.finish();
    await expect(promise).rejects.toBeInstanceOf(AnnotationMediaUploadError);
    await promise.catch((e: any) => {
      expect(e.status).toBe(403);
      expect(e.message).toContain('admin');
    });
  });

  it('网络失败：抛 error 且 status=0', async () => {
    FakeXHR.plan = { error: true };
    const { xhr, promise } = await fire(new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }));
    xhr.finish();
    await promise.catch((e: any) => {
      expect(e).toBeInstanceOf(AnnotationMediaUploadError);
      expect(e.status).toBe(0);
      expect(e.message).toContain('网络');
    });
  });

  it('400（后端白名单拒绝）：detail 原样带出，供 UI 显示原因', async () => {
    FakeXHR.plan = { status: 400, body: JSON.stringify({ detail: 'Unsupported file extension: .exe' }) };
    const { xhr, promise } = await fire(new File([new Uint8Array([1])], 'a.exe'));
    xhr.finish();
    await promise.catch((e: any) => {
      expect(e.status).toBe(400);
      expect(e.message).toContain('Unsupported file extension');
    });
  });
});
```

- [ ] **Step 2: 写失败测试 B —— mediaUpload 纯函数与编排**（新建 `mediaUpload.test.ts`）

```ts
// @vitest-environment jsdom
/**
 * mediaUpload.test.ts —— 上传编排 / 白名单 / 上限 / 尺寸探测 / 角色门控 / 错误文案（★ 2026-09-14）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  MEDIA_KIND_EXTS, MEDIA_UPLOAD_LIMIT_BYTES, MEDIA_UPLOAD_ACCEPT,
  mediaKindOfFile, mediaUploadLimitBytes, currentUserRole, canUploadAnnotationMedia,
  uploadErrorMessage, probeMediaSize, uploadMediaFile,
} from './mediaUpload';
import { AnnotationMediaUploadError } from './api/annotationAdapter';

// 只 mock 上传（真上传会打网络）；其余函数保持真实现
vi.mock('./api/annotation.api', async (orig) => ({
  ...(await orig() as any),
  uploadAnnotationMedia: vi.fn(),
}));
import { uploadAnnotationMedia } from './api/annotation.api';
const mockUpload = uploadAnnotationMedia as unknown as ReturnType<typeof vi.fn>;

function fakeImage(nw: number, nh: number, fail = false) {
  const el: any = { naturalWidth: nw, naturalHeight: nh, onload: null, onerror: null, set src(_v: string) { setTimeout(() => (fail ? el.onerror?.() : el.onload?.()), 0); } };
  return el as HTMLImageElement;
}
function fakeVideo(vw: number, vh: number, fail = false) {
  const el: any = { videoWidth: vw, videoHeight: vh, preload: '', onloadedmetadata: null, onerror: null, set src(_v: string) { setTimeout(() => (fail ? el.onerror?.() : el.onloadedmetadata?.()), 0); } };
  return el as HTMLVideoElement;
}

beforeEach(() => { localStorage.clear(); mockUpload.mockReset(); });

describe('白名单 / 上限（与后端 annotation_media.py 一致）', () => {
  it('扩展名判定（大小写不敏感；未知/无扩展名 → null）', () => {
    expect(mediaKindOfFile('a.PNG')).toBe('image');
    expect(mediaKindOfFile('a.jpeg')).toBe('image');
    expect(mediaKindOfFile('a.webp')).toBe('image');
    expect(mediaKindOfFile('a.gif')).toBe('image');
    expect(mediaKindOfFile('a.mp4')).toBe('video');
    expect(mediaKindOfFile('a.WEBM')).toBe('video');
    expect(mediaKindOfFile('a.exe')).toBeNull();
    expect(mediaKindOfFile('a.svg')).toBeNull();
    expect(mediaKindOfFile('noext')).toBeNull();
    expect(mediaKindOfFile('')).toBeNull();
  });

  it('上限 = 图片 10MB / 视频 90MB（视频不是 100MB：nginx client_max_body_size 限整个请求体）', () => {
    expect(MEDIA_UPLOAD_LIMIT_BYTES.image).toBe(10 * 1024 * 1024);
    expect(MEDIA_UPLOAD_LIMIT_BYTES.video).toBe(90 * 1024 * 1024);
    expect(mediaUploadLimitBytes('video')).toBe(90 * 1024 * 1024);
    expect(MEDIA_KIND_EXTS.video).toEqual(['mp4', 'webm']);
    expect(MEDIA_UPLOAD_ACCEPT).toContain('video/mp4');
    expect(MEDIA_UPLOAD_ACCEPT).not.toContain('*'); // 不用通配：浏览器选择器也按白名单收敛
  });
});

describe('角色门控（刻意不沿用 useAdminMenu 的"取不到就放行"）', () => {
  it('admin / super_admin 放行，其余角色与缺失一律不放行', () => {
    expect(canUploadAnnotationMedia('admin')).toBe(true);
    expect(canUploadAnnotationMedia('super_admin')).toBe(true);
    expect(canUploadAnnotationMedia('editor')).toBe(false);
    expect(canUploadAnnotationMedia('user')).toBe(false);
    expect(canUploadAnnotationMedia('')).toBe(false);
  });

  it('currentUserRole 读 localStorage.user_info.role；缺失/坏 JSON → 空串（不放行）', () => {
    expect(currentUserRole()).toBe('');
    localStorage.setItem('user_info', '{bad json');
    expect(currentUserRole()).toBe('');
    localStorage.setItem('user_info', JSON.stringify({ role: 'admin' }));
    expect(currentUserRole()).toBe('admin');
    expect(canUploadAnnotationMedia()).toBe(true); // 缺省参数 = 读当前用户
    localStorage.setItem('user_info', JSON.stringify({ username: 'x' })); // 无 role 字段（前台登录形态）
    expect(currentUserRole()).toBe('');
    expect(canUploadAnnotationMedia()).toBe(false);
  });
});

describe('uploadErrorMessage（403 等必须给人话）', () => {
  it('403 → 明确说"仅 admin"（中英都给）', () => {
    const err = new AnnotationMediaUploadError('Insufficient permissions. Required roles: admin', 403);
    expect(uploadErrorMessage(err, true)).toContain('admin');
    expect(uploadErrorMessage(err, false)).toContain('admin');
  });
  it('其它状态各有专文案', () => {
    expect(uploadErrorMessage(new AnnotationMediaUploadError('x', 401), true)).toContain('登录');
    expect(uploadErrorMessage(new AnnotationMediaUploadError('x', 413), true)).toContain('10MB');
    expect(uploadErrorMessage(new AnnotationMediaUploadError('Unsupported file extension: .exe', 400), true)).toContain('.exe');
    expect(uploadErrorMessage(new AnnotationMediaUploadError('网络错误：上传请求失败', 0), true)).toContain('网络');
    expect(uploadErrorMessage(new Error('boom'), true)).toContain('boom');   // 非上传类错误也给人话
    expect(uploadErrorMessage(undefined, true).length).toBeGreaterThan(0);
  });
});

describe('probeMediaSize（客户端尺寸探测 = 尺寸真源）', () => {
  it('图片：naturalWidth/naturalHeight', async () => {
    await expect(probeMediaSize('/app/content-uploads/a.png', 'image', { createImage: () => fakeImage(400, 300) }))
      .resolves.toEqual({ width: 400, height: 300 });
  });
  it('图片解码失败 → null（不阻断上传）', async () => {
    await expect(probeMediaSize('/x.png', 'image', { createImage: () => fakeImage(0, 0, true) })).resolves.toBeNull();
  });
  it('★ 视频：loadedmetadata + videoWidth/videoHeight（既有缺口：视频从不记原始尺寸）', async () => {
    await expect(probeMediaSize('/app/content-uploads/a.mp4', 'video', { createVideo: () => fakeVideo(1920, 1080) }))
      .resolves.toEqual({ width: 1920, height: 1080 });
  });
  it('视频 error / 超时 → null', async () => {
    await expect(probeMediaSize('/x.mp4', 'video', { createVideo: () => fakeVideo(0, 0, true) })).resolves.toBeNull();
    await expect(probeMediaSize('/x.mp4', 'video', { createVideo: () => fakeVideo(0, 0), timeoutMs: 5 })).resolves.toBeNull();
  });
});

describe('uploadMediaFile（预检 → 上传 → 探测）', () => {
  it('非白名单扩展名：本地即拒（不发请求）', async () => {
    await expect(uploadMediaFile(new File([new Uint8Array([1])], 'a.exe'))).rejects.toThrow(/不支持的文件类型/);
    expect(mockUpload).not.toHaveBeenCalled();
  });
  it('超过上限：本地即拒（图片 10MB）', async () => {
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.png');
    await expect(uploadMediaFile(big)).rejects.toThrow(/10MB/);
    expect(mockUpload).not.toHaveBeenCalled();
  });
  it('成功：透传进度，返回 url/kind/size + 探测到的尺寸', async () => {
    mockUpload.mockResolvedValue({ url: '/app/content-uploads/ab12cd34ef56.png', kind: 'image', size: 3 });
    const got: number[] = [];
    const info = await uploadMediaFile(new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' }), {
      onProgress: (p) => got.push(p),
      probeDeps: { createImage: () => fakeImage(800, 600) },
    });
    expect(info).toEqual({ url: '/app/content-uploads/ab12cd34ef56.png', kind: 'image', size: 3, width: 800, height: 600 });
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });
  it('探测失败：仍返回 url（尺寸缺省 undefined），不因探测失败而丢上传结果', async () => {
    mockUpload.mockResolvedValue({ url: '/app/content-uploads/x.mp4', kind: 'video', size: 9 });
    const info = await uploadMediaFile(new File([new Uint8Array([1])], 'a.mp4', { type: 'video/mp4' }), {
      probeDeps: { createVideo: () => fakeVideo(0, 0, true) },
    });
    expect(info.url).toBe('/app/content-uploads/x.mp4');
    expect(info.width).toBeUndefined();
    expect(info.height).toBeUndefined();
  });
});
```

- [ ] **Step 3: 运行确认失败**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/mediaUpload.test.ts src/components/3d/annotations/api/annotation.api.upload.test.ts`

Expected: 2 files failed —— `Failed to resolve import "./mediaUpload"` 与 `"uploadAnnotationMedia" is not exported by "./annotation.api"`（或 `annotation.api.ts` 无法解析导出名）。

- [ ] **Step 4: 实现 adapter（`api/annotationAdapter.ts`）**

4a. **本文件的导入行不改**：`buildApiUrl` 已导入（`import { buildApiUrl } from '../../../../utils/apiConfig';`），XHR 实现复用它；`getAuthToken` 由 `annotation.api.ts` 读取后经 `opts.token` 传入（与本适配器其余方法「token 由调用方传」的口径一致，不把第二个宿主依赖塞进适配器）。

4b. 在 `export interface AnnotationApiAdapter {` 之前插入类型与错误类：

```ts
/** ★ 2026-09-14：上传接口的返回体（后端 POST /api/v1/annotations/media）——**不含尺寸**。
 *  尺寸真源在客户端（图片 naturalWidth / 视频 loadedmetadata），见 mediaUpload.probeMediaSize。 */
export interface UploadedMedia {
  /** 同源相对 URL，形如 /app/content-uploads/{uuid12}{ext} */
  url: string;
  kind: 'image' | 'video';
  /** 实际落盘字节数 */
  size: number;
}

export interface UploadMediaOptions {
  /** 写鉴权 Token（缺省不带 Authorization 头 → 后端 401） */
  token?: string;
  /** 上传进度百分比（0~100）；底层 XHR 的 lengthComputable=false 时不回调 */
  onProgress?: (pct: number) => void;
  timeoutMs?: number;
}

/**
 * ★ 2026-09-14：上传类错误（带 HTTP 状态码）。
 *   存在的唯一理由：403（非 admin）与 400/413 必须能被 UI 分辨并给【明确文案】，
 *   不允许静默失败 —— 角色字段缺失时按钮可能对 admin 也不显示，此时用户"点了没反应"最糟。
 */
export class AnnotationMediaUploadError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'AnnotationMediaUploadError';
    this.status = status;
  }
}
```

4c. 在 `AnnotationApiAdapter` 接口末尾（`fetchPublished?` 之后）加一个方法：

```ts
  /**
   * ★ 2026-09-14：上传标注媒体（multipart/form-data，字段名 file）。
   * 可选方法：独立项目替换适配器时若不实现，调用方（uploadAnnotationMedia）会抛明确错误。
   * 实现约束：必须用 XMLHttpRequest（fetch 无上传进度 → 90MB 视频没有进度条不可用）。
   */
  uploadMedia?(file: File, opts?: UploadMediaOptions): Promise<UploadedMedia>;
```

4d. 在 `defaultAnnotationApiAdapter` 里 `fetchPublished` 之后（对象字面量末尾，注意补逗号）加实现：

```ts
  async uploadMedia(file, opts = {}) {
    // ★ 必须用 XMLHttpRequest：fetch 没有上传进度事件（90MB 视频没有进度条不可用）。
    //   地址构建走 buildApiUrl（本文件是标注域 buildApiUrl 的唯一收敛点）；
    //   鉴权 token 由调用方传入（同其余适配器方法口径）。
    return new Promise<UploadedMedia>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', buildApiUrl('/api/v1/annotations/media'));
      if (opts.token) xhr.setRequestHeader('Authorization', `Bearer ${opts.token}`);
      // ★ 不要手写 Content-Type：必须让浏览器给 multipart 补 boundary
      xhr.upload.onprogress = (e) => {
        if (!opts.onProgress || !e.lengthComputable || !e.total) return;
        opts.onProgress(Math.max(0, Math.min(100, Math.round((e.loaded / e.total) * 100))));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const j = JSON.parse(xhr.responseText || '{}') as Partial<UploadedMedia>;
            if (!j || !j.url) throw new Error('响应缺少 url 字段');
            resolve({
              url: String(j.url),
              kind: j.kind === 'video' ? 'video' : 'image',
              size: Number(j.size) || file.size,
            });
          } catch (e) {
            reject(new AnnotationMediaUploadError(`上传响应解析失败：${String((e as Error)?.message ?? e)}`, xhr.status));
          }
          return;
        }
        // ★ 403 必须把后端 detail 带出来（非 admin / 角色字段缺失时防静默失败）
        let detail = '';
        try { detail = String((JSON.parse(xhr.responseText || '{}') as any)?.detail ?? ''); } catch { /* 非 JSON 响应体 */ }
        reject(new AnnotationMediaUploadError(detail || `HTTP ${xhr.status}`, xhr.status));
      };
      xhr.onerror = () => reject(new AnnotationMediaUploadError('网络错误：上传请求失败（后端未启动或被跨域拦截）', 0));
      xhr.ontimeout = () => reject(new AnnotationMediaUploadError('上传超时', 0));
      if (opts.timeoutMs) xhr.timeout = opts.timeoutMs;
      const form = new FormData();
      form.append('file', file, file.name);
      xhr.send(form);
    });
  },
```

- [ ] **Step 5: 实现 api 出口（`api/annotation.api.ts`，在 `saveAnnotations` 之后追加）**

```ts
/**
 * ★ 2026-09-14 上传标注媒体文件（图片 / 视频）→ 返回同源相对 URL。
 *
 * 后端：POST /api/v1/annotations/media（multipart/form-data，字段名 file；require_role('admin')）。
 * 鉴权：复用 getAuthToken()（access_token > auth_token > token，与 editorStore 同款 Bearer）。
 * 进度：底层必须走 XMLHttpRequest（fetch 无上传进度）；URL 构建与 XHR 实现收敛在 annotationAdapter
 *       （本域 buildApiUrl 红线：只允许出现在 annotationAdapter.ts）。
 * 返回：{ url, kind, size } —— **不含尺寸**，尺寸由调用方用 mediaUpload.probeMediaSize 探测。
 */
export async function uploadAnnotationMedia(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedMedia> {
  const adapter = getAnnotationApiAdapter();
  if (typeof adapter.uploadMedia !== 'function') {
    throw new AnnotationMediaUploadError('当前标注后端适配器未实现 uploadMedia（无法上传媒体文件）', 0);
  }
  return adapter.uploadMedia(file, { token: getAuthToken() || undefined, onProgress });
}

export { AnnotationMediaUploadError };
export type { UploadedMedia, UploadMediaOptions };
```

并把文件头的 import 行替换（原只有一行 `import { getAnnotationApiAdapter } from './annotationAdapter';` 与文件头注释）：

```ts
import { getAnnotationApiAdapter, AnnotationMediaUploadError, type UploadedMedia, type UploadMediaOptions } from './annotationAdapter';
import { getAuthToken } from '../../../../utils/apiConfig';
```

- [ ] **Step 6: 实现 mediaUpload.ts**（新建，完整文件）

```ts
/**
 * mediaUpload —— 标注媒体上传的前端编排层（★ 2026-09-14）
 *
 * 两个接入点（编辑器内容卡 PinConfigPanel / 媒体标注 AnnotationEditModal）共用这里：
 *   1. 上传编排 uploadMediaFile：本地预检（扩展名 + 上限）→ 调后端上传 → 客户端尺寸探测
 *   2. 权限与文案：currentUserRole / canUploadAnnotationMedia / uploadErrorMessage
 *
 * 与后端契约（backend/app/api/v1/annotation_media.py）必须保持一致：
 *   白名单 .png/.jpg/.jpeg/.webp/.gif（≤10MB）、.mp4/.webm（≤90MB）；按【扩展名】判定。
 *   前端这套预检只是"早失败早提示"，真校验在后端（改白名单要两处一起改）。
 */
import { uploadAnnotationMedia, AnnotationMediaUploadError } from './api/annotation.api';

/** 扩展名白名单（键 = 媒体类别）。与后端 IMAGE_EXTS / VIDEO_EXTS 一致 */
export const MEDIA_KIND_EXTS: Record<'image' | 'video', readonly string[]> = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  video: ['mp4', 'webm'],
};

/**
 * 单文件上限（字节）。与后端 settings.ANNOTATION_MEDIA_{IMAGE,VIDEO}_MAX_BYTES 对齐。
 * ★ 视频 90MB 而非 100MB：nginx（backend/nginx/nginx.conf:31）`client_max_body_size 100M`
 *   限制的是【整个请求体】，multipart 有边界串/头部开销，必须留余量。
 */
export const MEDIA_UPLOAD_LIMIT_BYTES = {
  image: 10 * 1024 * 1024,
  video: 90 * 1024 * 1024,
} as const;

/** file input 的 accept（按白名单收敛，不用 image/* 通配） */
export const MEDIA_UPLOAD_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm';

/** 文件扩展名 → 媒体类别；不在白名单 → null */
export function mediaKindOfFile(fileName: string): 'image' | 'video' | null {
  const name = String(fileName || '');
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (MEDIA_KIND_EXTS.image.includes(ext)) return 'image';
  if (MEDIA_KIND_EXTS.video.includes(ext)) return 'video';
  return null;
}

export function mediaUploadLimitBytes(kind: 'image' | 'video'): number {
  return MEDIA_UPLOAD_LIMIT_BYTES[kind];
}

/* ====================================================================
 * 角色门控
 * ==================================================================== */
/**
 * 当前登录用户角色（读 localStorage.user_info.role）。
 * ★ user_info 只在【后台登录】写入（admin/core/providers/authProvider.ts:88）；
 *   前台登录（pages/Auth/AuthPage.tsx）只写 auth_token → 前台编辑器里 role 取不到 → 返回空串。
 */
export function currentUserRole(): string {
  try {
    const raw = localStorage.getItem('user_info');
    if (!raw) return '';
    const u = JSON.parse(raw);
    return String(u?.role ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * 是否显示上传入口：仅 admin / super_admin。
 * ★ 仓库既有约定是「宽松显示、后端兜底」（admin/core/menu/useAdminMenu.tsx:51-60：取不到 role 就放行）
 *   —— 此处【刻意不沿用】：上传是写操作，普通标注者误点就吃 403，体验差；
 *   真正兜底由后端 require_role('admin') + 本文件的 uploadErrorMessage(403) 明确报错承担。
 */
export function canUploadAnnotationMedia(role: string = currentUserRole()): boolean {
  return role === 'admin' || role === 'super_admin';
}

/** 上传失败 → 面向用户的明确文案（403/401 绝不静默） */
export function uploadErrorMessage(err: unknown, isZh: boolean): string {
  const status = err instanceof AnnotationMediaUploadError ? err.status : 0;
  const detail = err instanceof Error ? err.message : String(err ?? '');
  if (status === 401) return isZh ? '⚠️ 登录已失效，请重新登录后再上传' : '⚠️ Session expired, please re-login';
  if (status === 403) {
    return isZh
      ? '⚠️ 无上传权限：该接口仅 admin 可用（请用管理员账号登录）'
      : '⚠️ Forbidden: uploading requires admin role';
  }
  if (status === 413) {
    return isZh
      ? '⚠️ 文件超出服务端上限（图片 10MB / 视频 90MB）'
      : '⚠️ File exceeds server limit (image 10MB / video 90MB)';
  }
  if (status === 400) return isZh ? `⚠️ 文件被拒绝：${detail || '类型或内容不合法'}` : `⚠️ Rejected: ${detail || 'invalid file'}`;
  if (status === 0) return isZh ? `⚠️ ${detail || '网络错误：上传失败'}` : `⚠️ ${detail || 'Network error'}`;
  return isZh ? `⚠️ 上传失败（HTTP ${status}）：${detail}` : `⚠️ Upload failed (HTTP ${status}): ${detail}`;
}

/* ====================================================================
 * 客户端尺寸探测（★ 尺寸真源在客户端 —— 上传接口只返回 url/kind/size）
 * ==================================================================== */
export interface ProbeDeps {
  /** 测试接缝：注入假的 Image / video 元素（生产不传，走真实 DOM 构造） */
  createImage?: () => HTMLImageElement;
  createVideo?: () => HTMLVideoElement;
  timeoutMs?: number;
}

/**
 * 探测媒体原始像素尺寸；任一失败/超时 → null（调用方按"无原始尺寸"渲染，不阻断上传）。
 * 图片：Image 的 naturalWidth/naturalHeight（既有 AnnotationEditModal 做法）。
 * 视频：<video> 的 loadedmetadata + videoWidth/videoHeight
 *   ★ 这顺带修掉一个既有缺口：DB 里 data:video 出现 0 次、视频从未被验证过，
 *     也从不记原始尺寸（渲染时现场探测，取不到回退 4:3 / 2×2）。
 */
export function probeMediaSize(
  src: string,
  kind: 'image' | 'video',
  deps: ProbeDeps = {},
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: { width: number; height: number } | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), deps.timeoutMs ?? 8000);
    const ok = (w: number, h: number) => {
      clearTimeout(timer);
      finish(w > 0 && h > 0 ? { width: w, height: h } : null);
    };
    const fail = () => {
      clearTimeout(timer);
      finish(null);
    };
    if (kind === 'video') {
      const v = deps.createVideo ? deps.createVideo() : document.createElement('video');
      v.preload = 'metadata';
      v.onloadedmetadata = () => ok(Number(v.videoWidth) || 0, Number(v.videoHeight) || 0);
      v.onerror = fail;
      v.src = src;
      return;
    }
    const img = deps.createImage ? deps.createImage() : new Image();
    img.onload = () => ok(Number(img.naturalWidth) || 0, Number(img.naturalHeight) || 0);
    img.onerror = fail;
    img.src = src;
  });
}

/* ====================================================================
 * 上传编排（两个接入点共用）
 * ==================================================================== */
export interface UploadedMediaInfo {
  url: string;
  kind: 'image' | 'video';
  size: number;
  width?: number;
  height?: number;
}

/**
 * 预检 → 上传 → 尺寸探测。失败原样抛错（文案由 uploadErrorMessage 生成）。
 * 落库字段：`media.url = info.url`、`media.width/height`；内容卡则写 `contentUrl = info.url`。
 */
export async function uploadMediaFile(
  file: File,
  opts: { onProgress?: (pct: number) => void; probeDeps?: ProbeDeps } = {},
): Promise<UploadedMediaInfo> {
  const kind = mediaKindOfFile(file?.name ?? '');
  if (!kind) {
    throw new AnnotationMediaUploadError(`不支持的文件类型：${file?.name ?? ''}（仅 png/jpg/jpeg/webp/gif 与 mp4/webm）`, 400);
  }
  const limit = mediaUploadLimitBytes(kind);
  if (file.size > limit) {
    throw new AnnotationMediaUploadError(`文件超过 ${Math.round(limit / 1024 / 1024)}MB 上限`, 413);
  }
  const up = await uploadAnnotationMedia(file, opts.onProgress);
  const size = await probeMediaSize(up.url, up.kind, opts.probeDeps);
  return { url: up.url, kind: up.kind, size: up.size, width: size?.width, height: size?.height };
}
```

- [ ] **Step 7: 运行测试确认通过**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/mediaUpload.test.ts src/components/3d/annotations/api/annotation.api.upload.test.ts`

Expected: 2 files passed（mediaUpload 15 例左右 + upload 4 例）。若 `xhr.body instanceof FormData` 失败，确认 jsdom 环境头 `// @vitest-environment jsdom` 在文件第一行。

- [ ] **Step 8: 提交**

```bash
git add node_modules/web-frontend/src/components/3d/annotations/api/annotationAdapter.ts node_modules/web-frontend/src/components/3d/annotations/api/annotation.api.ts node_modules/web-frontend/src/components/3d/annotations/api/annotation.api.upload.test.ts node_modules/web-frontend/src/components/3d/annotations/mediaUpload.ts node_modules/web-frontend/src/components/3d/annotations/mediaUpload.test.ts
git commit -m "feat(标注): 前端媒体上传封装（XHR 进度 + 预检 + 尺寸探测 + 角色门控）"
```

---

### Task 4: 读路径兼容 `mediaSrc`（存量 base64 零迁移）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/labelTransform.ts`（`labelKindOf` 与新增助手）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/types/ModelAnnotationTypes.ts`（`media` 类型）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/AnnotationLayer.tsx`（4 处）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/AnnotationPin.tsx`（3 处）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/threeLabelOverlay.tsx`（1 处）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/annBridge.ts`（2 处）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/PropertiesPanel.tsx`（3 处）
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.tsx`（2 处）
- Test: `node_modules/web-frontend/src/components/3d/annotations/labelTransform.test.ts`（追加 describe）、`node_modules/web-frontend/src/components/3d/annotations/annBridge.test.ts`（追加用例）

**Interfaces:**
- Consumes: 无。
- Produces: `labelTransform.ts` 新增 `mediaSrcOf(media: any): string`、`mediaSrc(ann: any): string`（语义：`ann.media.url || ann.media.dataUrl || ann.mediaUrl`，任一缺失回退，全缺→`''`）。

> **执行顺序提醒**：同一文件内多处修改**从下往上**做（先改行号大的），或直接用本计划给出的唯一 `old_string` 文本匹配，避免自身行号漂移。

- [ ] **Step 1: 写失败测试**

1a. 在 `labelTransform.test.ts` 的 import 列表里加入 `mediaSrc, mediaSrcOf`：

把：

```ts
  resolveLabelTransform, serializeLabelTransform, labelKindOf,
```

改为：

```ts
  resolveLabelTransform, serializeLabelTransform, labelKindOf, mediaSrc, mediaSrcOf,
```

1b. 在 `labelTransform.test.ts` 末尾（最后一个 `});` 之后）追加：

```ts
describe('★ 2026-09-14 mediaSrc —— 读路径唯一取值口径（url > dataUrl > 顶层 mediaUrl）', () => {
  it('media.url（上传接口返回的同源相对 URL）优先', () => {
    expect(mediaSrc({ media: { url: '/app/content-uploads/ab12cd34ef56.png', dataUrl: 'data:image/png;base64,OLD' } }))
      .toBe('/app/content-uploads/ab12cd34ef56.png');
  });

  it('无 url → 回退 media.dataUrl（存量 base64 不迁移）', () => {
    expect(mediaSrc({ media: { dataUrl: 'data:image/png;base64,OLD' } })).toBe('data:image/png;base64,OLD');
  });

  it('media 对象缺失 → 回退顶层 mediaUrl（最老数据形态）', () => {
    expect(mediaSrc({ mediaUrl: 'data:image/jpeg;base64,LEGACY' })).toBe('data:image/jpeg;base64,LEGACY');
    expect(mediaSrc({ media: {}, mediaUrl: 'data:image/jpeg;base64,LEGACY' })).toBe('data:image/jpeg;base64,LEGACY');
  });

  it('三者皆无 → 空串（Falsy，判据可用）', () => {
    expect(mediaSrc({})).toBe('');
    expect(mediaSrc(null)).toBe('');
    expect(mediaSrc(undefined)).toBe('');
    expect(mediaSrc({ media: { url: '' } })).toBe('');
    expect(mediaSrcOf(null)).toBe('');
  });

  it('mediaSrcOf 只看 media 对象（供"换图了没"这类字段级比较）', () => {
    expect(mediaSrcOf({ url: '/app/content-uploads/x.png', dataUrl: 'data:image/png;base64,OLD' })).toBe('/app/content-uploads/x.png');
    expect(mediaSrcOf({ dataUrl: 'data:image/png;base64,OLD' })).toBe('data:image/png;base64,OLD');
    expect(mediaSrcOf(undefined)).toBe('');
  });

  it('★ 防回归：读路径替换后，存量纯 base64 标注仍被判定为 media', () => {
    const legacyImg = { type: 'pin', title: '老图', media: { type: 'image', dataUrl: 'data:image/png;base64,LEGACY', size: 10 } };
    expect(labelKindOf(legacyImg)).toBe('media');
    expect(resolveLabelTransform(legacyImg).kind).toBe('media');
    expect(resolveLabelTransform({ type: 'media', media: { url: '/app/content-uploads/a.png', type: 'image' } }).kind).toBe('media');
    // 顶层 mediaUrl 形态（无 media 对象）
    expect(labelKindOf({ type: 'media', mediaUrl: 'data:image/jpeg;base64,LEGACY' })).toBe('media');
  });
});
```

1c. 在 `annBridge.test.ts` 的 media 用例组里追加一例（紧跟现有的 `media 输出 dataUrl/媒体类型；缺源时丢弃` 用例之后，同一 `describe` 内）：

```ts
  it('★ 2026-09-14：media.url（上传后的同源相对 URL）优先于存量 media.dataUrl，且都下发给引擎', () => {
    const items = buildAnnSyncItems([
      { id: 'u1', type: 'media', position: [0, 0, 0], media: { url: '/app/content-uploads/ab12cd34ef56.png', type: 'image' } },
      { id: 'u2', type: 'media', position: [1, 1, 1], media: { url: '/app/content-uploads/x.mp4', dataUrl: 'data:video/mp4;base64,OLD', type: 'video' } },
      { id: 'u3', type: 'media', position: [2, 2, 2], media: { dataUrl: 'data:image/png;base64,LEGACY', type: 'image' } },
    ] as any);
    expect(items.map((i) => i.id)).toEqual(['u1', 'u2', 'u3']); // 三条都是 media，一条都不能丢
    expect(items[0].dataUrl).toBe('/app/content-uploads/ab12cd34ef56.png');
    expect(items[0].mediaKind).toBe('image');
    expect(items[1].dataUrl).toBe('/app/content-uploads/x.mp4'); // url 优先
    expect(items[1].mediaKind).toBe('video');
    expect(items[2].dataUrl).toBe('data:image/png;base64,LEGACY'); // 存量回退
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/labelTransform.test.ts src/components/3d/annotations/annBridge.test.ts`

Expected: `labelTransform.test.ts` 失败 —— `SyntaxError`/`mediaSrc is not a function`（导出不存在）；`annBridge.test.ts` 新增用例失败 —— `items[0].dataUrl` 为 `undefined`（现在只认 `ann.media?.dataUrl`，`media.url` 被判为"缺数据源"整条丢弃 → `items` 只剩 `u3`）。

- [ ] **Step 3: 实现助手（`labelTransform.ts`）**

把：

```ts
/** 标签分类：有媒体数据 → media；type==='text' → text；其余 → pin */
export function labelKindOf(ann: any): LabelKind {
  return ann?.media?.dataUrl || ann?.mediaUrl ? 'media' : ann?.type === 'text' ? 'text' : 'pin';
}
```

改为：

```ts
/* ====================================================================
 * ★ 2026-09-14 媒体源取值助手（读路径唯一口径）
 * 新数据写 media.url（上传接口返回的同源相对 URL），存量数据还在 media.dataUrl（base64 内联）
 * 与更老的顶层 ann.mediaUrl —— **不做数据迁移**，三者按 url > dataUrl > mediaUrl 依次回退。
 * <img src> / <video src> / 引擎纹理对 data URL 与同源 URL 一视同仁，读路径无需分支。
 * ==================================================================== */
/** 只从 media 对象取值（字段级比较用，如 editorStore「换图了没」） */
export function mediaSrcOf(media: any): string {
  return String(media?.url || media?.dataUrl || '');
}

/** 标注的媒体源（media.url > media.dataUrl > 顶层 mediaUrl）；无 → 空串 */
export function mediaSrc(ann: any): string {
  return mediaSrcOf(ann?.media) || String(ann?.mediaUrl || '');
}

/** 标签分类：有媒体数据 → media；type==='text' → text；其余 → pin */
export function labelKindOf(ann: any): LabelKind {
  return mediaSrc(ann) ? 'media' : ann?.type === 'text' ? 'text' : 'pin';
}
```

- [ ] **Step 4: 类型（`types/ModelAnnotationTypes.ts`）**

把：

```ts
  /**
   * ★ 媒体附件（S1 新增，其域标准：媒体上传 50M / 1920×1080 校验）。
   * type=image/video；dataUrl 为上传后返回的 URL；size 字节；width/height 像素。
   * data JSON 承载 → 零迁移；后端未来可加 /media/upload 落 MinIO/本地。
   */
  media?: {
    type: 'image' | 'video';
    dataUrl: string;
    size: number;
    width?: number;
    height?: number;
  };
```

改为：

```ts
  /**
   * ★ 媒体附件（S1 新增，其域标准；★ 2026-09-14 起改走后端真上传）。
   * type=image/video；size 字节；width/height 像素（客户端探测，尺寸真源）。
   * 取值统一走 `labelTransform.mediaSrc(ann)`（url > dataUrl > 顶层 mediaUrl），不要直接读字段。
   */
  media?: {
    type: 'image' | 'video';
    /**
     * ★ 2026-09-14 新增：上传接口（POST /api/v1/annotations/media）返回的**同源相对 URL**，
     * 形如 `/app/content-uploads/{uuid12}{ext}`。
     * ★ 硬性约束：`media.url` 只允许由上传接口写入，编辑器不提供手填入口 ——
     *   媒体标注由引擎烘焙为纹理（Image → canvas → texImage2D），非同源且无 CORS 头的 URL
     *   会污染 canvas 使 texImage2D 抛安全错误；引擎 SEC 白名单（m13 isAllowedMediaSrc）
     *   也只放行 `/app/content-uploads/` 前缀。
     */
    url?: string;
    /**
     * ★ 2026-09-14 起为**存量兼容字段**（新数据不再写入）：历史 base64 内联
     * （`data:image/…;base64,…`，库内实测 18 处）。读路径回退用它，**不做数据迁移**。
     */
    dataUrl?: string;
    size: number;
    width?: number;
    height?: number;
  };
```

- [ ] **Step 5: `AnnotationLayer.tsx`（4 处判据 + 1 处 import）**

5a. 把：

```ts
import { filterLabelKinds, mediaCardSize } from './labelTransform';
```

改为：

```ts
import { filterLabelKinds, mediaCardSize, mediaSrc } from './labelTransform';
```

5b. 把：

```ts
    const hasDataUrl = !!(ann as any).media?.dataUrl;
    const noPopup = hasDataUrl || (ann as any).type === 'screen' || !!(ann as any).screenType || !!(ann as any).screenLayoutId || !!(ann as any).screenTemplateId;
```

改为：

```ts
    // ★ 2026-09-14：媒体判据统一走 mediaSrc（media.url 上传后的同源 URL / 存量 media.dataUrl 皆可）
    const hasMediaSrc = !!mediaSrc(ann);
    const noPopup = hasMediaSrc || (ann as any).type === 'screen' || !!(ann as any).screenType || !!(ann as any).screenLayoutId || !!(ann as any).screenTemplateId;
```

5c. 把：

```ts
    const isMedia = !!ann.media?.dataUrl;
    const mediaW = isMedia ? (ann.mediaWidth ?? 40) * scale : 0;
```

改为：

```ts
    const isMedia = !!mediaSrc(ann);
    const mediaW = isMedia ? (ann.mediaWidth ?? 40) * scale : 0;
```

5d. 把：

```ts
      const isMediaOpaque = !!ann.media?.dataUrl; // 媒体标注保持全不透明
```

改为：

```ts
      const isMediaOpaque = !!mediaSrc(ann); // 媒体标注保持全不透明
```

5e. 把（文件里第二处 `const isMedia = ...`，缩进是 6 空格、紧跟在 `el.style.opacity` 分支之后；与 5c 的 4 空格版本靠缩进区分，若 `Edit` 报 "not unique" 就带上相邻的 `el.style.setProperty('--ann-scale', …)` 行一起匹配）：

```ts
      const isMedia = !!ann.media?.dataUrl;
```

改为：

```ts
      const isMedia = !!mediaSrc(ann);
```

- [ ] **Step 6: `AnnotationPin.tsx`（3 处 + import）**

6a. 把：

```ts
import { mediaCardSize } from './labelTransform';
```

改为：

```ts
import { mediaCardSize, mediaSrc } from './labelTransform';
```

6b. 把：

```ts
  const hasMedia = !!annotation.media?.dataUrl;
```

改为：

```ts
  // ★ 2026-09-14：媒体源统一取值（上传后的 media.url 与存量 media.dataUrl 同口径）
  const mediaUrl = mediaSrc(annotation);
  const hasMedia = !!mediaUrl;
```

6c. 把：

```ts
                <img
                  className="ann-pin-media-img"
                  src={annotation.media!.dataUrl}
```

改为：

```ts
                <img
                  className="ann-pin-media-img"
                  src={mediaUrl}
```

6d. 把：

```ts
                <video
                  className="ann-pin-media-video"
                  src={annotation.media!.dataUrl}
```

改为：

```ts
                <video
                  className="ann-pin-media-video"
                  src={mediaUrl}
```

- [ ] **Step 7: `threeLabelOverlay.tsx`（1 处 + import）**

把（该文件的多行导入块，原第 47-54 行）：

```ts
import {
  resolveLabelTransform,
  type LabelKind,
```

改为（只加一行 `mediaSrc,`）：

```ts
import {
  resolveLabelTransform,
  mediaSrc,
  type LabelKind,
```

并把：

```ts
    mediaSrc: t.kind === 'media' ? String(ann?.media?.dataUrl ?? ann?.mediaUrl ?? '') : null,
```

改为：

```ts
    // ★ 2026-09-14：引擎内渲染已改 annBridge（同助手）；本层是 DOM/three 兜底路径，一并用 mediaSrc
    mediaSrc: t.kind === 'media' ? (mediaSrc(ann) || null) : null,
```

- [ ] **Step 8: `annBridge.ts`（2 处 + import）**

8a. 把：

```ts
import { isLabelKind, resolveLabelTransform } from './labelTransform';
```

改为：

```ts
import { isLabelKind, resolveLabelTransform, mediaSrc } from './labelTransform';
```

8b. 把：

```ts
    // ★ 声明为 media 但无数据源 → 丢弃（labelKindOf 无源回退 pin，会产生「空媒体→徽章」误显）
    //   fix R1 MINOR-1：缺源检测与取值统一 `||`（dataUrl==='' 显式空串也回退 mediaUrl）
    const declaredMediaNoSource = STR_ANY(ann.type ?? '') === 'media' && !(ann.media?.dataUrl || ann.mediaUrl);
```

改为：

```ts
    // ★ 声明为 media 但无数据源 → 丢弃（labelKindOf 无源回退 pin，会产生「空媒体→徽章」误显）
    //   ★ 2026-09-14：缺源检测统一走 mediaSrc（media.url 上传后的同源 URL / 存量 media.dataUrl / 顶层 mediaUrl）
    const declaredMediaNoSource = STR_ANY(ann.type ?? '') === 'media' && !mediaSrc(ann);
```

8c. 把：

```ts
      // ★ 契约：media 必须输出 dataUrl（m13 SEC 仅接受 data:image//data:video/，其余引擎侧拒建）
      //   fix R1 MINOR-1：统一 `||`（dataUrl==='' 显式空串也回退 mediaUrl）
      const src = STR_ANY(ann.media?.dataUrl || ann.mediaUrl || '');
```

改为：

```ts
      // ★ 契约：media 必须输出 dataUrl（协议字段名沿用；m13 SEC 现接受 data:image/、data:video/
      //   与同源 /app/content-uploads/ 前缀，见 m13 isAllowedMediaSrc / CUSTOM_PATCHES 改动 16）
      //   ★ 2026-09-14：取值统一走 mediaSrc（media.url 优先，存量 media.dataUrl / 顶层 mediaUrl 回退）
      const src = mediaSrc(ann);
```

- [ ] **Step 9: `editor/PropertiesPanel.tsx`（3 处 + import）**

9a. 把：

```ts
import { isLabelKind, labelKindOf, resolveLabelTransform, ratioWorldSize } from '../labelTransform';
```

改为：

```ts
import { isLabelKind, labelKindOf, resolveLabelTransform, ratioWorldSize, mediaSrc } from '../labelTransform';
```

9b. 把：

```tsx
            {group.id === 'content' && selected.media?.dataUrl && (
```

改为：

```tsx
            {group.id === 'content' && !!mediaSrc(selected) && (
```

9c. 把：

```tsx
                  <video src={selected.media.dataUrl} muted loop playsInline controls className="aeed-prop-media-el" />
```

改为：

```tsx
                  <video src={mediaSrc(selected)} muted loop playsInline controls className="aeed-prop-media-el" />
```

9d. 把：

```tsx
                  <img src={selected.media.dataUrl} alt={selected.title || 'media'} className="aeed-prop-media-el" />
```

改为：

```tsx
                  <img src={mediaSrc(selected)} alt={selected.title || 'media'} className="aeed-prop-media-el" />
```

- [ ] **Step 10: `editor/editorStore.tsx`（2 处 + import）**

10a. 把：

```ts
import { MEDIA_BASE_W, MEDIA_DEFAULT_ASPECT } from '../labelTransform';
```

改为：

```ts
import { MEDIA_BASE_W, MEDIA_DEFAULT_ASPECT, mediaSrcOf } from '../labelTransform';
```

10b. 把：

```ts
              const mediaChanged = String(a.media?.dataUrl ?? '') !== String(data.media?.dataUrl ?? '');
```

改为：

```ts
              // ★ 2026-09-14：比较口径与读路径一致（url 优先，存量 dataUrl 回退）——否则把 base64 老图
              //   换成本地文件重传时会因为"两个字段名不同"而误判为"没换图"→ mediaWidth/Height 不更新
              const mediaChanged = mediaSrcOf(a.media) !== mediaSrcOf(data.media);
```

10c. 把：

```ts
            if (patch.media?.dataUrl) { merged.screenType = undefined; merged.screenLayoutId = undefined; merged.screenTemplateId = undefined; }
```

改为：

```ts
            if (mediaSrcOf(patch.media)) { merged.screenType = undefined; merged.screenLayoutId = undefined; merged.screenTemplateId = undefined; }
```

- [ ] **Step 11: 运行测试确认通过**

Run:
```bash
cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/labelTransform.test.ts src/components/3d/annotations/annBridge.test.ts
cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations
```
Expected: 前两条命令的文件全绿（`labelTransform.test.ts` 29+6、`annBridge.test.ts` 原有用例 + 1）；整目录 `36 + 1(m13MediaSec) + 2(mediaUpload/api.upload) + 2(PinConfigPanel/Modal)` 中对齐基线：**只有 `readonlyHudScreens.block.test.tsx` 那 1 例仍失败（预存在）**。

- [ ] **Step 12: 提交**

```bash
git add node_modules/web-frontend/src/components/3d/annotations/labelTransform.ts node_modules/web-frontend/src/components/3d/annotations/labelTransform.test.ts node_modules/web-frontend/src/components/3d/annotations/annBridge.ts node_modules/web-frontend/src/components/3d/annotations/annBridge.test.ts node_modules/web-frontend/src/components/3d/annotations/types/ModelAnnotationTypes.ts node_modules/web-frontend/src/components/3d/annotations/AnnotationLayer.tsx node_modules/web-frontend/src/components/3d/annotations/AnnotationPin.tsx node_modules/web-frontend/src/components/3d/annotations/threeLabelOverlay.tsx node_modules/web-frontend/src/components/3d/annotations/editor/PropertiesPanel.tsx node_modules/web-frontend/src/components/3d/annotations/editor/editorStore.tsx
git commit -m "feat(标注): 读路径 mediaSrc 兼容（media.url 优先 + 存量 base64 回退，零迁移）"
```

---

### Task 5: 接入点 A —— 内容卡「上传文件」按钮（PinConfigPanel）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/editor/PinConfigPanel.tsx`（1 处 import + 组件内新增状态/处理 + 内容区媒体地址行加按钮）
- Test: `node_modules/web-frontend/src/components/3d/annotations/editor/PinConfigPanel.upload.test.tsx`（新建）

**Interfaces:**
- Consumes: `mediaUpload.ts` 的 `MEDIA_UPLOAD_ACCEPT` / `currentUserRole` / `canUploadAnnotationMedia` / `uploadMediaFile` / `uploadErrorMessage`（Task 3）；`useEditorStore` 的 `updateAnnotation(id, patch)`。
- Produces: 面板按钮 `data-testid="pin-upload-btn"`（隐藏的 `<input type="file" data-testid="pin-upload-input">`）；成功后写 `ann.contentUrl`。

- [ ] **Step 1: 写失败测试**（新建 `editor/PinConfigPanel.upload.test.tsx`）

```tsx
// @vitest-environment jsdom
/**
 * PinConfigPanel.upload.test.tsx —— 内容卡「上传文件」按钮（★ 2026-09-14 接入点 A）
 *
 * 断言：
 *   U1 admin 角色 → 出现上传按钮；点击按钮触发隐藏 file input
 *   U2 选中文件 → 调 uploadMediaFile → 把返回 url 写进 ann.contentUrl（URL 输入框保留）
 *   U3 非 admin（editor）→ 不显示按钮，且显示"仅 admin 可见"的兜底提示（不静默）
 *   U4 角色字段缺失（前台登录形态：无 user_info）→ 同 U3
 *   U5 上传报错 → 显示明确文案（403 文案含 admin）
 *
 * 挂载法同 DataPanel.sispark.test.tsx：react-dom/client + EditorStoreContext.Provider（jsdom 无 @testing-library 使用先例）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { createEditorStore, EditorStoreContext } from './editorStore';
import { PinConfigPanel } from './PinConfigPanel';

vi.mock('../mediaUpload', async (orig) => ({
  ...(await orig() as any),
  uploadMediaFile: vi.fn(),
}));
import { uploadMediaFile } from '../mediaUpload';
const mockUpload = uploadMediaFile as unknown as ReturnType<typeof vi.fn>;

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const ANN = { id: 'p1', type: 'pin', title: '热区', position: [0, 0, 0], contentType: 'image', contentUrl: '' } as any;

async function mount(host: HTMLElement) {
  const store = createEditorStore({
    isZh: true,
    editable: true,
    presetAnnotationsJson: '',
    toast: { error: () => {}, warning: () => {}, info: () => {} },
  });
  store.getState().setAnnotations([ANN]);
  const root: Root = createRoot(host);
  const node: React.ReactNode = (
    <EditorStoreContext.Provider value={store}>
      <PinConfigPanel ann={store.getState().annotations[0]} isZh />
    </EditorStoreContext.Provider>
  );
  await act(async () => { root.render(node); await new Promise((r) => setTimeout(r, 20)); });
  return { store, root };
}

const btn = (host: HTMLElement) => host.querySelector('[data-testid="pin-upload-btn"]') as HTMLButtonElement | null;
const input = (host: HTMLElement) => host.querySelector('[data-testid="pin-upload-input"]') as HTMLInputElement | null;

/** 展开「内容设置」分组（默认折叠）。
 *  ★ Group 标题的 textContent = 折叠箭头 + 图标 + 标题（JSX 换行被去掉）：'▶📦内容设置' */
async function openContent(host: HTMLElement) {
  const group = [...host.querySelectorAll('div')].find((d) => /^[▶▼]📦内容设置$/.test((d.textContent || '').trim()));
  if (!group) throw new Error('找不到"内容设置"分组（检查 Group 标题结构是否被改动）');
  await act(async () => { (group as HTMLElement).click(); await new Promise((r) => setTimeout(r, 10)); });
}

let host: HTMLElement;
beforeEach(() => {
  localStorage.clear();
  mockUpload.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => { host.remove(); });

describe('PinConfigPanel 上传入口（接入点 A）', () => {
  it('U1/U2 admin：按钮出现，选中文件后把上传返回的 URL 写进 ann.contentUrl', async () => {
    localStorage.setItem('user_info', JSON.stringify({ role: 'admin' }));
    mockUpload.mockResolvedValue({ url: '/app/content-uploads/ab12cd34ef56.png', kind: 'image', size: 1234, width: 400, height: 300 });
    const { store } = await mount(host);
    await openContent(host);
    expect(btn(host)).not.toBeNull();
    expect(input(host)).not.toBeNull();

    const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });
    const el = input(host)!;
    Object.defineProperty(el, 'files', { value: [file], configurable: true });
    await act(async () => {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(store.getState().annotations[0].contentUrl).toBe('/app/content-uploads/ab12cd34ef56.png');
  });

  it('U3 非 admin（editor）→ 无按钮 + 兜底提示（不静默）', async () => {
    localStorage.setItem('user_info', JSON.stringify({ role: 'editor' }));
    await mount(host);
    await openContent(host);
    expect(btn(host)).toBeNull();
    expect(host.textContent).toContain('仅管理员');
  });

  it('U4 角色字段缺失（前台登录：无 user_info）→ 无按钮 + 兜底提示', async () => {
    await mount(host);
    await openContent(host);
    expect(btn(host)).toBeNull();
    expect(host.textContent).toContain('仅管理员');
  });

  it('U5 上传失败（403）→ 显示明确文案（含 admin 字样），不静默', async () => {
    localStorage.setItem('user_info', JSON.stringify({ role: 'admin' }));
    // 用真实 uploadErrorMessage 生成文案（403 → 含 admin 字样）→ 错误必须带 status
    const { AnnotationMediaUploadError } = await import('../api/annotationAdapter');
    mockUpload.mockRejectedValue(new AnnotationMediaUploadError('Insufficient permissions. Required roles: admin', 403));
    await mount(host);
    await openContent(host);
    const file = new File([new Uint8Array([1])], 'pic.png', { type: 'image/png' });
    const el = input(host)!;
    Object.defineProperty(el, 'files', { value: [file], configurable: true });
    await act(async () => {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(host.textContent).toContain('admin');
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/editor/PinConfigPanel.upload.test.tsx`

Expected: U1/U2 失败 —— `expected null not to be null`（按钮不存在，`[data-testid="pin-upload-btn"]` 查不到）；U3/U4 失败 —— `host.textContent` 不含「仅管理员」。U5 同样失败（无按钮可点）。

- [ ] **Step 3: 实现（`editor/PinConfigPanel.tsx`）**

3a. 把：

```tsx
import React, { useState } from 'react';
import { useEditorStore } from './editorStore';
import { PIN_DEFAULT_STYLE } from '../pinConfig';
```

改为：

```tsx
import React, { useRef, useState } from 'react';
import { useEditorStore } from './editorStore';
import { PIN_DEFAULT_STYLE } from '../pinConfig';
import {
  MEDIA_UPLOAD_ACCEPT,
  canUploadAnnotationMedia,
  currentUserRole,
  uploadErrorMessage,
  uploadMediaFile,
} from '../mediaUpload';
```

3b. 在组件开头（`const [open, setOpen] = useState<...>` 之后）插入上传状态与处理：

```tsx
  // ★ 2026-09-14 媒体上传（接入点 A：内容卡 contentUrl —— 图片/视频）
  //   角色门控：admin / super_admin 才显示（上传是写操作，误点吃 403 体验差）。
  //   注意：仓库既有约定是「宽松显示、后端兜底」（useAdminMenu.tsx:51-60），此处【刻意不沿用】。
  const fileRef = useRef<HTMLInputElement | null>(null);
  const canUpload = canUploadAnnotationMedia(currentUserRole());
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadErr, setUploadErr] = useState('');

  const onPickFile = async (f: File | undefined) => {
    if (!f) return;
    setUploadErr('');
    setUploadPct(0);
    try {
      const info = await uploadMediaFile(f, { onProgress: setUploadPct });
      set('contentUrl', info.url);
    } catch (e) {
      setUploadErr(uploadErrorMessage(e, isZh));
    } finally {
      setUploadPct(null);
    }
  };
```

3c. 在内容区的媒体地址行（`<div style={ROW}>` 内，`<input value={val('contentUrl', '')} … />` 之后）追加按钮与提示。把：

```tsx
            <div style={ROW}>
              <span style={LABEL}>{val('contentType') === 'url' ? (isZh ? '网址链接' : 'URL') : (isZh ? '媒体地址' : 'Media URL')}</span>
              <input
                value={val('contentUrl', '')}
                placeholder={val('contentType') === 'image' ? 'https://…/pic.jpg' : val('contentType') === 'video' ? 'https://…/video.mp4' : 'https://…'}
                onChange={(e) => set('contentUrl', e.target.value)}
                style={{ ...INPUT, width: 150, textAlign: 'left' }}
              />
            </div>
```

改为：

```tsx
            <div style={ROW}>
              <span style={LABEL}>{val('contentType') === 'url' ? (isZh ? '网址链接' : 'URL') : (isZh ? '媒体地址' : 'Media URL')}</span>
              <input
                value={val('contentUrl', '')}
                placeholder={val('contentType') === 'image' ? 'https://…/pic.jpg' : val('contentType') === 'video' ? 'https://…/video.mp4' : 'https://…'}
                onChange={(e) => set('contentUrl', e.target.value)}
                style={{ ...INPUT, width: 150, textAlign: 'left' }}
              />
              {/* ★ 2026-09-14 上传文件（仅图片/视频；写回 contentUrl，URL 输入框保留） */}
              {val('contentType') !== 'url' && canUpload && (
                <>
                  <button
                    type="button"
                    data-testid="pin-upload-btn"
                    className="aeed-btn"
                    style={{ fontSize: 11, padding: '3px 8px', cursor: 'pointer', whiteSpace: 'nowrap' }}
                    onClick={() => fileRef.current?.click()}
                    disabled={uploadPct !== null}
                  >
                    {uploadPct !== null
                      ? (isZh ? `⏳ ${uploadPct}%` : `⏳ ${uploadPct}%`)
                      : (isZh ? '⬆ 上传文件' : '⬆ Upload')}
                  </button>
                  <input
                    ref={fileRef}
                    data-testid="pin-upload-input"
                    type="file"
                    accept={MEDIA_UPLOAD_ACCEPT}
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void onPickFile(f);
                    }}
                  />
                </>
              )}
            </div>
```

3d. 在同一内容分组的兜底提示小字处（`{isZh ? '点击标柱时按内容类型打开：…' : '…'}` 那个 `<div style={{ fontSize: 10, … }}>` 之前）插入：

```tsx
        {/* ★ 2026-09-14：非 admin / 角色字段缺失时的兜底说明（绝不静默 —— 用户看不到按钮要知道为什么） */}
        {val('contentType') !== 'none' && val('contentType') !== 'url' && !canUpload && (
          <div style={{ fontSize: 10, color: 'rgba(255,196,120,0.75)', paddingTop: 4 }}>
            {isZh
              ? '上传文件按钮仅管理员（admin）可见；可继续粘贴媒体地址，或改用管理员账号登录后上传。'
              : 'Upload is admin-only; paste a media URL instead, or sign in as an admin.'}
          </div>
        )}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/editor/PinConfigPanel.upload.test.tsx`

Expected: 4 passed。若 U1 卡在"找不到内容设置分组"，确认分组标题 `📦内容设置` 未被本计划改动（`Group` 组件的 `<span>{icon}</span><span>{title}</span>` 文本拼接形态）。

- [ ] **Step 5: 提交**

```bash
git add node_modules/web-frontend/src/components/3d/annotations/editor/PinConfigPanel.tsx node_modules/web-frontend/src/components/3d/annotations/editor/PinConfigPanel.upload.test.tsx
git commit -m "feat(标注): 内容卡上传文件按钮（admin 门控 + 进度 + 403 明确报错）"
```

---

### Task 6: 接入点 B —— 媒体标注改走真上传（AnnotationEditModal）

**Files:**
- Modify: `node_modules/web-frontend/src/components/3d/annotations/AnnotationEditModal.tsx`（import、`MAX_MEDIA_BYTES`、`handleMediaFile`、预览 src、文案、上传中百分比）
- Test: `node_modules/web-frontend/src/components/3d/annotations/AnnotationEditModal.upload.test.tsx`（新建）

**Interfaces:**
- Consumes: `mediaUpload.ts` 的 `mediaKindOfFile` / `mediaUploadLimitBytes` / `uploadMediaFile` / `uploadErrorMessage`（Task 3）；`labelTransform.mediaSrcOf`（Task 4）。
- Produces: 选中文件后写入 `AnnotationModalData.media = { type, url, size, width?, height? }`（**不再写 `dataUrl`**，**不再有 50MB 本地上限**）。

- [ ] **Step 1: 写失败测试**（新建 `AnnotationEditModal.upload.test.tsx`）

```tsx
// @vitest-environment jsdom
/**
 * AnnotationEditModal.upload.test.tsx —— 媒体标注改走真上传（★ 2026-09-14 接入点 B）
 *
 * 断言：
 *   M1 选中图片 → 调 uploadMediaFile → 确认后 media = { type:'image', url:'/app/content-uploads/…',
 *      size, width, height }，且 **dataUrl 为 undefined**（不再 base64 内联）
 *   M2 非白名单扩展名（.exe）→ 不调上传，显示错误文案
 *   M3 上传失败（403）→ 显示含 admin 的明确文案
 *   M4 编辑态初始值 media.url → 预览用 mediaSrcOf 渲染（不崩，且拿到 url）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { AnnotationEditModal } from './AnnotationEditModal';

vi.mock('./mediaUpload', async (orig) => ({
  ...(await orig() as any),
  uploadMediaFile: vi.fn(),
}));
import { uploadMediaFile } from './mediaUpload';
const mockUpload = uploadMediaFile as unknown as ReturnType<typeof vi.fn>;

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
const onConfirm = vi.fn();

async function mount(props: any = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const node: React.ReactNode = (
    <AnnotationEditModal
      open
      isZh
      mode="create"
      position={[0, 0, 0]}
      initial={props.initial}
      onCancel={() => {}}
      onConfirm={onConfirm}
    />
  );
  await act(async () => { root.render(node); await new Promise((r) => setTimeout(r, 20)); });
}

// ★ 模态走 createPortal 挂 document.body —— 断言必须查 document.body，不能查挂载容器 host
const fileInput = () => document.body.querySelector('input[type="file"]') as HTMLInputElement;
const setTitle = async (v: string) => {
  const input = document.body.querySelector('.ae-modal-body input') as HTMLInputElement; // 首个 input = 主标题
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const pickFile = async (name: string, type = '') => {
  const f = new File([new Uint8Array([1, 2, 3])], name, { type });
  const el = fileInput();
  Object.defineProperty(el, 'files', { value: [f], configurable: true });
  await act(async () => {
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
  });
};
const confirm = async () => {
  const btns = [...document.body.querySelectorAll('.ae-modal-foot button')];
  const ok = btns[btns.length - 1] as HTMLButtonElement; // 页脚最后一个 = 确认
  await act(async () => { ok.click(); await new Promise((r) => setTimeout(r, 10)); });
};

beforeEach(() => { mockUpload.mockReset(); onConfirm.mockReset(); });
afterEach(() => { act(() => root?.unmount()); host?.remove(); });

describe('AnnotationEditModal 媒体上传（接入点 B）', () => {
  it('M1 图片：写 media.url + 尺寸，且不再写 media.dataUrl', async () => {
    mockUpload.mockResolvedValue({ url: '/app/content-uploads/ab12cd34ef56.png', kind: 'image', size: 1234, width: 400, height: 300 });
    await mount();
    await setTitle('图片标注');
    await pickFile('pic.png', 'image/png');
    expect(mockUpload).toHaveBeenCalledTimes(1);
    await confirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const data = onConfirm.mock.calls[0][0];
    expect(data.media).toEqual({ type: 'image', url: '/app/content-uploads/ab12cd34ef56.png', size: 1234, width: 400, height: 300 });
    expect(data.media.dataUrl).toBeUndefined();
  });

  it('M2 非白名单扩展名：本地即拒，不调上传', async () => {
    await mount();
    await pickFile('evil.exe');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('不支持的文件类型');
  });

  it('M3 上传失败（403）→ 明确文案（含 admin）', async () => {
    const { AnnotationMediaUploadError } = await import('./api/annotationAdapter');
    mockUpload.mockRejectedValue(new AnnotationMediaUploadError('Insufficient permissions', 403));
    await mount();
    await pickFile('pic.png', 'image/png');
    expect(document.body.textContent).toContain('admin');
  });

  it('M4 编辑态：initial.media.url 作为预览源', async () => {
    await mount({ initial: { title: '已有图', media: { type: 'image', url: '/app/content-uploads/old.png', size: 10 } } });
    const img = document.body.querySelector('.ae-media-preview img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe('/app/content-uploads/old.png');
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/AnnotationEditModal.upload.test.tsx`

Expected:
- M1 失败：`data.media` 实为 `{ type:'image', dataUrl:'data:image/png;base64,…', size:3 }`（当前是 FileReader 内联），`toEqual` 不匹配且 `dataUrl` 非 undefined；
- M2 失败：当前实现只查 50MB 上限，不查扩展名 → `mockUpload` 未被调用但 `host.textContent` 不含「不支持的文件类型」；
- M4 失败：`img.getAttribute('src')` 为 `null`（当前预览源写死 `media.dataUrl`，url 形态取不到）。

- [ ] **Step 3: 实现（`AnnotationEditModal.tsx`）**

3a. 把：

```tsx
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ModelAnnotation } from './types/ModelAnnotationTypes';
```

改为：

```tsx
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ModelAnnotation } from './types/ModelAnnotationTypes';
import { mediaSrcOf } from './labelTransform';
import { mediaKindOfFile, mediaUploadLimitBytes, uploadErrorMessage, uploadMediaFile } from './mediaUpload';
```

3b. 把：

```tsx
/** 媒体规格：50MB 上限 / 图片 1920×1080 推荐 */
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const REC_W = 1920;
```

改为：

```tsx
/** 媒体规格：上限由后端决定（图片 10MB / 视频 90MB，见 mediaUpload.MEDIA_UPLOAD_LIMIT_BYTES）；
 *  图片 1920×1080 为推荐尺寸提示。★ 2026-09-14：旧的 50MB 前端上限已删除
 *  —— 旧口径下 base64 内联会把 ~67MB 字符串写进 DB 的 JSON 列，且每次保存全量重传。 */
const REC_W = 1920;
```

3c. 在 `const [mediaErr, setMediaErr] = useState('');` 之后加一行上传进度状态：

```tsx
  const [uploadPct, setUploadPct] = useState<number | null>(null);
```

3d. 把 `handleMediaFile` 整体（`/** 媒体上传：FileReader → dataUrl + 尺寸 + 50M 校验 */` 到其闭合 `};`）替换为：

```tsx
  /**
   * 媒体上传：★ 2026-09-14 改走后端真上传（POST /api/v1/annotations/media）→ 写 media.url。
   * 旧实现是 FileReader.readAsDataURL → media.dataUrl（base64 内联进 DB 的 JSON 列，
   * 每次保存整集重传，且视频从未被真实验证、从不记原始尺寸）。
   * 尺寸真源在客户端：图片 naturalWidth/Height、视频 loadedmetadata videoWidth/Height。
   */
  const handleMediaFile = async (file: File) => {
    const kind = mediaKindOfFile(file.name);
    if (!kind) {
      setMediaErr(isZh ? '⚠️ 不支持的文件类型（仅 png/jpg/jpeg/webp/gif 与 mp4/webm）' : '⚠️ Unsupported file type');
      setMedia(undefined);
      return;
    }
    const limit = mediaUploadLimitBytes(kind);
    if (file.size > limit) {
      setMediaErr(isZh ? `⚠️ 文件超过 ${fmtSize(limit)} 上限` : `⚠️ File exceeds ${fmtSize(limit)} limit`);
      setMedia(undefined);
      return;
    }
    setMediaErr('');
    setLoading(true);
    setUploadPct(0);
    try {
      const info = await uploadMediaFile(file, { onProgress: setUploadPct });
      // ★ 只写 url（不再写 dataUrl）；width/height 来自客户端探测
      setMedia({ type: info.kind, url: info.url, size: info.size, width: info.width, height: info.height });
    } catch (e) {
      setMediaErr(uploadErrorMessage(e, isZh));
      setMedia(undefined);
    } finally {
      setLoading(false);
      setUploadPct(null);
    }
  };
```

3e. 把文件选择处的 onChange 改为允许重选并带上 state 重置（把上传中百分比落到 UI）：

```tsx
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleMediaFile(f); e.target.value = ''; }}
```

改为：

```tsx
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handleMediaFile(f); }}
```

3f. 字段标签文案：

```tsx
              {isZh ? '媒体（图片 / 视频 · 推荐 1920×1080 · ≤50MB）' : 'Media (image/video · ≤50MB)'}
```

改为：

```tsx
              {isZh ? '媒体（图片 ≤10MB / 视频 ≤90MB · 图片推荐 1920×1080）' : 'Media (image ≤10MB / video ≤90MB)'}
```

3g. 上传中提示带上进度：

```tsx
                {loading
                  ? (isZh ? '⏳ 上传中…' : '⏳ Uploading…')
                  : (isZh ? '＋ 点击上传 或 拖拽文件到此处' : '＋ Click or drop file here')}
```

改为：

```tsx
                {loading
                  ? (isZh ? `⏳ 上传中 ${uploadPct ?? 0}%…` : `⏳ Uploading ${uploadPct ?? 0}%…`)
                  : (isZh ? '＋ 点击上传 或 拖拽文件到此处' : '＋ Click or drop file here')}
```

3h. 预览源改走 `mediaSrcOf`（两处）：把：

```tsx
                {media.type === 'image'
                  ? <img
                      src={media.dataUrl}
```

改为：

```tsx
                {media.type === 'image'
                  ? <img
                      src={mediaSrcOf(media)}
```

并把：

```tsx
                  : <video src={media.dataUrl} controls style={{ maxHeight: 90, borderRadius: 8, maxWidth: '100%' }} />}
```

改为：

```tsx
                  : <video src={mediaSrcOf(media)} controls style={{ maxHeight: 90, borderRadius: 8, maxWidth: '100%' }} />}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations/AnnotationEditModal.upload.test.tsx`

Expected: 4 passed。

- [ ] **Step 5: 编辑器接线复核（无需改代码，确认数据流）**

`AnnotationEditorApp.tsx:127` 把 `<AnnotationEditModal onConfirm=…>` 接到 store 的 `confirmEditModal(data)`；`editorStore.tsx:654` 是 `{ ...a, …, media: data.media }` 整对象展开 → `media.url` 自动进库（Task 4 已把该处的「换图」判定改成 `mediaSrcOf`）。**保存链路（`PUT /api/v1/models/{id}/annotations` 整集替换）与 `media` 内嵌 JSON 零改动，后端 schema 零迁移。**

- [ ] **Step 6: 提交**

```bash
git add node_modules/web-frontend/src/components/3d/annotations/AnnotationEditModal.tsx node_modules/web-frontend/src/components/3d/annotations/AnnotationEditModal.upload.test.tsx
git commit -m "feat(标注): 媒体标注改走后端真上传（写 media.url + 视频尺寸探测）"
```

---

### Task 7: 真实浏览器探针 + 全量回归

> Playwright 合成鼠标在 iframe 内点击**不走 parent 链**（已踩过），所有交互验证必须真实浏览器；脚本落 `tmp/`（`.gitignore:213` 已忽略，**不入库**）。

**Files:**
- Create: `tmp/ann-media-upload-probe.mjs`（新建，不入库）
- 无源码改动

**Interfaces:**
- Consumes: Task 1 的接口、Task 2 的引擎白名单、Task 5/6 的 UI 入口；既有探针基建 `probe-host.html`（`window.__boot(src)` / `window.__rec`）、`iframe.ann-v2-viewer`、admin 账号 `admin@web3d.com / [使用 ADMIN_BOOTSTRAP_PASSWORD 环境变量配置的管理员账号]`（既有探针在用的开发账号）。
- Produces: 控制台 PASS/FAIL 报告 + 截图 `tmp/ann-media-*.png`。

- [ ] **Step 1: 写探针脚本**（新建 `tmp/ann-media-upload-probe.mjs`）

```js
/* =====================================================================================
 * ann-media-upload-probe.mjs —— 标注媒体上传（★ 2026-09-14）真实浏览器探针
 *
 * 环境前提（服务未起则直接报错退出）：
 *   1. 后端 8000：cd backend && ../.venv312/Scripts/python.exe -m uvicorn app.main:app --port 8000
 *   2. 前端 5173：node node_modules/vite/bin/vite.js node_modules/web-frontend
 *   3. 可用 admin 测试账号（通过环境变量 PROBE_USER / PROBE_PASS 提供）
 *   4. 存在的模型 id（默认用既有探针同款 35c1c3c2-…，可用 PROBE_MODEL=<id> 覆盖）
 * 运行（仓库根）：node tmp/ann-media-upload-probe.mjs
 * ★ 本探针会向开发库【写一条】探针标注（P0），并在收尾自动删除；除此之外只读。
 * ★ 引擎相关断言（P4/P5）依赖硬刷新后的 m13（index.html `_cb=20260948`）——若是旧缓存会 FAIL 且控制台出现「非白名单媒体源拒绝」。
 *
 * 断言：
 *   P0 准备：GET 现有标注 → 追加一条探针 pin（内容类型=image）→ PUT（保留既有数据；脚本收尾自动删除该条）
 *   P1 上传接口（curl 等价 fetch）：admin 上传 PNG → 200 + url 前缀 /app/content-uploads/ + 文件可 GET 到
 *   P2 HTTP Range：GET 同一 URL 带 Range: bytes=0-1 → 206（视频进度条可拖动的前提）
 *   P3 非 admin：editor 角色上传 → 403；无 token → 401
 *   P4 引擎直测（probe-host）：ann:sync media + dataUrl=/app/content-uploads/xxx.png →
 *      ann:query 有该 id（未被 SEC 白名单丢弃）+ 截图有非背景像素
 *   P5 引擎直测：ann:sync media + video（同源 URL）→ 同样建实体 + 截图有像素
 *   P6 编辑器 UI：admin 登录 → /admin/annotation-editor?model=<id> → 选中标注 → 「上传文件」按钮存在
 *   P7 编辑器 UI：setInputFiles 上传 PNG → contentUrl 变为 /app/content-uploads/…
 *   P8 只读页：/view/<id> 加载后 iframe 内无「非白名单媒体源拒绝」告警
 *   P9 非 admin：把 localStorage.user_info 改成 role=editor → 重新加载编辑器 → 上传按钮不存在
 * ===================================================================================== */
import { chromium } from 'playwright';
import { deflateSync } from 'node:zlib';

const API = 'http://localhost:8000';
const WEB = 'http://localhost:5173';
const MODEL_ID = process.env.PROBE_MODEL || '35c1c3c2-31ae-433c-8a29-024ce2510e1d';
const ADMIN = { email: process.env.PROBE_USER || '', password: process.env.PROBE_PASS || '' };
const ENGINE_URL = 'http://localhost:8000/app/supersplat-viewer26/index.html?content=/static-models/c1a4e3bf49f5.sog&noui&noanim&locklod';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + '  ' + detail); ok ? pass++ : fail++; };

/** 生成一张真实可解码的 400×300 PNG（Node 侧 zlib 组装，避免外部素材依赖） */
function makePng(w = 400, h = 300) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const off = y * (w * 3 + 1);
    raw[off] = 0; // filter type 0
    for (let x = 0; x < w; x++) { raw[off + 1 + x * 3] = 200; raw[off + 2 + x * 3] = 40; raw[off + 3 + x * 3] = 40; }
  }
  const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** 页内用 MediaRecorder 现造一段真 webm（唯一可用的无外部素材方案），返回 Buffer */
async function makeWebm(page) {
  const b64 = await page.evaluate(() => new Promise((resolve) => {
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
    const ctx = cv.getContext('2d'); const stream = cv.captureStream(25);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks = []; rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      const buf = await new Blob(chunks, { type: 'video/webm' }).arrayBuffer();
      let s = ''; const u8 = new Uint8Array(buf);
      for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
      resolve(btoa(s));
    };
    rec.start();
    let i = 0;
    const t = setInterval(() => { ctx.fillStyle = i % 2 ? '#a00' : '#0a0'; ctx.fillRect(0, 0, 320, 240); i++; if (i > 30) { clearInterval(t); rec.stop(); } }, 33);
  }));
  return Buffer.from(b64, 'base64');
}

const api = async (path, opts = {}) => {
  const r = await fetch(API + path, opts);
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: r.status, json, text, headers: r.headers };
};

/* ---------- P1/P2/P3：接口层 ---------- */
const login = await api('/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
if (!login.json?.data?.access_token) { console.error('登录失败，检查后端 8000 与 admin 账号', login.status, login.text.slice(0, 200)); process.exit(2); }
const TOKEN = login.json.data.access_token;
console.log('admin role =', login.json.data.user?.role);

const png = makePng();
const form = new FormData(); form.append('file', new Blob([png], { type: 'image/png' }), 'probe.png');
const up = await api('/api/v1/annotations/media', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: form });
check('P1 上传 PNG 成功且 URL 前缀正确', up.status === 200 && String(up.json?.url || '').startsWith('/app/content-uploads/'), `status=${up.status} url=${up.json?.url}`);
const MEDIA_URL = up.json?.url;
const got = await fetch(API + MEDIA_URL);
check('P1b 上传文件可经 /app 静态服务 GET 到且 content-type 是图片',
  got.status === 200 && String(got.headers.get('content-type') || '').startsWith('image/'),
  `status=${got.status} ct=${got.headers.get('content-type')}`);
const ranged = await fetch(API + MEDIA_URL, { headers: { Range: 'bytes=0-1' } });
check('P2 HTTP Range 生效（206）', ranged.status === 206, `status=${ranged.status} content-range=${ranged.headers.get('content-range')}`);

/* 非 admin 403 / 未登录 401 */
const editorLogin = await api('/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: process.env.EDITOR_USER || '', password: process.env.EDITOR_PASS || '' }) });
if (editorLogin.json?.data?.access_token) {
  const f2 = new FormData(); f2.append('file', new Blob([png], { type: 'image/png' }), 'probe.png');
  const r403 = await api('/api/v1/annotations/media', { method: 'POST', headers: { Authorization: `Bearer ${editorLogin.json.data.access_token}` }, body: f2 });
  check('P3a 非 admin（editor）上传 → 403', r403.status === 403, `status=${r403.status} ${r403.text.slice(0, 80)}`);
} else {
  console.log('SKIP  P3a 未找到 editor 测试账号（editor@web3d.com），403 分支已在 pytest 覆盖');
}
const f3 = new FormData(); f3.append('file', new Blob([png], { type: 'image/png' }), 'probe.png');
const r401 = await api('/api/v1/annotations/media', { method: 'POST', body: f3 });
check('P3b 未登录上传 → 401', r401.status === 401, `status=${r401.status}`);

/* ---------- P4/P5：引擎直测（probe-host） ---------- */
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const warnings = [];
page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') warnings.push(m.text()); });
await page.addInitScript(() => {
  window.__annQ = [];
  window.addEventListener('message', (e) => { if (e.data?.type === 'ann:query') window.__annQ.push(e.data.items); });
});
await page.goto('http://localhost:8000/app/supersplat-viewer26/probe-host.html', { waitUntil: 'domcontentloaded' });
await page.evaluate((s) => window.__boot(s), ENGINE_URL);
for (let i = 0; i < 90; i++) {
  await page.waitForTimeout(1000);
  if (await page.evaluate(() => window.__rec?.ready && window.__rec?.lastModelWorld).catch(() => false)) break;
}
await page.waitForTimeout(2000);

const syncAndQuery = async (items) => {
  await page.evaluate((its) => {
    document.getElementById('v26').contentWindow.postMessage({ type: 'ann:sync', items: its }, '*');
    setTimeout(() => document.getElementById('v26').contentWindow.postMessage({ type: 'ann:query', ids: its.map((i) => i.id) }, '*'), 800);
  }, items);
  await page.waitForTimeout(2500);
  return page.evaluate(() => window.__annQ.at(-1) || []);
};

const imgItems = [{ id: 'probe-img', kind: 'media', position: [-8.67, -5.8, 5.72], rotation: { x: 0, y: 0, z: 0 }, worldSize: { w: 0.5, h: 0.375 }, dataUrl: MEDIA_URL, mediaKind: 'image', visible: true }];
const q1 = await syncAndQuery(imgItems);
check('P4 引擎接受同源 URL 图片（实体已建，未被 SEC 白名单丢弃）', q1.some((x) => x.id === 'probe-img'), JSON.stringify(q1).slice(0, 160));
await page.screenshot({ path: 'tmp/ann-media-engine-image.png' });

const webm = await makeWebm(page);
const vf = new FormData(); vf.append('file', new Blob([webm], { type: 'video/webm' }), 'probe.webm');
const vup = await api('/api/v1/annotations/media', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: vf });
check('P5a 上传 webm 成功', vup.status === 200 && vup.json?.kind === 'video', `status=${vup.status} ${vup.text.slice(0, 120)}`);
const vr = await fetch(API + vup.json.url, { headers: { Range: 'bytes=0-1' } });
check('P5b 视频 Range 206（进度条可拖动）', vr.status === 206, `status=${vr.status}`);
const vidItems = [{ id: 'probe-vid', kind: 'media', position: [-8.0, -5.5, 5.7], rotation: { x: 0, y: 0, z: 0 }, worldSize: { w: 0.5, h: 0.375 }, dataUrl: vup.json.url, mediaKind: 'video', visible: true }];
const q2 = await syncAndQuery(vidItems);
check('P5c 引擎接受同源 URL 视频', q2.some((x) => x.id === 'probe-vid'), JSON.stringify(q2).slice(0, 160));
check('P5d 无「非白名单媒体源拒绝」告警', !warnings.some((w) => w.includes('非白名单媒体源拒绝')), warnings.filter((w) => w.includes('ann3d')).slice(0, 2).join(' | '));
await page.screenshot({ path: 'tmp/ann-media-engine-video.png' });
await browser.close();

/* ---------- P6~P9 前置：准备一条可控的 pin 标注（GET → append → PUT，保留既有数据不破坏） ---------- */
const PROBE_ANN_TITLE = 'PROBE-上传取证';
const listResp = await api(`/api/v1/models/${MODEL_ID}/annotations`);
const existing = Array.isArray(listResp.json?.data) ? listResp.json.data : [];
if (!existing.some((a) => a.title === PROBE_ANN_TITLE)) {
  const probeAnn = {
    id: `probe-upload-${Date.now()}`,
    type: 'pin',
    title: PROBE_ANN_TITLE,
    description: '探针临时标注：验证内容卡上传按钮（脚本收尾会自动删除）',
    position: Array.isArray(existing[0]?.position) ? existing[0].position : [0, 0, 0],
    contentType: 'image',
    contentUrl: '',
    visible: true,
  };
  const put = await api(`/api/v1/models/${MODEL_ID}/annotations`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ items: [...existing, probeAnn] }),
  });
  check('P0 准备探针标注（GET→append→PUT，保留既有数据）', put.status === 200, `status=${put.status} ${put.text.slice(0, 100)}`);
} else {
  console.log('INFO  已存在探针标注，跳过写入');
}

/* ---------- P6~P9：真实 UI ---------- */
const b2 = await chromium.launch({ headless: true });
const ctx = await b2.newContext({ viewport: { width: 1500, height: 900 } });
await ctx.addInitScript((t) => { localStorage.setItem('access_token', t); localStorage.setItem('user_info', JSON.stringify({ role: 'admin', username: 'probe-admin' })); }, TOKEN);
const ed = await ctx.newPage();
await ed.goto(`${WEB}/admin/annotation-editor?model=${MODEL_ID}`, { waitUntil: 'domcontentloaded' });
await ed.waitForSelector('.aeed-layout', { timeout: 60000 }).catch(() => {});
await ed.waitForTimeout(6000);

/** 展开折叠分组：Group 标题的可见文本 = 箭头 + 图标 + 标题（如 '▶📦内容设置'），用精确匹配避免点到外层容器 */
const openGroup = async (p, exactTexts) => {
  for (const t of exactTexts) {
    const loc = p.locator(`text="${t}"`).first();
    if (await loc.count()) { await loc.click(); await p.waitForTimeout(400); return true; }
  }
  console.log('WARN  未找到分组标题', exactTexts.join(' / '));
  return false;
};
/** 选中列表里指定标题的标注项（.aeed-item 见 editor/AnnotationList.tsx:70） */
const selectAnn = async (p, title) => {
  const item = p.locator('.aeed-item', { hasText: title }).first();
  if (await item.count()) { await item.click(); await p.waitForTimeout(1200); return true; }
  console.log(`WARN  未找到标注列表项「${title}」（可能需要先刷新页面）`);
  return false;
};

await selectAnn(ed, PROBE_ANN_TITLE);
await openGroup(ed, ['▶📦内容设置', '▼📦内容设置']);
const upBtn = ed.locator('[data-testid="pin-upload-btn"]');
const hasBtn = (await upBtn.count()) > 0;
check('P6 admin 编辑器可见「上传文件」按钮', hasBtn, `count=${await upBtn.count()}`);

if (hasBtn) {
  await ed.setInputFiles('[data-testid="pin-upload-input"]', { name: 'ui-probe.png', mimeType: 'image/png', buffer: png });
  await ed.waitForTimeout(3000);
  const urlInput = ed.locator('input[placeholder*="pic.jpg"], input[placeholder*="video.mp4"]').first();
  const val = (await urlInput.count()) ? await urlInput.inputValue() : '';
  check('P7 上传后 contentUrl 写回同源 URL', val.startsWith('/app/content-uploads/'), `value=${val}`);
  await ed.screenshot({ path: 'tmp/ann-media-editor-ui.png' });
}

// P9 非 admin：伪造角色为 editor 后重载
const ed2 = await ctx.newPage();
await ed2.addInitScript((t) => { localStorage.setItem('access_token', t); localStorage.setItem('user_info', JSON.stringify({ role: 'editor', username: 'probe-editor' })); }, TOKEN);
await ed2.goto(`${WEB}/admin/annotation-editor?model=${MODEL_ID}`, { waitUntil: 'domcontentloaded' });
await ed2.waitForSelector('.aeed-layout', { timeout: 60000 }).catch(() => {});
await ed2.waitForTimeout(6000);
await selectAnn(ed2, PROBE_ANN_TITLE);
await openGroup(ed2, ['▶📦内容设置', '▼📦内容设置']);
const btnCount = await ed2.locator('[data-testid="pin-upload-btn"]').count();
const hint = await ed2.locator('text=仅管理员').count();
check('P9 非 admin 看不到上传按钮，且给兜底提示', btnCount === 0 && hint > 0, `btn=${btnCount} hint=${hint}`);
await ed2.screenshot({ path: 'tmp/ann-media-editor-nonadmin.png' });

/* P8 只读页 */
const ro = await ctx.newPage();
const roWarn = [];
ro.on('console', (m) => { if (/非白名单媒体源拒绝/.test(m.text())) roWarn.push(m.text()); });
await ro.goto(`${WEB}/view/${MODEL_ID}`, { waitUntil: 'domcontentloaded' });
await ro.waitForTimeout(9000);
check('P8 只读页无「非白名单媒体源拒绝」告警', roWarn.length === 0, roWarn.slice(0, 2).join(' | '));
await ro.screenshot({ path: 'tmp/ann-media-readonly.png' });

/* ---------- 收尾：移除探针标注（保持开发库干净；GET→filter→PUT） ---------- */
try {
  const after = await api(`/api/v1/models/${MODEL_ID}/annotations`);
  const all = Array.isArray(after.json?.data) ? after.json.data : [];
  const kept = all.filter((a) => a.title !== PROBE_ANN_TITLE);
  if (kept.length !== all.length) {
    await api(`/api/v1/models/${MODEL_ID}/annotations`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ items: kept }),
    });
    console.log('INFO  已移除探针标注');
  }
} catch (e) {
  console.log('WARN  探针标注清理失败（不影响断言）:', String(e).slice(0, 120));
}

await b2.close();
console.log(`\n==== 探针结果：${pass} passed, ${fail} failed ====`);
console.log('截图：tmp/ann-media-engine-image.png / -engine-video.png / -editor-ui.png / -editor-nonadmin.png / -readonly.png');
process.exit(fail ? 1 : 0);
```

- [ ] **Step 2: 运行探针**

Run: `cd "D:/BaiduNetdiskDownload/Web3D" && node tmp/ann-media-upload-probe.mjs`

Expected: 全 PASS（`P3a` 若无 editor 测试账号会打印 SKIP，403 分支已由 Task 1 的 pytest 覆盖）。若 `P4/P5c` FAIL 且控制台出现「非白名单媒体源拒绝」→ Task 2 未生效：确认 `index.html` 的 m13 `_cb=20260948` 且浏览器/探针**硬刷新**。

- [ ] **Step 3: 人工复核（截图）**

1. `tmp/ann-media-engine-image.png` / `-engine-video.png`：上传的图/视频作为媒体标注贴在模型上（非空白、非粉红占位）。
2. `tmp/ann-media-editor-ui.png`：编辑器内容区「上传文件」按钮 + 回填的 `/app/content-uploads/…` 地址。
3. `tmp/ann-media-editor-nonadmin.png`：无按钮 + 橙色兜底提示。
4. `tmp/ann-media-readonly.png`：只读页（`/view/<id>`）显示同一条媒体标注。
5. **视频进度条可拖动**（手工，探针只验了 206）：只读页点开该媒体标注 → 播放中把进度条拖到中段 → 画面跟随跳转。

- [ ] **Step 4: 全量回归三连**

```bash
cd node_modules/web-frontend && npm run test:run -- src/components/3d/annotations
cd backend && ../.venv312/Scripts/python.exe -m pytest tests/test_annotation_media_upload.py -v
cd "D:/BaiduNetdiskDownload/Web3D" && node tmp/ann-media-upload-probe.mjs
```

Expected：前端 annotations 目录 = 基线 456 passed 之外**只多出本计划新增用例**，唯一失败仍是 `readonlyHudScreens.block.test.tsx` 那 1 例（预存在）；后端新文件全绿；探针全 PASS。

- [ ] **Step 5: 交付说明（无需提交代码）**

本任务不产生提交（`tmp/` 已被 `.gitignore:213` 忽略）。若需归档探针，**手动** `git add -f tmp/ann-media-upload-probe.mjs`（默认不要）。

---

## 验收口径（对照 spec §5）

| spec §5 条目 | 覆盖位置 |
|---|---|
| 后端：非白名单（`.exe`/`.svg`）→ 400 | Task 1 `test_reject_non_whitelist_extensions` |
| 后端：超限 → 413（图片/视频各一，且不留半截文件） | Task 1 `test_reject_over_*_limit*` + `listing()` 断言 |
| 后端：未登录 401 / 非 admin 403 | Task 1 `test_unauthorized_without_token` / `test_forbidden_for_non_admin[editor|user]` |
| 后端：成功 `url` 前缀 `/app/content-uploads/`、`kind` 正确、文件确实落盘 | Task 1 `test_upload_image_ok` / `test_upload_video_ok`（含内容比对与 12 位 hex 文件名） |
| 前端：`uploadAnnotationMedia` 成功 / 网络失败 / 403 三分支 | Task 3 `annotation.api.upload.test.ts`（4 例） |
| 前端：`mediaSrc()` url 优先 / dataUrl 回退 / 皆无返回空 | Task 4 `labelTransform.test.ts` 新增 describe（6 例） |
| 前端：防回归 —— 存量纯 base64 仍判定为 media | Task 4 同上最后一例 + `annBridge.test.ts` 新增用例（u3） |
| 探针：上传图+视频 → 保存 → 刷新 → 编辑器与只读页两端可显示/播放 | Task 7 P4/P5/P6/P7/P8 + 截图人工复核 |
| 探针：视频进度条可拖动（Range） | Task 7 P2 / P5b（HTTP 206）+ 人工拖拽复核 |
| 探针：非 admin 看不到上传按钮 | Task 7 P9 |

## Global Constraints 之外的已知限制（写进交付说明，不阻塞）

- **孤儿文件**：标注删除 / 换图后磁盘文件残留，**本次不做**（follow-up 第 1 条）。
- **同源前提**：接口返回的是同源相对 URL `/app/…`。开发态靠 vite 的 `/app` 代理、生产态靠 nginx 的 `^~ /app/` 前缀，两端都成立；但若某部署把前端与后端放在**不同 origin 且前端未反代 `/app`**，相对 URL 会 404（`buildApiUrl` 那套「运行时 api_base」不作用于静态资源）。当前仓库无此形态。

## Follow-up（本次明确不做）

1. 孤儿文件清理（标注删除 / 换图后的磁盘残留）——建议：上传接口返回 `url` 同时记录 `created_by`，加一个管理员触发的「无引用文件回收」脚本（扫描 `model_annotations.data` 里的 `/app/content-uploads/` 引用集，删除 7 天前的差集）。
2. 视频服务端转码与封面帧（当前直接存原始 webm/mp4，靠浏览器解码）。
3. 上传断点续传 / 大文件分片（90MB 单请求在弱网下体验有限）。
4. `media.url` 的手填入口（受同源约束限制，需先解决 canvas 污染或加同源代理）。
5. 存量 base64 数据的批量迁移（当前策略是**永久兼容、不迁**）。
6. 内容卡（`contentUrl`）目前只支持「选文件 → 写 URL」，未做上传后的尺寸/时长展示。
