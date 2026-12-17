/* ===== M08 导航交互与输入设备 =====
 * 物理拆分模块 (M08)
 * 原始范围: index.js 第 85297~86470 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
class InputModeTracker {
    _global = null;
    _onPointer = (event) => {
        if (this._global) {
            this._global.state.inputMode = event.pointerType === 'touch' ? 'touch' : 'desktop';
        }
    };
    attach(global) {
        this._global = global;
        window.addEventListener('pointerdown', this._onPointer);
        window.addEventListener('pointermove', this._onPointer);
    }
    detach() {
        window.removeEventListener('pointerdown', this._onPointer);
        window.removeEventListener('pointermove', this._onPointer);
        this._global = null;
    }
}

const isCaptureMode$1 = (mode) => mode === 'walk' || mode === 'fly';
const isWasdKey = (event) => (event.code === 'KeyW' ||
    event.code === 'KeyA' ||
    event.code === 'KeyS' ||
    event.code === 'KeyD');
/**
 * Keyboard shortcuts that switch camera mode and toggle UI affordances.
 * Listens on `window` so the user can press 1/2/3, V, G, H, F, R, Space,
 * or Escape regardless of which element has focus.
 */
class ModeShortcuts {
    _global = null;
    _pointerLock = null;
    _onKeyDown = (event) => {
        const global = this._global;
        if (!global)
            return;
        const { state, events } = global;
        if (event.key === 'Escape') {
            if (this._pointerLock?.recentlyExitedCapture) ;
            else if (isCaptureMode$1(state.cameraMode) && state.gamingControls && state.inputMode === 'desktop') {
                state.gamingControls = false;
            }
            else if (state.cameraMode === 'walk') {
                events.fire('inputEvent', 'exitWalk', event);
            }
            else {
                events.fire('inputEvent', 'cancel', event);
            }
            return;
        }
        if (event.ctrlKey || event.altKey || event.metaKey) {
            return;
        }
        // ★ 2026-09-08 只读页（?pindblclick，展厅/发布页）交互=参照页：屏蔽全部快捷键与 WASD
        //   （'1'/'2'/'3' 切模式、v 碰撞、g 游戏控制、r 重置、WASD 触发 fly）——只读页仅 orbit+滚轮+平移。
        if (globalThis.sse?.config?.pindblclick) {
            if (isWasdKey(event)) {
                event.preventDefault();
                event.stopPropagation();
            }
            return;
        }
        switch (event.key) {
            case '1':
                state.cameraMode = 'orbit';
                break;
            case '2':
                state.cameraMode = 'fly';
                break;
            case '3':
                events.fire('inputEvent', 'toggleWalk');
                break;
            case 'v':
                if (state.hasCollisionOverlay) {
                    state.collisionOverlayEnabled = !state.collisionOverlayEnabled;
                }
                break;
            case 'g':
                state.gamingControls = !state.gamingControls;
                break;
            case 'h':
                events.fire('inputEvent', 'toggleHelp');
                break;
            case 'r':
                events.fire('inputEvent', 'reset', event);
                break;
            default:
                if (isWasdKey(event) && state.inputMode === 'desktop') {
                    if (!isCaptureMode$1(state.cameraMode)) {
                        state.cameraMode = 'fly';
                    }
                    if (!state.gamingControls) {
                        state.gamingControls = true;
                    }
                }
                break;
        }
        if (state.cameraMode !== 'walk') {
            switch (event.key) {
                case 'f':
                    events.fire('inputEvent', 'frame', event);
                    break;
                case ' ':
                    events.fire('inputEvent', 'playPause', event);
                    break;
            }
        }
    };
    attach(global, pointerLock) {
        this._global = global;
        this._pointerLock = pointerLock;
        window.addEventListener('keydown', this._onKeyDown);
    }
    detach() {
        window.removeEventListener('keydown', this._onKeyDown);
        this._global = null;
        this._pointerLock = null;
    }
}

/**
 * Displacement-based inputs (mouse, touch, wheel, pinch) return accumulated
 * pixel offsets that already scale with frame time. This factor converts
 * rate-based speed constants (tuned for degrees-per-second) to work with
 * per-frame displacements, making them frame-rate-independent.
 */
const DISPLACEMENT_SCALE = 1 / 60;
/** Maximum accumulated touch movement (px) to still count as a tap. */
const TAP_EPSILON = 15;
const tmpHalfSize = new Vec3();
/**
 * Converts screen-space pixel deltas to a world-space pan vector at the
 * given depth.
 *
 * @param camera - The camera component.
 * @param dx - Horizontal pixel delta.
 * @param dy - Vertical pixel delta.
 * @param dz - Depth (world-space) at which to project the delta.
 * @param out - Optional output vector.
 * @returns The pan vector in world space.
 */
const screenToWorld = (camera, dx, dy, dz, out = new Vec3()) => {
    const { system, fov, aspectRatio, horizontalFov, projection, orthoHeight } = camera;
    const { width, height } = system.app.graphicsDevice.clientRect;
    out.set(-(dx / width) * 2, (dy / height) * 2, 0);
    const halfSize = tmpHalfSize.set(0, 0, 0);
    if (projection === PROJECTION_PERSPECTIVE) {
        const halfSlice = dz * Math.tan(0.5 * fov * math.DEG_TO_RAD);
        if (horizontalFov) {
            halfSize.set(halfSlice, halfSlice / aspectRatio, 0);
        }
        else {
            halfSize.set(halfSlice * aspectRatio, halfSlice, 0);
        }
    }
    else {
        halfSize.set(orthoHeight * aspectRatio, orthoHeight, 0);
    }
    out.mul(halfSize);
    return out;
};
/**
 * The orbit camera and the fly camera disagree on the sign of the z-axis
 * for forward motion. Apply this when emitting a forward/back z-component
 * so the same wheel-style delta drives both cameras correctly.
 *
 * @param mode - The current camera mode.
 * @param z - The raw forward/back z-component.
 * @returns The z-component flipped for orbit mode, unchanged otherwise.
 */
const flipZForOrbit = (mode, z) => (mode === 'orbit' ? -z : z);

const tmpV$4 = new Vec3();
const canTargetFly = (global) => (global.state.cameraMode === 'fly' &&
    !(global.state.inputMode === 'desktop' && global.state.gamingControls));
// Mirror gaming-controls speed modifiers: shift = run/boost, ctrl = crawl/slow.
// Multipliers match keyboard-mouse.ts so click-nav and held-key movement feel the same.
const computeClickSpeedMul = (event, mode) => {
    if (!event)
        return 1;
    if (mode === 'walk') {
        if (event.shiftKey)
            return 2;
        if (event.ctrlKey)
            return 0.5;
    }
    else if (mode === 'fly') {
        if (event.shiftKey)
            return 4;
        if (event.ctrlKey)
            return 0.25;
    }
    return 1;
};
/**
 * Click-to-walk / click-to-fly / click-to-focus (desktop), tap equivalents
 * on mobile, and double-click-to-pick fallback. Uses collision first and
 * rendered-scene picking when collision is unavailable.
 */
class NavInteraction {
    collision = null;
    _picker;
    _global = null;
    _canvas = null;
    _lastPointerOffsetX = 0;
    _lastPointerOffsetY = 0;
    _mouseClickTracking = false;
    _mouseClickDelta = 0;
    _suppressClick = false;
    _targetPickRequest = 0;
    _lastTap = { time: 0, x: 0, y: 0 };
    constructor(picker) {
        this._picker = picker;
    }
    _updateCursor = () => {
        const global = this._global;
        const canvas = this._canvas;
        if (!global || !canvas)
            return;
        const { state } = global;
        const canClickTarget = state.inputMode === 'desktop' && ((state.cameraMode === 'walk' && !state.gamingControls) ||
            canTargetFly(global) ||
            state.cameraMode === 'orbit');
        if (canClickTarget) {
            canvas.style.cursor = this._mouseClickTracking ? 'default' : 'pointer';
        }
        else {
            canvas.style.cursor = '';
        }
    };
    _onCameraModeChanged = () => {
        this._targetPickRequest++;
        this._updateCursor();
    };
    _pickCollision(offsetX, offsetY) {
        if (!this.collision || !this._global)
            return null;
        const camera = this._global.camera;
        const cameraPos = camera.getPosition();
        camera.camera.screenToWorld(offsetX, offsetY, 1.0, tmpV$4);
        tmpV$4.sub(cameraPos).normalize();
        const hit = this.collision.queryRay(cameraPos.x, cameraPos.y, cameraPos.z, tmpV$4.x, tmpV$4.y, tmpV$4.z, camera.camera.farClip);
        if (!hit)
            return null;
        const sn = this.collision.querySurfaceNormal(hit.x, hit.y, hit.z, tmpV$4.x, tmpV$4.y, tmpV$4.z);
        return {
            position: new Vec3(hit.x, hit.y, hit.z),
            normal: new Vec3(sn.nx, sn.ny, sn.nz)
        };
    }
    async _pickSceneTarget(offsetX, offsetY) {
        const global = this._global;
        const canvas = this._canvas;
        if (!global || !canvas)
            return null;
        const collisionTarget = this._pickCollision(offsetX, offsetY);
        if (collisionTarget) {
            return collisionTarget;
        }
        const result = await this._picker.pickSurface(offsetX / canvas.clientWidth, offsetY / canvas.clientHeight);
        if (result) {
            return result;
        }
        return null;
    }
    async _flyToPickedPosition(offsetX, offsetY, event) {
        const global = this._global;
        if (!global || !canTargetFly(global))
            return;
        const request = ++this._targetPickRequest;
        const target = await this._pickSceneTarget(offsetX, offsetY);
        if (target && request === this._targetPickRequest && this._global && canTargetFly(this._global)) {
            const speedMul = computeClickSpeedMul(event, this._global.state.cameraMode);
            this._global.events.fire('navigateTo', target.position, target.normal, speedMul);
        }
    }
    async _focusPickedPosition(offsetX, offsetY) {
        const global = this._global;
        if (!global || global.state.cameraMode !== 'orbit')
            return;
        // ★ 2026-09-08 只读页聚焦转向修正：pindblclick（?pindblclick=1，展厅/发布页）禁「画布
        //   单击聚焦」——单击任意非标注处会把 orbit 旋转中心重设到点击处（用户实测"视角莫名将
        //   非标注设为旋转中心"；双击时第一击同样触发，第二击的 dblclick 虽有守卫但已晚）。
        //   与改动 15（仅双击热点标柱可聚焦）同一意图：聚焦唯一入口 = m13 hotspot 双击 →
        //   ann:dblclick → 前端 focus。编辑器页（无 pindblclick）保持原单击聚焦交互。
        if (globalThis.sse?.config?.pindblclick)
            return;
        const request = ++this._targetPickRequest;
        const target = await this._pickSceneTarget(offsetX, offsetY);
        if (target && request === this._targetPickRequest && this._global?.state.cameraMode === 'orbit') {
            const { events } = this._global;
            events.fire('orbitTarget:set', target.position, target.normal);
            events.fire('pick', target.position);
        }
    }
    _onPointerDown = (event) => {
        const global = this._global;
        if (!global)
            return;
        const { events } = global;
        // record offsets for click/tap target picking
        this._lastPointerOffsetX = event.offsetX;
        this._lastPointerOffsetY = event.offsetY;
        // start desktop click target tracking
        if (event.pointerType !== 'touch' && event.button === 0) {
            this._mouseClickTracking = true;
            this._mouseClickDelta = 0;
            this._updateCursor();
        }
        // Manual double-click/tap detection for platforms that do not emit
        // reliable native dblclick events on the canvas.
        const now = Date.now();
        const delay = Math.max(0, now - this._lastTap.time);
        if (delay < 300 &&
            Math.abs(event.clientX - this._lastTap.x) < 8 &&
            Math.abs(event.clientY - this._lastTap.y) < 8) {
            this._suppressClick = true;
            events.fire('inputEvent', 'dblclick', event);
            this._lastTap.time = 0;
        }
        else {
            this._lastTap.time = now;
            this._lastTap.x = event.clientX;
            this._lastTap.y = event.clientY;
        }
    };
    _onPointerMove = (event) => {
        const global = this._global;
        if (!global)
            return;
        const { state, events } = global;
        if (this._mouseClickTracking && event.pointerType !== 'touch') {
            const prev = this._mouseClickDelta;
            this._mouseClickDelta += Math.abs(event.movementX) + Math.abs(event.movementY);
            if (prev < TAP_EPSILON && this._mouseClickDelta >= TAP_EPSILON) {
                if ((state.cameraMode === 'walk' && !state.gamingControls) || canTargetFly(global)) {
                    events.fire('navigateCancel');
                }
            }
        }
    };
    _onPointerUp = (event) => {
        const global = this._global;
        if (!global)
            return;
        const { state, events } = global;
        if (this._mouseClickTracking && event.pointerType !== 'touch' && event.button === 0) {
            this._mouseClickTracking = false;
            this._updateCursor();
            if (this._suppressClick) {
                this._suppressClick = false;
                return;
            }
            if (this._mouseClickDelta < TAP_EPSILON) {
                if (state.cameraMode === 'walk' && !state.gamingControls) {
                    const result = this._pickCollision(this._lastPointerOffsetX, this._lastPointerOffsetY);
                    if (result) {
                        const speedMul = computeClickSpeedMul(event, state.cameraMode);
                        events.fire('navigateTo', result.position, result.normal, speedMul);
                    }
                }
                else if (state.cameraMode === 'fly') {
                    this._flyToPickedPosition(this._lastPointerOffsetX, this._lastPointerOffsetY, event);
                }
                else if (state.cameraMode === 'orbit') {
                    this._focusPickedPosition(this._lastPointerOffsetX, this._lastPointerOffsetY);
                }
            }
        }
    };
    _onInputEvent = async (eventName, event) => {
        const global = this._global;
        const canvas = this._canvas;
        if (!global || !canvas)
            return;
        if (eventName !== 'dblclick')
            return;
        // ★ 2026-09-07 改动 15：画布双击限定（发布页 iframe 带 ?pindblclick=1）—— m08 自带
        //   「双击切模式/绕该点旋转」停用；只保留 m13 hotspot 双击（ann:dblclick → 前端 focus）。
        //   （用户反馈：双击任何地方都会切换航拍；需求=仅双击热点标柱时切换。）
        if (globalThis.sse?.config?.pindblclick)
            return;
        if (!(event instanceof MouseEvent))
            return;
        const { events, state } = global;
        // dblclick swaps the active mode and uses the picked target:
        //   fly          → orbit, focus orbit at point
        //   orbit / walk → fly, navigate fly toward point
        const request = ++this._targetPickRequest;
        const target = await this._pickSceneTarget(event.offsetX, event.offsetY);
        if (!target || request !== this._targetPickRequest)
            return;
        const currentMode = this._global?.state.cameraMode;
        if (currentMode === 'fly') {
            // 'pick' switches mode to orbit, which cancels the active fly nav
            // and would clobber any pre-set orbit target — set it after.
            events.fire('pick', target.position);
            events.fire('orbitTarget:set', target.position, target.normal);
        }
        else if (currentMode === 'orbit' || currentMode === 'walk') {
            state.cameraMode = 'fly';
            // Modifiers apply against the destination mode (fly), not the source.
            const speedMul = computeClickSpeedMul(event, 'fly');
            events.fire('navigateTo', target.position, target.normal, speedMul);
        }
    };
    _onMobileTap = () => {
        const global = this._global;
        if (!global)
            return;
        const { state, events } = global;
        if (this._suppressClick) {
            this._suppressClick = false;
            return;
        }
        if (state.cameraMode === 'walk' && !state.gamingControls) {
            const result = this._pickCollision(this._lastPointerOffsetX, this._lastPointerOffsetY);
            if (result) {
                events.fire('navigateTo', result.position, result.normal);
            }
        }
        else if (state.cameraMode === 'fly') {
            this._flyToPickedPosition(this._lastPointerOffsetX, this._lastPointerOffsetY);
        }
        else if (state.cameraMode === 'orbit') {
            this._focusPickedPosition(this._lastPointerOffsetX, this._lastPointerOffsetY);
        }
    };
    attach(canvas, global) {
        this._canvas = canvas;
        this._global = global;
        const { events } = global;
        canvas.addEventListener('pointerdown', this._onPointerDown);
        canvas.addEventListener('pointermove', this._onPointerMove);
        canvas.addEventListener('pointerup', this._onPointerUp);
        // double-click/tap fallback -> fly target or orbit focus (skipped in walk mode)
        events.on('inputEvent', this._onInputEvent);
        // mobile tap (no movement) → walk/fly target or orbit focus
        events.on('mobileTap', this._onMobileTap);
        // refresh cursor on mode / gaming-controls change
        events.on('cameraMode:changed', this._onCameraModeChanged);
        events.on('inputMode:changed', this._updateCursor);
        events.on('gamingControls:changed', this._updateCursor);
    }
    detach() {
        if (this._canvas) {
            this._canvas.removeEventListener('pointerdown', this._onPointerDown);
            this._canvas.removeEventListener('pointermove', this._onPointerMove);
            this._canvas.removeEventListener('pointerup', this._onPointerUp);
        }
        if (this._global) {
            const { events } = this._global;
            events.off('inputEvent', this._onInputEvent);
            events.off('mobileTap', this._onMobileTap);
            events.off('cameraMode:changed', this._onCameraModeChanged);
            events.off('inputMode:changed', this._updateCursor);
            events.off('gamingControls:changed', this._updateCursor);
        }
        this._canvas = null;
        this._global = null;
    }
}

const isCaptureMode = (mode) => mode === 'walk' || mode === 'fly';
const hasUserActivation = () => (navigator.userActivation?.isActive === true);
/**
 * Manages the browser's pointer-lock API for first-person gaming controls
 * on desktop. Toggles in response to camera mode, input mode, and
 * gaming-controls changes, and reverts state if the lock is exited or rejected.
 *
 * Also exposes `recentlyExitedCapture` so the keyboard-shortcut handler can
 * de-duplicate the Escape keydown that triggered the lock exit.
 */
class PointerLockManager {
    _global = null;
    _canvas = null;
    _keyboardMouse = null;
    _recentlyExitedCapture = false;
    _onPointerLockChange = () => {
        const global = this._global;
        if (!global)
            return;
        const { state, events } = global;
        if (!document.pointerLockElement && isCaptureMode(state.cameraMode) && state.gamingControls) {
            this._recentlyExitedCapture = true;
            requestAnimationFrame(() => {
                this._recentlyExitedCapture = false;
            });
            if (state.inputMode === 'desktop') {
                state.gamingControls = false;
            }
            else if (state.cameraMode === 'walk') {
                events.fire('inputEvent', 'exitWalk');
            }
        }
    };
    _onPointerLockError = () => {
        // Pointer lock request rejected (no user gesture, document hidden,
        // etc). Revert state so we don't end up stuck in walk mode without
        // mouse capture.
        if (this._keyboardMouse) {
            this._keyboardMouse.source._pointerLock = false;
        }
        const global = this._global;
        if (!global)
            return;
        const { state, events } = global;
        if (state.inputMode === 'desktop' && isCaptureMode(state.cameraMode)) {
            state.gamingControls = false;
        }
        else if (state.cameraMode === 'walk') {
            events.fire('inputEvent', 'exitWalk');
        }
    };
    _onCameraModeChanged = (value, prev) => {
        const state = this._global?.state;
        if (!state)
            return;
        if (isCaptureMode(value) && state.inputMode === 'desktop' && state.gamingControls) {
            this._activate();
        }
        else if (isCaptureMode(prev)) {
            this._deactivate();
        }
    };
    _onGamingControlsChanged = (value) => {
        const state = this._global?.state;
        if (!state)
            return;
        if (isCaptureMode(state.cameraMode) && state.inputMode === 'desktop') {
            if (value) {
                this._activate();
            }
            else {
                this._deactivate();
            }
        }
    };
    _onInputModeChanged = (value) => {
        const state = this._global?.state;
        if (!state || !isCaptureMode(state.cameraMode) || !state.gamingControls) {
            return;
        }
        if (value === 'desktop' && hasUserActivation()) {
            this._activate();
        }
        else if (value !== 'desktop') {
            this._deactivate();
        }
    };
    _onPointerDown = () => {
        const state = this._global?.state;
        if (state && state.inputMode === 'desktop' && isCaptureMode(state.cameraMode) && state.gamingControls) {
            this._activate();
        }
    };
    _activate() {
        if (this._keyboardMouse) {
            this._keyboardMouse.source._pointerLock = true;
        }
        if (document.pointerLockElement !== this._canvas) {
            this._canvas?.requestPointerLock();
        }
    }
    _deactivate() {
        if (this._keyboardMouse) {
            this._keyboardMouse.source._pointerLock = false;
        }
        if (document.pointerLockElement === this._canvas) {
            document.exitPointerLock();
        }
    }
    get recentlyExitedCapture() {
        return this._recentlyExitedCapture;
    }
    attach(canvas, global, keyboardMouse) {
        this._canvas = canvas;
        this._global = global;
        this._keyboardMouse = keyboardMouse;
        const { events } = global;
        events.on('cameraMode:changed', this._onCameraModeChanged);
        events.on('gamingControls:changed', this._onGamingControlsChanged);
        events.on('inputMode:changed', this._onInputModeChanged);
        canvas.addEventListener('pointerdown', this._onPointerDown);
        document.addEventListener('pointerlockchange', this._onPointerLockChange);
        document.addEventListener('pointerlockerror', this._onPointerLockError);
    }
    detach() {
        if (this._global) {
            const { events } = this._global;
            events.off('cameraMode:changed', this._onCameraModeChanged);
            events.off('gamingControls:changed', this._onGamingControlsChanged);
            events.off('inputMode:changed', this._onInputModeChanged);
        }
        this._canvas?.removeEventListener('pointerdown', this._onPointerDown);
        document.removeEventListener('pointerlockchange', this._onPointerLockChange);
        document.removeEventListener('pointerlockerror', this._onPointerLockError);
        this._canvas = null;
        this._global = null;
        this._keyboardMouse = null;
    }
}

const tmpV$3 = new Vec3();
const stickMove = new Vec3();
const stickRotate = new Vec3();
class GamepadDevice {
    moveSpeed = 4;
    orbitSpeed = 18;
    gamepadRotateSensitivity = 1.0;
    _source = new GamepadSource();
    _global = null;
    attach(_canvas, global) {
        this._global = global;
        // GamepadSource polls navigator.getGamepads() — no DOM attach needed.
    }
    detach() {
        this._global = null;
    }
    update(ctx, frame) {
        const { dt, cameraComponent, isFly, isFirstPerson } = ctx;
        const { leftStick, rightStick } = this._source.read();
        const orbitFactor = isFirstPerson ? cameraComponent.fov / 120 : 1;
        const { deltas } = frame;
        if (isFly && (leftStick[0] !== 0 || leftStick[1] !== 0 || rightStick[0] !== 0 || rightStick[1] !== 0)) {
            this._global?.events.fire('navigateCancel');
        }
        const v = tmpV$3.set(0, 0, 0);
        stickMove.set(leftStick[0], 0, -leftStick[1]);
        v.add(stickMove.mulScalar(this.moveSpeed * dt));
        deltas.move.append([v.x, v.y, v.z]);
        v.set(0, 0, 0);
        stickRotate.set(rightStick[0], rightStick[1], 0);
        v.add(stickRotate.mulScalar(this.orbitSpeed * orbitFactor * this.gamepadRotateSensitivity * dt));
        deltas.rotate.append([v.x, v.y, v.z]);
    }
}

const tmpV1 = new Vec3();
const tmpV2 = new Vec3();
const keyMove = new Vec3();
const flyKeyVelocity = new Vec3();
const panMove = new Vec3();
const mouseRotate = new Vec3();
const wheelMove = new Vec3();
// Patch keydown / keyup so meta-key combinations don't leave keys stuck on
// macOS (the OS swallows keyup for any key released while Cmd is held).
const patchKeyboardMeta = (desktopInput) => {
    const origOnKeyDown = desktopInput._onKeyDown;
    desktopInput._onKeyDown = (event) => {
        if (event.key === 'Meta') {
            desktopInput._keyNow.fill(0);
        }
        else if (!event.metaKey) {
            origOnKeyDown(event);
        }
    };
    const origOnKeyUp = desktopInput._onKeyUp;
    desktopInput._onKeyUp = (event) => {
        if (event.key === 'Meta') {
            desktopInput._keyNow.fill(0);
        }
        else if (!event.metaKey) {
            origOnKeyUp(event);
        }
    };
};
class KeyboardMouseDevice {
    moveSpeed = 4;
    orbitSpeed = 18;
    wheelSpeed = 0.06;
    mouseRotateSensitivity = 0.5;
    flyMoveAccelerationDamping = 0.992;
    flyMoveDecelerationDamping = 0.993;
    _source = new KeyboardMouseSource();
    _global = null;
    /** Running WASD/QE/arrow direction (sum of key states). */
    _axis = new Vec3();
    /** Running button-held state per index: [LMB, MMB, RMB]. */
    _buttons = [0, 0, 0];
    _shift = 0;
    _ctrl = 0;
    _jump = 0;
    _flyKeyVelocity = new Vec3();
    /**
     * Get the underlying source so other code (PointerLockManager) can
     * toggle its private pointer-lock flag, which gates how it consumes
     * mouse-delta events.
     *
     * @returns The PlayCanvas KeyboardMouseSource backing this device.
     */
    get source() {
        return this._source;
    }
    attach(canvas, global) {
        this._global = global;
        patchKeyboardMeta(this._source);
        this._source.attach(canvas);
    }
    detach() {
        // KeyboardMouseSource does not expose a detach; nothing to undo for
        // its DOM listeners here.
    }
    update(ctx, frame) {
        const { keyCode } = KeyboardMouseSource;
        const { key, button, mouse, wheel } = this._source.read();
        const { events } = this._global;
        // accumulate running input state
        this._axis.add(tmpV1.set((key[keyCode.D] - key[keyCode.A]) + (key[keyCode.RIGHT] - key[keyCode.LEFT]), (key[keyCode.E] - key[keyCode.Q]), (key[keyCode.W] - key[keyCode.S]) + (key[keyCode.UP] - key[keyCode.DOWN])));
        this._jump += key[keyCode.SPACE];
        this._shift += key[keyCode.SHIFT];
        this._ctrl += key[keyCode.CTRL];
        const n = Math.min(button.length, this._buttons.length);
        for (let i = 0; i < n; i++) {
            this._buttons[i] += button[i];
        }
        const { isFly, isWalk, isFirstPerson, gamingControls, dt, distance, cameraComponent, mode, touchCount } = ctx;
        // ★ 2026-09-08 只读页（?pindblclick）交互=参照页：禁用右键平移（参照页平移=MMB 或 Shift+左键）；
        //   非只读页保持原语义（右键平移）。
        const pan = (globalThis.sse?.config?.pindblclick
            ? (this._buttons[1] || (this._shift && this._buttons[0]))   // MMB / Shift+左键
            : this._buttons[2])                                         // 原：右键
            || +(button[2] === -1) || +(touchCount > 1);
        // auto-move cancellation and requestFirstPerson events (driven by keyboard axes)
        if (isWalk && (this._axis.x !== 0 || this._axis.z !== 0)) {
            events.fire('navigateCancel');
        }
        if (isFly && (this._axis.x !== 0 || this._axis.y !== 0 || this._axis.z !== 0)) {
            events.fire('navigateCancel');
        }
        if (isFly && wheel[0] !== 0) {
            events.fire('navigateCancel');
        }
        if (isFly && (gamingControls || pan) && (mouse[0] !== 0 || mouse[1] !== 0)) {
            events.fire('navigateCancel');
        }
        // ★ 2026-09-08 只读页（?pindblclick）禁 WASD：orbit 下按 WASD 会经此触发
        //   requestFirstPerson → m06 切 fly → WASD 移动——这是"禁 WASD 后仍能移动"的漏网路径。
        if (!globalThis.sse?.config?.pindblclick && !isFirstPerson && this._axis.length() > 0) {
            events.fire('inputEvent', 'requestFirstPerson');
        }
        const orbitFactor = isFirstPerson ? cameraComponent.fov / 120 : 1;
        const { deltas } = frame;
        // move (WASD + mouse-drag pan + wheel)
        const v = tmpV1.set(0, 0, 0);
        keyMove.copy(this._axis);
        if (isWalk) {
            // In walk mode normalize only horizontal axes so jump doesn't
            // reduce horizontal speed.
            keyMove.y = 0;
        }
        keyMove.normalize();
        const shiftMul = isWalk ? 2 : 4;
        const ctrlMul = isWalk ? 0.5 : 0.25;
        // ★ 2026-09-01：WASD 移动速度可配置 —— viewer-settings 的 walkSpeed 优先（编辑器设置/后端 renderConfig），
        //   无配置或非法值回退硬编码 moveSpeed（旧行为零回归）。
        const cfgWs = this._global?.settings?.walkSpeed;
        const baseSpeed = (typeof cfgWs === 'number' && Number.isFinite(cfgWs) && cfgWs > 0) ? cfgWs : this.moveSpeed;
        const speed = baseSpeed * (this._shift ? shiftMul : this._ctrl ? ctrlMul : 1);
        keyMove.mulScalar(speed);
        if (isFly) {
            flyKeyVelocity.copy(keyMove);
            const damping = flyKeyVelocity.lengthSq() > this._flyKeyVelocity.lengthSq() ?
                this.flyMoveAccelerationDamping :
                this.flyMoveDecelerationDamping;
            this._flyKeyVelocity.lerp(this._flyKeyVelocity, flyKeyVelocity, damp(damping, dt));
            if (flyKeyVelocity.lengthSq() === 0 && this._flyKeyVelocity.lengthSq() < 1e-4) {
                this._flyKeyVelocity.set(0, 0, 0);
            }
            keyMove.copy(this._flyKeyVelocity);
        }
        else {
            this._flyKeyVelocity.set(0, 0, 0);
        }
        v.add(tmpV2.copy(keyMove).mulScalar((isFirstPerson ? 1 : 0) * dt));
        if (isWalk) {
            // Pass jump signal as raw Y; WalkController uses move[1] > 0 as
            // a boolean trigger.
            v.y = this._jump > 0 ? 1 : 0;
        }
        screenToWorld(cameraComponent, mouse[0], mouse[1], distance, panMove);
        v.add(panMove.mulScalar(pan));
        wheelMove.set(0, 0, -wheel[0]);
        v.add(wheelMove.mulScalar(this.wheelSpeed * DISPLACEMENT_SCALE));
        deltas.move.append([v.x, v.y, flipZForOrbit(mode, v.z)]);
        // rotate (mouse-drag, masked when in pan mode)
        v.set(0, 0, 0);
        mouseRotate.set(mouse[0], mouse[1], 0);
        v.add(mouseRotate.mulScalar((1 - pan) * this.orbitSpeed * orbitFactor * this.mouseRotateSensitivity * DISPLACEMENT_SCALE));
        deltas.rotate.append([v.x, v.y, v.z]);
    }
}

const tmpV$2 = new Vec3();
const orbitMove = new Vec3();
const flyMoveTmp = new Vec3();
const pinchMoveTmp = new Vec3();
const orbitRotate = new Vec3();
const flyRotate = new Vec3();
class TouchDevice {
    orbitSpeed = 18;
    moveSpeed = 4;
    pinchSpeed = 0.4;
    touchRotateSensitivity = 1.5;
    _source = new MultiTouchSource();
    _global = null;
    /** Touches currently active (running count from .read() deltas). */
    _touchCount = 0;
    /** UI joystick value [x, y], -1..1. */
    _joystick = [0, 0];
    /** Tap-detection state — touch count, max touches, and accumulated movement. */
    _tapTouches = 0;
    _tapMaxTouches = 0;
    _tapDelta = 0;
    /** True for one frame after a tap is detected during gaming controls. */
    _tapJump = false;
    _onJoystickInput = (value) => {
        this._joystick[0] = value.x;
        this._joystick[1] = value.y;
    };
    get touchCount() {
        return this._touchCount;
    }
    attach(canvas, global) {
        this._global = global;
        this._source.attach(canvas);
        global.events.on('joystickInput', this._onJoystickInput);
    }
    detach() {
        // MultiTouchSource doesn't expose a detach.
        if (this._global) {
            this._global.events.off('joystickInput', this._onJoystickInput);
            this._global = null;
        }
    }
    update(ctx, frame) {
        const { touch, pinch, count } = this._source.read();
        const { isFly, isWalk, isFirstPerson, isOrbit, gamingControls, dt, distance, cameraComponent } = ctx;
        // running touch count
        this._touchCount += count[0];
        if (isFly && gamingControls && (this._joystick[0] !== 0 || this._joystick[1] !== 0)) {
            this._global.events.fire('navigateCancel');
        }
        // tap detection for click/tap target and focus modes
        if (isWalk || isFly || isOrbit) {
            const prevTaps = this._tapTouches;
            this._tapTouches = Math.max(0, this._tapTouches + count[0]);
            if (prevTaps === 0 && this._tapTouches > 0) {
                this._tapDelta = 0;
            }
            if (this._tapTouches > 0) {
                this._tapMaxTouches = Math.max(this._tapMaxTouches, this._tapTouches);
            }
            if (this._tapTouches > 0) {
                const prevDelta = this._tapDelta;
                this._tapDelta += Math.abs(touch[0]) + Math.abs(touch[1]) + Math.abs(pinch[0]);
                if (prevDelta < TAP_EPSILON && this._tapDelta >= TAP_EPSILON) {
                    if ((isWalk && !gamingControls) || isFly) {
                        this._global.events.fire('navigateCancel');
                    }
                }
            }
            if (prevTaps > 0 && this._tapTouches === 0) {
                if (this._tapDelta < TAP_EPSILON && this._tapMaxTouches === 1) {
                    if (isWalk && !gamingControls) {
                        // Walk-interaction listens for this and fires navigateTo
                        // after picking.
                        this._global.events.fire('mobileTap');
                    }
                    else if (isWalk) {
                        this._tapJump = true;
                    }
                    else if (isFly && !gamingControls) {
                        // Walk-interaction listens for this and fires navigateTo
                        // after picking.
                        this._global.events.fire('mobileTap');
                    }
                    else if (isOrbit) {
                        // Walk-interaction listens for this and sets orbit focus
                        // after picking.
                        this._global.events.fire('mobileTap');
                    }
                }
                this._tapMaxTouches = 0;
            }
        }
        else {
            this._tapTouches = 0;
            this._tapMaxTouches = 0;
        }
        const orbit = isOrbit ? 1 : 0;
        const fly = isFirstPerson ? 1 : 0;
        const double = this._touchCount > 1 ? 1 : 0;
        const orbitFactor = isFirstPerson ? cameraComponent.fov / 120 : 1;
        const dragInvert = (isFirstPerson && !gamingControls) ? -1 : 1;
        // First-person modes (fly and walk) opt into the direct two-finger
        // model only outside gaming controls (gaming uses the joystick).
        const directFirstPerson = fly * (gamingControls ? 0 : 1);
        const { deltas } = frame;
        // move
        const v = tmpV$2.set(0, 0, 0);
        // Two-finger pan: orbit pans the target; fly strafes/rises in the
        // camera basis; walk strafes along the ground plane. Identical 1:1
        // screen-space mapping in every mode so dragging feels the same —
        // what your fingers move, the camera moves. Walk zeros y because
        // WalkController treats any nonzero move[1] as a jump trigger.
        screenToWorld(cameraComponent, touch[0], touch[1], distance, orbitMove);
        if (isWalk) {
            orbitMove.y = 0;
        }
        v.add(orbitMove.mulScalar((orbit + directFirstPerson) * double));
        if (gamingControls) {
            // joystick UI drives strafe + forward/back in fly/walk
            flyMoveTmp.set(this._joystick[0], 0, -this._joystick[1]);
            v.add(flyMoveTmp.mulScalar(fly * this.moveSpeed * dt));
        }
        // Two-finger pinch z: orbit interprets +z as "farther from target"
        // (close-pinch = +pinch[0] = zoom out). First-person modes interpret
        // +z as "forward", so spreading (pinch[0] < 0) should move forward —
        // flip the sign there.
        pinchMoveTmp.set(0, 0, (orbit - directFirstPerson) * pinch[0]);
        v.add(pinchMoveTmp.mulScalar(double * this.pinchSpeed * DISPLACEMENT_SCALE));
        // tap-to-jump in walk + gaming controls
        if (isWalk && this._tapJump) {
            v.y = 1;
            this._tapJump = false;
        }
        deltas.move.append([v.x, v.y, v.z]);
        // rotate
        v.set(0, 0, 0);
        // single-touch orbit rotate (masked when there are 2+ touches)
        orbitRotate.set(touch[0], touch[1], 0);
        v.add(orbitRotate.mulScalar(orbit * (1 - double) * this.orbitSpeed * this.touchRotateSensitivity * DISPLACEMENT_SCALE));
        // single-touch fly look (inverted in non-gaming first-person)
        flyRotate.set(touch[0] * dragInvert, touch[1] * dragInvert, 0);
        v.add(flyRotate.mulScalar(fly * (1 - double) * this.orbitSpeed * orbitFactor * this.touchRotateSensitivity * DISPLACEMENT_SCALE));
        deltas.rotate.append([v.x, v.y, v.z]);
    }
}

const tmpV$1 = new Vec3();
class TrackpadDevice {
    orbitSpeed = 18;
    wheelSpeed = 0.06;
    trackpadOrbitSensitivity = 0.75;
    trackpadPanSensitivity = 1.0;
    trackpadZoomSensitivity = 2.0;
    _global = null;
    _orbit = [0, 0];
    _pan = [0, 0];
    _zoom = 0;
    // Tracks physical Ctrl key state so we can distinguish macOS-synthesized
    // pinch events (wheel + ctrlKey, no physical Ctrl) from a user holding
    // Ctrl while spinning a mouse wheel. The synthetic-Ctrl signal is the
    // one reliable trackpad indicator the platform gives us — every other
    // per-event heuristic has been tried (wheelDelta % 120, deltaMode,
    // fractional/diagonal deltas) and misfires on hi-res mice or in
    // momentum tails. Modifier-key state we can trust 100%.
    _ctrlDown = false;
    _onKeyDown = (event) => {
        if (event.key === 'Control') {
            this._ctrlDown = true;
        }
    };
    _onKeyUp = (event) => {
        if (event.key === 'Control') {
            this._ctrlDown = false;
        }
    };
    // Window blur (alt-tab, focus another app) drops keyup events, so
    // clear Ctrl state defensively to avoid getting stuck.
    _onBlur = () => {
        this._ctrlDown = false;
    };
    _onWheel = (event) => {
        const mode = this._global.state.cameraMode;
        // Synthetic Ctrl (macOS pinch-to-zoom, Magic Mouse pinch): ctrlKey
        // is true on the event but the user isn't physically holding Ctrl.
        // Routes to trackpad-tuned zoom.
        const isPinch = event.ctrlKey && !this._ctrlDown;
        // Physical Ctrl + wheel/swipe: rotate. In orbit mode rotates around
        // the target; in fly/walk mode looks around. Applies to both mouse
        // wheel and trackpad swipe — we can't distinguish them, and the
        // modifier signals intent either way.
        // Corner case: user physically holds Ctrl AND pinches at the same
        // time — both flags are true, the gesture lands here as rotate
        // rather than pinch. Intentional: physical Ctrl is the explicit
        // signal, so it wins over the synthetic-Ctrl pinch heuristic.
        const isCtrlRotate = event.ctrlKey && this._ctrlDown;
        // Shift + wheel/swipe: pan (= strafe + vertical) in all modes. The
        // downstream camera controllers translate the screen-space pan
        // vector appropriately (orbit pans around the target plane; fly
        // strafes sideways and translates vertically; walk strafes).
        const isShiftPan = event.shiftKey;
        if (!isPinch && !isCtrlRotate && !isShiftPan) {
            // Bare wheel (mouse or trackpad swipe), unmodified fly/walk
            // wheels — all fall through to KeyboardMouseDevice for
            // standard forward/back motion (which dollys toward the orbit
            // target in orbit mode via flipZForOrbit, giving the universal
            // bare-scroll-zooms behavior).
            return;
        }
        event.preventDefault();
        // stopImmediatePropagation() blocks KeyboardMouseSource's wheel
        // handler (also attached to this canvas) so the wheel delta
        // doesn't double-up on the existing forward/back path. It also
        // blocks the canvas-level interrupt listener registered elsewhere,
        // so fire interrupt explicitly to keep parity with mouse-wheel.
        event.stopImmediatePropagation();
        this._global.events.fire('inputEvent', 'interrupt', event);
        if (mode === 'fly') {
            this._global.events.fire('navigateCancel');
        }
        const { deltaX, deltaY } = event;
        if (isPinch) {
            this._zoom += deltaY;
        }
        else if (isCtrlRotate) {
            this._orbit[0] += deltaX;
            this._orbit[1] += deltaY;
        }
        else {
            this._pan[0] += deltaX;
            this._pan[1] += deltaY;
        }
    };
    _canvas = null;
    /**
     * Trackpad must attach BEFORE KeyboardMouseSource so its
     * `stopImmediatePropagation()` blocks the mouse-source wheel handler
     * for trackpad bursts. The coordinator enforces this by attaching
     * trackpad before keyboard-mouse.
     *
     * Keyboard listeners attach on `window` (not the canvas) so we still
     * see Ctrl keydown/keyup when focus is on a UI overlay.
     *
     * @param canvas - The canvas element to listen to.
     * @param global - The global app context (state, events, etc.).
     */
    attach(canvas, global) {
        this._canvas = canvas;
        this._global = global;
        canvas.addEventListener('wheel', this._onWheel, { passive: false });
        window.addEventListener('keydown', this._onKeyDown);
        window.addEventListener('keyup', this._onKeyUp);
        window.addEventListener('blur', this._onBlur);
    }
    detach() {
        if (this._canvas) {
            this._canvas.removeEventListener('wheel', this._onWheel);
            this._canvas = null;
        }
        window.removeEventListener('keydown', this._onKeyDown);
        window.removeEventListener('keyup', this._onKeyUp);
        window.removeEventListener('blur', this._onBlur);
        this._global = null;
        this._ctrlDown = false;
        this._orbit[0] = this._orbit[1] = 0;
        this._pan[0] = this._pan[1] = 0;
        this._zoom = 0;
    }
    update(ctx, frame) {
        const { isOrbit, isFirstPerson, distance, cameraComponent } = ctx;
        const orbitFactor = isFirstPerson ? cameraComponent.fov / 120 : 1;
        const { deltas } = frame;
        if (isOrbit) {
            // Ctrl + scroll → orbit rotate
            const v = tmpV$1.set(this._orbit[0], this._orbit[1], 0);
            v.mulScalar(this.orbitSpeed * this.trackpadOrbitSensitivity * DISPLACEMENT_SCALE);
            deltas.rotate.append([v.x, v.y, 0]);
            // shift + scroll → pan in world space (matches desktop pan path); reuse tmpV after rotate append
            screenToWorld(cameraComponent, this._pan[0], this._pan[1], distance, tmpV$1);
            tmpV$1.mulScalar(this.trackpadPanSensitivity);
            deltas.move.append([tmpV$1.x, tmpV$1.y, 0]);
            // synthetic-Ctrl pinch → zoom along z; positive deltaY (scroll-down / pinch-in) → zoom out → +z for orbit
            const zoomZ = this._zoom * this.wheelSpeed * this.trackpadZoomSensitivity * DISPLACEMENT_SCALE;
            deltas.move.append([0, 0, zoomZ]);
        }
        else if (isFirstPerson) {
            // Ctrl + scroll → look around in fly/walk
            const v = tmpV$1.set(this._orbit[0], this._orbit[1], 0);
            v.mulScalar(this.orbitSpeed * orbitFactor * this.trackpadOrbitSensitivity * DISPLACEMENT_SCALE);
            deltas.rotate.append([v.x, v.y, 0]);
            // shift + scroll → strafe (X) + vertical (Y) via the same
            // screen-space pan pipeline as orbit mode; the fly/walk
            // controllers translate this into sideways/vertical motion
            screenToWorld(cameraComponent, this._pan[0], this._pan[1], distance, tmpV$1);
            tmpV$1.mulScalar(this.trackpadPanSensitivity);
            deltas.move.append([tmpV$1.x, tmpV$1.y, 0]);
            // synthetic-Ctrl pinch → forward/back along z (same sign as the
            // bare-wheel path in KeyboardMouseDevice, so pinch and scroll
            // produce identical motion in fly/walk modes)
            const moveZ = -this._zoom * this.wheelSpeed * this.trackpadZoomSensitivity * DISPLACEMENT_SCALE;
            deltas.move.append([0, 0, moveZ]);
        }
        this._orbit[0] = this._orbit[1] = 0;
        this._pan[0] = this._pan[1] = 0;
        this._zoom = 0;
    }
}

/**
 * Coordinator that wires together input devices (keyboard-mouse, touch,
 * trackpad, gamepad) and app-level UX helpers (mode shortcuts, nav
 * interaction, pointer lock, input-mode tracker), and exposes the
 * resulting per-frame `InputFrame` for the camera manager to consume.
 */
class InputController {
    frame = new InputFrame({
        move: [0, 0, 0],
        rotate: [0, 0, 0]
    });
    _global;
    _trackpad = new TrackpadDevice();
    _keyboardMouse = new KeyboardMouseDevice();
    _touch = new TouchDevice();
    _gamepad = new GamepadDevice();
    _navInteraction;
    _pointerLock = new PointerLockManager();
    _modeShortcuts = new ModeShortcuts();
    _inputModeTracker = new InputModeTracker();
    set collision(value) {
        this._navInteraction.collision = value;
    }
    get collision() {
        return this._navInteraction.collision;
    }
    /** ★ 2026-09-01：外部设置 WASD 移动速度（编辑器 walkSpeed 消息；非法值忽略） */
    setMoveSpeed(value) {
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            this._keyboardMouse.moveSpeed = value;
        }
    }
    constructor(global, picker) {
        this._global = global;
        this._navInteraction = new NavInteraction(picker);
        const { app, events } = global;
        const canvas = app.graphicsDevice.canvas;
        // Trackpad MUST attach before KeyboardMouseDevice so its wheel
        // handler runs first; otherwise stopImmediatePropagation can't
        // block KeyboardMouseSource from also accumulating the wheel delta.
        this._trackpad.attach(canvas, global);
        this._keyboardMouse.attach(canvas, global);
        this._touch.attach(canvas, global);
        this._gamepad.attach(canvas, global);
        this._navInteraction.attach(canvas, global);
        this._pointerLock.attach(canvas, global, this._keyboardMouse);
        this._modeShortcuts.attach(global, this._pointerLock);
        this._inputModeTracker.attach(global);
        // canvas-level signals: anything that interrupts an animation /
        // closes the settings panel / dismisses the walk hint
        ['wheel', 'pointerdown', 'contextmenu', 'keydown'].forEach((eventName) => {
            canvas.addEventListener(eventName, (event) => {
                events.fire('inputEvent', 'interrupt', event);
            });
        });
        canvas.addEventListener('pointermove', (event) => {
            events.fire('inputEvent', 'interact', event);
        });
    }
    update(dt, distance) {
        const { state } = this._global;
        const cameraComponent = this._global.camera.camera;
        const isOrbit = state.cameraMode === 'orbit';
        const isFly = state.cameraMode === 'fly';
        const isWalk = state.cameraMode === 'walk';
        const isFirstPerson = isFly || isWalk;
        const ctx = {
            dt,
            distance,
            cameraComponent,
            mode: state.cameraMode,
            isOrbit,
            isFly,
            isWalk,
            isFirstPerson,
            gamingControls: state.gamingControls,
            // Touch must update first so the count is current; the running
            // count is also used by the keyboard-mouse pan flag.
            touchCount: this._touch.touchCount
        };
        // order: touch first (so touchCount in ctx reflects this frame's
        // count delta), then everyone else.
        this._touch.update(ctx, this.frame);
        ctx.touchCount = this._touch.touchCount;
        this._keyboardMouse.update(ctx, this.frame);
        this._trackpad.update(ctx, this.frame);
        this._gamepad.update(ctx, this.frame);
    }
}

// Single-layer overlay rendered after the gaussians, three passes on a fresh
// depth buffer:
//
//   1. Surface depth pre-pass: color writes masked off, depth test/write on.
//      Stamps the front-most surface depth into the depth buffer.
//   2. Surface color pass: depthFunc EQUAL, depth write off, vertex-color
//      tinted via StandardMaterial. Only the front-most fragment from pass 1
//      survives so a single layer of semi-transparent surface color blends
//      onto the camera target.
//   3. Wireframe pass: opaque-looking black lines (RENDERSTYLE_WIREFRAME),
//      depth-tested against the surface depth so back-facing edges are
//      hidden.
//
// All three passes use BLEND_NORMAL so they share the layer's *transparent*
// render action. PlayCanvas creates separate opaque and transparent render
// actions per layer and `clearDepthBuffer` clears the depth buffer for each
// of them — if the depth pre-pass were opaque, the transparent action would
// wipe the depth before pass 2 and FUNC_EQUAL would always fail.
// Linear gray levels picked by dominant face axis, plus the surface alpha.
// These values are what we want the framebuffer to actually contain — pre-
// encoding below makes that true regardless of the gamma path taken.
