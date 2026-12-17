/* ===== M05 相机控制器与动画 =====
 * 物理拆分模块 (M05)
 * 原始范围: index.js 第 82872~84480 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
const damp = (damping, dt) => 1 - Math.pow(damping, dt * 1000);
/**
 * Easing function for smooth transitions.
 *
 * @param x - Input value in the range [0, 1].
 * @returns - Output value in the range [0, 1].
 */
const easeOut = (x) => (1 - (2 ** (-10 * x))) / (1 - (2 ** -10));
/**
 * Modulus function that handles negative values correctly.
 *
 * @param n - The number to be modulated.
 * @param m - The modulus value.
 * @returns - The result of n mod m, adjusted to be non-negative.
 */
const mod = (n, m) => ((n % m) + m) % m;
const nearlyEquals = (a, b, epsilon = 1e-4) => {
    return !a.some((v, i) => Math.abs(v - b[i]) >= epsilon);
};
const vecToAngles = (result, vec) => {
    const radToDeg = 180 / Math.PI;
    const horizLenSq = vec.x * vec.x + vec.z * vec.z;
    result.x = Math.asin(Math.max(-1, Math.min(1, vec.y))) * radToDeg;
    result.y = horizLenSq > 1e-8 ? Math.atan2(-vec.x, -vec.z) * radToDeg : 0;
    result.z = 0;
    return result;
};

/**
 * Shared damping factor for controller smoothing (rotate / move / zoom) so
 * orbit, fly, and walk feel the same. Used as `damp(damping, dt)` →
 * `1 - damping^(dt*1000)`. Higher means smoother / more lag. Not used for
 * physics-style velocity decay (e.g. walk's grounded/air velocity damping),
 * which has different tuning needs.
 */
const DEFAULT_CONTROLLER_DAMPING = 0.95;
const rotation$1 = new Quat();
/**
 * Apply a CameraFrame rotate delta to camera Euler angles.
 *
 * CameraFrame rotate uses [yaw, pitch, roll]-style input deltas, while camera
 * angles are stored as [pitch, yaw, roll].
 *
 * @param angles - Camera Euler angles to mutate.
 * @param rotate - Frame rotate delta.
 * @param minPitch - Minimum pitch angle in degrees.
 * @param maxPitch - Maximum pitch angle in degrees.
 * @returns The mutated angles.
 */
const applyFrameRotation = (angles, rotate, minPitch = -90, maxPitch = 90) => {
    angles.x -= rotate[1];
    angles.y -= rotate[0];
    angles.z = 0;
    angles.x = math.clamp(angles.x, minPitch, maxPitch);
    return angles;
};
/**
 * Calculate camera-relative basis vectors from Euler angles.
 *
 * @param angles - Camera Euler angles in degrees.
 * @param forward - Receives the forward vector.
 * @param right - Receives the right vector.
 * @param up - Receives the up vector.
 */
const setCameraBasis = (angles, forward, right, up) => {
    rotation$1.setFromEulerAngles(angles);
    rotation$1.transformVector(Vec3.FORWARD, forward);
    rotation$1.transformVector(Vec3.RIGHT, right);
    rotation$1.transformVector(Vec3.UP, up);
};
/**
 * Calculate a camera forward vector from Euler angles.
 *
 * @param angles - Camera Euler angles in degrees.
 * @param forward - Receives the forward vector.
 */
const setCameraForward = (angles, forward) => {
    rotation$1.setFromEulerAngles(angles);
    rotation$1.transformVector(Vec3.FORWARD, forward);
};
/**
 * Calculate yaw-only movement basis vectors.
 *
 * @param yaw - Camera yaw angle in degrees.
 * @param forward - Receives the horizontal forward vector.
 * @param right - Receives the horizontal right vector.
 */
const setYawBasis = (yaw, forward, right) => {
    rotation$1.setFromEulerAngles(0, yaw, 0);
    rotation$1.transformVector(Vec3.FORWARD, forward);
    rotation$1.transformVector(Vec3.RIGHT, right);
};
/**
 * Build a world-space offset from local movement along camera basis vectors.
 *
 * @param out - Receives the world-space offset.
 * @param x - Local right movement.
 * @param y - Local up movement.
 * @param z - Local forward movement.
 * @param forward - Forward basis vector.
 * @param right - Right basis vector.
 * @param up - Up basis vector.
 * @returns The mutated output vector.
 */
const setBasisOffset = (out, x, y, z, forward, right, up) => {
    out.set(right.x * x + up.x * y + forward.x * z, right.y * x + up.y * y + forward.y * z, right.z * x + up.z * y + forward.z * z);
    return out;
};
/**
 * Lerp Euler angles toward a target using frame-rate-independent shortest-path
 * interpolation. Yaw/roll on both `angles` and `target` are wrapped into
 * `[0, 360)` so `lerpAngle`'s single-shift shortest-path stays valid after
 * many full rotations (otherwise the camera takes the long way around). Pitch
 * is left untouched since callers clamp it.
 *
 * @param angles - Current angles, mutated toward target.
 * @param target - Target angles. Yaw/roll are wrapped in place to keep
 * accumulated drift bounded across frames.
 * @param damping - Damping factor in [0, 1]. Higher = smoother (1 = never moves).
 * @param dt - Delta time in seconds.
 * @returns The mutated angles.
 */
const dampAngles = (angles, target, damping, dt) => {
    if (dt <= 0) {
        return angles;
    }
    const t = damp(damping, dt);
    angles.y = mod(angles.y, 360);
    angles.z = mod(angles.z, 360);
    target.y = mod(target.y, 360);
    target.z = mod(target.z, 360);
    angles.x = math.lerpAngle(angles.x, target.x, t);
    angles.y = math.lerpAngle(angles.y, target.y, t);
    angles.z = math.lerpAngle(angles.z, target.z, t);
    return angles;
};
/**
 * Discard any pending input deltas in the frame. `InputFrame.read()` zeros
 * deltas as a side-effect of reading, so calling this prevents accumulated
 * input from leaking into the next controller when a non-input-driven mode
 * (e.g. animation) is active.
 *
 * @param frame - The camera frame whose deltas should be drained.
 */
const drainInputFrame = (frame) => {
    frame.read();
};

class CubicSpline {
    // control times
    times;
    // control data: in-tangent, point, out-tangent
    knots;
    // dimension of the knot points
    dim;
    constructor(times, knots) {
        this.times = times;
        this.knots = knots;
        this.dim = knots.length / times.length / 3;
    }
    evaluate(time, result) {
        const { times } = this;
        const last = times.length - 1;
        if (time <= times[0]) {
            this.getKnot(0, result);
        }
        else if (time >= times[last]) {
            this.getKnot(last, result);
        }
        else {
            let seg = 0;
            while (time >= times[seg + 1]) {
                seg++;
            }
            this.evaluateSegment(seg, (time - times[seg]) / (times[seg + 1] - times[seg]), result);
        }
    }
    getKnot(index, result) {
        const { knots, dim } = this;
        const idx = index * 3 * dim;
        for (let i = 0; i < dim; ++i) {
            result[i] = knots[idx + i * 3 + 1];
        }
    }
    // evaluate the spline segment at the given normalized time t
    evaluateSegment(segment, t, result) {
        const { knots, dim } = this;
        const t2 = t * t;
        const twot = t + t;
        const omt = 1 - t;
        const omt2 = omt * omt;
        let idx = segment * dim * 3; // each knot has 3 values: tangent in, value, tangent out
        for (let i = 0; i < dim; ++i) {
            const p0 = knots[idx + 1]; // p0
            const m0 = knots[idx + 2]; // outgoing tangent
            const m1 = knots[idx + dim * 3]; // incoming tangent
            const p1 = knots[idx + dim * 3 + 1]; // p1
            idx += 3;
            result[i] =
                p0 * ((1 + twot) * omt2) +
                    m0 * (t * omt2) +
                    p1 * (t2 * (3 - twot)) +
                    m1 * (t2 * (t - 1));
        }
    }
    // calculate cubic spline knots from points
    // times: time values for each control point
    // points: control point values to be interpolated (n dimensional)
    // smoothness: 0 = linear, 1 = smooth
    static calcKnots(times, points, smoothness) {
        const n = times.length;
        const dim = points.length / n;
        const knots = new Array(n * dim * 3);
        for (let i = 0; i < n; i++) {
            const t = times[i];
            for (let j = 0; j < dim; j++) {
                const idx = i * dim + j;
                const p = points[idx];
                let tangent;
                if (i === 0) {
                    tangent = (points[idx + dim] - p) / (times[i + 1] - t);
                }
                else if (i === n - 1) {
                    tangent = (p - points[idx - dim]) / (t - times[i - 1]);
                }
                else {
                    tangent = (points[idx + dim] - points[idx - dim]) / (times[i + 1] - times[i - 1]);
                }
                // convert to derivatives w.r.t normalized segment parameter
                const inScale = i > 0 ? (times[i] - times[i - 1]) : (times[1] - times[0]);
                const outScale = i < n - 1 ? (times[i + 1] - times[i]) : (times[i] - times[i - 1]);
                knots[idx * 3] = tangent * inScale * smoothness;
                knots[idx * 3 + 1] = p;
                knots[idx * 3 + 2] = tangent * outScale * smoothness;
            }
        }
        return knots;
    }
    static fromPoints(times, points, smoothness = 1) {
        return new CubicSpline(times, CubicSpline.calcKnots(times, points, smoothness));
    }
    // create a looping spline by duplicating animation points at the end and beginning
    static fromPointsLooping(length, times, points, smoothness = 1) {
        if (times.length < 2) {
            return CubicSpline.fromPoints(times, points);
        }
        const dim = points.length / times.length;
        const newTimes = times.slice();
        const newPoints = points.slice();
        // append first two points
        newTimes.push(length + times[0], length + times[1]);
        newPoints.push(...points.slice(0, dim * 2));
        // prepend last two points
        newTimes.splice(0, 0, times[times.length - 2] - length, times[times.length - 1] - length);
        newPoints.splice(0, 0, ...points.slice(points.length - dim * 2));
        return CubicSpline.fromPoints(newTimes, newPoints, smoothness);
    }
}

// track an animation cursor with support for repeat and ping-pong loop modes
class AnimCursor {
    duration = 0;
    loopMode = 'none';
    timer = 0;
    cursor = 0;
    constructor(duration, loopMode) {
        this.reset(duration, loopMode);
    }
    update(deltaTime) {
        // update animation timer
        this.timer += deltaTime;
        // update the track cursor
        this.cursor += deltaTime;
        if (this.cursor >= this.duration) {
            switch (this.loopMode) {
                case 'none':
                    this.cursor = this.duration;
                    break;
                case 'repeat':
                    this.cursor %= this.duration;
                    break;
                case 'pingpong':
                    this.cursor %= (this.duration * 2);
                    break;
            }
        }
    }
    reset(duration, loopMode) {
        this.duration = duration;
        this.loopMode = loopMode;
        this.timer = 0;
        this.cursor = 0;
    }
    set value(value) {
        this.cursor = mod(value, this.duration);
    }
    get value() {
        return this.cursor > this.duration ? 2 * this.duration - this.cursor : this.cursor;
    }
}

// manage the state of a camera animation track
class AnimState {
    spline;
    cursor = new AnimCursor(0, 'none');
    frameRate;
    result = [];
    position = new Vec3();
    target = new Vec3();
    fov = 90;
    constructor(spline, duration, loopMode, frameRate) {
        this.spline = spline;
        this.cursor.reset(duration, loopMode);
        this.frameRate = frameRate;
    }
    // update given delta time
    update(dt) {
        const { cursor, result, spline, frameRate, position, target } = this;
        // update the animation cursor
        cursor.update(dt);
        // evaluate the spline
        spline.evaluate(cursor.value * frameRate, result);
        if (result.every(isFinite)) {
            position.set(result[0], result[1], result[2]);
            target.set(result[3], result[4], result[5]);
            this.fov = result[6];
        }
    }
    // construct an animation from a settings track
    static fromTrack(track) {
        const { keyframes, duration, frameRate, loopMode, smoothness } = track;
        const { times, values } = keyframes;
        const { position, target, fov } = values;
        // construct the points array containing position, target and fov
        const points = [];
        for (let i = 0; i < times.length; i++) {
            points.push(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
            points.push(target[i * 3], target[i * 3 + 1], target[i * 3 + 2]);
            points.push(fov[i]);
        }
        const extra = (duration === times[times.length - 1] / frameRate) ? 1 : 0;
        const spline = CubicSpline.fromPointsLooping((duration + extra) * frameRate, times, points, smoothness);
        return new AnimState(spline, duration, loopMode, frameRate);
    }
}

class AnimController {
    animState;
    constructor(animTrack) {
        this.animState = AnimState.fromTrack(animTrack);
        this.animState.update(0);
    }
    onEnter(camera) {
        camera.look(this.animState.position, this.animState.target);
        camera.fov = this.animState.fov;
    }
    update(deltaTime, inputFrame, camera) {
        this.animState.update(deltaTime);
        camera.look(this.animState.position, this.animState.target);
        camera.fov = this.animState.fov;
        drainInputFrame(inputFrame);
    }
    onExit(camera) {
    }
}

const rotation = new Quat();
const avec = new Vec3();
const bvec = new Vec3();
class Camera {
    position = new Vec3();
    angles = new Vec3();
    distance = 1;
    fov = 65;
    constructor(other) {
        if (other) {
            this.copy(other);
        }
    }
    copy(source) {
        this.position.copy(source.position);
        this.angles.copy(source.angles);
        this.distance = source.distance;
        this.fov = source.fov;
    }
    lerp(a, b, t) {
        a.calcFocusPoint(avec);
        b.calcFocusPoint(bvec);
        this.position.lerp(a.position, b.position, t);
        avec.lerp(avec, bvec, t).sub(this.position);
        this.distance = avec.length();
        vecToAngles(this.angles, avec.mulScalar(1.0 / this.distance));
        this.fov = math.lerp(a.fov, b.fov, t);
    }
    look(from, to) {
        this.position.copy(from);
        this.distance = from.distance(to);
        const dir = avec.sub2(to, from).normalize();
        vecToAngles(this.angles, dir);
    }
    calcFocusPoint(result) {
        rotation.setFromEulerAngles(this.angles)
            .transformVector(Vec3.FORWARD, result)
            .mulScalar(this.distance)
            .add(this.position);
    }
}

/**
 * Captures a controller's pose at its initial spawn so it can be restored
 * later (e.g. via the "reset" UI gesture). Shared by fly and walk controllers
 * which both implement `resetToSpawn`.
 *
 * Position / angles / distance are the basic camera-pose components. Callers
 * with extra controller-specific state (e.g. walk's grounded flag) keep that
 * alongside as a separate field.
 */
class SpawnState {
    _position = new Vec3();
    _angles = new Vec3();
    _distance = 1;
    _has = false;
    /**
     * True once `store` has been called at least once.
     *
     * @returns Whether a spawn pose has been captured.
     */
    get has() {
        return this._has;
    }
    /**
     * Capture the given pose as the spawn state.
     *
     * @param position - World-space position to remember.
     * @param angles - Euler angles to remember.
     * @param distance - Camera distance (orbit-style) to remember.
     */
    store(position, angles, distance) {
        this._position.copy(position);
        this._angles.copy(angles);
        this._distance = distance;
        this._has = true;
    }
    /**
     * Forget any previously-stored spawn pose so a subsequent `has` check
     * reports false. Used by controllers that scope spawn to a single mode
     * entry (e.g. walk).
     */
    clear() {
        this._has = false;
    }
    /**
     * Copy the captured pose into the supplied targets. Caller must check
     * `has` first; calling `restore` before `store` returns the field
     * defaults (position and angles zeroed, distance `1`).
     *
     * @param position - Mutated with the stored world position.
     * @param angles - Mutated with the stored Euler angles.
     * @returns The stored camera distance.
     */
    restore(position, angles) {
        position.copy(this._position);
        angles.copy(this._angles);
        return this._distance;
    }
}

/** Small clearance that keeps the sphere from resting exactly on a collision surface */
const COLLISION_SKIN = 1e-3;
/** Maximum surface planes to slide along in a single frame */
const MAX_SLIDE_ITERATIONS = 3;
const MIN_MOVE_SQ = 1e-10;
const INV_SQRT2 = 1 / Math.sqrt(2);
const SWEEP_RAY_OFFSETS = [
    [0, 0, true],
    [1, 0, false],
    [-1, 0, false],
    [0, 1, false],
    [0, -1, false],
    [INV_SQRT2, INV_SQRT2, false],
    [-INV_SQRT2, INV_SQRT2, false],
    [-INV_SQRT2, -INV_SQRT2, false],
    [INV_SQRT2, -INV_SQRT2, false]
];
const v$1 = new Vec3();
const remainingMove = new Vec3();
const collisionPush = new Vec3();
const sweepDir = new Vec3();
const sweepNormal = new Vec3();
const sweepTangent = new Vec3();
const sweepBitangent = new Vec3();
const sweepOrigin = new Vec3();
const worldUp = new Vec3(0, 1, 0);
const worldRight = new Vec3(1, 0, 0);
/** Pre-allocated push-out vector for sphere collision */
const pushOut = { x: 0, y: 0, z: 0 };
const sweepHit = {
    x: 0,
    y: 0,
    z: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    travel: 0
};
class SphereMover {
    collision = null;
    radius;
    _lastClearPosition = new Vec3();
    _hasLastClearPosition = false;
    constructor(radius) {
        this.radius = radius;
    }
    reset(position) {
        this._setLastClearPosition(position);
    }
    move(position, move) {
        if (!this.collision) {
            position.add(move);
            this._setLastClearPosition(position);
            return;
        }
        remainingMove.copy(move);
        if (this._isMoveComplete(remainingMove)) {
            this.resolve(position);
            return;
        }
        for (let i = 0; i < MAX_SLIDE_ITERATIONS; i++) {
            if (this._isMoveComplete(remainingMove)) {
                break;
            }
            if (!this._moveAndSlide(position, remainingMove)) {
                break;
            }
        }
    }
    resolve(position) {
        if (!this.collision) {
            this._setLastClearPosition(position);
            return;
        }
        this._resolveSphere(position, collisionPush);
        if (!this._isSphereClear(position) && this._hasLastClearPosition) {
            position.copy(this._lastClearPosition);
        }
        if (this._isSphereClear(position)) {
            this._setLastClearPosition(position);
        }
    }
    _moveAndSlide(position, move) {
        const moveSq = move.x * move.x + move.y * move.y + move.z * move.z;
        const distance = Math.sqrt(moveSq);
        sweepDir.copy(move).mulScalar(1 / distance);
        if (!this._querySweep(position, sweepDir, distance, sweepHit)) {
            position.add(move);
            this.resolve(position);
            return false;
        }
        position.add(v$1.copy(sweepDir).mulScalar(sweepHit.travel));
        this.resolve(position);
        sweepNormal.set(sweepHit.nx, sweepHit.ny, sweepHit.nz);
        move.add(v$1.copy(sweepDir).mulScalar(-sweepHit.travel));
        this._clipMove(move, sweepNormal);
        return true;
    }
    _querySweep(position, dir, distance, out) {
        if (Math.abs(dir.y) < 0.99) {
            sweepTangent.cross(dir, worldUp).normalize();
        }
        else {
            sweepTangent.cross(dir, worldRight).normalize();
        }
        sweepBitangent.cross(dir, sweepTangent).normalize();
        let found = false;
        let bestTravel = Infinity;
        for (let i = 0; i < SWEEP_RAY_OFFSETS.length; i++) {
            const [tx, ty, centerRay] = SWEEP_RAY_OFFSETS[i];
            const radiusOffset = centerRay ? 0 : this.radius;
            const rayExtension = centerRay ? this.radius : 0;
            sweepOrigin.copy(position);
            if (!centerRay) {
                sweepOrigin.add(v$1.copy(sweepTangent).mulScalar(tx * radiusOffset));
                sweepOrigin.add(v$1.copy(sweepBitangent).mulScalar(ty * radiusOffset));
            }
            const hit = this.collision.queryRay(sweepOrigin.x, sweepOrigin.y, sweepOrigin.z, dir.x, dir.y, dir.z, distance + rayExtension + COLLISION_SKIN);
            if (!hit) {
                continue;
            }
            const hx = hit.x - sweepOrigin.x;
            const hy = hit.y - sweepOrigin.y;
            const hz = hit.z - sweepOrigin.z;
            const hitDistance = Math.max(0, hx * dir.x + hy * dir.y + hz * dir.z);
            const clearance = centerRay ? this.radius : 0;
            const travel = math.clamp(hitDistance - clearance - COLLISION_SKIN, 0, distance);
            if (travel >= bestTravel) {
                continue;
            }
            const surfaceNormal = this.collision.querySurfaceNormal(hit.x, hit.y, hit.z, dir.x, dir.y, dir.z);
            found = true;
            bestTravel = travel;
            out.x = hit.x;
            out.y = hit.y;
            out.z = hit.z;
            out.nx = surfaceNormal.nx;
            out.ny = surfaceNormal.ny;
            out.nz = surfaceNormal.nz;
            out.travel = travel;
        }
        return found;
    }
    _resolveSphere(position, push) {
        // `querySphere` is already corner-aware (resolveIterative inside the
        // collider iterates up to 4 passes with constraint-normal projection),
        // so a single call here is enough.
        if (!this.collision.querySphere(position.x, position.y, position.z, this.radius, pushOut)) {
            push.set(0, 0, 0);
            return false;
        }
        position.x += pushOut.x;
        position.y += pushOut.y;
        position.z += pushOut.z;
        push.x = pushOut.x;
        push.y = pushOut.y;
        push.z = pushOut.z;
        return true;
    }
    _clipMove(move, push) {
        const normalSq = push.x * push.x + push.y * push.y + push.z * push.z;
        if (normalSq <= MIN_MOVE_SQ) {
            return;
        }
        const invPushLen = 1 / Math.sqrt(normalSq);
        const nx = push.x * invPushLen;
        const ny = push.y * invPushLen;
        const nz = push.z * invPushLen;
        const dot = move.x * nx + move.y * ny + move.z * nz;
        if (dot < 0) {
            move.x -= dot * nx;
            move.y -= dot * ny;
            move.z -= dot * nz;
        }
    }
    _isMoveComplete(move) {
        return move.x * move.x + move.y * move.y + move.z * move.z <= MIN_MOVE_SQ;
    }
    _isSphereClear(position) {
        return !this.collision.querySphere(position.x, position.y, position.z, this.radius, pushOut);
    }
    _setLastClearPosition(position) {
        this._lastClearPosition.copy(position);
        this._hasLastClearPosition = !this.collision || this._isSphereClear(position);
    }
}

/** Maximum Euclidean distance (metres) from the spawn origin to search for a valid placement. */
const SEARCH_RADIUS = 5;
const SEARCH_RADIUS_SQ = SEARCH_RADIUS * SEARCH_RADIUS;
/** Ray budget when probing for ground/ceiling under or above a candidate column. */
const RAY_MAX_DIST = 1000;
// Scratch values reused across calls — these helpers run only at spawn time
// so the lack of re-entrancy is fine.
const scratchPush = { x: 0, y: 0, z: 0 };
/**
 * Find the closest sphere placement to (ox, oy, oz) where a sphere of `radius`
 * fits clear of geometry. Output is the sphere centre. Used for fly-camera
 * spawn — fly cameras have no ground constraint.
 *
 * Lattice search across voxel-spaced offsets from the origin (step =
 * `collision.voxelResolution`), ordered by Chebyshev shell with Euclidean
 * tie-break within a shell. Search bounded by `SEARCH_RADIUS`.
 *
 * @param collision - Active collision implementation.
 * @param ox - Origin X (world space).
 * @param oy - Origin Y (world space).
 * @param oz - Origin Z (world space).
 * @param radius - Sphere radius.
 * @param out - Receives the sphere centre on success.
 * @returns True if a valid placement was found.
 */
const findSphereSpawn = (collision, ox, oy, oz, radius, out) => {
    const step = collision.voxelResolution;
    const maxCells = Math.ceil(SEARCH_RADIUS / step);
    let bestDistSq = Infinity;
    let found = false;
    for (let r = 0; r <= maxCells; r++) {
        const shellMinDistSq = (r * step) * (r * step);
        if (shellMinDistSq >= bestDistSq)
            break;
        for (let dy = -r; dy <= r; dy++) {
            const absDy = dy < 0 ? -dy : dy;
            for (let dz = -r; dz <= r; dz++) {
                const absDz = dz < 0 ? -dz : dz;
                for (let dx = -r; dx <= r; dx++) {
                    const absDx = dx < 0 ? -dx : dx;
                    // Only cells on the Chebyshev shell of radius r.
                    if (absDx < r && absDy < r && absDz < r)
                        continue;
                    const distSq = (dx * dx + dy * dy + dz * dz) * step * step;
                    if (distSq >= bestDistSq || distSq > SEARCH_RADIUS_SQ)
                        continue;
                    const cx = ox + dx * step;
                    const cy = oy + dy * step;
                    const cz = oz + dz * step;
                    if (collision.querySphere(cx, cy, cz, radius, scratchPush))
                        continue;
                    bestDistSq = distSq;
                    out.x = cx;
                    out.y = cy;
                    out.z = cz;
                    found = true;
                }
            }
        }
    }
    return found;
};
/**
 * Find the closest standable cylinder placement to (ox, oy, oz). Output is the
 * floor world position the cylinder rests on (highest geometry hit across the
 * footprint). Used for walk-camera spawn.
 *
 * The algorithm:
 *
 * 1. Lattice search for the closest free voxel `C` (per `isFreeAt`) that has
 *    geometry somewhere below — i.e. a downward ray from `C` hits.
 * 2. At `(C.x, C.z)`, fan rays up and down from `C.y` through every cell
 *    (step = `collision.voxelResolution`) within the xz footprint disc.
 *    Compute, across columns:
 *      - `floor = max(yDown_i)`         (highest ground in the footprint)
 *      - `ceiling = min(yUp_i)`         (lowest obstruction overhead, or ∞)
 *    Every column must have a `yDown` hit; otherwise the cylinder is partly
 *    unsupported and the candidate is discarded.
 * 3. The cylinder fits iff `floor + halfHeight ≤ ceiling - halfHeight`,
 *    i.e. enough vertical clearance for the full cylinder above the floor.
 *    The "resting on ground" placement has centre at `floor + halfHeight`.
 *
 * Cylinder math (flat ends, no hemispheres) intentionally matches the carve,
 * which used a separable XYZ dilation.
 *
 * @param collision - Active collision implementation.
 * @param ox - Origin X (world space).
 * @param oy - Origin Y (world space).
 * @param oz - Origin Z (world space).
 * @param halfHeight - Cylinder half-height (full height = 2 × halfHeight).
 * @param radius - Cylinder radius.
 * @param out - Receives the floor position the cylinder rests on.
 * @returns True if a valid placement was found.
 */
const findCylinderSpawn = (collision, ox, oy, oz, halfHeight, radius, out) => {
    const step = collision.voxelResolution;
    const maxCells = Math.ceil(SEARCH_RADIUS / step);
    // Round up so float division (e.g. 0.2 / 0.05) can't accidentally drop
    // the outer ring of footprint cells; the Euclidean check below trims any
    // overshoot back to the true radius.
    const footCells = Math.ceil(radius / step);
    const radiusSq = radius * radius;
    let bestDistSq = Infinity;
    let found = false;
    for (let r = 0; r <= maxCells; r++) {
        const shellMinDistSq = (r * step) * (r * step);
        if (shellMinDistSq >= bestDistSq)
            break;
        for (let dy = -r; dy <= r; dy++) {
            const absDy = dy < 0 ? -dy : dy;
            for (let dz = -r; dz <= r; dz++) {
                const absDz = dz < 0 ? -dz : dz;
                for (let dx = -r; dx <= r; dx++) {
                    const absDx = dx < 0 ? -dx : dx;
                    if (absDx < r && absDy < r && absDz < r)
                        continue;
                    const distSq = (dx * dx + dy * dy + dz * dz) * step * step;
                    if (distSq >= bestDistSq || distSq > SEARCH_RADIUS_SQ)
                        continue;
                    const cx = ox + dx * step;
                    const cy = oy + dy * step;
                    const cz = oz + dz * step;
                    // Stage 1: cheap filter — only consider free voxels.
                    // The footprint loop below will reject candidates whose
                    // center column has no ground support, so no separate
                    // down-ray probe is needed here.
                    if (!collision.isFreeAt(cx, cy, cz))
                        continue;
                    // Stage 2/3: fan rays through the xz footprint.
                    let floor = -Infinity;
                    let ceiling = Infinity;
                    let supported = true;
                    for (let i = -footCells; i <= footCells && supported; i++) {
                        const fxOff = i * step;
                        const fxOffSq = fxOff * fxOff;
                        for (let j = -footCells; j <= footCells; j++) {
                            const fzOff = j * step;
                            if (fxOffSq + fzOff * fzOff > radiusSq)
                                continue;
                            const fx = cx + fxOff;
                            const fz = cz + fzOff;
                            const down = collision.queryRay(fx, cy, fz, 0, -1, 0, RAY_MAX_DIST);
                            if (!down) {
                                supported = false;
                                break;
                            }
                            if (down.y > floor)
                                floor = down.y;
                            const up = collision.queryRay(fx, cy, fz, 0, 1, 0, RAY_MAX_DIST);
                            if (up && up.y < ceiling)
                                ceiling = up.y;
                        }
                    }
                    if (!supported)
                        continue;
                    // Cylinder vertical extent = 2 × halfHeight. Need that
                    // much room between floor and ceiling.
                    if (floor + 2 * halfHeight > ceiling)
                        continue;
                    bestDistSq = distSq;
                    out.x = cx;
                    out.y = floor;
                    out.z = cz;
                    found = true;
                }
            }
        }
    }
    return found;
};

/** Radius of the camera collision sphere (meters) */
const CAMERA_RADIUS = 0.2;
const forward$2 = new Vec3();
const right$2 = new Vec3();
const up$1 = new Vec3();
const offset$1 = new Vec3();
const spawnProbe$1 = new Vec3();
class FlyController {
    fov = 90;
    rotateDamping = DEFAULT_CONTROLLER_DAMPING;
    _position = new Vec3();
    _angles = new Vec3();
    _targetAngles = new Vec3();
    _distance = 1;
    _spawn = new SpawnState();
    _mover = new SphereMover(CAMERA_RADIUS);
    /** Optional collision for sphere collision with sliding */
    set collision(value) {
        this._mover.collision = value;
        this._mover.reset(this._position);
    }
    get collision() {
        return this._mover.collision;
    }
    onEnter(camera) {
        this.goto(camera);
        if (this.collision &&
            findSphereSpawn(this.collision, this._position.x, this._position.y, this._position.z, CAMERA_RADIUS, spawnProbe$1)) {
            this._position.copy(spawnProbe$1);
            this._mover.reset(this._position);
        }
        this._storeSpawn();
    }
    update(deltaTime, inputFrame, camera) {
        const { move, rotate } = inputFrame.read();
        applyFrameRotation(this._targetAngles, rotate);
        dampAngles(this._angles, this._targetAngles, this.rotateDamping, deltaTime);
        this._step(move);
        camera.position.copy(this._position);
        camera.angles.set(this._angles.x, this._angles.y, 0);
        camera.distance = this._distance;
        camera.fov = this.fov;
    }
    onExit(_camera) {
    }
    goto(camera) {
        this._position.copy(camera.position);
        this._angles.set(camera.angles.x, camera.angles.y, 0);
        this._targetAngles.copy(this._angles);
        this._distance = camera.distance;
        this._mover.reset(this._position);
    }
    resetToSpawn(camera) {
        if (!this._spawn.has) {
            return false;
        }
        this._distance = this._spawn.restore(this._position, this._angles);
        this._targetAngles.copy(this._angles);
        this._mover.reset(this._position);
        camera.position.copy(this._position);
        camera.angles.copy(this._angles);
        camera.distance = this._distance;
        camera.fov = this.fov;
        return true;
    }
    _storeSpawn() {
        this._spawn.store(this._position, this._angles, this._distance);
    }
    _step(move) {
        setCameraBasis(this._angles, forward$2, right$2, up$1);
        setBasisOffset(offset$1, move[0], move[1], move[2], forward$2, right$2, up$1);
        this._mover.move(this._position, offset$1);
    }
}

const RAD_TO_DEG = 180 / Math.PI;
const shortestAngle = (angle) => ((angle % 360) + 540) % 360 - 180;
const smoothstep = (edge0, edge1, value) => {
    const t = math.clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
};
const approach = (value, target, maxDelta) => {
    if (value < target) {
        return Math.min(target, value + maxDelta);
    }
    return Math.max(target, value - maxDelta);
};
const smoothTurnRate = (currentRate, angleDiff, maxTurnRate, turnGain, dt) => {
    if (dt <= 0) {
        return currentRate;
    }
    const desiredRate = math.clamp(angleDiff * turnGain, -maxTurnRate, maxTurnRate);
    const smoothing = 1 - Math.exp(-4 * turnGain * dt);
    return currentRate + (desiredRate - currentRate) * smoothing;
};
const clampTurnStep = (rate, remaining, dt) => {
    const step = rate * dt;
    if (Math.abs(remaining) < 1e-4) {
        return 0;
    }
    return Math.sign(step) === Math.sign(remaining) && Math.abs(step) > Math.abs(remaining) ?
        remaining :
        step;
};
const getYawToTarget = (dx, dz) => Math.atan2(-dx, -dz) * RAD_TO_DEG;
const getYawDiffToTarget = (dx, dz, yaw) => {
    return shortestAngle(getYawToTarget(dx, dz) - yaw);
};
const getPitchToDirection = (dirY) => {
    return Math.asin(math.clamp(dirY, -1, 1)) * RAD_TO_DEG;
};
class ProgressTracker {
    _blockedTime = 0;
    _prevDist = Infinity;
    reset() {
        this._blockedTime = 0;
        this._prevDist = Infinity;
    }
    update(distance, dt, blockedSpeed, blockedDuration, active = true) {
        if (active && this._prevDist !== Infinity && dt > 0) {
            const speed = (this._prevDist - distance) / dt;
            if (speed < blockedSpeed) {
                this._blockedTime += dt;
                if (this._blockedTime >= blockedDuration) {
                    this._prevDist = distance;
                    return true;
                }
            }
            else {
                this._blockedTime = 0;
            }
        }
        this._prevDist = distance;
        return false;
    }
}

const DEG_TO_RAD = Math.PI / 180;
/** Target-space radius to keep visible at the stopping distance */
const STOP_VIEW_RADIUS = 0.75;
/** Minimum standoff from the target */
const MIN_STOP_DIST = 0.75;
/** Maximum standoff from the target */
const MAX_STOP_DIST = 4.0;
/** Distance from the standoff point below which arrival can complete */
const ARRIVAL_EPSILON = 0.03;
/** Forward speed below which arrival can complete */
const ARRIVAL_SPEED = 0.05;
/** Converts remaining standoff distance to final approach speed */
const ARRIVAL_RATE = 1.75;
/** Minimum progress speed (m/s) to not count as blocked */
const BLOCKED_SPEED$1 = 0.25;
/** Seconds of continuous low-progress before stopping the flight */
const BLOCKED_DURATION$1 = 0.5;
const toTarget = new Vec3();
const forward$1 = new Vec3();
const postTurnAngles = new Vec3();
const getStopDistance = (fov) => {
    const halfFov = math.clamp(fov, 15, 120) * DEG_TO_RAD * 0.5;
    return math.clamp(STOP_VIEW_RADIUS / Math.tan(halfFov), MIN_STOP_DIST, MAX_STOP_DIST);
};
/**
 * Generates synthetic move/rotate input to auto-fly toward a target position.
 */
class FlySource {
    /**
     * Forward input scale (matches InputController.moveSpeed).
     */
    flySpeed = 4;
    /**
     * Maximum pitch/yaw turn rate in degrees per second.
     */
    maxTurnRate = 180;
    /**
     * Proportional gain mapping angular error (degrees) to desired turn rate.
     */
    turnGain = 4;
    /**
     * Maximum forward acceleration in meters per second squared.
     */
    moveAcceleration = 6;
    /**
     * Maximum forward braking in meters per second squared.
     */
    moveDeceleration = 8;
    /**
     * Callback fired when an auto-flight completes or is cancelled.
     */
    onComplete = null;
    _target = null;
    _yawRate = 0;
    _pitchRate = 0;
    _speed = 0;
    _progress = new ProgressTracker();
    _speedMul = 1;
    get isActive() {
        return this._target !== null;
    }
    /**
     * Begin auto-flying toward a world-space target position.
     *
     * @param target - The destination.
     * @param speedMul - Forward-speed multiplier (mirrors gaming-controls
     * shift/ctrl: 4 for boost, 0.25 for slow). Defaults to 1.
     */
    navigateTo(target, speedMul = 1) {
        const wasFlying = this._target !== null;
        if (!this._target) {
            this._target = new Vec3();
        }
        this._target.copy(target);
        this._speedMul = speedMul;
        if (!wasFlying) {
            this._yawRate = 0;
            this._pitchRate = 0;
            this._speed = 0;
        }
        this._progress.reset();
    }
    /**
     * Cancel any active auto-flight.
     */
    cancel() {
        if (this._target) {
            this._target = null;
            this._yawRate = 0;
            this._pitchRate = 0;
            this._speed = 0;
            this._progress.reset();
            this.onComplete?.();
        }
    }
    /**
     * Compute fly deltas and append them to the frame. Must be called before
     * the camera controller reads the frame.
     *
     * @param dt - Frame delta time in seconds.
     * @param camera - The current camera state (read-only).
     * @param frame - The shared CameraFrame to append deltas to.
     */
    update(dt, camera, frame) {
        if (!this._target)
            return;
        const target = this._target;
        const cameraPosition = camera.position;
        const cameraAngles = camera.angles;
        toTarget.sub2(target, cameraPosition);
        const dist = toTarget.length();
        const stopDistance = getStopDistance(camera.fov);
        const remainingDist = dist - stopDistance;
        const activeRemainingDist = Math.max(0, remainingDist);
        if (activeRemainingDist <= ARRIVAL_EPSILON && this._speed <= ARRIVAL_SPEED) {
            this.cancel();
            return;
        }
        if (dt <= 0) {
            return;
        }
        const invDist = 1 / dist;
        const dirX = toTarget.x * invDist;
        const dirY = toTarget.y * invDist;
        const dirZ = toTarget.z * invDist;
        const yawDiff = getYawDiffToTarget(toTarget.x, toTarget.z, cameraAngles.y);
        const pitchDiff = getPitchToDirection(dirY) - cameraAngles.x;
        this._yawRate = smoothTurnRate(this._yawRate, yawDiff, this.maxTurnRate, this.turnGain, dt);
        this._pitchRate = smoothTurnRate(this._pitchRate, pitchDiff, this.maxTurnRate, this.turnGain, dt);
        const yawStep = clampTurnStep(this._yawRate, yawDiff, dt);
        const pitchStep = clampTurnStep(this._pitchRate, pitchDiff, dt);
        this._yawRate = yawStep / dt;
        this._pitchRate = pitchStep / dt;
        // FlyController applies: _angles += [-rotateY, -rotateX, 0]
        frame.deltas.rotate.append([-yawStep, -pitchStep, 0]);
        postTurnAngles.set(cameraAngles.x + pitchStep, cameraAngles.y + yawStep, 0);
        setCameraForward(postTurnAngles, forward$1);
        const alignment = math.clamp(forward$1.x * dirX + forward$1.y * dirY + forward$1.z * dirZ, 0, 1);
        const alignmentScale = smoothstep(0.05, 0.95, alignment);
        const brakeSpeed = Math.sqrt(2 * this.moveDeceleration * activeRemainingDist);
        const arrivalSpeed = activeRemainingDist * ARRIVAL_RATE;
        const maxSpeed = Math.min(this.flySpeed * this._speedMul, brakeSpeed, arrivalSpeed);
        if (maxSpeed > this._speed) {
            this._speed = approach(this._speed, maxSpeed, this.moveAcceleration * alignmentScale * dt);
        }
        else {
            this._speed = approach(this._speed, maxSpeed, this.moveDeceleration * dt);
        }
        const arrivalMove = activeRemainingDist * (1 - Math.exp(-ARRIVAL_RATE * dt));
        const moveDist = Math.min(this._speed * dt, arrivalMove);
        if (moveDist > 0) {
            frame.deltas.move.append([0, 0, moveDist]);
        }
        // Only treat low progress as blocked once the camera is substantially
        // facing the target; otherwise a large turn-in-place would cancel early.
        if (this._progress.update(dist, dt, BLOCKED_SPEED$1, BLOCKED_DURATION$1, alignment > 0.5 && this._speed > BLOCKED_SPEED$1)) {
            this.cancel();
        }
    }
}

const p = new Pose();
class OrbitController {
    controller;
    fov = 90;
    constructor() {
        this.controller = new OrbitController$1();
        this.controller.zoomRange = new Vec2(0.01, Infinity);
        this.controller.pitchRange = new Vec2(-90, 90);
        // ★ 2026-09-06 透传 yawRange（视角限制水平扇区）：底层 Pose 旋钮已有，此前未暴露
        this.controller.yawRange = new Vec2(-Infinity, Infinity);
        this.controller.rotateDamping = DEFAULT_CONTROLLER_DAMPING;
        this.controller.moveDamping = DEFAULT_CONTROLLER_DAMPING;
        this.controller.zoomDamping = DEFAULT_CONTROLLER_DAMPING;
    }
    onEnter(camera) {
        this._attach(camera);
    }
    update(deltaTime, inputFrame, camera) {
        const pose = this.controller.update(inputFrame, deltaTime);
        camera.position.copy(pose.position);
        camera.angles.copy(pose.angles);
        camera.distance = pose.distance;
        camera.fov = this.fov;
    }
    onExit(_camera) {
    }
    goto(camera) {
        this.fov = camera.fov;
        this._attach(camera);
    }
    _attach(camera) {
        p.position.copy(camera.position);
        p.angles.copy(camera.angles);
        // ★ 2026-09-06 视角限制：attach（snap/还原/进入 orbit）时同步套用旋钮上下限，
        //   对齐三.js OrbitControls「update 每帧钳制」语义（否则进页/还原后位姿越范围，等首次输入才收）。
        p.distance = Math.min(
            Math.max(camera.distance, this.controller.zoomRange.x),
            this.controller.zoomRange.y);
        const pitchRange = this.controller.pitchRange;
        const yawRange = this.controller.yawRange;
        p.angles.x = Math.min(Math.max(p.angles.x, pitchRange.x), pitchRange.y);
        p.angles.y = Math.min(Math.max(((p.angles.y % 360) + 360) % 360, yawRange.x), yawRange.y);
        this.controller.attach(p, false);
    }
    /* ★ 视角限制（2026-09-06，1:1 3d-platform applyAerialViewLimits）：
     *   先解除全部限制（默认旋钮值），再按 limits 重新钳制：
     *   - 距离 → zoomRange=[min, max]
     *   - 俯仰 → pitchRange=[-最高, -最低]（引擎 angles.x = -高程；三.js polarAngle 换算等价）
     *   - 水平扇区 → yawRange=[start, start+span]；360°(无扇区) 时不限 yaw
     *   limits=null / editing=true（取景期暂停限制，方便自由取景）→ 恢复默认不限制。 */
    setAerialLimits(limits, editing = false) {
        this.controller.zoomRange = new Vec2(0.01, Infinity);
        this.controller.pitchRange = new Vec2(-90, 90);
        this.controller.yawRange = new Vec2(-Infinity, Infinity);
        if (!limits || !limits.enabled || editing) return;
        this.controller.zoomRange = new Vec2(
            Math.min(limits.nearestDistance, limits.farthestDistance),
            Math.max(limits.nearestDistance, limits.farthestDistance));
        const lowest = Math.min(limits.lowestElevation, limits.highestElevation);
        const highest = Math.max(limits.lowestElevation, limits.highestElevation);
        this.controller.pitchRange = new Vec2(-highest, -lowest);
        const sec = aerialSector(limits);
        if (sec) this.controller.yawRange = new Vec2(sec.start, sec.start + sec.span);
    }
}

/* ★ 视角限制（航拍观看范围）—— 1:1 移植自 3d-platform viewer.js normalizeAerial / applyAerialViewLimits
 *   （OrbitControls min/maxDistance|PolarAngle|AzimuthAngle ↔ 引擎 OrbitController zoom/pitch/yawRange 旋钮）。
 *   函数为全局声明：m10（初始施加，settings.aerial）、m12（aerial:set / aerial:editing 消息、camera:state 广播）共用。 */
let aerialLimits = null;   // 规范化后的航拍范围配置（引擎侧唯一真源）
let aerialEditing = false; // 取景编辑期间暂停限制（源项目 __viewerApi.setAerialLimitsEditing）
/** 数值消毒：clamp + fixed；null/undefined/''/NaN → null（★ 源项目 Number(null)=0 误判，此处显式缺省） */
function aerialOpt(v, min, max, d) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? +Math.max(min, Math.min(max, n)).toFixed(d) : null;
}
/** 配置规范化（与 web-frontend aerialLimits.ts normalizeAerial 同步；仅 orbit 生效） */
function aerialNormalize(input = {}) {
    const raw = input && typeof input === 'object' ? input : {};
    const nearestDistance = aerialOpt(raw.nearestDistance, 1e-6, 1e9, 6);
    const farthestDistance = aerialOpt(raw.farthestDistance, 1e-6, 1e9, 6);
    const lowestElevation = aerialOpt(raw.lowestElevation, -90, 90, 2);
    const highestElevation = aerialOpt(raw.highestElevation, -90, 90, 2);
    const leftAzimuth = aerialOpt(raw.leftAzimuth, -180, 180, 2);
    const rightAzimuth = aerialOpt(raw.rightAzimuth, -180, 180, 2);
    const horizontalFull = raw.horizontalFull !== false;
    const complete = nearestDistance !== null && farthestDistance !== null
        && lowestElevation !== null && highestElevation !== null
        && (horizontalFull || (leftAzimuth !== null && rightAzimuth !== null));
    return {
        enabled: Boolean(raw.enabled && complete),
        horizontalFull,
        horizontalOuter: Boolean(raw.horizontalOuter),
        nearestDistance, farthestDistance,
        lowestElevation, highestElevation,
        leftAzimuth, rightAzimuth
    };
}
/** ±180 归一化（源项目 norm / aerialViewState 同式） */
function aerialNorm180(v) {
    return ((v + 180) % 360 + 360) % 360 - 180;
}
/** 水平扇区（源项目 aerialHorizontalSector）：非 full 且方位角齐全 → {start∈[-180,180), span}，否则 null */
function aerialSector(limits) {
    const hasVal = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    if (limits.horizontalFull || !hasVal(limits.leftAzimuth) || !hasVal(limits.rightAzimuth)) return null;
    const delta = ((limits.rightAzimuth - limits.leftAzimuth + 540) % 360) - 180;
    let start = delta >= 0 ? limits.leftAzimuth : limits.rightAzimuth;
    let span = Math.abs(delta);
    if (limits.horizontalOuter) { start += span; span = 360 - span; }
    return { start: aerialNorm180(start), span };
}
/** 把当前配置施加到指定相机管理器的 orbit 控制器（保持 aerialLimits/aerialEditing 引擎状态） */
function aerialApplyTo(cameraManager) {
    if (cameraManager) __aerialCm = cameraManager; // ★ 调试快照引用
    const oc = cameraManager?.controllers?.orbit;
    if (oc && typeof oc.setAerialLimits === 'function') oc.setAerialLimits(aerialLimits, aerialEditing);
}
/** 更新配置并立即施加（m10 初始 / m12 aerial:set） */
function aerialSet(cameraManager, limitInput) {
    aerialLimits = aerialNormalize(limitInput);
    aerialApplyTo(cameraManager);
}
/** 取景编辑开关：暂停/恢复限制（m12 aerial:editing） */
function aerialSetEditing(cameraManager, editing) {
    aerialEditing = !!editing;
    aerialApplyTo(cameraManager);
}
/** 当前视角状态（源项目 aerialViewState）：distance / elevation(=-pitch) / azimuth(±180) */
function aerialViewState(camera) {
    if (!camera) return null;
    return {
        distance: camera.distance,
        elevation: -camera.angles.x,
        azimuth: aerialNorm180(camera.angles.y)
    };
}
/** ★ 调试/探针：限制配置 + orbit 控制器实际旋钮（核对钳制值；zoomRange 读 child zRange——setter 落位处）
 *   相机管理器引用在 aerialApplyTo 时快照，页面侧无参调用即可。 */
let __aerialCm = null;
window.__aerialDebug = () => {
    const oc = __aerialCm?.controllers?.orbit?.controller;
    const cm = __aerialCm?.camera;
    if (!oc) return { limits: aerialLimits, editing: aerialEditing, controller: null, camera: null };
    const f = (v) => Number.isFinite(v) ? v : null;
    return {
        limits: aerialLimits,
        editing: aerialEditing,
        camera: cm ? { distance: cm.distance, angles: [cm.angles.x, cm.angles.y] } : null,
        controller: {
            zoomRange: [f(oc._targetChildPose.zRange.x), f(oc._targetChildPose.zRange.y)],
            targetZ: oc._targetChildPose.position.z,
            poseZ: oc._childPose.position.z,
            pitchRange: [oc.pitchRange.x, oc.pitchRange.y],
            yawRange: [oc.yawRange.x, oc.yawRange.y],
        }
    };
};

const FIXED_DT = 1 / 60;
const MAX_SUBSTEPS = 10;
/** Pre-allocated push-out vector for capsule collision */
const out = { x: 0, y: 0, z: 0 };
const v = new Vec3();
const d = new Vec3();
const forward = new Vec3();
const right$1 = new Vec3();
const moveStep = [0, 0, 0];
const offset = new Vec3();
const spawnProbe = new Vec3();
/**
 * First-person camera controller with spring-damper suspension over collision terrain.
 *
 * Movement is constrained to the horizontal plane (XZ) relative to the camera yaw.
 * Vertical positioning uses a spring-damper system that hovers the capsule above the
 * collision surface, filtering out terrain noise for smooth camera motion. Capsule
 * collision handles walls and obstacles. When airborne, normal gravity applies.
 */
class WalkController {
    /**
     * Optional collision for capsule collision with sliding
     */
    collision = null;
    /**
     * Field of view in degrees for walk mode.
     */
    fov = 90;
    /**
     * Total capsule height in meters (default: human proportion)
     */
    capsuleHeight = 1.5;
    /**
     * Capsule radius in meters
     */
    capsuleRadius = 0.2;
    /**
     * Camera height from the bottom of the capsule in meters
     */
    eyeHeight = 1.3;
    /**
     * Gravity acceleration in m/s^2
     */
    gravity = 9.8;
    /**
     * Jump velocity in m/s
     */
    jumpSpeed = 4;
    /**
     * Movement speed in m/s when grounded
     */
    moveGroundSpeed = 7;
    /**
     * Movement speed in m/s when in the air (for air control)
     */
    moveAirSpeed = 1;
    /**
     * Rotation damping factor (0 = no damping, 1 = full damping)
     */
    rotateDamping = DEFAULT_CONTROLLER_DAMPING;
    /**
     * Velocity damping factor when grounded (0 = no damping, 1 = full damping)
     */
    velocityDampingGround = 0.99;
    /**
     * Velocity damping factor when in the air (0 = no damping, 1 = full damping)
     */
    velocityDampingAir = 0.998;
    /**
     * Target clearance from capsule bottom to ground surface in meters.
     * The capsule hovers this far above terrain to avoid bouncing on noisy surfaces.
     */
    hoverHeight = 0.2;
    /**
     * Spring stiffness for ground-following suspension (higher = stiffer tracking).
     */
    springStiffness = 800;
    /**
     * Damping coefficient for ground-following suspension.
     * Critical damping is approximately 2 * sqrt(springStiffness).
     */
    springDamping = 57;
    /**
     * Maximum downward raycast distance to search for ground below the capsule.
     */
    groundProbeRange = 1.0;
    _position = new Vec3();
    _prevPosition = new Vec3();
    _angles = new Vec3();
    _targetAngles = new Vec3();
    _distance = 1;
    _spawn = new SpawnState();
    _spawnGrounded = false;
    _velocity = new Vec3();
    _pendingMove = [0, 0, 0];
    _accumulator = 0;
    _grounded = false;
    _jumping = false;
    _jumpHeld = false;
    onEnter(camera) {
        this.goto(camera);
        if (this.collision) {
            // Spawn is scoped to this walk-mode entry; reset so a stale spawn
            // from a previous entry can't be restored if this entry fails.
            this._spawn.clear();
            // Treat the walk capsule as a tight-superset cylinder for spawn.
            // The carve was produced with a separable XYZ dilation (flat ends,
            // no hemispheres), so cylinder math matches the data exactly.
            // Include `hoverHeight` in the height so the ceiling-clearance
            // check accounts for the placed capsule's full vertical envelope:
            // foot sits at `floor + hoverHeight`, head at `floor + hoverHeight
            // + capsuleHeight`.
            if (findCylinderSpawn(this.collision, camera.position.x, camera.position.y, camera.position.z, (this.capsuleHeight + this.hoverHeight) * 0.5, this.capsuleRadius, spawnProbe)) {
                // spawnProbe is the floor world position the cylinder rests
                // on. Eye sits hoverHeight + eyeHeight above the floor.
                this._position.set(spawnProbe.x, spawnProbe.y + this.hoverHeight + this.eyeHeight, spawnProbe.z);
                this._grounded = true;
                this._velocity.y = 0;
                this._storeSpawn();
            }
            this._prevPosition.copy(this._position);
        }
    }
    update(deltaTime, inputFrame, camera) {
        const { move, rotate } = inputFrame.read();
        // apply rotation at display rate for responsive mouse look
        applyFrameRotation(this._targetAngles, rotate);
        dampAngles(this._angles, this._targetAngles, this.rotateDamping, deltaTime);
        // accumulate movement input so frames without a physics step don't lose input
        this._pendingMove[0] += move[0];
        this._pendingMove[1] = this._pendingMove[1] || move[1];
        this._pendingMove[2] += move[2];
        this._accumulator = Math.min(this._accumulator + deltaTime, MAX_SUBSTEPS * FIXED_DT);
        const numSteps = Math.floor(this._accumulator / FIXED_DT);
        if (numSteps > 0) {
            const invSteps = 1 / numSteps;
            moveStep[0] = this._pendingMove[0] * invSteps;
            moveStep[1] = this._pendingMove[1];
            moveStep[2] = this._pendingMove[2] * invSteps;
            for (let i = 0; i < numSteps; i++) {
                this._prevPosition.copy(this._position);
                this._step(FIXED_DT, moveStep);
                this._accumulator -= FIXED_DT;
            }
            this._pendingMove[0] = 0;
            this._pendingMove[1] = 0;
            this._pendingMove[2] = 0;
        }
        const alpha = this._accumulator / FIXED_DT;
        camera.position.lerp(this._prevPosition, this._position, alpha);
        camera.angles.set(this._angles.x, this._angles.y, 0);
        camera.distance = this._distance;
        camera.fov = this.fov;
    }
    _step(dt, move) {
        // ground probe: cast a ray downward to find the terrain surface
        const groundY = this._probeGround(this._position);
        const hasGround = groundY !== null;
        // jump (require release before re-triggering)
        if (this._velocity.y < 0) {
            this._jumping = false;
        }
        if (move[1] && !this._jumping && this._grounded && !this._jumpHeld) {
            this._jumping = true;
            this._velocity.y = this.jumpSpeed;
            this._grounded = false;
        }
        this._jumpHeld = !!move[1];
        // vertical force: spring-damper when ground is detected, gravity when airborne
        if (hasGround && !this._jumping) {
            const targetY = groundY + this.hoverHeight + this.eyeHeight;
            const displacement = this._position.y - targetY;
            if (displacement > 0.1) {
                // well above target (jump/ledge): freefall, snap to rest height on arrival
                this._velocity.y -= this.gravity * dt;
                const nextY = this._position.y + this._velocity.y * dt;
                if (nextY <= targetY) {
                    this._position.y = targetY;
                    this._velocity.y = 0;
                }
                this._grounded = false;
            }
            else {
                // at or near target (walking/slopes): spring tracks terrain
                const springForce = -this.springStiffness * displacement - this.springDamping * this._velocity.y;
                this._velocity.y += springForce * dt;
                this._grounded = true;
            }
        }
        else {
            this._velocity.y -= this.gravity * dt;
            this._grounded = false;
        }
        // move
        setYawBasis(this._angles.y, forward, right$1);
        setBasisOffset(offset, move[0], 0, move[2], forward, right$1, Vec3.UP);
        this._velocity.add(offset.mulScalar(this._grounded ? this.moveGroundSpeed : this.moveAirSpeed));
        const dampFactor = this._grounded ? this.velocityDampingGround : this.velocityDampingAir;
        const alpha = damp(dampFactor, dt);
        this._velocity.x = math.lerp(this._velocity.x, 0, alpha);
        this._velocity.z = math.lerp(this._velocity.z, 0, alpha);
        this._position.add(v.copy(this._velocity).mulScalar(dt));
        // capsule collision: walls, ceiling, and fallback floor contact
        this._checkCollision(this._position, d);
    }
    onExit(_camera) {
        // nothing to clean up
    }
    /**
     * Teleport the controller to a given camera state (used for transitions).
     *
     * @param camera - The camera state to jump to.
     */
    goto(camera) {
        // position
        this._position.copy(camera.position);
        this._prevPosition.copy(this._position);
        // angles (clamp pitch to avoid gimbal lock)
        this._angles.set(camera.angles.x, camera.angles.y, 0);
        this._targetAngles.copy(this._angles);
        this._distance = camera.distance;
        // reset velocity and state
        this._resetMotion();
    }
    /**
     * Reset the controller to the spawn pose captured on the last walk-mode entry.
     *
     * @param camera - Camera state to update with the spawn pose.
     * @returns True if a spawn pose was available.
     */
    resetToSpawn(camera) {
        if (!this._spawn.has) {
            return false;
        }
        this._distance = this._spawn.restore(this._position, this._angles);
        this._prevPosition.copy(this._position);
        this._targetAngles.copy(this._angles);
        this._resetMotion();
        this._grounded = this._spawnGrounded;
        camera.position.copy(this._position);
        camera.angles.copy(this._angles);
        camera.distance = this._distance;
        camera.fov = this.fov;
        return true;
    }
    _storeSpawn() {
        this._spawn.store(this._position, this._angles, this._distance);
        this._spawnGrounded = this._grounded;
    }
    _resetMotion() {
        this._velocity.set(0, 0, 0);
        this._grounded = false;
        this._jumping = false;
        this._jumpHeld = false;
        this._pendingMove[0] = 0;
        this._pendingMove[1] = 0;
        this._pendingMove[2] = 0;
        this._accumulator = 0;
    }
    /**
     * Cast multiple rays downward to find the average ground surface height.
     * Uses 5 rays (center + 4 cardinal at capsule radius) to spatially filter
     * noisy collision heights, giving the spring a smoother target.
     *
     * @param pos - Eye position in PlayCanvas world space.
     * @returns Average ground surface Y in PlayCanvas space, or null if no ground found.
     */
    _probeGround(pos) {
        if (!this.collision)
            return null;
        const oy = pos.y - this.eyeHeight;
        const r = this.capsuleRadius;
        const range = this.groundProbeRange;
        let totalY = 0;
        let hitCount = 0;
        for (let i = 0; i < 5; i++) {
            let ox = pos.x;
            let oz = pos.z;
            if (i === 1)
                ox -= r;
            else if (i === 2)
                ox += r;
            else if (i === 3)
                oz += r;
            else if (i === 4)
                oz -= r;
            const hit = this.collision.queryRay(ox, oy, oz, 0, -1, 0, range);
            if (hit) {
                totalY += hit.y;
                hitCount++;
            }
        }
        return hitCount > 0 ? totalY / hitCount : null;
    }
    /**
     * Check for capsule collision and apply push-out displacement.
     * Handles walls, ceiling hits, and fallback floor contact when airborne.
     *
     * @param pos - Eye position in PlayCanvas world space.
     * @param disp - Pre-allocated vector to receive the collision push-out displacement.
     */
    _checkCollision(pos, disp) {
        const center = pos.y - this.eyeHeight + this.capsuleHeight * 0.5;
        const half = this.capsuleHeight * 0.5 - this.capsuleRadius;
        if (this.collision.queryCapsule(pos.x, center, pos.z, half, this.capsuleRadius, out)) {
            disp.set(out.x, out.y, out.z);
            pos.add(disp);
            // ceiling collision: cancel upward velocity
            if (disp.y < 0 && this._velocity.y > 0) {
                this._velocity.y = 0;
            }
            // airborne floor collision: transition to grounded as a fallback safety net
            if (!this._grounded && disp.y > 0 && this._velocity.y < 0) {
                this._velocity.y = 0;
                this._grounded = true;
            }
        }
    }
}

/** XZ distance below which the walker considers itself arrived */
const ARRIVAL_DIST = 0.5;
/** Minimum XZ speed (m/s) to not count as blocked */
const BLOCKED_SPEED = 0.6;
/** Seconds of continuous low-progress before stopping the walk */
const BLOCKED_DURATION = 0.2;
/**
 * Generates synthetic move/rotate input to auto-walk toward a target position.
 *
 * Designed to feed into WalkController's existing update path so there is no
 * duplicated physics. Each frame it appends yaw-rotation and forward-movement
 * deltas to the shared CameraFrame, and monitors arrival / blocked conditions.
 */
class WalkSource {
    /**
     * Forward input scale (matches InputController.moveSpeed for consistent
     * speed with regular WASD walking).
     */
    walkSpeed = 4;
    /**
     * Maximum yaw turn rate in degrees per second.
     */
    maxTurnRate = 192;
    /**
     * Proportional gain mapping yaw error (degrees) to desired turn rate.
     * Below maxTurnRate / turnGain degrees the turn rate scales linearly;
     * above that it is capped at maxTurnRate. The rate filter is
     * automatically critically damped so there is no overshoot.
     */
    turnGain = 5;
    /**
     * Callback fired when an auto-walk completes (arrival or obstacle).
     */
    onComplete = null;
    _target = null;
    _yawRate = 0;
    _progress = new ProgressTracker();
    _speedMul = 1;
    get isActive() {
        return this._target !== null;
    }
    /**
     * Begin auto-walking toward a world-space target position.
     *
     * @param target - The destination (XZ used for navigation).
     * @param speedMul - Forward-speed multiplier (mirrors gaming-controls
     * shift/ctrl: 2 for run, 0.5 for crawl). Defaults to 1.
     */
    navigateTo(target, speedMul = 1) {
        if (!this._target) {
            this._target = new Vec3();
        }
        this._target.copy(target);
        this._speedMul = speedMul;
        this._progress.reset();
    }
    /**
     * Cancel any active auto-walk.
     */
    cancel() {
        if (this._target) {
            this._target = null;
            this._yawRate = 0;
            this._progress.reset();
            this.onComplete?.();
        }
    }
    /**
     * Compute walk deltas and append them to the frame. Must be called
     * before* the camera controller reads the frame.
     *
     * @param dt - Frame delta time in seconds.
     * @param camera - The current camera state (read-only).
     * @param frame - The shared CameraFrame to append deltas to.
     */
    update(dt, camera, frame) {
        if (!this._target)
            return;
        const target = this._target;
        const cameraPosition = camera.position;
        const cameraAngles = camera.angles;
        const dx = target.x - cameraPosition.x;
        const dz = target.z - cameraPosition.z;
        const xzDist = Math.sqrt(dx * dx + dz * dz);
        // arrival
        if (xzDist < ARRIVAL_DIST) {
            this.cancel();
            return;
        }
        // blocked detection: compare with previous frame's distance
        if (this._progress.update(xzDist, dt, BLOCKED_SPEED, BLOCKED_DURATION)) {
            this.cancel();
            return;
        }
        // yaw toward target with smoothed turn rate
        const yawDiff = getYawDiffToTarget(dx, dz, cameraAngles.y);
        this._yawRate = smoothTurnRate(this._yawRate, yawDiff, this.maxTurnRate, this.turnGain, dt);
        const yawStep = clampTurnStep(this._yawRate, yawDiff, dt);
        this._yawRate = dt > 0 ? yawStep / dt : this._yawRate;
        // WalkController applies: _angles.y += -rotate[0]
        frame.deltas.rotate.append([-yawStep, 0, 0]);
        // scale forward speed by alignment: turn in place first, then accelerate
        const alignment = Math.max(0, Math.cos(yawDiff * Math.PI / 180));
        frame.deltas.move.append([0, 0, this.walkSpeed * this._speedMul * dt * alignment]);
    }
}

const tmpCamera = new Camera();
const tmpv = new Vec3();
// Walk mode is only enabled when the scene's horizontal footprint is large
// enough to walk around in. Vertical extent (Y) is irrelevant — a tall but
// narrow scene isn't walkable. Both X and Z ranges must exceed this
// minimum (in metres); below it walk mode is hidden and the viewer falls
// back to fly as the default first-person mode.
const WALK_MIN_HORIZONTAL_RANGE = 5;
const isWalkAllowed = (bbox, collision) => {
    const { x, z } = bbox.halfExtents;
    return !!collision && x * 2 >= WALK_MIN_HORIZONTAL_RANGE && z * 2 >= WALK_MIN_HORIZONTAL_RANGE;
};
const createCamera = (position, target, fov) => {
    const result = new Camera();
    result.look(position, target);
    result.fov = fov;
    return result;
};
const createFrameCamera = (bbox, fov) => {
    const sceneSize = bbox.halfExtents.length();
    const distance = sceneSize / Math.sin(fov / 180 * Math.PI * 0.5);
    return createCamera(new Vec3(2, 1, 2).normalize().mulScalar(distance).add(bbox.center), bbox.center, fov);
};
