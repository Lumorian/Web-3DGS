# Web3D 手机端探针（Capacitor + WebView）

> 目的：用最小成本把项目**真实渲染技术**塞进原生 App 壳，在**真机**上验证「复用项目引擎 + 流式加载 + 多格式渲染 + 移动端自适应 + 完美兼容」是否成立。

## 一、是否复用了项目技术？——是，且已验证

画廊与查看器**忠实复用**了 `src/web-frontend/src/showcase/` 的渲染技术，而非另写山寨版：

| 项目源码 | 在探针中的落点 | 作用 |
|---|---|---|
| `engine/WebGPUDetector.ts` | `www/engine-core.js` → `detectGPU()` | GPU 分级（LOW/MEDIUM/HIGH/ULTRA）+ WebGPU/WebGL2 探测，画廊顶部实时显示设备能力与推荐引擎 |
| `utils/formatDetector.ts` | `www/engine-core.js` → `detectModelFormat` / `selectBestEngine` / 格式标签与配色 | 按模型格式+设备智能选引擎（spz/splat→SuperSplat；ply→Spark；glb/gltf/obj/stl→Three.js；ksplat/rad→MKelloGG） |
| `engine/EngineManager.ts` 的 iframe 引擎 | 画廊内嵌 `viewer.html?content=URL` | 与 `IframeEngineAdapter` **同一加载协议**（`iframe.src = viewer?content=`），并用 `postMessage` 监听 `viewer:ready/loaded/error` 状态 |
| `engine/sparkLoader.ts` 流式策略 | 画廊 `fetchWithProgress`（ReadableStream 字节进度）| 真实流式下载进度（SPZ/PLY 等大模型可见百分比） |
| `backend/static/supersplat-viewer26` | `www/viewer.html` + `index.js/css` | 3DGS 渲染器（项目 iframe 引擎本体） |
| `three`（项目 `node_modules`） | `www/vendor/`（离线内置）| GLB/GLTF/OBJ/STL 网格离线渲染，去掉原 `glb-viewer.html` 对 Google CDN 的依赖 |

`engine-core.js` 已通过 **36 项 node 单测**（`scripts/test_engine_core.cjs`），覆盖格式路由、引擎选择、离线查看器路由、GPU 分级逻辑。

## 二、流式加载

- 点击卡片：先 `fetch` 模型并**逐字节上报下载进度**（进度条百分比），命中本地缓存后交给对应 viewer 渲染。
- viewer 渲染阶段：监听 `viewer:loaded / viewer:error` 关闭遮罩或报错重试；并设 **15s 安全兜底**（部分 WebView 限制 postMessage 时也能关闭遮罩）。
- 网格查看器 `mesh-viewer.html` 用 three loader 的 `onProgress` 回传真实加载百分比。

## 三、多格式模型（全部离线内置）

| 格式 | 示例 | 渲染引擎 | 查看器 |
|---|---|---|---|
| SPLAT / PLY / KSPLAT / RAD | burger / butterfly / robot-head / dessert / penguin（5 个真实 3DGS） | SuperSplat（项目 iframe 引擎，离线仅原生支持 SPLAT / PLY） | `viewer.html` |
| GLB | demo.glb（顶点色立方体） | Three.js (GLTFLoader) | `mesh-viewer.html` |
| OBJ | cube.obj | Three.js (OBJLoader) | `mesh-viewer.html` |
| STL | cube.stl | Three.js (STLLoader) | `mesh-viewer.html` |

> GLB/OBJ/STL 样本由 `scripts/gen_mesh_samples.py` 生成（极小、真实、可解析），证明离线多格式渲染链路通畅。

> **SPZ 说明（重要）**：离线 `viewer.html` 是项目 `supersplat-viewer26` 的副本，其内置解析器**只支持 SPLAT / PLY**，不支持 **SPZ**。官网 `/showcase` 能渲染 `.spz` 是因为走了 `EngineManager` 的 **Spark / PlayCanvas** 引擎（未移植到离线 viewer）。因此**演示模型统一改用 `.splat`**（取自 `models/generated/imported_*/model.splat`，与官方管线同源、viewer26 原生兼容），避免 SPZ→PLY 解析报错（`Error: Invalid ply header`）。后续若要把 SPZ 也搬进离线 App，需移植 Spark 引擎或加一层 SPZ→SPLAT 转码（项目已含 `@adobe/spz` 库）。

## 四、手机端自适应 & 完美兼容

- 画廊：`auto-fill minmax` 响应式网格 + `viewport-fit=cover` + `safe-area-inset` 刘海屏适配；卡片 hover/active 动效。
- 查看器：全屏 canvas + OrbitControls 触控旋转/缩放，旋转屏 `resize` 重算；`back-fab` 返回浮标带安全区。
- 兼容降级链：`WebGPU → WebGL2 → 网格回退`，设备分级徽章在画廊顶部实时可见，可据此判断当前设备走哪条路线。

## 五、目录结构

```
mobile-apps/capacitor-app/
├── package.json / capacitor.config.json
├── www/
│   ├── index.html        # 模型画廊（启动首页）· 设备徽章 + 格式路由 + 流式遮罩 + 自适应
│   ├── viewer.html       # 3DGS 查看器（项目 supersplat）· postMessage 桥接 + 返回
│   ├── mesh-viewer.html  # 网格查看器（离线 three.js）· GLB/GLTF/OBJ/STL + 进度
│   ├── engine-core.js    # 项目技术移植（WebGPUDetector + formatDetector）· 单测通过
│   ├── index.js / index.css / settings.json
│   ├── models/           # 5 个 3DGS + demo.glb + cube.obj + cube.stl（全离线）
│   ├── thumbs/           # 缩略图 webp
│   └── vendor/           # 离线 three.js + OrbitControls/GLTFLoader/OBJLoader/STLLoader
├── android/              # cap add android 生成（资源已同步进 assets/public）
└── ios/                  # 需 macOS: npx cap add ios
```

## 六、本地快速验证（无需手机）

```bash
cd mobile-apps/capacitor-app
npm run serve          # 静态服务 http://localhost:5050
```
用 Chrome 打开：应看到画廊（设备徽章 + 8 张卡，可搜索/筛选）。点击卡片可见流式进度条，进入查看器渲染模型。
> 桌面无 GPU 时 3DGS 可能走 WebGL2；真机才见 WebGPU 真实效果。

## 七、真机验证清单（必须多验证——这部分只能真机做）

### Android
1. 装 Android Studio + Android SDK。
2. `npx cap sync android` → `npx cap open android` → 连真机 Run。
3. 启动看画廊；点 **每个** 卡片验证渲染：5 个 3DGS + GLB + OBJ + STL。
4. 顶部设备徽章记录：WebGPU 是否 ✓ / 推荐引擎是什么。
5. 加 `?webgl` 强制 WebGL2、加 `?ministats` 看 FPS，填下表。

### iOS（需 macOS）
1. `npx cap add ios` → `npx cap open ios` → 真机 Run。
2. **最关键**：iOS 26+ 的 WKWebView 是否真能用 WebGPU 渲染 3DGS（方案成立的前提）。

### 真机数据记录表
| 设备 | 系统 | WebGPU | WebGL2 | 3DGS FPS | GLB/OBJ/STL | 备注 |
|---|---|---|---|---|---|---|
| | | ☐ / ☐ | ☐ / ☐ | | ☐ / ☐ / ☐ | |

跑完把上表反馈，再决定是否按 `docs/03-技术文档/手机端开发终极方案-v1.0.md` 推进 Phase 1 全量开发。

## 八、已知约束 / 坑
- Windows 上 `npx cap sync android` 因 npm `trash`(safe-delete) bug 可能中断；可手动 `cp -r www/. android/app/src/main/assets/public/` 同步。
- 配置用 `capacitor.config.json`（非 `.ts`），规避 Windows 装 TS 的 npm bug，Mac 端生成 iOS 同样直接用 JSON。
- 原 `glb-viewer.html` 依赖 Google CDN（离线失败），已被离线 `mesh-viewer.html` 取代。

## 九、与官网 `/showcase`、`/gallery` 技术合并（本次升级）
分析 `src/web-frontend` 两个页面后，把两者优势合并到手机端：

| 来源 | 复用到手机端的内容 |
|---|---|
| `/showcase` | EngineManager 的**格式→引擎路由**（SPZ/KSPLAT/RAD/GLB/OBJ/STL + 降级链），落在 `www/engine-core.js` 的 `selectBestEngine` / `pickOfflineViewer`。 |
| `/gallery` | **supersplat-viewer26 流式集成协议**：`index.html` 的 `openModel` 现直接复用 Gallery 的 `buildViewerSrc` 思路——3DGS 强制 `webgl=1`（见下）、`noui/noanim`、`budget` 按设备分级、`poster` 海报、`camera`/`modelTransform` 还原；并实现 Gallery 的 `connecting→rendering→settling→ready→error` 阶段机 + 自动取景（`frame` 指令，FRAME_DELAYS）+ 镜头还原（`restore-camera:` 指令）+ 首帧揭开海报。 |

### ⚠️ 移动端关键修正：3DGS 强制 WebGL2
`backend/static/supersplat-viewer26/index.html` 默认优先 **WebGPU**，但其 gsplat 渲染路径存在 **Y 轴翻转（模型倒立）** bug；官网后台与 `/gallery` 都以 `webgl=1` 强制回退 WebGL 才能正立。
手机端 WebGPU 覆盖率低且不稳，**因此手机端所有 3DGS 渲染强制 `webgl=1`**（已写入 `buildViewerSrc`）。不要把 WebGPU 当 3DGS 默认路径。

### 去掉「父层二次下载」
原 `openModel` 先用 `fetch` 拉一遍字节流再让 iframe 再拉一遍（双下载、浪费流量、拖慢手机端）。
现改为：直接把 `content` 交给内置 viewer，由 viewer26 / mesh-viewer 各自内部流式并回传 `viewer:progress` / `viewer:first-frame`（与 Gallery 一致）。父层仅保留「模拟进度」兜底（viewer 未上报时）。

### 视觉精致度（借鉴 Gallery）
- 舞台改为**海报先行**：先显示缩略图/格式占位，3D 首帧后才淡出，杜绝黑屏/白屏。
- 舞台右上角常驻**格式 + 引擎角标**。
- `mesh-viewer.html` 增加轻量**自动旋转**（借鉴官网质感；`?autorotate=0` 关闭省电），并回传 `viewer:first-frame` 与 supersplat 协议统一。

### 真机验证新增关注点
- 3DGS 模型是否**正立**（非倒立）→ 验证 `webgl=1` 生效。
- 打开模型是否有**海报→首帧淡出**的平滑过渡（非黑屏闪现）。
- 大 3DGS 是否回传 `viewer:progress`（进度条推进）。

## 十、构建 Android APK（关键环境坑）

> 之前「APK 没打出来」的根因：**Gradle 8.14.3 + AGP 8.13.0 拒绝 JDK 25**（报错 `Unsupported class file major version 69`）。本机只有 JDK 1.8（太旧）和 JDK 25（太新），**必须用 JDK 17（LTS）**。

### 1. JDK 17（必需）
```bash
winget install --id EclipseAdoptium.Temurin.17.JDK -e --accept-source-agreements --accept-package-agreements --silent
# 安装后在 C:\Program Files\Eclipse Adoptium\jdk-17.* 下
```
构建前临时指定：`set JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.x.x-hotspot`

### 2. Android SDK 组件（当前 /c/Android/Sdk 仅有 cmdline-tools，需补齐）
```bash
set JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.x.x-hotspot
set SDKMANAGER=C:\Android\Sdk\cmdline-tools\latest\cmdline-tools\bin\sdkmanager.bat
yes | %SDKMANAGER% --licenses
%SDKMANAGER% "platform-tools" "build-tools;35.0.0" "platforms;android-36"
```
（`compileSdk = 36`，故需要 `platforms;android-36`；AGP 8.13 选已装的最高 `build-tools`。）

### 3. 指向 SDK + 同步资源
```bash
cd mobile-apps/capacitor-app\android
echo sdk.dir=C:\\Android\\Sdk > local.properties
# 资源同步（规避 Windows npx cap sync 的 trash bug）：
xcopy /E /I /Y ..\www\* app\src\main\assets\public\
```

### 4. 构建 Debug APK
```bash
set JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.x.x-hotspot
gradlew.bat assembleDebug
# 产物：android\app\build\outputs\apk\debug\app-debug.apk
```

### 5. 装进模拟器 / 真机
```bash
adb devices            # 确认模拟器已连（*.emulator 或设备序列）
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
```
> 一键脚本见 `mobile-apps/capacitor-app/scripts/build-apk.bat`（自动探测 JDK 17 路径并跑完 3→4→5）。

### 真机渲染报错排查
- 若控制台仍报 `Error: Invalid ply header`：说明某 `.spz` 被路由进了 `viewer.html`。确认演示模型已全部为 `.splat`（见第三节说明）；自定义 SPZ 需走 Spark 引擎（未移植）。
- 若模型倒立：确认 `buildViewerSrc` 已带 `webgl=1`（3DGS 强制 WebGL2）。
