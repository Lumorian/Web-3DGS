/* ===== M01 输入源与基础控制器 =====
 * 物理拆分模块 (M01)
 * 原始范围: index.js 第 78331~78915 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
class InputFrame {
	deltas = {};
	constructor(data) {
		for (const name in data) {
			this.deltas[name] = new InputDelta(data[name]);
		}
	}
	read() {
		const frame = {};
		for (const name in this.deltas) {
			frame[name] = this.deltas[name].read();
		}
		return frame;
	}
}
class InputSource extends InputFrame {
	_element = null;
	_events = new EventHandler();
	on(event, callback) {
		this._events.on(event, callback);
	}
	off(event, callback) {
		this._events.off(event, callback);
	}
	fire(event, ...args) {
		this._events.fire(event, ...args);
	}
	attach(element) {
		if (this._element) {
			this.detach();
		}
		this._element = element;
	}
	detach() {
		if (!this._element) {
			return;
		}
		this._element = null;
		this.read();
	}
	destroy() {
		this.detach();
		this._events.off();
	}
}
class InputConsumer {
	update(frame, dt) {
		frame.read();
	}
}
let InputController$1 = class InputController extends InputConsumer {
	_pose = new Pose();
	attach(pose, smooth = true) {
	}
	detach() {
	}
	update(frame, dt) {
		super.update(frame, dt);
		return this._pose;
	}
	destroy() {
		this.detach();
	}
};

const movementState = () => {
	const state = /* @__PURE__ */ new Map();
	return {
		down: (event) => {
			state.set(event.pointerId, [event.screenX, event.screenY]);
		},
		move: (event) => {
			if (!state.has(event.pointerId)) {
				return [0, 0];
			}
			const prev = state.get(event.pointerId);
			const mvX = event.screenX - prev[0];
			const mvY = event.screenY - prev[1];
			prev[0] = event.screenX;
			prev[1] = event.screenY;
			return [mvX, mvY];
		},
		up: (event) => {
			state.delete(event.pointerId);
		}
	};
};

const tmpVa = new Vec2();
class MultiTouchSource extends InputSource {
	_movementState = movementState();
	_pointerEvents = /* @__PURE__ */ new Map();
	_pointerPos = new Vec2();
	_pinchDist = -1;
	constructor() {
		super({
			touch: [0, 0],
			count: [0],
			pinch: [0]
		});
		this._onPointerDown = this._onPointerDown.bind(this);
		this._onPointerMove = this._onPointerMove.bind(this);
		this._onPointerUp = this._onPointerUp.bind(this);
		this._onContextMenu = this._onContextMenu.bind(this);
	}
	_onPointerDown(event) {
		const { pointerId, pointerType } = event;
		this._movementState.down(event);
		if (pointerType !== "touch") {
			return;
		}
		this._element?.setPointerCapture(pointerId);
		this._pointerEvents.set(pointerId, event);
		this.deltas.count.append([1]);
		if (this._pointerEvents.size > 1) {
			this._getMidPoint(this._pointerPos);
			this._pinchDist = this._getPinchDist();
		}
	}
	_onPointerMove(event) {
		const { pointerType, target, pointerId } = event;
		const [movementX, movementY] = this._movementState.move(event);
		if (pointerType !== "touch") {
			return;
		}
		if (target !== this._element) {
			return;
		}
		if (this._pointerEvents.size === 0) {
			return;
		}
		this._pointerEvents.set(pointerId, event);
		if (this._pointerEvents.size > 1) {
			const mid = this._getMidPoint(tmpVa);
			this.deltas.touch.append([mid.x - this._pointerPos.x, mid.y - this._pointerPos.y]);
			this._pointerPos.copy(mid);
			const pinchDist = this._getPinchDist();
			if (this._pinchDist > 0) {
				this.deltas.pinch.append([this._pinchDist - pinchDist]);
			}
			this._pinchDist = pinchDist;
		} else {
			this.deltas.touch.append([movementX, movementY]);
		}
	}
	_onPointerUp(event) {
		const { pointerType, pointerId } = event;
		this._movementState.up(event);
		if (pointerType !== "touch") {
			return;
		}
		this._element?.releasePointerCapture(pointerId);
		this._pointerEvents.delete(pointerId);
		this.deltas.count.append([-1]);
		if (this._pointerEvents.size < 2) {
			this._pinchDist = -1;
		}
		this._pointerPos.set(0, 0);
	}
	_onContextMenu(event) {
		event.preventDefault();
	}
	_getMidPoint(out) {
		if (this._pointerEvents.size < 2) {
			return out.set(0, 0);
		}
		const [a, b] = this._pointerEvents.values();
		const dx = a.clientX - b.clientX;
		const dy = a.clientY - b.clientY;
		return out.set(b.clientX + dx * 0.5, b.clientY + dy * 0.5);
	}
	_getPinchDist() {
		if (this._pointerEvents.size < 2) {
			return 0;
		}
		const [a, b] = this._pointerEvents.values();
		const dx = a.clientX - b.clientX;
		const dy = a.clientY - b.clientY;
		return Math.sqrt(dx * dx + dy * dy);
	}
	attach(element) {
		super.attach(element);
		this._element = element;
		this._element.addEventListener("pointerdown", this._onPointerDown);
		this._element.addEventListener("pointermove", this._onPointerMove);
		this._element.addEventListener("pointerup", this._onPointerUp);
		this._element.addEventListener("pointercancel", this._onPointerUp);
		this._element.addEventListener("contextmenu", this._onContextMenu);
	}
	detach() {
		if (!this._element) {
			return;
		}
		this._element.removeEventListener("pointerdown", this._onPointerDown);
		this._element.removeEventListener("pointermove", this._onPointerMove);
		this._element.removeEventListener("pointerup", this._onPointerUp);
		this._element.removeEventListener("pointercancel", this._onPointerUp);
		this._element.removeEventListener("contextmenu", this._onContextMenu);
		this._pointerEvents.clear();
		super.detach();
	}
}

const PASSIVE = { passive: false };
const KEY_CODES = {
	A: 0,
	B: 1,
	C: 2,
	D: 3,
	E: 4,
	F: 5,
	G: 6,
	H: 7,
	I: 8,
	J: 9,
	K: 10,
	L: 11,
	M: 12,
	N: 13,
	O: 14,
	P: 15,
	Q: 16,
	R: 17,
	S: 18,
	T: 19,
	U: 20,
	V: 21,
	W: 22,
	X: 23,
	Y: 24,
	Z: 25,
	"0": 26,
	"1": 27,
	"2": 28,
	"3": 29,
	"4": 30,
	"5": 31,
	"6": 32,
	"7": 33,
	"8": 34,
	"9": 35,
	UP: 36,
	DOWN: 37,
	LEFT: 38,
	RIGHT: 39,
	SPACE: 40,
	SHIFT: 41,
	CTRL: 42
};
const KEY_COUNT = Object.keys(KEY_CODES).length;
const array = Array(KEY_COUNT).fill(0);
class KeyboardMouseSource extends InputSource {
	_movementState = movementState();
	static keyCode = KEY_CODES;
	_pointerId = -1;
	_pointerLock;
	_keyMap = /* @__PURE__ */ new Map();
	_keyPrev = Array(KEY_COUNT).fill(0);
	_keyNow = Array(KEY_COUNT).fill(0);
	_button = Array(3).fill(0);
	constructor({ pointerLock = false } = {}) {
		super({
			key: Array(KEY_COUNT).fill(0),
			button: [0, 0, 0],
			mouse: [0, 0],
			wheel: [0]
		});
		this._pointerLock = pointerLock ?? false;
		const { keyCode } = KeyboardMouseSource;
		for (let i = 0; i < 26; i++) {
			const code = `Key${String.fromCharCode("A".charCodeAt(0) + i)}`;
			this._keyMap.set(code, keyCode.A + i);
		}
		for (let i = 0; i < 10; i++) {
			const code = `Digit${i}`;
			this._keyMap.set(code, keyCode["0"] + i);
		}
		this._keyMap.set("ArrowUp", keyCode.UP);
		this._keyMap.set("ArrowDown", keyCode.DOWN);
		this._keyMap.set("ArrowLeft", keyCode.LEFT);
		this._keyMap.set("ArrowRight", keyCode.RIGHT);
		this._keyMap.set("Space", keyCode.SPACE);
		this._keyMap.set("ShiftLeft", keyCode.SHIFT);
		this._keyMap.set("ShiftRight", keyCode.SHIFT);
		this._keyMap.set("ControlLeft", keyCode.CTRL);
		this._keyMap.set("ControlRight", keyCode.CTRL);
		this._onWheel = this._onWheel.bind(this);
		this._onPointerDown = this._onPointerDown.bind(this);
		this._onPointerMove = this._onPointerMove.bind(this);
		this._onPointerUp = this._onPointerUp.bind(this);
		this._onContextMenu = this._onContextMenu.bind(this);
		this._onKeyDown = this._onKeyDown.bind(this);
		this._onKeyUp = this._onKeyUp.bind(this);
	}
	_onWheel(event) {
		event.preventDefault();
		this.deltas.wheel.append([event.deltaY]);
	}
	_onPointerDown(event) {
		this._movementState.down(event);
		if (event.pointerType !== "mouse") {
			return;
		}
		if (this._pointerLock) {
			if (document.pointerLockElement !== this._element) {
				this._element?.requestPointerLock();
			}
		} else {
			this._element?.setPointerCapture(event.pointerId);
		}
		this._clearButtons();
		this._button[event.button] = 1;
		this.deltas.button.append(this._button);
		if (this._pointerId !== -1) {
			return;
		}
		this._pointerId = event.pointerId;
	}
	_onPointerMove(event) {
		const [movementX, movementY] = this._pointerLock && document.pointerLockElement === this._element ? [event.movementX, event.movementY] : this._movementState.move(event);
		if (event.pointerType !== "mouse") {
			return;
		}
		if (event.target !== this._element) {
			return;
		}
		if (this._pointerLock) {
			if (document.pointerLockElement !== this._element) {
				return;
			}
		} else {
			if (this._pointerId !== event.pointerId) {
				return;
			}
		}
		this.deltas.mouse.append([movementX, movementY]);
	}
	_onPointerUp(event) {
		this._movementState.up(event);
		if (event.pointerType !== "mouse") {
			return;
		}
		if (!this._pointerLock) {
			this._element?.releasePointerCapture(event.pointerId);
		}
		this._clearButtons();
		this.deltas.button.append(this._button);
		if (this._pointerId !== event.pointerId) {
			return;
		}
		this._pointerId = -1;
	}
	_onContextMenu(event) {
		event.preventDefault();
	}
	_onKeyDown(event) {
		if (this._pointerLock && document.pointerLockElement !== this._element) {
			return;
		}
		event.stopPropagation();
		this._setKey(event.code, 1);
	}
	_onKeyUp(event) {
		event.stopPropagation();
		this._setKey(event.code, 0);
	}
	_clearButtons() {
		for (let i = 0; i < this._button.length; i++) {
			if (this._button[i] === 1) {
				this._button[i] = -1;
				continue;
			}
			this._button[i] = 0;
		}
	}
	_setKey(code, value) {
		if (!this._keyMap.has(code)) {
			return;
		}
		this._keyNow[this._keyMap.get(code) ?? 0] = value;
	}
	attach(element) {
		super.attach(element);
		this._element = element;
		this._element.addEventListener("wheel", this._onWheel, PASSIVE);
		this._element.addEventListener("pointerdown", this._onPointerDown);
		this._element.addEventListener("pointermove", this._onPointerMove);
		this._element.addEventListener("pointerup", this._onPointerUp);
		this._element.addEventListener("pointercancel", this._onPointerUp);
		this._element.addEventListener("pointerleave", this._onPointerUp);
		this._element.addEventListener("lostpointercapture", this._onPointerUp);
		this._element.addEventListener("contextmenu", this._onContextMenu);
		window.addEventListener("keydown", this._onKeyDown, false);
		window.addEventListener("keyup", this._onKeyUp, false);
	}
	detach() {
		if (!this._element) {
			return;
		}
		this._element.removeEventListener("wheel", this._onWheel, PASSIVE);
		this._element.removeEventListener("pointerdown", this._onPointerDown);
		this._element.removeEventListener("pointermove", this._onPointerMove);
		this._element.removeEventListener("pointerup", this._onPointerUp);
		this._element.removeEventListener("pointercancel", this._onPointerUp);
		this._element.removeEventListener("pointerleave", this._onPointerUp);
		this._element.removeEventListener("lostpointercapture", this._onPointerUp);
		this._element.removeEventListener("contextmenu", this._onContextMenu);
		window.removeEventListener("keydown", this._onKeyDown, false);
		window.removeEventListener("keyup", this._onKeyUp, false);
		this._keyNow.fill(0);
		this._keyPrev.fill(0);
		super.detach();
	}
	read() {
		for (let i = 0; i < array.length; i++) {
			array[i] = this._keyNow[i] - this._keyPrev[i];
			this._keyPrev[i] = this._keyNow[i];
		}
		this.deltas.key.append(array);
		return super.read();
	}
}

const BUTTON_CODES = {
	A: 0,
	B: 1,
	X: 2,
	Y: 3,
	LB: 4,
	RB: 5,
	LT: 6,
	RT: 7,
	SELECT: 8,
	START: 9,
	LEFT_STICK: 10,
	RIGHT_STICK: 11
};
const BUTTON_COUNT = Object.keys(BUTTON_CODES).length;
class GamepadSource extends InputSource {
	static buttonCode = BUTTON_CODES;
	_buttonPrev = Array(BUTTON_COUNT).fill(0);
	constructor() {
		super({
			buttons: Array(BUTTON_COUNT).fill(0),
			leftStick: [0, 0],
			rightStick: [0, 0]
		});
	}
	read() {
		const gamepads = navigator.getGamepads();
		for (let i = 0; i < gamepads.length; i++) {
			const gp = gamepads[i];
			if (!gp) {
				continue;
			}
			if (gp.mapping !== "standard") {
				continue;
			}
			if (gp.axes.length < 4) {
				continue;
			}
			if (gp.buttons.length < BUTTON_COUNT) {
				continue;
			}
			const { buttons, axes } = gp;
			for (let j = 0; j < this._buttonPrev.length; j++) {
				const state = +buttons[j].pressed;
				this.deltas.buttons[j] = state - this._buttonPrev[j];
				this._buttonPrev[j] = state;
			}
			this.deltas.leftStick.append([axes[0], axes[1]]);
			this.deltas.rightStick.append([axes[2], axes[3]]);
		}
		return super.read();
	}
}

const damp$1 = (damping, dt) => 1 - Math.pow(damping, dt * 1e3);

const dir = new Vec3();
const offset$2 = new Vec3();
const angles = new Vec3();
const rotation$2 = new Quat();
let OrbitController$1 = class OrbitController extends InputController$1 {
	_targetRootPose = new Pose();
	_rootPose = new Pose();
	_targetChildPose = new Pose();
	_childPose = new Pose();
	rotateDamping = 0.98;
	moveDamping = 0.98;
	zoomDamping = 0.98;
	set pitchRange(range) {
		this._targetRootPose.pitchRange.copy(range);
		this._rootPose.copy(this._targetRootPose.rotate(Vec3.ZERO));
	}
	get pitchRange() {
		return this._targetRootPose.pitchRange;
	}
	set yawRange(range) {
		this._targetRootPose.yawRange.copy(range);
		this._rootPose.copy(this._targetRootPose.rotate(Vec3.ZERO));
	}
	get yawRange() {
		return this._targetRootPose.yawRange;
	}
	set zoomRange(range) {
		this._targetChildPose.zRange.copy(range);
		this._childPose.copy(this._targetChildPose.move(Vec3.ZERO));
	}
	get zoomRange() {
		return this._targetRootPose.zRange;
	}
	attach(pose, smooth = true) {
		this._targetRootPose.set(pose.getFocus(dir), pose.angles, 0);
		this._targetChildPose.position.set(0, 0, pose.distance);
		if (!smooth) {
			this._rootPose.copy(this._targetRootPose);
			this._childPose.copy(this._targetChildPose);
		}
	}
	detach() {
		this._targetRootPose.copy(this._rootPose);
		this._targetChildPose.copy(this._childPose);
	}
	update(frame, dt) {
		const { move, rotate } = frame.read();
		offset$2.set(move[0], move[1], 0);
		rotation$2.setFromEulerAngles(this._rootPose.angles).transformVector(offset$2, offset$2);
		this._targetRootPose.move(offset$2);
		const { z: dist } = this._targetChildPose.position;
		this._targetChildPose.move(offset$2.set(0, 0, dist * (1 + move[2]) - dist));
		this._targetRootPose.rotate(angles.set(-rotate[1], -rotate[0], 0));
		this._rootPose.lerp(
			this._rootPose,
			this._targetRootPose,
			damp$1(this.moveDamping, dt),
			damp$1(this.rotateDamping, dt),
			1
		);
		this._childPose.lerp(
			this._childPose,
			this._targetChildPose,
			damp$1(this.zoomDamping, dt),
			1,
			1
		);
		rotation$2.setFromEulerAngles(this._rootPose.angles).transformVector(this._childPose.position, offset$2).add(this._rootPose.position);
		return this._pose.set(offset$2, this._rootPose.angles, this._childPose.position.z);
	}
	destroy() {
		this.detach();
	}
};

class App extends AppBase {
    constructor(canvas, options) {
        super(canvas);
        const appOptions = new AppOptions();
        appOptions.graphicsDevice = options.graphicsDevice;
        appOptions.componentSystems = [
            CameraComponentSystem,
            LightComponentSystem,
            RenderComponentSystem,
            GSplatComponentSystem,
            ScriptComponentSystem
        ];
        appOptions.resourceHandlers = [
            ContainerHandler,
            TextureHandler,
            GSplatHandler,
            BinaryHandler
        ];
        appOptions.mouse = options.mouse;
        appOptions.touch = options.touch;
        appOptions.keyboard = options.keyboard;
        appOptions.xr = XrManager;
        this.init(appOptions);
    }
}

/**
 * Fallback voxel cell size for mesh collision, which doesn't carry the carve
 * metadata itself. Assumes the mesh was generated from a voxel grid at this
 * resolution (matches the default `splat-transform --voxel-carve` output).
 */
