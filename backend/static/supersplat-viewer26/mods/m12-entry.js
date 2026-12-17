/* ===== M12 主入口与消息协议 (含自研:postMessage/camera广播/pick ★) =====
 * 物理拆分模块 (M12)
 * 原始范围: index.js 第 89876~90976 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
const loadGsplat = async (app, config, progressCallback) => {
    const { contents, contentUrl } = config;
    const c = contents;
    const filename = new URL(contentUrl, location.href).pathname.split('/').pop();
    const data = filename.toLowerCase() === 'meta.json' ? await (await contents).json() : undefined;
    const asset = new Asset(filename, 'gsplat', { url: contentUrl, filename, contents: c }, data);
    return new Promise((resolve, reject) => {
        asset.on('load', () => {
            const entity = new Entity('gsplat');
            // 模型自身坐标系校正：优先用 URL 传入的 modelTransform（动态镜头校正，来自拍照/metadata）
			// 注意：camera（拍照保存的镜头）是相机位姿，与此处模型自身坐标校正相互独立，互不覆盖
			if (config.modelTransform && config.modelTransform.rotation) {
			const r = config.modelTransform.rotation;          // [x, y, z] 弧度
			entity.setLocalEulerAngles(r[0], r[1], r[2]);
			if (config.modelTransform.position) {
				const p = config.modelTransform.position;        // [x, y, z]
				entity.setLocalPosition(p[0], p[1], p[2]);
			}
			if (config.modelTransform.scale !== undefined) {
				const s = config.modelTransform.scale;
				if (Array.isArray(s)) entity.setLocalScale(s[0], s[1], s[2]);
				else entity.setLocalScale(s, s, s);
			}
			} else {
			// 兜底：无 modelTransform 时保持原硬编码 Z 轴 180° 翻转（历史行为）
			entity.setLocalEulerAngles(0, 0, 180);
			}
            entity.addComponent('gsplat', {
                unified: true,
                asset
            });
            app.root.addChild(entity);
            resolve(entity);
        });
        let watermark = 0;
        asset.on('progress', (received, length) => {
            const progress = Math.min(1, received / length) * 100;
            if (progress > watermark) {
                watermark = progress;
                progressCallback(Math.trunc(watermark));
            }
        });
        asset.on('error', (err) => {
            console.log(err);
            reject(err);
        });
        app.assets.add(asset);
        app.assets.load(asset);
    });
};
// ★ 引擎向父页面（ShowcasePage）上报进度的辅助函数。
//   父页面（ShowcasePage）监听 'viewer-loaded' / 'viewer:first-frame' / 'viewer:ready' / 'viewer:progress'
//   来推进 UI 进度条、解除加载遮罩、启用截图保存按钮（is3DReady 门控）。
//   之前引擎完全不汇报这些消息，导致父页面永远卡在 "流式加载中..."，is3DReady 永为 false，
//   保存按钮一直显示 "等待 3D 加载完成"——这是 "保存无反应" 的真正根因。
const _postToParent = (msg) => {
    try {
        if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
            window.parent.postMessage(msg, '*');
        }
    }
    catch { /* 跨域异常静默 */ }
};
let _viewerFirstFrameSent = false; // 防止 frame:ready 多次触发时重复发消息
let _viewerReadySent = false; // 防止 ready 多次触发时重复发消息
// ★ 补定义（2026-09-04）：background/decoration 的调用点引用了未定义的 parseHexColor
//   （引擎 Color 类也无 fromHexString）→ 此前这些指令一执行即 ReferenceError、被 catch 吞掉。
//   支持 #rgb / #rrggbb / #rrggbbaa；非法输入返回 null。
const parseHexColor = (hex) => {
    if (typeof hex !== 'string') return null;
    let s = hex.trim().replace(/^#/, '');
    if (s.length === 3) s = s.split('').map((ch) => ch + ch).join('');
    if (s.length !== 6 && s.length !== 8) return null;
    const v = parseInt(s, 16);
    if (Number.isNaN(v)) return null;
    return new Color(
        ((v >> 16) & 255) / 255,
        ((v >> 8) & 255) / 255,
        (v & 255) / 255,
        s.length === 8 ? ((v >> 24) & 255) / 255 : 1
    );
};
const loadSkybox = (app, url) => {
    return new Promise((resolve, reject) => {
        const asset = new Asset('skybox', 'texture', {
            url
        }, {
            type: 'rgbp',
            mipmaps: false,
            addressu: 'repeat',
            addressv: 'clamp'
        });
        asset.on('load', () => {
            resolve(asset);
        });
        asset.on('error', (err) => {
            console.log(err);
            reject(err);
        });
        app.assets.add(asset);
        app.assets.load(asset);
    });
};
const createApp = async (canvas, config) => {
    const useWebGPU = config.renderer === 'webgpu';
    // Create the graphics device. The engine auto-appends WebGL2/null fallbacks
    // when WebGPU isn't supported. Request xrCompatible so the device — WebGPU
    // (via XRGPUBinding) or the WebGL fallback — is usable for AR/VR.
    const device = await createGraphicsDevice(canvas, {
        deviceTypes: useWebGPU ? ['webgpu'] : [],
        antialias: false,
        depth: true,
        stencil: false,
        xrCompatible: true,
        powerPreference: 'high-performance'
    });
    console.log(`Renderer: ${device.deviceType}`);
    // The engine may have fallen back from WebGPU to WebGL2; downstream code
    // (voxel overlay, XR, gsplat renderer selection) needs the *actual* renderer.
    const renderer = device.deviceType === 'webgpu' ? 'webgpu' : 'webgl';
    // Set maxPixelRatio so the XR framebuffer scale factor is computed correctly.
    // Regular rendering bypasses maxPixelRatio via the custom initCanvas sizing.
    device.maxPixelRatio = window.devicePixelRatio;
    // Create the application
    const app = new App(canvas, {
        graphicsDevice: device,
        mouse: new Mouse(canvas),
        touch: new TouchDevice$1(canvas),
        keyboard: new Keyboard(window)
    });
    // enable anonymous CORS for image loading in safari (must be set before any
    // texture asset starts loading, otherwise the <img> is fetched without the
    // crossorigin attribute and WebGL rejects it with SecurityError)
    app.loader.getHandler('texture').imgParser.crossOrigin = 'anonymous';
    // Create entity hierarchy
    const cameraRoot = new Entity('camera root');
    app.root.addChild(cameraRoot);
    const camera = new Entity('camera');
    cameraRoot.addChild(camera);
    const light = new Entity('light');
    light.setEulerAngles(35, 45, 0);
    light.addComponent('light', {
        color: new Color(1.0, 0.98, 0.957),
        intensity: 1
    });
    app.root.addChild(light);
    app.scene.ambientLight.set(0.51, 0.55, 0.65);
    return { app, camera, renderer };
};
// initialize canvas size and resizing
const initCanvas = (global) => {
    const { app, events, state } = global;
    const { canvas } = app.graphicsDevice;
    // maximum pixel dimension we will allow along the shortest screen dimension based on platform
    const maxPixelDim = platform.mobile ? 1080 : 2160;
    // cap pixel ratio to limit resolution on high-DPI devices
    const calcPixelRatio = () => Math.min(maxPixelDim / Math.min(screen.width, screen.height), window.devicePixelRatio);
    // last known device pixel size (full resolution, before any quality scaling)
    const deviceSize = { width: 0, height: 0 };
    const set = (width, height) => {
        const ratio = calcPixelRatio();
        deviceSize.width = width * ratio;
        deviceSize.height = height * ratio;
    };
    const apply = () => {
        // don't resize the canvas during XR - the XR system manages its own framebuffers
        // and resetting canvas dimensions can invalidate the XRWebGLLayer
        if (app.xr?.active)
            return;
        const s = state.performanceMode ? 0.5 : 1.0;
        const w = Math.ceil(deviceSize.width * s);
        const h = Math.ceil(deviceSize.height * s);
        if (w !== canvas.width || h !== canvas.height) {
            canvas.width = w;
            canvas.height = h;
        }
    };
    const resizeObserver = new ResizeObserver((entries) => {
        const e = entries[0]?.contentBoxSize?.[0];
        if (e) {
            set(e.inlineSize, e.blockSize);
            app.renderNextFrame = true;
        }
    });
    resizeObserver.observe(canvas);
    events.on('performanceMode:changed', () => {
        app.renderNextFrame = true;
    });
    // Resize canvas before render() so the swap chain texture is acquired at the correct size.
    app.on('framerender', apply);
    // Disable the engine's built-in canvas resize — we handle it via ResizeObserver
    // @ts-ignore
    app._allowResize = false;
    set(canvas.clientWidth, canvas.clientHeight);
    apply();
};
const main = async (canvas, settingsJson, config) => {
    const { app, camera, renderer } = await createApp(canvas, config);
    // create events
    const events = new EventHandler();
    // migrate legacy `retinaDisplay` preference (inverted) to `performanceMode`
    const legacyRetina = localStorage.getItem('retinaDisplay');
    if (legacyRetina !== null && localStorage.getItem('performanceMode') === null) {
        localStorage.setItem('performanceMode', String(legacyRetina === 'false'));
        localStorage.removeItem('retinaDisplay');
    }
    const storedPerformanceMode = localStorage.getItem('performanceMode');
    const state = observe(events, {
        loaded: false,
        performanceMode: storedPerformanceMode !== null ? storedPerformanceMode === 'true' : platform.mobile,
        progress: 0,
        inputMode: platform.mobile ? 'touch' : 'desktop',
        cameraMode: 'orbit',
        hasAnimation: false,
        animationDuration: 0,
        animationTime: 0,
        animationPaused: true,
        hasAR: false,
        hasVR: false,
        hasCollision: false,
        hasCollisionOverlay: false,
        walkAllowed: false,
        collisionOverlayEnabled: false,
        isFullscreen: false,
        controlsHidden: false,
        showAnnotations: localStorage.getItem('showAnnotations') !== 'false',
        gamingControls: localStorage.getItem('gamingControls') === 'true'
    });
    const global = {
        app,
        settings: importSettings(settingsJson),
        config,
        state,
        events,
        camera,
        renderer
    };
    initCanvas(global);
    // start the application
    app.start();

    // ★ [PATCH] 2026-08-25: 注册 .spz 格式支持（SuperSplat 原版缺失 spz → splat 的映射）
    //   SPZ = gzip 压缩的 .splat 数据。GSplatHandler._getParser() 不认识 .spz，
    //   fallback 到 PlyParser → readPly() 检查 PLY magic header → 失败 → 卡住 40%。
    //   修复：在 parsers 表里注册 spz → 先 inflate 解压，再用 SplatParser 解析。
    (function _patchSpzSupport(_app) {
        const handler = _app.loader.getHandler('gsplat');
        if (!handler || !handler.parsers) return;
        const inflate = async (compressed) => {
            // ★ 修正（2026-09-06）：spz 的标准容器是 gzip（魔数 1f 8b），此前固定
            //   'deflate-raw' 会让标准 spz（如官方 snow-street.spz）解出垃圾 → SplatParser
            //   报 "size not multiple of 32"/黑屏。按魔数自适应：gzip 优先，deflate-raw 兜底。
            const isGzip = compressed[0] === 0x1f && compressed[1] === 0x8b;
            const ds = new DecompressionStream(isGzip ? 'gzip' : 'deflate-raw');
            const out = new Blob([compressed]).stream().pipeThrough(ds);
            const ab = await new Response(out).arrayBuffer();
            return new Uint8Array(ab);
        };
        // 包装 SplatParser：先解压再解析
        const splatParser = handler.parsers.splat;
        if (!splatParser) return;
        handler.parsers.spz = {
            ...splatParser,
            load: async function(url, callback, asset) {
                try {
                    const response = await (asset.file?.contents ?? fetch(url.load));
                    if (!response || !response.body) { callback('Error loading SPZ', null); return; }
                    const compressed = await response.arrayBuffer();
                    if (asset) asset.fire('progress', Math.floor(compressed.byteLength * 0.3), compressed.byteLength);
                    const decompressed = await inflate(new Uint8Array(compressed));
                    if (asset) asset.fire('progress', Math.floor(compressed.byteLength * 0.6), compressed.byteLength);
                    // 构造伪 response 让 SplatParser 解析解压后的数据
                    const fakeResponse = new Response(decompressed.buffer);
                    // 用原始 SplatParser.load 处理解压后的数据
                    const origContents = asset.file?.contents;
                    asset.file.contents = Promise.resolve(fakeResponse);
                    await splatParser.load.call(this, url, callback, asset);
                    asset.file.contents = origContents;
                } catch (err) {
                    callback(err, null);
                }
            },
            open: splatParser.open.bind(splatParser)
        };
        console.log('[M12 PATCH] SPZ format support registered (.spz → inflate → SplatParser)');
    })(app);
    // ★ 上报：引擎已初始化，模型加载即将开始。父页面据此把进度从 0% 推到 30%。
    _postToParent('viewer-loaded');
    // Initialize the load-time poster
    if (config.poster) {
        initPoster(events);
    }
    camera.addComponent('camera');
    // Initialize XR support (any backend; when the current device can't host a
    // session the UI can offer a reload into WebGL instead)
    initXr(global);
    // Initialize user interface
    initLocalization(config.lang);
    initUI(global);
    // Load model
    const gsplatLoad = loadGsplat(app, config, (progress) => {
        state.progress = progress;
        // ★ 上报：模型下载进度 0~100，父页面据此推进 UI 进度条
        _postToParent({ type: 'viewer:progress', progress: progress / 100 });
    });
    // Load skybox (continue without if it fails — e.g. CORS, 404)
    const skyboxLoad = config.skyboxUrl &&
        loadSkybox(app, config.skyboxUrl).then((asset) => {
            app.scene.envAtlas = asset.resource;
        }).catch((err) => {
            console.warn('Failed to load skybox:', err);
        });
    // Load collision data (type determined by file extension)
    let collisionLoad;
    if (config.collisionUrl) {
        const ext = new URL(config.collisionUrl, location.href).pathname.split('.').pop()?.toLowerCase();
        if (ext === 'glb') {
            collisionLoad = MeshCollision.fromGlb(app, config.collisionUrl).catch((err) => {
                console.warn('Failed to load mesh collision:', err);
                return null;
            });
        }
        else {
            collisionLoad = loadVoxelCollision(config.collisionUrl).catch((err) => {
                console.warn('Failed to load voxel data:', err);
                return null;
            });
        }
    }
    // Load and play sound
    if (global.settings.soundUrl) {
        const sound = new Audio(global.settings.soundUrl);
        sound.crossOrigin = 'anonymous';
        document.body.addEventListener('click', () => {
            if (sound) {
                sound.play();
            }
        }, {
            capture: true,
            once: true
        });
    }
    // Create the viewer
    const viewer = new Viewer(global, gsplatLoad, skyboxLoad, collisionLoad);
    // ★ 上报：模型第一帧已渲染（启用 locklod 后 = 终态已就绪）。
    //   父页面收到后立即揭开海报、设置 is3DReady=true、启用截图保存按钮。
    //   重要：frame:ready 事件不是发在 PlayCanvas App 上，而是发在 gsplat 系统上
    //   （viewer.ts line 474/488/578: eventHandler = app.systems.gsplat）。
    //   之前监听 app.on('frame:ready', ...) 永远不会触发，所以父页面永远收不到 viewer:first-frame，
    //   is3DReady 永远为 false，保存按钮一直显示"等待 3D 加载完成"。
    const _gsplatSystem = viewer.global.app.systems?.gsplat;
    if (_gsplatSystem) {
        _gsplatSystem.on('frame:ready', () => {
            if (_viewerFirstFrameSent)
                return;
            _viewerFirstFrameSent = true;
            _postToParent('viewer:first-frame');
            // first-frame 后再延 200ms 报 ready（让后处理/特效有时间完成）
            setTimeout(() => {
                if (_viewerReadySent)
                    return;
                _viewerReadySent = true;
                _postToParent('viewer:ready');
            }, 200);
        });
    }
    else {
        // 兜底：gsplat 系统未就绪时（如非 gsplat 模型），5 秒后强制报 ready 防卡死
        console.warn('[engine] ⚠️ 未找到 app.systems.gsplat，5s 后强制报 ready');
        setTimeout(() => {
            if (!_viewerFirstFrameSent) {
                _viewerFirstFrameSent = true;
                _postToParent('viewer:first-frame');
            }
            if (!_viewerReadySent) {
                _viewerReadySent = true;
                _postToParent('viewer:ready');
            }
        }, 5000);
    }
    // ★ 关键：引擎之前完全没有任何 postMessage handler，
    //   导致父页面发的 capture-thumbnail / save-camera / restore-camera 全部失效，
    //   进而 DB 里 camera_params 永远是 null，保存镜头功能彻底不可用。
    //   这里补全所有跨 iframe 的命令处理（兼容字符串和 JSON 对象两种协议）：
    //   父页面发送：JSON 对象 {type:'viewer:save-camera'} / 字符串 'capture-thumbnail'
    //   引擎响应：字符串 'camera-saved:<json>' / 'thumbnail-captured:<dataURL>'
    // ★ 截图必须用引擎自带的 Capture（GPU 回读，无需 preserveDrawingBuffer）。
    //   window.captureFrame 返回 {width,height,data:base64RGBA}；再转成 PNG dataURL 给前端。
    const handleCapture = async () => {
        // ★ 关键：捕获期间禁用所有输入设备（鼠标/键盘/触摸），
        //   防止用户在这 ~100ms 窗口内拖动相机导致 captureCameraState 读到的快照
        //   和 captureFrame 实际拍的缩略图不对应（坐标精度丢失）。
        //   同时禁用 InputController 的 update，从源头切断 input→camera 的链路。
        const _app = viewer.global?.app;
        viewer.inputController != null;
        const _mouseWasEnabled = _app?.mouse?.enabled;
        const _keyboardWasEnabled = _app?.keyboard?.enabled;
        const _touchWasEnabled = _app?.touch?.enabled;
        if (_app?.mouse)
            _app.mouse.enabled = false;
        if (_app?.keyboard)
            _app.keyboard.enabled = false;
        if (_app?.touch)
            _app.touch.enabled = false;
        // 临时冻结 inputController（if any）— 防止 update() 处理积压事件
        const _ic = viewer.inputController;
        const _icWasEnabled = _ic?.enabled;
        if (_ic)
            _ic.enabled = false;
        // 1. 在禁用输入的同一同步块内读取相机状态——保证是用户点击保存那一瞬间的相机
        const snapshot = JSON.stringify(captureCameraState(viewer.cameraManager, global.state));
        let dataUrl = '';
        // 2. 防御性保存相机完整位姿 + FOV
        const cam = viewer.cameraManager.camera;
        const _camSnapshot = {
            fov: cam.fov,
            focalLength: cam.focalLength,
            position: [cam.position.x, cam.position.y, cam.position.z],
            angles: [cam.angles.x, cam.angles.y, cam.angles.z],
            distance: cam.distance,
            nearClip: cam.nearClip,
            farClip: cam.farClip
        };
        try {
            const cap = await window.captureFrame({ width: 768, height: 768, supersample: 2 });
            if (cap?.data) {
                const bin = atob(cap.data);
                const rgba = new Uint8ClampedArray(bin.length);
                for (let i = 0; i < bin.length; i++)
                    rgba[i] = bin.charCodeAt(i);
                const cv = document.createElement('canvas');
                cv.width = cap.width;
                cv.height = cap.height;
                const ctx = cv.getContext('2d');
                if (ctx) {
                    ctx.putImageData(new ImageData(rgba, cap.width, cap.height), 0, 0);
                    dataUrl = cv.toDataURL('image/png');
                }
            }
        }
        catch (e) {
            console.error('[engine] 截图失败:', e);
        }
        finally {
            // 3. 强制恢复相机位姿 + FOV
            try {
                cam.fov = _camSnapshot.fov;
                if ('focalLength' in cam)
                    cam.focalLength = _camSnapshot.focalLength;
                cam.position.set(_camSnapshot.position[0], _camSnapshot.position[1], _camSnapshot.position[2]);
                cam.angles.set(_camSnapshot.angles[0], _camSnapshot.angles[1], _camSnapshot.angles[2]);
                cam.distance = _camSnapshot.distance;
                cam.nearClip = _camSnapshot.nearClip;
                cam.farClip = _camSnapshot.farClip;
                viewer.cameraManager.snap?.();
                console.log('[engine] 🛡️ 截图后已恢复相机位姿 (fov=' + _camSnapshot.fov + ', pos=[' + _camSnapshot.position.map((v) => v.toFixed(2)).join(',') + '])');
            }
            catch (restoreErr) {
                console.error('[engine] ❌ 恢复相机位姿失败:', restoreErr);
            }
            // 4. 恢复输入设备（finally 保证即便截图失败也会恢复）
            if (_app?.mouse)
                _app.mouse.enabled = _mouseWasEnabled !== false;
            if (_app?.keyboard)
                _app.keyboard.enabled = _keyboardWasEnabled !== false;
            if (_app?.touch)
                _app.touch.enabled = _touchWasEnabled !== false;
            if (_ic)
                _ic.enabled = _icWasEnabled !== false;
        }
        return { snapshot, dataUrl };
    };
    // ===== 标注拾取模式（pick）=====
    //   父页面发送 {type:'pick', enable:true} 进入拾取模式；
    //   引擎在 canvas 上监听下一次点击，用射线命中模型表面（优先 collision.queryRay，
    //   fallback 到 sceneBound 包围盒交点），将世界坐标回传给父页面 {type:'pick:result', position}。
    let pickMode = false;
    let pickOnce = false; // 单次拾取后自动退出
    // ★ E2：把拾取到的世界法线转换为「模型局部法线」（方向向量），供前端按表面朝向倾斜 pin（真实贴墙）。
    const worldNormalToLocal = (wn) => {
        try {
            const me = viewer.modelEntity;
            if (me && me.getWorldTransform) {
                // ★ 修正（2026-09-04）：Mat4 无 getRotation（引擎用 Quat.setFromMat4）；
                //   且必须先取副本 —— getWorldTransform() 返回内部缓存引用（脏时才会重算），
                //   任何原地 invert/setFromMat4 都会污染该缓存（与渲染矩阵同引用）→ 模型镜像/翻转。
                const m = new Mat4().copy(me.getWorldTransform());
                const rot = new Quat().setFromMat4(m);
                const out = rot.invert().transformVector(new Vec3(wn.x, wn.y, wn.z), new Vec3());
                return [out.x, out.y, out.z];
            }
        } catch (e) { /* 法线转换失败则退回世界法线 */ }
        return [wn.x, wn.y, wn.z];
    };
    // ★ 修正（2026-09-01）：拾取命中点是世界坐标，而前端全链路 position 语义=「模型局部坐标」
    //   （viewerProtocol.ts 注释：pick:result.position 为模型局部坐标）。此前直接回传世界坐标，
    //   在 modelWorld 非单位阵的模型（如 R180 绕 Z 翻转）上会被前端误当局部存储 → 标注显示错位。
    //   修复：modelEntity 存在时逆变换回模型局部；无 modelEntity（历史场景）回退原样。
    // ★ 修正（2026-09-04）：getWorldTransform() 返回缓存引用，原地 invert() 会把模型的世界矩阵
    //   翻转为逆矩阵且永不重算 → 模型以逆矩阵渲染（镜像）、modelWorld 广播被污染。必须复制后求逆
    //   （同文件 broadcastCameraState 中 wtm.clone().invert() 的既有正确写法）。
    const worldPointToLocal = (wp) => {
        try {
            const me = viewer.modelEntity;
            if (me && me.getWorldTransform) {
                const out = new Mat4().copy(me.getWorldTransform()).invert().transformPoint(new Vec3(wp.x, wp.y, wp.z), new Vec3());
                return [out.x, out.y, out.z];
            }
        } catch (e) { /* 转换失败则退回世界坐标 */ }
        return [wp.x, wp.y, wp.z];
    };
    const doPick = async (clientX, clientY) => {
        try {
            const rect = canvas.getBoundingClientRect();
            const x = clientX - rect.left;
            const y = clientY - rect.top;
            const nx = x / rect.width;
            const ny = y / rect.height;

            // ★ 优先用 viewer26 内置 Picker（专为 gaussian splat 实现，能命中 splat 表面）
            const picker = viewer.picker;
            if (picker && typeof picker.pickSurface === 'function') {
                const hit = await picker.pickSurface(nx, ny);
                if (hit && hit.position && hit.position.x !== undefined) {
                    // pickSurface 返回世界坐标 → 逆变换为模型局部坐标再回传（前端全链路 position=模型局部）
                    const pos = worldPointToLocal(hit.position);
                    // ★ E2：回传模型局部法线（用于前端按墙面法线倾斜 logo/海报，真实贴墙）
                    const normal = hit.normal ? worldNormalToLocal(hit.normal) : null;
                    window.parent.postMessage({ type: 'pick:result', position: pos, normal, diag: hit.diag }, '*');
                    return;
                }
            }

            // 降级：手动射线
            const cam = camera.camera;
            if (!cam || typeof cam.screenToWorld !== 'function') {
                window.parent.postMessage({ type: 'pick:error', message: 'camera not ready' }, '*');
                return;
            }
            // ★ 2026-09-08 修复置于脏 view 射线（根因同广播注释：相机控制器更新 transform 不置
            //   _viewMatDirty → viewMatrix getter 返回初始矩阵 → 拾取射线从初始机位出发 →
            //   放置的标柱系统性偏移；实测锚点与真表面差 0.65 单位）。强制重算：
            try { if (cam._camera) cam._camera._viewMatDirty = true; } catch { /* ignore */ }
            const from = cam.screenToWorld(x, y, cam.nearClip);
            const to = cam.screenToWorld(x, y, cam.farClip);
            if (!from || !to || from.x === undefined) {
                window.parent.postMessage({ type: 'pick:error', message: 'screenToWorld failed' }, '*');
                return;
            }
            const dir = new Vec3(to.x - from.x, to.y - from.y, to.z - from.z).normalize();
            let hit = null;
            const maxDist = (cam.farClip - cam.nearClip) || 100;
            const collision = viewer.collision;
            if (collision && typeof collision.queryRay === 'function') {
                hit = collision.queryRay(from.x, from.y, from.z, dir.x, dir.y, dir.z, maxDist);
            }
            if (!hit) {
                const sb = viewer.sceneBound;
                if (sb && typeof sb.intersectsRay === 'function') {
                    // ★ 修正（2026-09-04）：intersectsRay 返回 boolean，命中点经 out 参数回填；
                    //   此前把 boolean 当命中点 → hit.point.x 恒 undefined → 降级路径永远 pick:error。
                    const pt = new Vec3();
                    if (sb.intersectsRay(new Ray(from, dir), pt))
                        hit = { point: pt };
                }
            }
            if (!hit || !hit.point || hit.point.x === undefined) {
                window.parent.postMessage({ type: 'pick:error', message: 'no surface hit' }, '*');
                return;
            }
            const worldPos = new Vec3(hit.point.x, hit.point.y, hit.point.z);
            window.parent.postMessage({ type: 'pick:result', position: worldPointToLocal(worldPos) }, '*');
        }
        catch (err) {
            window.parent.postMessage({ type: 'pick:error', message: err?.message || 'pick failed' }, '*');
            console.error('[engine] ❌ pick 失败:', err);
        }
    };
    // ===== 实时 hover 拾取（调试用，鼠标划过模型表面即回传坐标）=====
    const doHover = async (clientX, clientY) => {
        try {
            const rect = canvas.getBoundingClientRect();
            const nx = (clientX - rect.left) / rect.width;
            const ny = (clientY - rect.top) / rect.height;

            const picker = viewer.picker;
            if (picker && typeof picker.pickSurface === 'function') {
                const hit = await picker.pickSurface(nx, ny);
                if (hit && hit.position && hit.position.x !== undefined) {
                    // ★ E2：hover 也回传法线（用于调试/悬停时显示朝向）；position 与 pick:result 同为模型局部
                    const normal = hit.normal ? worldNormalToLocal(hit.normal) : null;
                    // ★ F：同时回传鼠标像素坐标（相对 iframe 视口），前端蓝色准星直接画在鼠标位置，
                    //   避免拾取点投影在模型边缘"乱跑"（拾取点≠鼠标像素位置的固有偏差）
                    window.parent.postMessage({ type: 'pick:hover', position: worldPointToLocal(hit.position), normal, screen: [clientX, clientY] }, '*');
                    return;
                }
            }
            window.parent.postMessage({ type: 'pick:hover', position: null, screen: [clientX, clientY] }, '*');
        }
        catch (err) {
            window.parent.postMessage({ type: 'pick:hover', position: null }, '*');
        }
    };
    let _hoverTick = 0;
    // ★ 监听 canvas 而非 window：PlayCanvas 可能在 pointerdown 后 setPointerCapture，
    //   window 监听会失效；canvas 上 passive 监听不会干扰相机拖拽/缩放。
    canvas.addEventListener('pointermove', (e) => {
        // 节流：每 3 帧/约 50ms 发送一次，避免淹没父页面
        _hoverTick++;
        if (_hoverTick % 3 !== 0) return;
        doHover(e.clientX, e.clientY);
    }, { passive: true });

    // ===== 拾取事件：只在 pointerup 时判断为"点击"才执行拾取，拖拽过程完全不拦截 =====
    // 这样即使处于 pin 放置态，用户依然可以拖拽旋转/滚轮缩放模型。
    // ★ 媒体标注贴墙 mesh 池（annId → { entity, mat, texture, isVideo, videoEl }）
    const mediaMeshes = new Map();
    let _pickPointerDown = null;
    let _pickPointerUp = null;
    let _pickStart = null;
    const updatePickListeners = () => {
        const need = pickMode || pickOnce;
        const has = !!_pickPointerDown;
        if (need === has) return;
        if (need) {
            _pickPointerDown = (e) => {
                _pickStart = { x: e.clientX, y: e.clientY, t: performance.now() };
            };
            _pickPointerUp = async (e) => {
                if (!_pickStart) return;
                const dx = e.clientX - _pickStart.x;
                const dy = e.clientY - _pickStart.y;
                const dt = performance.now() - _pickStart.t;
                _pickStart = null;
                // 移动超过 5px 或长按超过 300ms 视为拖拽，不拾取
                if (Math.sqrt(dx * dx + dy * dy) > 5 || dt > 300) return;
                const rect = canvas.getBoundingClientRect();
                const inCanvas = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
                if (!inCanvas) return;
                // 不阻止传播：让 PlayCanvas 也收到 pointerup，避免其拖拽状态卡住
                await doPick(e.clientX, e.clientY);
                if (pickOnce) {
                    pickOnce = false;
                    pickMode = false;
                    updatePickListeners();
                    window.parent.postMessage({ type: 'pick:done' }, '*');
                }
            };
            canvas.addEventListener('pointerdown', _pickPointerDown, true);
            canvas.addEventListener('pointerup', _pickPointerUp, true);
        }
        else {
            canvas.removeEventListener('pointerdown', _pickPointerDown, true);
            canvas.removeEventListener('pointerup', _pickPointerUp, true);
            _pickPointerDown = null;
            _pickPointerUp = null;
            _pickStart = null;
        }
    };

    // ===== 相机状态每帧广播（camera:state）=====
    // 父页面(web)用真 three 假对象承接这些矩阵，驱动「引擎无关标注层」投影渲染。
    // 仅当 _camBroadcast=true 时广播（父页发 camera:subscribe 开启），避免无订阅时性能浪费。
    // 矩阵以「普通数组」(Array.from) 传输：THREE 端用 Array.isArray 守卫，Float32Array 不通过守卫。
    let _camBroadcast = false;
    const broadcastCameraState = () => {
        if (!_camBroadcast) return;
        try {
            const cam = camera.camera;
            if (!cam || !cam.entity) return;
            const me = viewer.modelEntity;
            const world = (me && me.getWorldTransform)
                ? Array.from(me.getWorldTransform().data)
                : null;
            const p = cam.entity.getPosition();
            // ★ 强制实时计算 view 矩阵：PlayCanvas 的 viewMatrix getter 依赖 _viewMatDirty，
            //   相机控制器更新相机 transform 时未置脏 → 广播给父页面的 view 一直是初始值，
            //   导致引擎无关标注层（THREE 假相机承接）的 Pin 不随相机旋转。
            //   修复：直接用实体世界矩阵求逆（与引擎 viewMatrix 同公式），不读缓存。
            let viewArr = null;
            try {
                const wtm = cam.entity.getWorldTransform();
                const viewMat = (wtm.clone ? wtm.clone() : new Mat4()).invert();
                viewArr = Array.from(viewMat.data);
            }
            catch (e) {
                // 兜底：强制置脏后读引擎缓存
                if (cam._camera) cam._camera._viewMatDirty = true;
                viewArr = Array.from(cam.viewMatrix.data);
            }
            window.parent.postMessage({
                type: 'camera:state',
                view: viewArr,                                 // Mat4，列主序（与 THREE 一致）
                proj: Array.from(cam.projectionMatrix.data), // Mat4，列主序
                camPos: [p.x, p.y, p.z],
                modelWorld: world,                            // 模型局部↔世界锚定，标注跟随模型变换
                // ★ 2026-09-06 视角限制：附圈 orbit 位姿（distance/高程/方位），
                //   编辑器罗盘指针 + 取景捕获按钮读取（1:1 3d-platform aerialViewState，m05 aerialViewState）
                aerial: (() => {
                    const cm = viewer.cameraManager?.camera;
                    return cm ? {
                        distance: cm.distance,
                        elevation: -cm.angles.x,
                        azimuth: aerialNorm180(cm.angles.y)
                    } : null;
                })(),
                // ★ 2026-09-07 初始视角：完整相机位姿（与 m06 captureCameraState 同构：
                //   position/angles/distance/fov/mode）——编辑器「保存初始视角」数据源；
                //   该格式 m10-renderer readyHandler restoreCameraState 原生还原（?camera= 通道）。
                pose: (() => {
                    const cm = viewer.cameraManager?.camera;
                    return cm ? {
                        position: [cm.position.x, cm.position.y, cm.position.z],
                        angles: [cm.angles.x, cm.angles.y, cm.angles.z],
                        distance: cm.distance,
                        fov: cm.fov,
                        mode: state.cameraMode
                    } : null;
                })(),
            }, '*');
        }
        catch (e) { /* 单帧异常不阻断渲染循环 */ }
    };
    // 注册到 PlayCanvas 每帧渲染钩子（在 main 内仅注册一次）
    // ★ Viewer 类没有 .app 属性，app 挂在 viewer.global.app 上
    viewer.global.app.on('framerender', broadcastCameraState);
    // ★ 每帧用「与覆盖层 Pin 完全相同的 modelWorld 矩阵」换算平面世界位姿（根治漂浮）。
    let _syncMediaFrame = 0;
    const _syncMediaTransform = (entry) => {
        try {
            if (!entry || !entry.entity || !entry.localPos) return;   // 未初始化保险
            const me = viewer.modelEntity;
            const wt = (me && me.getWorldTransform) ? me.getWorldTransform() : null;
            const pW = wt ? wt.transformPoint(entry.localPos) : entry.localPos.clone();
            // ★ 修正（2026-09-04）：Mat4 无 transformDirection（引擎为 transformPoint/transformVector）；
            //   方向向量变换用 transformVector —— 含平移的 transformPoint 会把法线平移漂移。
            const nW = wt ? wt.transformVector(entry.localNormal).normalize() : entry.localNormal.clone();
            const off = 0.01;
            entry.entity.setLocalPosition(pW.x + nW.x * off, pW.y + nW.y * off, pW.z + nW.z * off);
            // 朝向：有法线 → +Z 对齐世界法线（贴墙）；无法线 → 面向相机（billboard），不再"竖着飘"
            let tgt;
            if (entry.hasNormal) tgt = nW.clone().normalize();
            else {
                const cam = camera && camera.camera;
                const cp = cam ? cam.entity.getPosition() : null;
                tgt = cp ? new Vec3(cp.x - pW.x, cp.y - pW.y, cp.z - pW.z).normalize() : new Vec3(0, 0, 1);
            }
            const _from = new Vec3(0, 0, 1);
            const _to = tgt;
            if (_to.lengthSq() < 1e-8) _to.set(0, 0, 1);
            _to.normalize();
            const _dot = _from.dot(_to);
            const _q = new Quat();
            if (Math.abs(_dot + 1) < 1e-6) _q.setFromEulerAngles(0, Math.PI, 0);
            else {
                const _s = Math.sqrt((1 + _dot) * 2);
                const _inv = 1 / _s;
                _q.set(
                    (_from.y * _to.z - _from.z * _to.y) * _inv,
                    (_from.z * _to.x - _from.x * _to.z) * _inv,
                    (_from.x * _to.y - _from.y * _to.x) * _inv,
                    0.5 * _s
                );
            }
            entry.entity.setLocalRotation(_q.x, _q.y, _q.z, _q.w);
            // ★ 诊断遥测（降频发主页面，F12 可见）：确认 Pin 与平面是否同矩阵
            if (++_syncMediaFrame % 30 === 0) {
                const mw = wt ? Array.from(wt.data) : null;
                window.parent.postMessage({ type: 'media:diag', annId: entry.annId, local: [entry.localPos.x, entry.localPos.y, entry.localPos.z], normal: [entry.localNormal.x, entry.localNormal.y, entry.localNormal.z], hasNormal: !!entry.hasNormal, world: [pW.x, pW.y, pW.z], modelWorld: mw }, '*');
            }
        }
        catch (e) { /* 单帧矩阵异常忽略 */ }
    };

    // ★ 视频纹理每帧上传新帧（PlayCanvas 的 HTML 视频纹理需要手动 upload）
    viewer.global.app.on('framerender', () => {
        if (!mediaMeshes.size) return;
        for (const entry of mediaMeshes.values()) {
            _syncMediaTransform(entry);   // ★ 每帧同步世界位姿 → 跟随模型 + 与 Pin 对齐
            if (entry.isVideo && entry.texture && entry.videoEl && entry.videoEl.readyState >= 2) {
                try {
                    if (entry.texture._needsUpload || true) entry.texture.upload();
                }
                catch { /* 视频帧未就绪跳过 */ }
            }
        }
    });

    window.addEventListener('message', (e) => {
        const data = e.data;
        let msgType = null;
        let msgContent = null;
        // ★ 统一解析父页面协议（ShowcasePage 实际发送两种）：
        //   A) 字符串：'capture-thumbnail' / 'frame'
        //   B) 字符串 JSON：'{"command":"save-camera"}' / '{"command":"frame"}' / '{"command":"load-camera",...}'
        //   C) 对象：{type:'viewer:save-camera', content} / {type:'viewer:frame'}（IframeEngineAdapter 兼容）
        if (typeof data === 'string') {
            if (data === 'capture-thumbnail' || data === 'frame') {
                msgType = data;
            }
            else {
                // 尝试解析 JSON 字符串（{command:...}）
                try {
                    const obj = JSON.parse(data);
                    if (obj && typeof obj === 'object') {
                        msgType = obj.command ?? obj.type ?? null;
                        msgContent = obj.content;
                    }
                }
                catch { /* 不是 JSON，忽略 */ }
            }
        }
        else if (data && typeof data === 'object') {
            msgType = data.type ?? data.command ?? null;
            msgContent = data.content;
        }
        if (!msgType)
            return;
        // ===== 心跳探测 =====
        if (msgType === 'ping') {
            window.parent.postMessage({ type: 'pong', version: 'viewer26-bridge-20260824' }, '*');
            return;
        }
        // ===== 截图 + 相机捕获（capture-thumbnail / save-camera）=====
        //   响应：'camera-saved:<json>'（前端监听）+ 'thumbnail-data:<dataURL>'（前端监听，非 thumbnail-captured）
        const doCapture = async () => {
            try {
                const { snapshot, dataUrl } = await handleCapture();
                window.parent.postMessage('camera-saved:' + snapshot, '*');
                if (dataUrl) {
                    window.parent.postMessage('thumbnail-data:' + dataUrl, '*');
                }
                else {
                    window.parent.postMessage('thumbnail-error:canvas-not-sized（跨域或尚未渲染）', '*');
                }
            }
            catch (err) {
                window.parent.postMessage('thumbnail-error:' + (err?.message || 'capture failed'), '*');
            }
        };
        if (msgType === 'capture-thumbnail' || msgType === 'save-camera' || msgType === 'viewer:save-camera') {
            doCapture();
            return;
        }
        // ===== 自动框选（frame）=====
        if (msgType === 'frame' || msgType === 'viewer:frame') {
            try {
                viewer.cameraManager.snap();
                viewer.global.app.renderNextFrame = true;
            }
            catch { /* ignore */ }
            return;
        }
        // ===== 还原相机（load-camera / restore-camera）=====
        if (msgType === 'load-camera' || msgType === 'viewer:load-camera' || msgType === 'restore-camera') {
            if (msgContent) {
                try {
                    const pos = new Vec3(msgContent.position?.[0] ?? 0, msgContent.position?.[1] ?? 0, msgContent.position?.[2] ?? 0);
                    const target = new Vec3(msgContent.target?.[0] ?? 0, msgContent.target?.[1] ?? 0, msgContent.target?.[2] ?? 0);
                    viewer.cameraManager.camera.look(pos, target);
                    viewer.cameraManager.snap();
                }
                catch { /* ignore */ }
            }
            return;
        }
        // ===== ★ 视角限制（航拍范围）：aerial:set / aerial:editing =====
        //   父页面扁平结构 {type:'aerial:set', limits:{...}}（实时施加）/
        //   {type:'aerial:editing', value:true|false}（取景期暂停限制）
        if (msgType === 'aerial:set') {
            try {
                aerialSet(viewer.cameraManager, data.limits ?? msgContent);
            }
            catch (e) { console.warn('[engine] ⚠️ aerial:set 失败:', e); }
            return;
        }
        if (msgType === 'aerial:editing') {
            try {
                aerialSetEditing(viewer.cameraManager, data.value ?? msgContent?.value ?? false);
            }
            catch (e) { console.warn('[engine] ⚠️ aerial:editing 失败:', e); }
            return;
        }
        // ===== ★ 视角限制取景辅助：aerial:zoom（全局滚轮转发）=====
        //   编辑器取景期用户在抽屉/看板卡片上滚轮 → 前端 preventDefault + 转发本消息；
        //   引擎合成 wheel 事件到画布（PlayCanvas Mouse 监听画布 wheel，同真实滚轮路径）。
        if (msgType === 'aerial:zoom') {
            const delta = Number(data.delta ?? msgContent);
            if (Number.isFinite(delta)) {
                try {
                    const canvas = viewer.global?.app?.graphicsDevice?.canvas;
                    if (canvas) canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: delta, deltaMode: 0, bubbles: true }));
                }
                catch (e) { console.warn('[engine] ⚠️ aerial:zoom 失败:', e); }
            }
            return;
        }
        // ===== 标注拾取模式（pick）=====
        //   父页面发送 {type:'pick', once:true} / {type:'pick', enable:true/false}
        //   （注意：消息是扁平结构 {type, once/enabled}，无 content 包装，直接从 data 读取）
        if (msgType === 'pick') {
            // ★ PATCH(2026-09-05) 显式坐标拾取：父页面直接下发像素坐标执行 doPick
            //   （无指针事件依赖，消除「拾取点≠鼠标像素」固有偏差）
            if (Number.isFinite(Number(data?.x)) && Number.isFinite(Number(data?.y))) {
                doPick(Number(data.x), Number(data.y));
                return;
            }
            if (data.enable === true) {
                pickMode = true;
                updatePickListeners();
                window.parent.postMessage({ type: 'pick:enabled' }, '*');
            }
            else if (data.enable === false || data.once) {
                if (data.once) {
                    pickOnce = true;
                }
                else {
                    // ★ 明确退出拾取态：连续模式和单次模式都要清，否则相机会被永久锁住
                    pickMode = false;
                    pickOnce = false;
                }
                updatePickListeners();
                window.parent.postMessage({ type: 'pick:disabled' }, '*');
            }
            return;
        }
        // ★ PATCH(2026-09-05) 局部 → 世界（worldPointToLocal 的逆；复制后变换，绝不原地改缓存矩阵）
        const worldPointFromLocal = (lp) => {
            try {
                const me = viewer.modelEntity;
                if (me && me.getWorldTransform) {
                    return new Mat4().copy(me.getWorldTransform()).transformPoint(new Vec3(lp[0], lp[1], lp[2]), new Vec3());
                }
            } catch (e) { /* 转换失败退回原样 */ }
            return new Vec3(lp[0], lp[1], lp[2]);
        };
        // ===== 法线重算（normal:at）=====
        //   父页面 {type:'normal:at', position:[局部坐标]} —— pin 被拖拽/Gizmo 移动后刷新表面法线
        //   （消除「position 已更新而 normal 陈旧 → 贴错面」）。
        if (msgType === 'normal:at') {
            (async () => {
                try {
                    const lp = data.position;
                    if (!Array.isArray(lp) || lp.length < 3) return;
                    const wp = worldPointFromLocal(lp);
                    const cam = camera.camera;
                    if (!cam) return;
                    const sv = cam.worldToScreen(wp, new Vec3());
                    if (!sv || !Number.isFinite(sv.x) || !Number.isFinite(sv.y)) return;
                    const rect = canvas.getBoundingClientRect();
                    if (!(viewer.picker && typeof viewer.picker.pickSurface === 'function')) return;
                    const hit = await viewer.picker.pickSurface(sv.x / (rect.width || 1), sv.y / (rect.height || 1));
                    if (!hit) return;
                    const normal = hit.normal ? worldNormalToLocal(hit.normal) : null;
                    window.parent.postMessage({ type: 'normal:result', id: data.id, position: lp, normal }, '*');
                } catch (err) {
                    console.error('[engine] ❌ normal:at 失败:', err);
                }
            })();
            return;
        }
        // ===== 遮挡检测（occlusion:check）=====
        //   {type:'occlusion:check', items:[{id, position(局部)}]} → 逐 pin 比较像素可见表面深度，
        //   回传 {type:'occlusion:result', items:[{id, occluded}]}（iframe 假 Object3D 无几何，
        //   前端 Raycaster 恒空，此查询补全 iframe 路径的精确遮挡）。
        if (msgType === 'occlusion:check') {
            (async () => {
                try {
                    const items = Array.isArray(data.items) ? data.items : [];
                    const results = [];
                    for (const item of items) {
                        if (!item || !Array.isArray(item.position) || item.position.length < 3) continue;
                        const wp = worldPointFromLocal(item.position);
                        const cam = camera.camera;
                        if (!cam) continue;
                        const sv = cam.worldToScreen(wp, new Vec3());
                        if (!sv || !Number.isFinite(sv.x) || !Number.isFinite(sv.y)) {
                            results.push({ id: item.id, occluded: false });
                            continue;
                        }
                        const rect = canvas.getBoundingClientRect();
                        // ★ picker 在模型加载完成时创建(含 Picker 无护的情况下提前查询会 TypeError)
                        const ok = viewer.picker && typeof viewer.picker.occluded === 'function'
                            ? await viewer.picker.occluded(sv.x / (rect.width || 1), sv.y / (rect.height || 1), wp)
                            : false;
                        results.push({ id: item.id, occluded: !!ok });
                    }
                    if (results.length) {
                        window.parent.postMessage({ type: 'occlusion:result', items: results }, '*');
                    }
                } catch (err) {
                    console.error('[engine] ❌ occlusion:check 失败:', err);
                }
            })();
            return;
        }
        // ===== 标柱吸附（snap:reanchor）=====
        //   {type:'snap:reanchor', items:[{id, position(局部)}]} —— 存量标柱(旧拾取器浮点)重新吸附:
        //   局部→世界→投影像素→pickSurface(新中位可见深度)→回传 {type:'snap:result', items:[{id, position(局部), normal}]}
        if (msgType === 'snap:reanchor') {
            (async () => {
                try {
                    const items = Array.isArray(data.items) ? data.items : [];
                    const results = [];
                    // ★ 2026-09-08 修复相机取错：`camera`（本文件 144 行的截图相机实体）与其 CameraComponent
                    //   与实际渲染相机不一致 → worldToScreen 全落在视锥外/背面 → snap:reanchor 恒无结果 →
                    //   编辑器「存量吸附」从未生效（标柱漂浮偏移至今未被纠正——用户实测重启后偏移）。
                    //   与实际渲染相机同源取法 = m13 已验证的 `viewer.global?.camera`（相机状态 → .camera 组件）。
                    const camBase = viewer.global?.camera;
                    const cam = (camBase && camBase.camera) || (camera && camera.camera) || null;
                    const pickerOk = viewer.picker && typeof viewer.picker.pickSurface === 'function';
                    if (!cam || !pickerOk) return;
                    // ★ 2026-09-09 吸附就绪门控（根因同下）：modelLoadedFinal = m10 readyHandler 的
                    //   loading==0（模型全量数据到位）——m09 拾取光栅渲染「当前已流式数据」，流式中
                    //   拾取=按缺/粗 LOD 表面解释像素 → 吸附结果系统性错点（同一输入实测时错时好，
                    //   与流式进度相关）。未就绪 → 回空结果（编辑器横幅关闭、不做任何写回），不静默。
                    if (!viewer.modelLoadedFinal) {
                        window.parent.postMessage({ type: 'snap:result', items: [] }, '*');
                        console.warn('[engine] snap:reanchor 跳过：模型流式未就绪（loading!=0）');
                        return;
                    }
                    // ★ 2026-09-09 修复「编辑器吸附把正确标柱拉到别处」根因：m09 Picker 的 id 光栅
                    //   缓存在「首个拾取时刻」构建（cameraMatches 判定复用：比较 viewMatrix/projection
                    //   + 宽高，不含模型数据完整度/相机还原状态）—— 若首个拾取发生在相机还原前或
                    //   模型 LOD 未就绪时，该缓存光栅被整场复用 → 后续像素拾取按旧视线/未全数据解释
                    //   → 吸附结果系统性错点（实测同一输入不同运行错 0.4~0.9 单位/未命中）。修复：
                    //   每批吸附前先 release() 废弃现有缓存 —— 本批首个 pickSurface 以【当前相机 +
                    //   当前数据】重新光栅，从源头消除「吸附命中陈旧缓存」。
                    try { viewer.picker.release?.(); } catch (e) { console.warn('[engine] picker release 失败:', e?.message); }
                    const snapOne = async (item) => {
                        if (!item || !Array.isArray(item.position) || item.position.length < 3) return null;
                        const wp = worldPointFromLocal(item.position);
                        // ★ 2026-09-08 修复投影脏矩阵（根因：camera.camera.viewMatrix getter 依赖
                        //   _viewMatDirty，相机控制器更新未置脏 → worldToScreen 恒为初始矩阵，z 越界、
                        //   像素错位 → snap:reanchor 恒无结果，编辑器「存量吸附」从未生效 → 标柱漂浮
                        //   偏移一直未被纠正）。修法照抄 broadcastCameraState 的已验证路径：
                        //   实体世界矩阵求逆得到实时 view，再与 projectionMatrix 手动算 NDC。
                        const wtm = cam.entity && typeof cam.entity.getWorldTransform === 'function'
                            ? cam.entity.getWorldTransform() : null;
                        if (!wtm) return null;
                        const vd = (wtm.clone ? wtm.clone() : new Mat4(wtm)).invert().data;
                        const pd = cam.projectionMatrix.data;
                        const vx = vd[0] * wp.x + vd[4] * wp.y + vd[8] * wp.z + vd[12];
                        const vy = vd[1] * wp.x + vd[5] * wp.y + vd[9] * wp.z + vd[13];
                        const vz = vd[2] * wp.x + vd[6] * wp.y + vd[10] * wp.z + vd[14];
                        const cx = pd[0] * vx + pd[4] * vy + pd[8] * vz + pd[12];
                        const cy = pd[1] * vx + pd[5] * vy + pd[9] * vz + pd[13];
                        const cw = pd[3] * vx + pd[7] * vy + pd[11] * vz + pd[15];
                        // ★ MIN-2(2026-09-06)：cw<=0 = 相机背面/视锥外 → 跳过（误吸附到正面射线表面）
                        if (!(cw > 0)) return null;
                        const nx = cx / cw * 0.5 + 0.5;
                        const ny = -cy / cw * 0.5 + 0.5;
                        const hit = await viewer.picker.pickSurface(nx, ny);
                        if (!hit) return null;
                        return {
                            id: item.id,
                            position: worldPointToLocal(hit.position),
                            normal: hit.normal ? worldNormalToLocal(hit.normal) : null,
                            // ★ 2026-09-16：带回「模型局部尺度」，供前端判断「这次吸附是否值得写回」。
                            //   背景：前端原来的守卫是写死的 0.01（局部单位），对大模型太严 ——
                            //   本就贴面的标柱（实测离面 0.017~0.065）仍被写回；而相距很近的多个标柱
                            //   从远机位看会**投影到同一个像素**、于是全被吸到同一个表面点 ⇒ **塌陷成一堆**。
                            //   前端改用「1% × localBound」后，这类"已经贴面"的标柱不再被写。
                            localBound: (() => {
                                try {
                                    const b = viewer.sceneBound;
                                    const me = viewer.modelEntity;
                                    const sc = me && me.getScale ? Math.max(Math.abs(me.getScale().x), 1e-9) : 1;
                                    return b && b.halfExtents ? Math.hypot(b.halfExtents.x, b.halfExtents.y, b.halfExtents.z) / sc : 0;
                                } catch (e) { return 0; }
                            })(),
                        };
                    };
                    // ★ PATCH(2026-09-07) 有限并发（4）批量吸附：存量 50+ 项串行要几十秒，4 并发显著提速
                    const CONCURRENCY = 4;
                    for (let i = 0; i < items.length; i += CONCURRENCY) {
                        const batch = await Promise.all(items.slice(i, i + CONCURRENCY).map(snapOne));
                        for (const r of batch) if (r) results.push(r);
                    }
                    if (results.length) {
                        window.parent.postMessage({ type: 'snap:result', items: results }, '*');
                    }
                } catch (err) {
                    console.error('[engine] ❌ snap:reanchor 失败:', err);
                }
            })();
            return;
        }
        // ===== 相机状态订阅开关（camera:state 广播）=====
        //   {type:'camera:subscribe', enable:true/false} → 开启/关闭每帧相机矩阵广播
        if (msgType === 'camera:subscribe') {
            _camBroadcast = !!(data && data.enable);
            if (_camBroadcast) broadcastCameraState(); // 立即推送一帧，避免首帧等待 viewer 下一帧
            window.parent.postMessage({ type: 'camera:subscribe:done', enable: _camBroadcast }, '*');
            return;
        }
        // ===== 媒体标注贴墙（media mesh）=====
        //   {type:'media:upsert', annId, dataUrl, position, normal, width, height, type}
        //   → 在 PlayCanvas 场景创建平面实体 + 纹理（真实贴墙，非 DOM）
        // ★ PATCH(2026-09-06 Task 3) media 渲染已迁移至 m13 ann:sync（kind=media）；旧协议保留仅作兼容——
        //   只对不发 ann:sync 的旧前端生效（不做 redirect，否则会与 m13 双渲染）。
        //   去重：同 id 已由 m13 引擎内实体持有（__ann3dHasEntity）→ 跳过旧路径（m13 权威，防重复实体；最少处理）。
        if (msgType === 'media:upsert' || msgType === 'media:remove') {
            const annId0 = data && data.annId;
            if (window.__ann3dHasEntity && annId0 !== undefined && annId0 !== null && window.__ann3dHasEntity(annId0)) {
                console.log('[engine] media:' + msgType + ' 跳过（' + annId0 + ' 已由 m13 ann:sync 持有，m13 权威）');
                return;
            }
            try {
                const annId = data && data.annId;
                if (msgType === 'media:remove') {
                    const entry = mediaMeshes.get(annId);
                    if (entry) {
                        // ★ P1 修复：完整释放资源（暂停视频 + 销毁纹理/材质/实体），避免泄漏
                        try { entry.videoEl?.pause?.(); } catch { /* ignore */ }
                        try { entry.texture?.destroy?.(); } catch { /* ignore */ }
                        try { entry.mat?.destroy?.(); } catch { /* ignore */ }
                        try { entry.entity?.destroy?.(); } catch { /* ignore */ }
                        mediaMeshes.delete(annId);
                    }
                    window.parent.postMessage({ type: 'media:done', annId, action: 'remove' }, '*');
                    return;
                }
                // upsert
                const app = viewer.global.app;
                if (!app || !data || !annId || !data.dataUrl) return;
                let entry = mediaMeshes.get(annId);
                if (!entry) {
                    const entity = new Entity('media-' + annId);
                    entity.addComponent('render', { type: 'plane' });
                    const mat = new StandardMaterial();
                    mat.useLighting = false;
                    mat.emissive.set(1, 1, 1); // ★ 修复黑化：unlit 材质用 emissive/emissiveMap 显示贴图（diffuseMap 需光照才生效）
                    mat.diffuse.set(1, 1, 1);
                    mat.opacity = 1;
                    mat.blendType = BLEND_NORMAL;
                    mat.depthWrite = false;
                    mat.cull = CULLFACE_NONE;
                    entry = { entity, mat, texture: null, isVideo: false, videoEl: null };
                    mediaMeshes.set(annId, entry);
                    // ★ P1：meshInstances 可能为空（plane primitive 异常时），加守卫避免 TypeError
                    if (entity.render?.meshInstances?.length) {
                        entity.render.meshInstances[0].material = mat;
                    }
                    // ★ A 方案（真 3D 贴墙）：平面挂场景根 app.root，由每帧 _syncMediaTransform 用 modelWorld 换算世界位姿
                    //   ——与覆盖层 Pin 完全同坐标 → 对齐；且每帧跟随模型变换（根治漂浮）。
                    app.root.addChild(entity);
                    entity.setLocalScale(1, 1, 1);
                }
                const isVideo = (data.mediaType === 'video' || data.type === 'video') || (data.dataUrl && !String(data.dataUrl).startsWith('data:image'));
                // 纹理：图片用 Image 加载，视频用 video 元素
                if (isVideo) {
                    if (!entry.videoEl) {
                        const video = document.createElement('video');
                        video.muted = true;
                        video.loop = true;
                        video.playsInline = true;
                        video.crossOrigin = 'anonymous';
                        entry.videoEl = video;
                        video.addEventListener('loadeddata', () => {
                            try {
                                if (!entry.texture) {
                                    const tex = new Texture(app.graphicsDevice, { format: PIXELFORMAT_RGBA8, mipmaps: false });
                                    entry.texture = tex;
                                    entry.mat.emissiveMap = tex;
                                    entry.mat.diffuseMap = tex;
                                    entry.mat.emissive.set(1, 1, 1);
                                    entry.mat.update();
                                }
                                entry.texture.setSource(video);
                            }
                            catch { /* ignore */ }
                        });
                    }
                    if (entry.videoEl.src !== data.dataUrl) entry.videoEl.src = data.dataUrl;
                    entry.videoEl.play().catch(() => { });
                }
                else if (!entry.texture) {
                    const img = new Image();
                    img.onload = () => {
                        try {
                            const tex = new Texture(app.graphicsDevice, { width: img.width, height: img.height, format: PIXELFORMAT_RGBA8, mipmaps: true });
                            tex.setSource(img);
                            tex.upload();
                            entry.texture = tex;
                            entry.mat.emissiveMap = tex;
                            entry.mat.diffuseMap = tex;
                            entry.mat.emissive.set(1, 1, 1);
                            entry.mat.update();
                        }
                        catch { /* ignore */ }
                    };
                    img.src = data.dataUrl;
                }
                // ★ A 方案（真 3D 贴墙）：存【模型局部坐标+法线】到 entry，尺寸一次设置；世界位姿由
                //   每帧 _syncMediaTransform 用 modelWorld 换算（与覆盖层 Pin 同坐标 → 对齐、跟随、不漂浮）。
                const p = data.position;
                const n = data.normal;
                entry.localPos = new Vec3(
                    Array.isArray(p) && p.length === 3 ? p[0] : 0,
                    Array.isArray(p) && p.length === 3 ? p[1] : 0,
                    Array.isArray(p) && p.length === 3 ? p[2] : 0
                );
                entry.localNormal = new Vec3(
                    Array.isArray(n) && n.length === 3 ? n[0] : 0,
                    Array.isArray(n) && n.length === 3 ? n[1] : 0,
                    Array.isArray(n) && n.length === 3 ? n[2] : 1
                );
                entry.annId = annId;
                entry.hasNormal = Array.isArray(data.normal) && data.normal.length === 3;
                // 尺寸：模型局部（前端 /100 → 引擎 /5 = /500），世界尺寸随 modelWorld 缩放
                const w = (data.width && data.width > 0 ? data.width / 5 : 1);
                const h = (data.height && data.height > 0 ? data.height / 5 : 1);
                entry.entity.setLocalScale(w, h, 1);
                entry.isVideo = isVideo;
                // 首次同步一次（后续每帧由 framerender 更新）
                _syncMediaTransform(entry);
                window.parent.postMessage({ type: 'media:done', annId, action: 'upsert' }, '*');
                console.log('[engine] 🖼 media:upsert', annId, 'w/h=', w, h, isVideo ? 'video' : 'image');
            }
            catch (e) {
                window.parent.postMessage({ type: 'media:error', message: e?.message }, '*');
            }
            return;
        }
        // ===== WASD 移动速度（walkSpeed）=====
        //   {type:'walkSpeed', value:number} → 编辑器「设置」保存后即时生效（无需刷新）
        if (msgType === 'walkSpeed' && typeof data.value === 'number' && Number.isFinite(data.value) && data.value > 0) {
            try {
                // 同步 global.settings（m08 KeyboardMouseDevice 每帧读取的标准真值源）
                if (viewer.global && viewer.global.settings) viewer.global.settings.walkSpeed = data.value;
                const ic = viewer.inputController;
                if (ic && typeof ic.setMoveSpeed === 'function') ic.setMoveSpeed(data.value);
                window.parent.postMessage({ type: 'walkSpeed:done', value: data.value }, '*');
            }
            catch (e) {
                window.parent.postMessage({ type: 'walkSpeed:error', message: e?.message || 'walkSpeed apply failed' }, '*');
            }
            return;
        }
        // ===== 飞向标注位置（focus）=====
        //   {type:'focus', position:[x,y,z]} → 相机平滑飞向该坐标
        //   前端下发的是「模型局部坐标」，相机飞行目标在世界空间，内部 localToWorld 转换
        if (msgType === 'focus') {
            const p = data.position;
            if (Array.isArray(p) && p.length === 3) {
                try {
                    console.log('[engine] 🎯 focus 收到 position=', p.map((v) => v.toFixed(2)));
                    // 局部坐标 → 世界坐标
                    const me = viewer.modelEntity;
                    const target = (me && me.getWorldTransform)
                        ? me.getWorldTransform().transformPoint(new Vec3(p[0], p[1], p[2]))
                        : new Vec3(p[0], p[1], p[2]);

                    // ★ 2026-09-08 对标修正（对标页 = bilibili 沙盘 w9pIwoTpHy92p4X2「苏州人工智能产业园数字沙盘系统」）：
                    //   实测参照页双击热点标柱 → 相机「平滑飞行」到标注近旁（1.5s 拍摄仍在空中途中），到达后中心=标注、
                    //   可继续环绕。实现用引擎原生「annotation.activate」通路（m06：cameraMode=orbit + goto 补间 +
                    //   startTransition，且不设 clearOrbitTargetOnTransitionEnd → 航拍枢轴保持=标注）——直写
                    //   CameraComponent.entity 会被 CameraManager 每帧以其 state 真源回写覆盖（广播实测从不移动）。
                    //   ！！！Vec3.add/mulScalar 为就地变异：target.add(...) 会把 target 变成终点位置（旧代码埋坑）。
                    const camState = viewer.cameraManager.camera;
                    const curPos = camState.position;
                    const dirS = new Vec3().sub2(curPos, target);
                    const dist = Math.max(dirS.length(), 1.0);
                    dirS.normalize();
                    // ★ 2026-09-08 对标四轮（用户实测"双击后直接退到最远处"）：原因=落位距离（3.57）
                    //   落在用户已调好的缩放范围外（最远 0.4375d≈1.56 < 落位）——4s snap 锚定把越界
                    //   状态钳到最远 1.56，相机明显"退远"。参照页：落位在范围居中偏近（对象近观）。
                    //   修复：落位 = 最远的 65%（1.56×0.65≈1.0，落在 [0.43, 1.56] 区间内不会跳变）。
                    const rawFocusD = Math.max(1.5, Math.min(4.5, dist * 0.08));  // 原始落位计算值 ≈3.57
                    const farthest = rawFocusD * 0.4375;                          // 最远（用户调好的值）
                    const viewDist = farthest * 0.65;                             // 落位 = 最远 65%，近观 & 在范围内
                    const newPos = dirS.mulScalar(viewDist).add(target); // 新临时向量，不污染 target
                    const g = viewer.global;
                    if (g && g.state && g.events) {
                        g.events.fire('annotation.activate', {
                            camera: {
                                initial: {
                                    position: [newPos.x, newPos.y, newPos.z],
                                    target: [target.x, target.y, target.z],
                                    fov: camState.fov
                                }
                            }
                        });
                        // 后续拖拽/滚轮围绕标注（orbitTarget:set 在 activate 内部 clear 之后发 → 不被冲掉）
                        const fallbackNormal = new Vec3().sub2(curPos, target).normalize();
                        g.events.fire('orbitTarget:set', target, fallbackNormal);
                        g.state.cameraMode = 'orbit';
                        // ★ 2026-09-08 对标二轮：参照页限制 = 缩放 [1,30]（目标距离 6 的 ~0.17d~5d）+
                        //   俯仰 [0°, 68.75°]（pitch clamp 0..1.2rad）+ 全向水平。模型未配置 aerial 时，
                        //   聚焦后的航拍套用同比例默认限制（nearest/farthest 相对 viewDist：
                        //   [0.35d, 3.2d]；俯仰 → 高程 [-68.75°, 0°]）；已配置 aerial 的模型保持模型配置。
                        // ★ 2026-09-08 修复：判定必须用「未配置有效限制」——m10 初始 aerialSet(settings.aerial)
                        //   会把 aerialLimits 规范化为禁用对象（enabled!==true 非 null）→ aerialLimits===null
                        //   判据永远为假，默认限制从未生效（用户实测"视角限制没生效"）。
                        if (!aerialLimits || !aerialLimits.enabled) {
                            try {
                                // ★ 2026-09-08 三轮（用户要求：最远=滚轮 11 格、最近继续贴近到标柱下方
                                //   建筑清晰可见，对照参照页「贴地近观」）。本引擎滚轮每格实测 ×1.12
                                //   （探针 wheel-step：ratio 1.12 稳定）→ 11 格 = 1.12^11 ≈ 3.48 倍落位距离；
                                //   最近 [0.12d, 下限0.3]（落位 3.57 → [0.43, 12.4]；0.43 ≈ 建筑高度量级，
                                //   近观时标柱下部建筑充满画面——参照页近观语义）。
                                aerialSet(viewer.cameraManager, {
                                    enabled: true, horizontalFull: true,
                                    nearestDistance: Math.max(0.3, viewDist * 0.35),
                                    // ★ 2026-09-08 用户两轮：最远缩短一半（0.4375×原始落位值）——
                                    //   范围按「原始落位计算值 rawFocusD」固定（与 viewDist 落位解耦：
                                    //   落位=最远 65% 在范围内，锚定不跳变）
                                    farthestDistance: farthest,
                                    // ★ 2026-09-08 修正：参照页 pitch(0..1.2rad) = 相机在焦点上方的
                                    //   俯视角 → 与本引擎「高程」同号（0=平视，负值=相机低于焦点仰视）——
                                    //   旧值 [-68.75, 0] 等于把限制完全反过来（用户实测"视角限制相反"）。
                                    lowestElevation: 0, highestElevation: 68.75,
                                });
                                console.log('[engine] 🎯 已施加焦点默认航拍限制(参照页 1:1)', viewDist.toFixed(2));
                            }
                            catch (e) { console.warn('[engine] ⚠️ 焦点默认航拍限制失败:', e); }
                        }
                    }
                    // ★ 关键：绝不能调用 cameraManager.snap()！snap = onEnter(当前旧位姿)+target.copy+transitionTimer=1，
                    //   会立刻取消 annotation.activate 刚启动的 goto 补间并回滚到旧位姿（实测踩坑，见 probe）。
                    console.log('[engine] 🎯 focus 平滑飞行（annotation.activate 通路）→', newPos.toArray().map((v) => +v.toFixed(2)).join(','), '目标', target.toArray().map((v) => +v.toFixed(2)).join(','));
                    // ★ 2026-09-08 锚定修复（"最远改小后感觉没区别"根因候选）：annotation.activate 补间
                    //   结束后 OrbitController 内部 state 距离与落位视觉不一致（广播 pose 8~12 vs 落位 3.57），
                    //   之后滚轮被旧 state 接管 → 钳制常量看起来不生效。过渡完成（~2.5s）后延迟 snap
                    //   重新锚定（此刻 snap 不会取消补间；立即 snap 会取消——见上方警告）；带代际守卫。
                    //   ★ 2026-09-08 修复：focusSeq 变量在换 annotation.activate 通路时已删除——
                    //   直接引用会 ReferenceError（本次探针抓到）。改用 viewer.__focusSeq 代际。
                    viewer.__focusSeq = (viewer.__focusSeq || 0) + 1;
                    const snapSeq = viewer.__focusSeq;
                    setTimeout(() => {
                        try {
                            if (viewer.__focusSeq !== snapSeq) return;
                            if (viewer.cameraManager && typeof viewer.cameraManager.snap === 'function') {
                                viewer.cameraManager.snap();
                                console.log('[engine] 🎯 焦点后 4s snap 锚定完成（控制器 state=落位视觉）');
                            }
                        }
                        catch { /* 忽略 */ }
                    }, 4000);
                    window.parent.postMessage({ type: 'focus:done', position: [target.x, target.y, target.z] }, '*');
                }
                catch (e) {
                    console.error('[engine] 🎯 focus error:', e);
                    window.parent.postMessage({ type: 'focus:error', message: e?.message }, '*');
                }
            }
            return;
        }
        // ===== 坐标转换（worldToScreen）=====
        //   {type:'worldToScreen', positions:[[x,y,z], ...]} → 回传屏幕坐标 [{x,y,visible}, ...]
        if (msgType === 'worldToScreen') {
            try {
                const cam = camera.camera;
                const positions = data.positions;
                if (!Array.isArray(positions)) {
                    window.parent.postMessage({ type: 'worldToScreen:error', message: 'positions must be array' }, '*');
                    return;
                }
                const results = positions.map(pos => {
                    try {
                        const v = new Vec3(pos[0], pos[1], pos[2]);
                        const screen = cam.worldToScreen(v);
                        // 检查是否在视锥内（screen.z 在 0~1 之间）
                        const visible = screen.z >= 0 && screen.z <= 1;
                        return {
                            x: screen.x,
                            y: screen.y,
                            z: screen.z,
                            visible,
                            worldPos: pos,
                        };
                    }
                    catch {
                        return { x: 0, y: 0, z: -1, visible: false, worldPos: pos };
                    }
                });
                window.parent.postMessage({ type: 'worldToScreen:result', results }, '*');
            }
            catch (e) {
                window.parent.postMessage({ type: 'worldToScreen:error', message: e?.message || 'worldToScreen failed' }, '*');
            }
            return;
        }
        // ===== 动态标注同步（annotation:sync）=====
        //   {type:'annotation:sync', annotations:[{position:[x,y,z], title, text}, ...]}
        //   全量替换 viewer26 原生 3D 标注（复用引擎标注系统：像素级定位 + 背面遮挡 + tooltip）。
        //   前端 AnnotationEditorPage 在编辑/加载标注后发送，引擎据此重建标注实体。
        if (msgType === 'annotation:sync') {
            try {
                const list = (data && Array.isArray(data.annotations)) ? data.annotations : [];
                const annInst = viewer.annotations;
                if (annInst && typeof annInst.syncFromData === 'function') {
                    // 前端下发的是「模型局部坐标」；viewer26 原生标注挂在 scene 世界空间，
                    // 这里 localToWorld 转成世界坐标再喂 syncFromData，确保与 pick 的局部语义对齐。
                    const me = viewer.modelEntity;
                    const mapped = list.map((a) => {
                        let pos = (Array.isArray(a.position) && a.position.length === 3) ? a.position : [0, 0, 0];
                        if (me && me.getWorldTransform) {
                            const w = me.getWorldTransform().transformPoint(new Vec3(pos[0], pos[1], pos[2]));
                            pos = [w.x, w.y, w.z];
                        }
                        return {
                            position: pos,
                            title: String(a.title || ''),
                            text: String(a.text || a.description || ''),
                            extras: a,
                        };
                    });
                    annInst.syncFromData(mapped);
                    window.parent.postMessage({ type: 'annotation:sync:done', count: mapped.length }, '*');
                }
                else {
                    window.parent.postMessage({ type: 'annotation:sync:error', message: 'annotations not ready' }, '*');
                }
            }
            catch (e) {
                window.parent.postMessage({ type: 'annotation:sync:error', message: e?.message || 'annotation sync failed' }, '*');
            }
            return;
        }
        // ===== 背景图（background）=====
        //   {type:'background', mode:'color'|'gradient'|'skybox'|'image', color?:string, gradient?:{from:string,to:string,angle?:number}, skyboxUrl?:string, imageUrl?:string}
        //   修改 app.scene.background / 加载 skybox / 加载 HDRI
        if (msgType === 'background') {
            try {
                const mode = (data && data.mode) || 'color';
                if (mode === 'color' && data.color) {
                    const c = parseHexColor(data.color);
                    if (c)
                        app.scene.background = c;
                    window.parent.postMessage({ type: 'background:done', mode, color: data.color }, '*');
                }
                else if (mode === 'gradient' && data.gradient) {
                    // 渐变：用 CSS canvas 模拟不实际可行（GL 层），降级使用 from 色 + 雾效过渡
                    const from = parseHexColor(data.gradient.from);
                    const to = parseHexColor(data.gradient.to);
                    if (from)
                        app.scene.background = from;
                    if (to && app.scene.fog) {
                        app.scene.fogColor = to;
                    }
                    window.parent.postMessage({ type: 'background:done', mode, gradient: data.gradient }, '*');
                }
                else if (mode === 'skybox' && data.skyboxUrl) {
                    loadSkybox(app, data.skyboxUrl).then((asset) => {
                        app.scene.envAtlas = asset.resource;
                        window.parent.postMessage({ type: 'background:done', mode, skyboxUrl: data.skyboxUrl }, '*');
                    }).catch((err) => {
                        window.parent.postMessage({ type: 'background:error', message: err.message }, '*');
                    });
                }
                else if (mode === 'image' && data.imageUrl) {
                    // 图片背景：用作纹理加载并赋给 scene.background（简化：用主色，复杂场景用 skybox 替代）
                    const img = new Image();
                    img.crossOrigin = 'anonymous';
                    img.onload = () => {
                        try {
                            const tex = new Texture(app.graphicsDevice, {
                                width: img.width, height: img.height,
                            });
                            tex.setSource(img);
                            app.scene.background = tex;
                            window.parent.postMessage({ type: 'background:done', mode, imageUrl: data.imageUrl }, '*');
                        }
                        catch (e) {
                            window.parent.postMessage({ type: 'background:error', message: e?.message || 'image bg failed' }, '*');
                        }
                    };
                    img.onerror = () => {
                        window.parent.postMessage({ type: 'background:error', message: 'image load failed: ' + data.imageUrl }, '*');
                    };
                    img.src = data.imageUrl;
                }
                else {
                    window.parent.postMessage({ type: 'background:error', message: 'invalid background payload' }, '*');
                }
            }
            catch (e) {
                window.parent.postMessage({ type: 'background:error', message: e?.message || 'background failed' }, '*');
            }
            return;
        }
        // ===== 装饰（decoration）=====
        //   {type:'decoration', action:'particle'|'fog'|'light'|'halo', enabled?:bool, params?:{...}}
        //   粒子/雾/光效/光晕 切换
        if (msgType === 'decoration') {
            try {
                const action = data && data.action;
                if (action === 'fog') {
                    const enabled = !!data.enabled;
                    if (enabled) {
                        app.scene.fog = 'linear';
                        if (data.fogStart !== undefined)
                            app.scene.fogStart = data.fogStart;
                        if (data.fogEnd !== undefined)
                            app.scene.fogEnd = data.fogEnd;
                        if (data.fogColor) {
                            const fc = parseHexColor(data.fogColor);
                            if (fc)
                                app.scene.fogColor = fc;
                        }
                    }
                    else {
                        app.scene.fog = 'none';
                    }
                    window.parent.postMessage({ type: 'decoration:done', action, enabled, params: data }, '*');
                }
                else if (action === 'light') {
                    // 全局补光强度调整
                    const ambient = app.scene.ambientLight;
                    if (ambient && data.intensity !== undefined) {
                        ambient.set(0.51 * data.intensity, 0.55 * data.intensity, 0.65 * data.intensity);
                    }
                    window.parent.postMessage({ type: 'decoration:done', action, intensity: data.intensity }, '*');
                }
                else if (action === 'particle') {
                    // 粒子装饰：响应事件让前端叠加 canvas 粒子层（不在 GL 层实现）
                    window.parent.postMessage({ type: 'decoration:event', action, enabled: !!data.enabled, params: data }, '*');
                }
                else if (action === 'halo') {
                    // 标注级光晕：同上，由前端 CSS 实现
                    window.parent.postMessage({ type: 'decoration:event', action, enabled: !!data.enabled, params: data }, '*');
                }
                else {
                    window.parent.postMessage({ type: 'decoration:error', message: 'unknown action: ' + action }, '*');
                }
            }
            catch (e) {
                window.parent.postMessage({ type: 'decoration:error', message: e?.message || 'decoration failed' }, '*');
            }
            return;
        }
    });
    // 定时重发 viewer:ready，直到父页面订阅相机广播（解决父页面监听挂载晚于 iframe 加载的竞态）
    const _readyResendInterval = setInterval(() => {
        if (_camBroadcast) {
            clearInterval(_readyResendInterval);
            return;
        }
        window.parent.postMessage({ type: 'viewer:ready' }, '*');
    }, 800);
    // 30 秒后无论是否订阅都停止重发，避免无意义循环
    setTimeout(() => { clearInterval(_readyResendInterval); }, 30000);
    // 通知父页面引擎已就绪，可接收 pick/focus 等命令
    window.parent.postMessage({ type: 'viewer:ready' }, '*');
    // ★ PATCH(2026-09-06) 方案A：挂接 m13 标注实体协议（ann:sync/ann:query）
    window.__ann3dBoot(viewer);
    // ★ 2026-09-15 入场扩散动画：m14 挂接（与 m13 同款——此刻 modelEntity 可能仍为 null，m14 自行轮询）
    if (typeof window.__introBoot === 'function') window.__introBoot(viewer);
    return viewer;
};
console.log(`SuperSplat Viewer v${version} | Engine v${version$1} (${revision})`);

