/* ===== M09 拾取与调试可视化 =====
 * 物理拆分模块 (M09)
 * 原始范围: index.js 第 86471~88370 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
const SURFACE_GRAY_X = 0.85;
const SURFACE_GRAY_Y = 0.55;
const SURFACE_GRAY_Z = 0.30;
const SURFACE_ALPHA = 0.30;
// Build an unindexed mesh where every triangle has three unique vertices that
// share the triangle's flat face color (tint by dominant axis of the face
// normal, alpha baked in). Per-triangle vertices give the surface a faceted
// look matching the voxel overlay.
//
// `cameraFrameEnabled` controls how the per-vertex color is encoded so the
// overlay looks identical between the WebGL (no CameraFrame) and
// WebGPU (CameraFrame) paths. With CameraFrame on, the engine's
// `gammaCorrectOutput` is a no-op (GAMMA_NONE) and the StandardMaterial
// output lands in the framebuffer as-is — so we feed the raw gray value.
// Without CameraFrame, `gammaCorrectOutput` applies `pow(1/2.2)` to the
// material output, so we feed `pow(gray, 2.2)` here and gamma-correct
// undoes it; the framebuffer ends up storing the same raw gray value.
// Encode the per-triangle gray + alpha into a flat Uint8 RGBA color stream
// (one entry per unwelded vertex, three vertices per triangle). Reuses an
// existing buffer if one is provided so colors can be re-baked when the
// CameraFrame state toggles at runtime (e.g. XR start/end).
const encodeFlatColors = (tris, cameraFrameEnabled, out) => {
    const encode = (v) => Math.round((cameraFrameEnabled ? v : Math.pow(v, 2.2)) * 255);
    const grayX = encode(SURFACE_GRAY_X);
    const grayY = encode(SURFACE_GRAY_Y);
    const grayZ = encode(SURFACE_GRAY_Z);
    const alpha = Math.round(SURFACE_ALPHA * 255);
    const numTris = tris.count;
    const colors = out ?? new Uint8Array(numTris * 12);
    for (let i = 0; i < numTris; i++) {
        const ax = Math.abs(tris.nx[i]);
        const ay = Math.abs(tris.ny[i]);
        const az = Math.abs(tris.nz[i]);
        let gray;
        if (ax > ay && ax > az) {
            gray = grayX;
        }
        else if (ay > az) {
            gray = grayY;
        }
        else {
            gray = grayZ;
        }
        const oc = i * 12;
        for (let j = 0; j < 3; j++) {
            const k = oc + j * 4;
            colors[k] = gray;
            colors[k + 1] = gray;
            colors[k + 2] = gray;
            colors[k + 3] = alpha;
        }
    }
    return colors;
};
const buildFlatMesh = (tris, cameraFrameEnabled) => {
    const numTris = tris.count;
    const flatPositions = new Float32Array(numTris * 9);
    const flatColors = encodeFlatColors(tris, cameraFrameEnabled);
    const flatIndices = new Uint32Array(numTris * 3);
    for (let i = 0; i < numTris; i++) {
        const op = i * 9;
        flatPositions[op] = tris.v0x[i];
        flatPositions[op + 1] = tris.v0y[i];
        flatPositions[op + 2] = tris.v0z[i];
        flatPositions[op + 3] = tris.v1x[i];
        flatPositions[op + 4] = tris.v1y[i];
        flatPositions[op + 5] = tris.v1z[i];
        flatPositions[op + 6] = tris.v2x[i];
        flatPositions[op + 7] = tris.v2y[i];
        flatPositions[op + 8] = tris.v2z[i];
        const oi = i * 3;
        flatIndices[oi] = oi;
        flatIndices[oi + 1] = oi + 1;
        flatIndices[oi + 2] = oi + 2;
    }
    return { flatPositions, flatColors, flatIndices };
};
// Configures a StandardMaterial that emits the per-vertex color directly. The
// depth pre-pass and the color pass use the same configuration (so they
// compile to identical shaders and produce bit-identical depth values for
// FUNC_EQUAL); only their write masks and depth state differ.
const makeSurfaceMaterial = () => {
    const m = new StandardMaterial();
    m.useLighting = false;
    m.useSkybox = false;
    m.useFog = false;
    m.useTonemap = false;
    m.ambient = new Color(0, 0, 0);
    m.diffuse = new Color(0, 0, 0);
    m.specular = new Color(0, 0, 0);
    m.emissive = new Color(1, 1, 1);
    m.emissiveVertexColor = true;
    m.emissiveVertexColorChannel = 'rgb';
    m.opacityVertexColor = true;
    m.opacityVertexColorChannel = 'a';
    m.opacity = 1;
    return m;
};
class MeshDebugOverlay {
    app;
    camera;
    layer;
    entity;
    mesh;
    triangles;
    flatColors;
    materials;
    _enabled = false;
    constructor(app, collision, camera, cameraFrameEnabled) {
        this.app = app;
        this.camera = camera;
        this.triangles = collision.triangles;
        const device = app.graphicsDevice;
        const { flatPositions, flatColors, flatIndices } = buildFlatMesh(this.triangles, cameraFrameEnabled);
        this.flatColors = flatColors;
        const mesh = new Mesh(device);
        mesh.setPositions(flatPositions);
        mesh.setColors32(flatColors);
        mesh.setIndices(flatIndices);
        mesh.update(PRIMITIVE_TRIANGLES);
        mesh.generateWireframe();
        this.mesh = mesh;
        this.layer = new Layer({
            name: 'CollisionOverlay',
            enabled: false,
            clearColorBuffer: false,
            clearDepthBuffer: true,
            opaqueSortMode: SORTMODE_MANUAL,
            transparentSortMode: SORTMODE_MANUAL
        });
        app.scene.layers.push(this.layer);
        camera.camera.layers = [...camera.camera.layers, this.layer.id];
        // Pass 1: depth pre-pass. Color writes masked off so only depth lands
        // in the buffer. Both this and pass 2 use the same depthBias /
        // slopeDepthBias so they write/test identical depth values
        // (FUNC_EQUAL relies on this) while still sitting slightly behind the
        // wireframe lines so pass 3's FUNC_LESSEQUAL passes reliably without
        // z-fighting.
        const depthMaterial = makeSurfaceMaterial();
        depthMaterial.cull = CULLFACE_BACK;
        depthMaterial.blendType = BLEND_NORMAL;
        depthMaterial.depthTest = true;
        depthMaterial.depthWrite = true;
        depthMaterial.depthBias = 1;
        depthMaterial.slopeDepthBias = 1;
        depthMaterial.redWrite = false;
        depthMaterial.greenWrite = false;
        depthMaterial.blueWrite = false;
        depthMaterial.alphaWrite = false;
        depthMaterial.update();
        const depthInstance = new MeshInstance(mesh, depthMaterial);
        depthInstance.drawOrder = 0;
        const depthEntity = new Entity('CollisionDepthPrepass');
        depthEntity.addComponent('render', {
            meshInstances: [depthInstance],
            layers: [this.layer.id]
        });
        // Pass 2: surface color, depth EQUAL. Only the front-most fragment
        // from pass 1 survives, so a single layer of vertex color blends onto
        // the camera target.
        const surfaceMaterial = makeSurfaceMaterial();
        surfaceMaterial.cull = CULLFACE_BACK;
        surfaceMaterial.blendType = BLEND_NORMAL;
        surfaceMaterial.depthTest = true;
        surfaceMaterial.depthFunc = FUNC_EQUAL;
        surfaceMaterial.depthWrite = false;
        surfaceMaterial.depthBias = 1;
        surfaceMaterial.slopeDepthBias = 1;
        surfaceMaterial.update();
        const surfaceInstance = new MeshInstance(mesh, surfaceMaterial);
        surfaceInstance.drawOrder = 1;
        const surfaceEntity = new Entity('CollisionSurface');
        surfaceEntity.addComponent('render', {
            meshInstances: [surfaceInstance],
            layers: [this.layer.id]
        });
        // Pass 3: wireframe — black lines depth-tested against the surface so
        // back-facing edges are hidden. BLEND_NORMAL with opacity = 1 looks
        // opaque but routes through the same transparent render action as the
        // other two passes, keeping all three under one depth clear.
        const wireframeMaterial = new StandardMaterial();
        wireframeMaterial.useLighting = false;
        wireframeMaterial.useSkybox = false;
        wireframeMaterial.useFog = false;
        wireframeMaterial.useTonemap = false;
        wireframeMaterial.ambient = new Color(0, 0, 0);
        wireframeMaterial.diffuse = new Color(0, 0, 0);
        wireframeMaterial.specular = new Color(0, 0, 0);
        wireframeMaterial.emissive = new Color(0, 0, 0);
        wireframeMaterial.opacity = 1;
        wireframeMaterial.blendType = BLEND_NORMAL;
        wireframeMaterial.depthTest = true;
        wireframeMaterial.depthFunc = FUNC_LESSEQUAL;
        wireframeMaterial.depthWrite = false;
        wireframeMaterial.cull = CULLFACE_NONE;
        wireframeMaterial.update();
        const wireframeInstance = new MeshInstance(mesh, wireframeMaterial);
        wireframeInstance.drawOrder = 2;
        const wireframeEntity = new Entity('CollisionWireframe');
        wireframeEntity.addComponent('render', {
            meshInstances: [wireframeInstance],
            layers: [this.layer.id]
        });
        wireframeEntity.render.renderStyle = RENDERSTYLE_WIREFRAME;
        this.materials = [depthMaterial, surfaceMaterial, wireframeMaterial];
        this.entity = new Entity('MeshCollisionDebug');
        this.entity.addChild(depthEntity);
        this.entity.addChild(surfaceEntity);
        this.entity.addChild(wireframeEntity);
        this.entity.enabled = false;
        app.root.addChild(this.entity);
    }
    set enabled(value) {
        this._enabled = value;
        this.entity.enabled = value;
        // Disable the layer too — otherwise its render actions still execute
        // each frame and the per-layer `clearDepthBuffer` would wipe depth
        // even when no overlay meshes are submitted.
        this.layer.enabled = value;
    }
    get enabled() {
        return this._enabled;
    }
    /**
     * Re-bake and re-upload the per-vertex colors so the overlay stays
     * correct if CameraFrame is destroyed or recreated at runtime (the
     * gamma path differs between the two states).
     *
     * @param cameraFrameEnabled - whether CameraFrame is currently active.
     */
    setCameraFrameEnabled(cameraFrameEnabled) {
        encodeFlatColors(this.triangles, cameraFrameEnabled, this.flatColors);
        this.mesh.setColors32(this.flatColors);
        this.mesh.update(PRIMITIVE_TRIANGLES);
    }
    destroy() {
        // Entity.destroy() removes child entities and tears down their render
        // components, which destroy the MeshInstances and decref the shared
        // Mesh (the last decref destroys its GPU buffers). Materials are not
        // owned by MeshInstance so destroy them explicitly here.
        this.entity?.destroy();
        for (const m of this.materials)
            m.destroy();
        this.materials.length = 0;
        this.app.scene.layers.remove(this.layer);
        this.camera.camera.layers = this.camera.camera.layers.filter(id => id !== this.layer.id);
    }
}

const SVGNS = 'http://www.w3.org/2000/svg';
const NUM_SAMPLES = 12;
const BASE_OUTER_RADIUS = 0.2;
const INNER_OUTER_RATIO = 0.17 / 0.2;
// Screen-space diameter (in CSS pixels) used for both hover and target
// rings when the scene isn't walk-sized. Walk-sized scenes render
// world-space (BASE_OUTER_RADIUS) so the ring orients to the surface and
// reads as a physical footprint; smaller scenes (or no collision) fall
// back to a fixed pixel size, which keeps the ring legible when 0.2 world
// units would eat too much of the scene. Selection happens in
// screenPixelsForRing(), keyed on state.walkAllowed.
const SCREEN_OUTER_PIXELS = 48;
const BEZIER_K = 1 / 6;
const NORMAL_SMOOTH_FACTOR = 0.25;
const NORMAL_SNAP_ANGLE = Math.PI / 4;
const NORMAL_EPSILON$1 = 1e-6;
const createNormalSnapDirections = () => {
    const result = [];
    for (let pitchStep = -2; pitchStep <= 2; pitchStep++) {
        const pitch = pitchStep * NORMAL_SNAP_ANGLE;
        const cp = Math.cos(pitch);
        const sy = Math.sin(pitch);
        if (Math.abs(cp) <= NORMAL_EPSILON$1) {
            result.push(new Vec3(0, sy > 0 ? 1 : -1, 0));
            continue;
        }
        for (let yawStep = 0; yawStep < 8; yawStep++) {
            const yaw = yawStep * NORMAL_SNAP_ANGLE;
            result.push(new Vec3(Math.cos(yaw) * cp, sy, Math.sin(yaw) * cp));
        }
    }
    return result;
};
const NORMAL_SNAP_DIRECTIONS = createNormalSnapDirections();
const snapNormal = (nx, ny, nz, out) => {
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len <= NORMAL_EPSILON$1) {
        return out.set(0, 1, 0);
    }
    const invLen = 1 / len;
    const x = nx * invLen;
    const y = ny * invLen;
    const z = nz * invLen;
    let best = NORMAL_SNAP_DIRECTIONS[0];
    let bestDot = -Infinity;
    for (let i = 0; i < NORMAL_SNAP_DIRECTIONS.length; i++) {
        const candidate = NORMAL_SNAP_DIRECTIONS[i];
        const dot = candidate.x * x + candidate.y * y + candidate.z * z;
        if (dot > bestDot) {
            bestDot = dot;
            best = candidate;
        }
    }
    return out.copy(best);
};
const tmpV = new Vec3();
const tmpScreen = new Vec3();
const tangent = new Vec3();
const bitangent = new Vec3();
const worldPt = new Vec3();
const up = new Vec3(0, 1, 0);
const right = new Vec3(1, 0, 0);
// Compute the world-space radius such that a circle at `pos` projects to a
// ring of `pixelDiameter` on screen. Used by the no-collision sizing path
// (see screenPixelsForRing) to keep a constant on-screen diameter
// regardless of camera distance.
const worldRadiusForPixels = (camera, canvasHeight, pos, pixelDiameter) => {
    const cam = camera.camera;
    if (cam.projection === PROJECTION_ORTHOGRAPHIC) {
        return pixelDiameter * cam.orthoHeight / canvasHeight;
    }
    const camPos = camera.getPosition();
    const dx = pos.x - camPos.x;
    const dy = pos.y - camPos.y;
    const dz = pos.z - camPos.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const halfFovTan = Math.tan(cam.fov * Math.PI / 360);
    return pixelDiameter * distance * halfFovTan / canvasHeight;
};
const buildBezierRing = (sx, sy) => {
    const n = sx.length;
    let p = `M${sx[0].toFixed(1)},${sy[0].toFixed(1)}`;
    for (let i = 0; i < n; i++) {
        const i0 = (i - 1 + n) % n;
        const i1 = i;
        const i2 = (i + 1) % n;
        const i3 = (i + 2) % n;
        const cp1x = sx[i1] + (sx[i2] - sx[i0]) * BEZIER_K;
        const cp1y = sy[i1] + (sy[i2] - sy[i0]) * BEZIER_K;
        const cp2x = sx[i2] - (sx[i3] - sx[i1]) * BEZIER_K;
        const cp2y = sy[i2] - (sy[i3] - sy[i1]) * BEZIER_K;
        p += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${sx[i2].toFixed(1)},${sy[i2].toFixed(1)}`;
    }
    return `${p} Z`;
};
class CursorRing {
    path;
    svg;
    canvas;
    camera;
    smoothing;
    smoothNx = 0;
    smoothNy = 1;
    smoothNz = 0;
    hasSmoothedNormal = false;
    outerX = new Float64Array(NUM_SAMPLES);
    outerY = new Float64Array(NUM_SAMPLES);
    innerX = new Float64Array(NUM_SAMPLES);
    innerY = new Float64Array(NUM_SAMPLES);
    constructor(svg, canvas, camera, smoothing) {
        this.svg = svg;
        this.canvas = canvas;
        this.camera = camera;
        this.smoothing = smoothing;
        this.path = document.createElementNS(SVGNS, 'path');
        this.path.setAttribute('fill', 'white');
        this.path.setAttribute('fill-opacity', '0.6');
        this.path.setAttribute('fill-rule', 'evenodd');
        this.path.setAttribute('stroke', 'none');
        this.path.style.display = 'none';
        svg.appendChild(this.path);
    }
    projectCircle(px, py, pz, nx, ny, nz, radius, outX, outY) {
        const normal = tmpV.set(nx, ny, nz);
        if (Math.abs(normal.y) < 0.99) {
            tangent.cross(normal, up).normalize();
        }
        else {
            tangent.cross(normal, right).normalize();
        }
        bitangent.cross(normal, tangent);
        const cam = this.camera.camera;
        const angleStep = (2 * Math.PI) / NUM_SAMPLES;
        for (let i = 0; i < NUM_SAMPLES; i++) {
            const theta = i * angleStep;
            const ct = Math.cos(theta);
            const st = Math.sin(theta);
            const tx = ct * tangent.x + st * bitangent.x;
            const ty = ct * tangent.y + st * bitangent.y;
            const tz = ct * tangent.z + st * bitangent.z;
            worldPt.set(px + tx * radius, py + ty * radius, pz + tz * radius);
            cam.worldToScreen(worldPt, tmpScreen);
            outX[i] = tmpScreen.x;
            outY[i] = tmpScreen.y;
        }
    }
    // screenPixels: null → world-space ring (fixed world radius, shrinks
    // with distance); number → constant on-screen diameter in CSS pixels.
    render(pos, normal, screenPixels) {
        snapNormal(normal.x, normal.y, normal.z, tmpV);
        let nx = tmpV.x;
        let ny = tmpV.y;
        let nz = tmpV.z;
        if (this.smoothing) {
            if (this.hasSmoothedNormal) {
                const t = NORMAL_SMOOTH_FACTOR;
                nx = this.smoothNx + (nx - this.smoothNx) * t;
                ny = this.smoothNy + (ny - this.smoothNy) * t;
                nz = this.smoothNz + (nz - this.smoothNz) * t;
                const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
                if (len > 1e-6) {
                    const invLen = 1.0 / len;
                    nx *= invLen;
                    ny *= invLen;
                    nz *= invLen;
                }
            }
            this.smoothNx = nx;
            this.smoothNy = ny;
            this.smoothNz = nz;
            this.hasSmoothedNormal = true;
        }
        const outerRadius = screenPixels !== null ?
            worldRadiusForPixels(this.camera, this.canvas.clientHeight || 1, pos, screenPixels) :
            BASE_OUTER_RADIUS;
        const innerRadius = outerRadius * INNER_OUTER_RATIO;
        this.projectCircle(pos.x, pos.y, pos.z, nx, ny, nz, outerRadius, this.outerX, this.outerY);
        this.projectCircle(pos.x, pos.y, pos.z, nx, ny, nz, innerRadius, this.innerX, this.innerY);
        this.path.setAttribute('d', `${buildBezierRing(this.outerX, this.outerY)} ${buildBezierRing(this.innerX, this.innerY)}`);
        this.path.style.display = '';
        this.svg.style.display = '';
    }
    hide() {
        this.path.style.display = 'none';
        this.hasSmoothedNormal = false;
    }
}
class NavCursor {
    svg;
    hoverRing;
    targetRing;
    camera;
    collision;
    canvas;
    state;
    app;
    onPrerender;
    // True when the hover ring should track the pointer. Only walk mode
    // (with mouse navigation, not gaming controls) shows the hover ring;
    // fly/orbit only show the target ring on click.
    hoverActive = false;
    navigating = false;
    targetPos = null;
    targetNormal = null;
    targetMode = null;
    onPointerMove;
    onPointerLeave;
    collisionTarget = {
        position: new Vec3(),
        normal: new Vec3()
    };
    constructor(app, camera, collision, events, state) {
        this.camera = camera;
        this.collision = collision;
        this.canvas = app.graphicsDevice.canvas;
        this.state = state;
        this.app = app;
        this.svg = document.createElementNS(SVGNS, 'svg');
        this.svg.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:1';
        this.canvas.parentElement.appendChild(this.svg);
        this.hoverRing = new CursorRing(this.svg, this.canvas, camera, true);
        this.targetRing = new CursorRing(this.svg, this.canvas, camera, false);
        this.svg.style.display = 'none';
        this.onPointerMove = (e) => {
            if (e.pointerType === 'touch' || e.buttons) {
                this.hoverRing.hide();
                return;
            }
            this.updateCursor(e.offsetX, e.offsetY);
        };
        this.onPointerLeave = () => {
            this.hoverRing.hide();
        };
        this.canvas.addEventListener('pointermove', this.onPointerMove);
        this.canvas.addEventListener('pointerleave', this.onPointerLeave);
        const updateActive = () => {
            // Hover ring only in walk mode with mouse navigation. Gaming
            // controls use pointer-lock and don't need a hover preview.
            this.hoverActive = state.cameraMode === 'walk' && !state.gamingControls;
            this.hoverRing.hide();
            if (this.targetMode && this.targetMode !== state.cameraMode) {
                this.navigating = false;
                this.clearTarget();
            }
        };
        events.on('cameraMode:changed', updateActive);
        events.on('inputMode:changed', updateActive);
        events.on('gamingControls:changed', updateActive);
        events.on('navigateTo', () => {
            this.navigating = true;
            this.hoverRing.hide();
        });
        events.on('navigateCancel', () => {
            this.navigating = false;
            this.clearTarget();
        });
        events.on('navigateComplete', () => {
            this.navigating = false;
            this.clearTarget();
        });
        events.on('navTarget:set', (pos, normal) => {
            const mode = state.cameraMode === 'walk' || state.cameraMode === 'fly' ?
                state.cameraMode : 'walk';
            this.setTarget(pos, normal, mode);
        });
        events.on('navTarget:clear', () => {
            this.clearTarget();
        });
        events.on('orbitTarget:set', (pos, normal) => {
            this.navigating = false;
            this.setTarget(pos, normal, 'orbit');
        });
        events.on('orbitTarget:clear', () => {
            if (this.targetMode === 'orbit') {
                this.clearTarget();
            }
        });
        this.onPrerender = () => {
            this.updateTarget();
        };
        app.on('prerender', this.onPrerender);
        updateActive();
    }
    // Ring sizing is per-scene: walk-sized scenes (collision present and
    // bbox large enough — same predicate as walk mode) get world-space
    // rings, which read as physical footprints on the surface with visible
    // orientation. Smaller scenes or scenes without collision use a fixed
    // screen-pixel ring — 0.2 world units would dominate a small scene,
    // and the pick already falls back to splat depth without collision.
    screenPixelsForRing() {
        return this.state.walkAllowed ? null : SCREEN_OUTER_PIXELS;
    }
    setTarget(pos, normal, mode) {
        this.targetPos = pos.clone();
        this.targetNormal = normal.clone();
        this.targetMode = mode;
        this.hoverRing.hide();
        this.targetRing.hide();
    }
    clearTarget() {
        this.targetPos = null;
        this.targetNormal = null;
        this.targetMode = null;
        this.targetRing.hide();
    }
    pickCollision(offsetX, offsetY) {
        if (!this.collision) {
            return null;
        }
        const { camera, collision } = this;
        const cameraPos = camera.getPosition();
        camera.camera.screenToWorld(offsetX, offsetY, 1.0, tmpV);
        tmpV.sub(cameraPos).normalize();
        const hit = collision.queryRay(cameraPos.x, cameraPos.y, cameraPos.z, tmpV.x, tmpV.y, tmpV.z, camera.camera.farClip);
        if (!hit) {
            return null;
        }
        const sn = collision.querySurfaceNormal(hit.x, hit.y, hit.z, tmpV.x, tmpV.y, tmpV.z);
        this.collisionTarget.position.set(hit.x, hit.y, hit.z);
        this.collisionTarget.normal.set(sn.nx, sn.ny, sn.nz);
        return this.collisionTarget;
    }
    updateCursor(offsetX, offsetY) {
        if (!this.hoverActive || this.navigating) {
            this.hoverRing.hide();
            return;
        }
        const target = this.pickCollision(offsetX, offsetY);
        if (!target) {
            this.hoverRing.hide();
            return;
        }
        this.hoverRing.render(target.position, target.normal, this.screenPixelsForRing());
    }
    updateTarget() {
        if (!this.targetPos || !this.targetNormal || !this.targetMode) {
            return;
        }
        const camPos = this.camera.getPosition();
        const dist = camPos.distance(this.targetPos);
        if (this.targetMode !== 'orbit' && dist < 2.0) {
            this.targetRing.hide();
            return;
        }
        this.targetRing.render(this.targetPos, this.targetNormal, this.screenPixelsForRing());
    }
    destroy() {
        this.app.off('prerender', this.onPrerender);
        this.canvas.removeEventListener('pointermove', this.onPointerMove);
        this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
        this.svg.remove();
    }
}

/**
 * World picking for splat scenes.
 *
 * Uses a custom `pickPS` / `gsplatPS` patch plus `RGBA16F` alpha-weighted depth accumulation,
 * because the stock pick pass encodes splat IDs / last-fragment depth rather than expected depth.
 */
// Override global picking to pack alpha-weighted splat depth instead of meshInstance id.
const pickDepthGlsl = /* glsl */ `
vec4 encodePickOutput(uint id) {
    const vec4 inv = vec4(1.0 / 255.0);
    const uvec4 shifts = uvec4(16, 8, 0, 24);
    uvec4 col = (uvec4(id) >> shifts) & uvec4(0xff);
    return vec4(col) * inv;
}

#ifdef GSPLAT_PICK_DEPTH
    #ifndef CAMERAPLANES
        #define CAMERAPLANES
        uniform vec4 camera_params; // x: 1/far, y: far, z: near, w: isOrtho
    #endif

    vec4 getPickOutput() {
        float normalizedDepth;
        if (camera_params.w > 0.5) {
            normalizedDepth = gl_FragCoord.z;
        } else {
            float linearDepth = 1.0 / gl_FragCoord.w;
            normalizedDepth = (linearDepth - camera_params.z) / (camera_params.y - camera_params.z);
        }

        return vec4(gaussianColor.a * normalizedDepth, 0.0, 0.0, gaussianColor.a);
    }
#else
    #ifndef PICK_CUSTOM_ID
        uniform uint meshInstanceId;

        vec4 getPickOutput() {
            return encodePickOutput(meshInstanceId);
        }
    #endif
#endif

#ifdef DEPTH_PICK_PASS
    #include "floatAsUintPS"
    #ifndef CAMERAPLANES
        #define CAMERAPLANES
        uniform vec4 camera_params; // x: 1/far, y: far, z: near, w: isOrtho
    #endif

    vec4 getPickDepth() {
        float linearDepth;
        if (camera_params.w > 0.5) {
            linearDepth = gl_FragCoord.z;
        } else {
            float viewDist = 1.0 / gl_FragCoord.w;
            linearDepth = (viewDist - camera_params.z) / (camera_params.y - camera_params.z);
        }
        return float2uint(linearDepth);
    }
#endif
`;
const pickDepthWgsl = /* wgsl */ `
fn encodePickOutput(id: u32) -> vec4f {
    let inv: vec4f = vec4f(1.0 / 255.0);
    let shifts: vec4u = vec4u(16u, 8u, 0u, 24u);
    let col: vec4u = (vec4u(id) >> shifts) & vec4u(0xffu);
    return vec4f(col) * inv;
}

#ifdef GSPLAT_PICK_DEPTH
    #ifndef CAMERAPLANES
        #define CAMERAPLANES
        uniform camera_params: vec4f; // x: 1/far, y: far, z: near, w: isOrtho
    #endif

    fn getPickOutput() -> vec4f {
        var normalizedDepth: f32;
        if (uniform.camera_params.w > 0.5) {
            normalizedDepth = pcPosition.z;
        } else {
            let linearDepth = 1.0 / pcPosition.w;
            normalizedDepth = (linearDepth - uniform.camera_params.z) / (uniform.camera_params.y - uniform.camera_params.z);
        }

        let a = f32(gaussianColor.a);
        return vec4f(a * normalizedDepth, 0.0, 0.0, a);
    }
#else
    #ifndef PICK_CUSTOM_ID
        uniform meshInstanceId: u32;

        fn getPickOutput() -> vec4f {
            return encodePickOutput(uniform.meshInstanceId);
        }
    #endif
#endif

#ifdef DEPTH_PICK_PASS
    #include "floatAsUintPS"
    #ifndef CAMERAPLANES
        #define CAMERAPLANES
        uniform camera_params: vec4f; // x: 1/far, y: far, z: near, w: isOrtho
    #endif

    fn getPickDepth() -> vec4f {
        var linearDepth: f32;
        if (uniform.camera_params.w > 0.5) {
            linearDepth = pcPosition.z;
        } else {
            let viewDist = 1.0 / pcPosition.w;
            linearDepth = (viewDist - uniform.camera_params.z) / (uniform.camera_params.y - uniform.camera_params.z);
        }
        return float2uint(linearDepth);
    }
#endif
`;
const pickPassChunkInjected = [
    '#ifdef PICK_PASS',
    '    #define GSPLAT_PICK_DEPTH',
    '    #include "pickPS"',
    '#endif'
].join('\n');
const safeChunkReplace = (s, find, repl) => {
    const out = s.replace(find, repl);
    if (out === s) {
        throw new Error('picker: engine gsplat/pick chunk patch failed (engine version mismatch?)');
    }
    return out;
};
const patchGsplatPickGlsl = (chunk) => {
    return safeChunkReplace(safeChunkReplace(chunk, /#ifdef PICK_PASS\s*#include "pickPS"\s*#endif/, pickPassChunkInjected), 'pcFragColor0 = encodePickOutput(vPickId);', 'pcFragColor0 = getPickOutput();');
};
const patchGsplatPickWgsl = (chunk) => {
    return safeChunkReplace(safeChunkReplace(chunk, /#ifdef PICK_PASS\s*#include "pickPS"\s*#endif/, pickPassChunkInjected), 'output.color = encodePickOutput(vPickId);', 'output.color = getPickOutput();');
};
/** Per-device original chunk strings + refcount so we can restore after the last Picker releases. */
const pickerShaderPatchState = new WeakMap();
const vec4 = new Vec4();
const viewProjMat = new Mat4();
const clearColor = new Color(0, 0, 0, 1);
const NORMAL_EPSILON = 1e-12;
const NORMAL_DEGENERATE_EPSILON = 1e-20;
// Sampling for the surface-normal estimator runs on a circular footprint of
// fixed *world* radius, projected to pixels at the picked-point's depth.
// Keeping the world area constant means adjacent cursor positions sample
// almost the same world cluster, which stabilises the plane fit. The pixel
// radius is clamped so distant picks still get enough samples and very-close
// picks don't blow the block read.
const NORMAL_SAMPLE_WORLD_RADIUS = 0.2;
const NORMAL_SAMPLE_MIN_PX = 6;
const NORMAL_SAMPLE_MAX_PX = 48;
const NORMAL_RING_FRACTIONS = [0.3, 0.55, 0.8, 1.0];
const NORMAL_OUTLIER_THRESHOLD = 2.5;
const NORMAL_SAMPLE_DIRECTIONS = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1]
];
// Shared buffer for half-to-float conversion
const float32 = new Float32Array(1);
const uint32 = new Uint32Array(float32.buffer);
// Convert 16-bit half-float to 32-bit float using bit manipulation.
const half2Float = (h) => {
    const sign = (h & 0x8000) << 16;
    const exponent = (h & 0x7C00) >> 10;
    const mantissa = h & 0x03FF;
    if (exponent === 0) {
        if (mantissa === 0) {
            uint32[0] = sign;
        }
        else {
            let e = -1;
            let m = mantissa;
            do {
                e++;
                m <<= 1;
            } while ((m & 0x0400) === 0);
            uint32[0] = sign | ((127 - 15 - e) << 23) | ((m & 0x03FF) << 13);
        }
    }
    else if (exponent === 31) {
        uint32[0] = sign | 0x7F800000 | (mantissa << 13);
    }
    else {
        uint32[0] = sign | ((exponent + 127 - 15) << 23) | (mantissa << 13);
    }
    return float32[0];
};
const registerPickerShaderPatches = (app) => {
    const device = app.graphicsDevice;
    const existing = pickerShaderPatchState.get(device);
    if (existing) {
        existing.refCount++;
        return;
    }
    const glslChunks = ShaderChunks.get(device, 'glsl');
    const wgslChunks = ShaderChunks.get(device, 'wgsl');
    const glslPickPS = glslChunks.get('pickPS');
    const glslGsplatPS = glslChunks.get('gsplatPS');
    const wgslPickPS = wgslChunks.get('pickPS');
    const wgslGsplatPS = wgslChunks.get('gsplatPS');
    // Patch strings before mutating ShaderChunks so engine mismatches leave globals untouched.
    const patchedGlslGsplatPS = patchGsplatPickGlsl(glslGsplatPS);
    const patchedWgslGsplatPS = patchGsplatPickWgsl(wgslGsplatPS);
    const state = {
        glslPickPS,
        glslGsplatPS,
        wgslPickPS,
        wgslGsplatPS,
        refCount: 1
    };
    pickerShaderPatchState.set(device, state);
    glslChunks.set('pickPS', pickDepthGlsl);
    wgslChunks.set('pickPS', pickDepthWgsl);
    glslChunks.set('gsplatPS', patchedGlslGsplatPS);
    wgslChunks.set('gsplatPS', patchedWgslGsplatPS);
};
const unregisterPickerShaderPatches = (app) => {
    const device = app.graphicsDevice;
    const state = pickerShaderPatchState.get(device);
    if (!state) {
        return;
    }
    state.refCount--;
    if (state.refCount > 0) {
        return;
    }
    const glslChunks = ShaderChunks.get(device, 'glsl');
    const wgslChunks = ShaderChunks.get(device, 'wgsl');
    glslChunks.set('pickPS', state.glslPickPS);
    glslChunks.set('gsplatPS', state.glslGsplatPS);
    wgslChunks.set('pickPS', state.wgslPickPS);
    wgslChunks.set('gsplatPS', state.wgslGsplatPS);
    pickerShaderPatchState.delete(device);
};
const createPickCameraSnapshot = () => ({
    position: new Vec3(),
    viewMatrix: new Mat4(),
    projectionMatrix: new Mat4(),
    nearClip: 0,
    farClip: 0,
    projection: 0
});
const captureCameraSnapshot = (camera, out) => {
    const cam = camera.camera;
    out.position.copy(camera.getPosition());
    out.viewMatrix.copy(cam.viewMatrix);
    out.projectionMatrix.copy(cam.projectionMatrix);
    out.nearClip = cam.nearClip;
    out.farClip = cam.farClip;
    out.projection = cam.projection;
};
const getWorldPoint = (camera, x, y, width, height, normalizedDepth, out) => {
    if (!Number.isFinite(normalizedDepth) || normalizedDepth < 0 || normalizedDepth > 1) {
        return null;
    }
    const { farClip: far, nearClip: near } = camera;
    const ndcDepth = camera.projection === PROJECTION_ORTHOGRAPHIC ?
        normalizedDepth :
        far * normalizedDepth / (normalizedDepth * (far - near) + near);
    viewProjMat.mul2(camera.projectionMatrix, camera.viewMatrix).invert();
    vec4.set(x / width * 2 - 1, (1 - y / height) * 2 - 1, ndcDepth * 2 - 1, 1);
    viewProjMat.transformVec4(vec4, vec4);
    if (!Number.isFinite(vec4.w) || Math.abs(vec4.w) < 1e-8) {
        return null;
    }
    vec4.mulScalar(1 / vec4.w);
    if (!Number.isFinite(vec4.x) || !Number.isFinite(vec4.y) || !Number.isFinite(vec4.z)) {
        return null;
    }
    return (out ?? new Vec3()).set(vec4.x, vec4.y, vec4.z);
};
const setCameraFacingNormal = (cameraPosition, position, normal) => {
    normal.sub2(cameraPosition, position);
    const len = normal.length();
    if (len > 1e-6) {
        normal.mulScalar(1 / len);
    }
    else {
        normal.set(0, 1, 0);
    }
    return normal;
};
// Project a world-space radius around `pos` to its on-screen pixel radius for
// the given camera. Uses the projection matrix's [1][1] entry (= 1/tan(fov/2)
// for perspective, = 1/orthoHeight for orthographic) so we don't need fov or
// orthoHeight on the snapshot.
const worldRadiusToPixelRadius = (cam, pos, canvasHeight, worldRadius) => {
    const projY = cam.projectionMatrix.data[5];
    if (cam.projection === PROJECTION_ORTHOGRAPHIC) {
        return worldRadius * projY * canvasHeight / 2;
    }
    const dx = pos.x - cam.position.x;
    const dy = pos.y - cam.position.y;
    const dz = pos.z - cam.position.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance < 1e-6)
        return Infinity;
    return worldRadius * projY * canvasHeight / (2 * distance);
};
// Single least-squares plane fit through a cluster of 3D points. The normal
// is the eigenvector of the smallest eigenvalue of the points' 3x3 covariance
// matrix, computed in closed form (analytic eigendecomposition for 3x3
// symmetric, Smith 1961). Returns null on degenerate input.
const fitPlaneOnce = (points) => {
    const n = points.length;
    if (n < 3)
        return null;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) {
        cx += points[i].x;
        cy += points[i].y;
        cz += points[i].z;
    }
    cx /= n;
    cy /= n;
    cz /= n;
    let cxx = 0, cxy = 0, cxz = 0, cyy = 0, cyz = 0, czz = 0;
    for (let i = 0; i < n; i++) {
        const dx = points[i].x - cx;
        const dy = points[i].y - cy;
        const dz = points[i].z - cz;
        cxx += dx * dx;
        cxy += dx * dy;
        cxz += dx * dz;
        cyy += dy * dy;
        cyz += dy * dz;
        czz += dz * dz;
    }
    const q = (cxx + cyy + czz) / 3;
    const a = cxx - q, b = cyy - q, c = czz - q;
    const p2 = a * a + b * b + c * c + 2 * (cxy * cxy + cxz * cxz + cyz * cyz);
    if (p2 < NORMAL_DEGENERATE_EPSILON)
        return null;
    const p = Math.sqrt(p2 / 6);
    const inv = 1 / p;
    const Bxx = a * inv, Bxy = cxy * inv, Bxz = cxz * inv;
    const Byy = b * inv, Byz = cyz * inv, Bzz = c * inv;
    const detB = Bxx * (Byy * Bzz - Byz * Byz) -
        Bxy * (Bxy * Bzz - Byz * Bxz) +
        Bxz * (Bxy * Byz - Byy * Bxz);
    const r = Math.max(-1, Math.min(1, detB / 2));
    const phi = Math.acos(r) / 3;
    const lambdaMin = q + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
    const Mxx = cxx - lambdaMin, Myy = cyy - lambdaMin, Mzz = czz - lambdaMin;
    const v1x = cxy * cyz - cxz * Myy;
    const v1y = cxz * cxy - Mxx * cyz;
    const v1z = Mxx * Myy - cxy * cxy;
    const v2x = cxy * Mzz - cxz * cyz;
    const v2y = cxz * cxz - Mxx * Mzz;
    const v2z = Mxx * cyz - cxy * cxz;
    const v3x = Myy * Mzz - cyz * cyz;
    const v3y = cyz * cxz - cxy * Mzz;
    const v3z = cxy * cyz - Myy * cxz;
    const l1 = v1x * v1x + v1y * v1y + v1z * v1z;
    const l2 = v2x * v2x + v2y * v2y + v2z * v2z;
    const l3 = v3x * v3x + v3y * v3y + v3z * v3z;
    let vx, vy, vz, lSq;
    if (l1 >= l2 && l1 >= l3) {
        vx = v1x;
        vy = v1y;
        vz = v1z;
        lSq = l1;
    }
    else if (l2 >= l3) {
        vx = v2x;
        vy = v2y;
        vz = v2z;
        lSq = l2;
    }
    else {
        vx = v3x;
        vy = v3y;
        vz = v3z;
        lSq = l3;
    }
    if (lSq < NORMAL_EPSILON)
        return null;
    const invLen = 1 / Math.sqrt(lSq);
    return { cx, cy, cz, vx: vx * invLen, vy: vy * invLen, vz: vz * invLen };
};
// Two-pass plane fit: first pass on all points, then drop points whose
// distance from the fitted plane exceeds NORMAL_OUTLIER_THRESHOLD * the mean
// residual, refit on the inliers. Sign-flips the result toward toCamera so
// the cursor's tangent basis stays consistent. Returns false on degenerate
// input (fewer than 3 points, collinear/coincident samples).
const fitPlaneNormal = (points, toCamera, outNormal) => {
    const first = fitPlaneOnce(points);
    if (!first)
        return false;
    let residualSum = 0;
    for (let i = 0; i < points.length; i++) {
        const dx = points[i].x - first.cx;
        const dy = points[i].y - first.cy;
        const dz = points[i].z - first.cz;
        residualSum += Math.abs(dx * first.vx + dy * first.vy + dz * first.vz);
    }
    const threshold = (residualSum / points.length) * NORMAL_OUTLIER_THRESHOLD;
    const inliers = [];
    for (let i = 0; i < points.length; i++) {
        const dx = points[i].x - first.cx;
        const dy = points[i].y - first.cy;
        const dz = points[i].z - first.cz;
        if (Math.abs(dx * first.vx + dy * first.vy + dz * first.vz) <= threshold) {
            inliers.push(points[i]);
        }
    }
    let result = first;
    if (inliers.length >= 3 && inliers.length < points.length) {
        const refined = fitPlaneOnce(inliers);
        if (refined)
            result = refined;
    }
    let { vx, vy, vz } = result;
    if (vx * toCamera.x + vy * toCamera.y + vz * toCamera.z < 0) {
        vx = -vx;
        vy = -vy;
        vz = -vz;
    }
    outNormal.set(vx, vy, vz);
    return true;
};
class Picker {
    pick;
    pickSurface;
    release;
    constructor(app, camera) {
        const { graphicsDevice } = app;
        let accumBuffer;
        let accumTarget;
        let accumPass;
        let chunksPatched = false;
        let pickQueue = Promise.resolve();
        let cacheValid = false;
        let cacheWidth = 0;
        let cacheHeight = 0;
        const cacheCamera = createPickCameraSnapshot();
        const initRasterAccum = (width, height) => {
            accumBuffer = new Texture(graphicsDevice, {
                format: PIXELFORMAT_RGBA16F,
                width,
                height,
                mipmaps: false,
                minFilter: FILTER_NEAREST,
                magFilter: FILTER_NEAREST,
                addressU: ADDRESS_CLAMP_TO_EDGE,
                addressV: ADDRESS_CLAMP_TO_EDGE,
                name: 'picker-accum'
            });
            accumTarget = new RenderTarget({
                colorBuffer: accumBuffer,
                depth: false // not needed — gaussians are rendered back to front
            });
            accumPass = new RenderPassPicker(graphicsDevice, app.renderer);
            // RGB: additive depth accumulation. Alpha: multiplicative transmittance.
            accumPass.blendState = new BlendState(true, BLENDEQUATION_ADD, BLENDMODE_ONE, BLENDMODE_ONE_MINUS_SRC_ALPHA, BLENDEQUATION_ADD, BLENDMODE_ZERO, BLENDMODE_ONE_MINUS_SRC_ALPHA);
        };
        const readTexture = (texture, x, y, target) => {
            const texY = graphicsDevice.isWebGL2 ? target.height - y - 1 : y;
            return texture.read(x, texY, 1, 1, {
                renderTarget: target,
                immediate: true
            });
        };
        const updateCache = (width, height) => {
            captureCameraSnapshot(camera, cacheCamera);
            cacheWidth = width;
            cacheHeight = height;
        };
        const cameraMatches = (width, height) => {
            const cam = camera.camera;
            return cacheValid &&
                cacheWidth === width &&
                cacheHeight === height &&
                cacheCamera.viewMatrix.equals(cam.viewMatrix) &&
                cacheCamera.projectionMatrix.equals(cam.projectionMatrix) &&
                cacheCamera.nearClip === cam.nearClip &&
                cacheCamera.farClip === cam.farClip &&
                cacheCamera.projection === cam.projection;
        };
        const getCacheCameraSnapshot = () => {
            const snapshot = createPickCameraSnapshot();
            snapshot.position.copy(cacheCamera.position);
            snapshot.viewMatrix.copy(cacheCamera.viewMatrix);
            snapshot.projectionMatrix.copy(cacheCamera.projectionMatrix);
            snapshot.nearClip = cacheCamera.nearClip;
            snapshot.farClip = cacheCamera.farClip;
            snapshot.projection = cacheCamera.projection;
            return snapshot;
        };
        const readRasterBlock = async (blockX, blockY, blockWidth, blockHeight, viewportWidth, viewportHeight, pickCamera) => {
            const texY = graphicsDevice.isWebGL2 ? accumTarget.height - blockY - blockHeight : blockY;
            const pixels = await accumBuffer.read(blockX, texY, blockWidth, blockHeight, {
                renderTarget: accumTarget,
                immediate: true
            });
            // ★ PATCH(2026-09-05)：整块像素一次性解码（alpha + 归一化深度），供「中位可见深度」
            //   拾取与法线环采样共用；矩阵求逆只做一次（原实现 getWorldPoint 每像素求逆）。
            const num = blockWidth * blockHeight;
            const alphas = new Float32Array(num);
            const depths = new Float32Array(num);
            for (let i = 0; i < num; i++) {
                const r = half2Float(pixels[i * 4]);
                const transmittance = half2Float(pixels[i * 4 + 3]);
                const alpha = 1 - transmittance;
                if (Number.isFinite(r) && Number.isFinite(alpha) && alpha >= 1e-6) {
                    alphas[i] = alpha;
                    depths[i] = r / alpha;
                }
            }
            const { nearClip: near, farClip: far } = pickCamera;
            viewProjMat.mul2(pickCamera.projectionMatrix, pickCamera.viewMatrix).invert();
            const unproject = (x, y, normalizedDepth, out) => {
                if (!Number.isFinite(normalizedDepth) || normalizedDepth < 0 || normalizedDepth > 1) {
                    return null;
                }
                const ndcDepth = pickCamera.projection === PROJECTION_ORTHOGRAPHIC ?
                    normalizedDepth :
                    far * normalizedDepth / (normalizedDepth * (far - near) + near);
                vec4.set(x / viewportWidth * 2 - 1, (1 - y / viewportHeight) * 2 - 1, ndcDepth * 2 - 1, 1);
                viewProjMat.transformVec4(vec4, vec4);
                if (!Number.isFinite(vec4.w) || Math.abs(vec4.w) < 1e-8) {
                    return null;
                }
                vec4.mulScalar(1 / vec4.w);
                if (!Number.isFinite(vec4.x) || !Number.isFinite(vec4.y) || !Number.isFinite(vec4.z)) {
                    return null;
                }
                return (out ?? new Vec3()).set(vec4.x, vec4.y, vec4.z);
            };
            return (x, y) => {
                const localX = x - blockX;
                const localY = y - blockY;
                if (localX < 0 || localX >= blockWidth || localY < 0 || localY >= blockHeight) {
                    return null;
                }
                const row = graphicsDevice.isWebGL2 ? blockHeight - localY - 1 : localY;
                const index = row * blockWidth + localX;
                if (alphas[index] <= 0) {
                    return null;
                }
                const pt = unproject(x, y, depths[index]);
                return pt ? { point: pt, alpha: alphas[index] } : null;
            };
        };
        const ensureRendered = (width, height, worldLayer) => {
            if (cameraMatches(width, height)) {
                return;
            }
            // Enable gsplat IDs only while rendering the pick target so we
            // don't pay the memory/perf cost between pick passes.
            const prevEnableIds = app.scene.gsplat.enableIds;
            app.scene.gsplat.enableIds = true;
            try {
                if (!chunksPatched) {
                    registerPickerShaderPatches(app);
                    chunksPatched = true;
                }
                if (!accumPass) {
                    initRasterAccum(width, height);
                }
                else if (cacheWidth !== width || cacheHeight !== height) {
                    cacheValid = false;
                    accumTarget.resize(width, height);
                }
                accumPass.init(accumTarget);
                accumPass.setClearColor(clearColor);
                accumPass.update(camera.camera, app.scene, [worldLayer], new Map(), false);
                accumPass.render();
                updateCache(width, height);
                cacheValid = true;
            }
            finally {
                app.scene.gsplat.enableIds = prevEnableIds;
            }
        };
        const prepareSample = (x, y) => {
            const width = Math.floor(graphicsDevice.width);
            const height = Math.floor(graphicsDevice.height);
            // bail out if the device hasn't been sized yet
            if (width <= 0 || height <= 0) {
                return null;
            }
            const worldLayer = app.scene.layers.getLayerByName('World');
            if (!worldLayer) {
                return null;
            }
            const screenX = Math.min(width - 1, Math.max(0, Math.floor(x * width)));
            const screenY = Math.min(height - 1, Math.max(0, Math.floor(y * height)));
            ensureRendered(width, height, worldLayer);
            const pickCamera = getCacheCameraSnapshot();
            return { width, height, screenX, screenY, pickCamera };
        };
        const pickPosition = async (x, y) => {
            const sample = prepareSample(x, y);
            if (!sample) {
                return null;
            }
            const { width, height, screenX, screenY, pickCamera } = sample;
            const pixels = await readTexture(accumBuffer, screenX, screenY, accumTarget);
            const r = half2Float(pixels[0]);
            const transmittance = half2Float(pixels[3]);
            const alpha = 1 - transmittance;
            if (!Number.isFinite(r) || !Number.isFinite(alpha) || alpha < 1e-6) {
                return null;
            }
            const normalizedDepth = r / alpha;
            const position = getWorldPoint(pickCamera, screenX, screenY, width, height, normalizedDepth);
            return position ? { position, camera: pickCamera, screenX, screenY, width, height } : null;
        };
        const serializePick = (operation) => {
            // The render targets are shared by all picks on this instance.
            const result = pickQueue.then(operation, operation);
            pickQueue = result.then(() => undefined, () => undefined);
            return result;
        };
        const pick = async (x, y) => {
            const result = await pickPosition(x, y);
            return result?.position ?? null;
        };
        const pickSurface = async (x, y) => {
            const sample = prepareSample(x, y);
            if (!sample) {
                return null;
            }
            const { width, height, screenX, screenY, pickCamera } = sample;
            // Single block read serves both depth (center pixel) and normal
            // samples. Sized to the maximum possible ring pixel-radius so the
            // dynamic ring offsets always lie inside the buffer we read.
            const blockX = Math.max(0, screenX - NORMAL_SAMPLE_MAX_PX);
            const blockY = Math.max(0, screenY - NORMAL_SAMPLE_MAX_PX);
            const blockWidth = Math.min(width - 1, screenX + NORMAL_SAMPLE_MAX_PX) - blockX + 1;
            const blockHeight = Math.min(height - 1, screenY + NORMAL_SAMPLE_MAX_PX) - blockY + 1;
            const rasterBlock = await readRasterBlock(blockX, blockY, blockWidth, blockHeight, width, height, pickCamera);
            const centerSample = rasterBlock(screenX, screenY);
            if (!centerSample) {
                return null;
            }
            const centerPoint = centerSample.point;
            const samplePixel = (px, py) => {
                if (px < 0 || px >= width || py < 0 || py >= height) {
                    return null;
                }
                const s = rasterBlock(px, py);
                return s ? s.point : null;
            };
            // ★ PATCH(2026-09-06) 最大权重深度簇拾取（替换 2026-09-05「全体中位可见深度」）。
            //   【病根复现（tmp/cluster-pick-check.mjs 三场景实测）】accumulate pass 的每像素
            //   R/α 已是「该像素内 splats 前→后 α-over 合成」的均值深度 —— 像素之间是独立观察，
            //   不应再做跨像素「前→后 + 透过率」递推。旧实现按距离把相邻像素排序后逐像素
            //   α×transmittance 累计，屏幕邻域内一撮较近的半透明像素（树冠/玻璃/旁楼侧翼）
            //   会吞掉 transmittance 并在 <0.05 处 break，主表面（目标楼面）权重被清零 →
            //   中位被「前层」吸走：点击楼面却落在两楼之间（模拟场景 B/D：旧=79.84/94.84 vs
            //   楼面 120）。因该 3D 点位于楼间/树冠半空，旋转视角后看起来「飘到马路上方」。
            //   ★ 新算法：w=α（像素独立权重）→ 深度按 gap 成簇 → 权重和最大的簇（= 点击处
            //   最显著表面）→ 簇内 α 加权中位。与官方 supersplat「像素级单点深度」语义对齐，
            //   同时保留对抗前景半透明浮渣的能力（浮渣 α 低、权重小，不构成主簇）。
            const camPos = pickCamera.position;
            const rayDir = new Vec3(centerPoint.x - camPos.x, centerPoint.y - camPos.y, centerPoint.z - camPos.z);
            rayDir.normalize();
            const MEDIAN_INNER_PX = 8;
            const MEDIAN_OUTER_PX = 24;
            const maxRadius = Math.min(MEDIAN_OUTER_PX, NORMAL_SAMPLE_MAX_PX);
            const candidates = [];
            let innerCount = 0;
            for (let py = Math.max(0, screenY - maxRadius); py <= Math.min(height - 1, screenY + maxRadius); py++) {
                for (let px = Math.max(0, screenX - maxRadius); px <= Math.min(width - 1, screenX + maxRadius); px++) {
                    const s = rasterBlock(px, py);
                    if (!s) {
                        continue;
                    }
                    const dd = Math.sqrt((px - screenX) * (px - screenX) + (py - screenY) * (py - screenY));
                    if (dd > maxRadius) {
                        continue;
                    }
                    if (dd <= MEDIAN_INNER_PX) {
                        innerCount++;
                    }
                    const t = (s.point.x - camPos.x) * rayDir.x +
                        (s.point.y - camPos.y) * rayDir.y +
                        (s.point.z - camPos.z) * rayDir.z;
                    candidates.push({ t, alpha: s.alpha, r: dd });
                }
            }
            let position = centerPoint;
            let diagPick = null;
            const useInner = innerCount >= 4;
            const usable = candidates.filter(c => useInner ? c.r <= MEDIAN_INNER_PX : true);
            // ★ PATCH(2026-09-07) 中心像素优先（根治「标柱随视角旋转后脱离表面漂浮」，实测确认的
            //   两个漂移源：(1) 邻域簇 α 加权中位深度 ≠ 中心像素可见深度；(2) 掠射角下表面 α 衰减，
            //   「最显著簇」被穿透后更深点吸走——放置时正面看贴面，转角度后 pin 视觉脱离表面）。
            //   中心像素 α ≥ CENTER_ALPHA_MIN → 直接采用该像素的可见表面点（对齐官方 supersplat
            //   「像素级单点深度」语义：点哪贴哪，永不穿透、永不吃邻域中位）。
            //   仅当中心像素近乎透明（稀疏表面/镂空/未落定区域）时回退下方簇算法。
            const CENTER_ALPHA_MIN = 0.5;
            if (centerSample.alpha >= CENTER_ALPHA_MIN) {
                const _tC = (p) => (p.x - camPos.x) * rayDir.x + (p.y - camPos.y) * rayDir.y + (p.z - camPos.z) * rayDir.z;
                diagPick = {
                    centerAlpha: centerSample.alpha,
                    centerT: _tC(centerPoint),
                    chosenT: _tC(centerPoint),
                    chosenCount: 1,
                    bestWeight: centerSample.alpha,
                    clusters: 1,
                    usableCount: usable.length,
                    mode: 'center'
                };
            } else if (usable.length >= 4) {
                usable.sort((a, b) => a.t - b.t);
                // 1) 像素独立权重 = α（像素已是独立的「合成观察点」；不再做跨像素透射递推）
                let total = 0;
                for (const cand of usable) {
                    cand.w = cand.alpha;
                    total += cand.alpha;
                }
                if (total > 1e-9) {
                    // 2) 深度成簇：相邻差 > max(1.5m, 深度跨距 2%) → 新簇
                    const tMin = usable[0].t;
                    const tMax = usable[usable.length - 1].t;
                    const gap = Math.max(1.5, (tMax - tMin) * 0.02);
                    const clusters = [];
                    let cur = [];
                    for (const cand of usable) {
                        if (cur.length && cand.t - cur[cur.length - 1].t > gap) {
                            clusters.push(cur);
                            cur = [];
                        }
                        cur.push(cand);
                    }
                    clusters.push(cur);
                    // 3) 权重和最大的簇 = 点击处最显著表面
                    let bestW = -1;
                    let best = clusters[0];
                    for (const cl of clusters) {
                        let w = 0;
                        for (const c of cl) {
                            w += c.w;
                        }
                        if (w > bestW) {
                            bestW = w;
                            best = cl;
                        }
                    }
                    // 4) 簇内 α 加权中位（落点固定在点击射线上）
                    let accum = 0;
                    let medianT = best[best.length - 1].t;
                    for (const cand of best) {
                        accum += cand.w;
                        if (accum >= bestW * 0.5) {
                            medianT = cand.t;
                            break;
                        }
                    }
                    position = new Vec3(
                        camPos.x + rayDir.x * medianT,
                        camPos.y + rayDir.y * medianT,
                        camPos.z + rayDir.z * medianT
                    );
                    // ★ DIAG(2026-09-07) 拾取诊断：中心像素可见深度 vs 簇中位深度
                    const _t = (p) => (p.x - camPos.x) * rayDir.x + (p.y - camPos.y) * rayDir.y + (p.z - camPos.z) * rayDir.z;
                    diagPick = {
                        centerAlpha: centerSample.alpha,
                        centerT: _t(centerPoint),
                        chosenT: medianT,
                        chosenCount: best.length,
                        bestWeight: bestW,
                        clusters: clusters.length,
                        usableCount: usable.length,
                        mode: 'cluster'
                    };
                }
            }
            // Pixel radius corresponding to a fixed world radius at the
            // picked-point's depth. Clamped so distant picks still sample
            // enough pixels and very-close picks stay inside the block read.
            const pixelRadius = Math.max(NORMAL_SAMPLE_MIN_PX, Math.min(NORMAL_SAMPLE_MAX_PX, worldRadiusToPixelRadius(pickCamera, position, height, NORMAL_SAMPLE_WORLD_RADIUS)));
            const ringPixelRadii = NORMAL_RING_FRACTIONS.map(f => Math.max(1, Math.round(f * pixelRadius)));
            const sampleRings = ringPixelRadii.map((radius) => {
                return NORMAL_SAMPLE_DIRECTIONS.map(([dx, dy]) => {
                    return samplePixel(screenX + dx * radius, screenY + dy * radius);
                });
            });
            const toCamera = setCameraFacingNormal(pickCamera.position, position, new Vec3());
            // Collect every valid 3D sample: the picked position plus all ring
            // samples that didn't fall off-screen or fail the depth read.
            const fitPoints = [position];
            for (let i = 0; i < sampleRings.length; i++) {
                const ring = sampleRings[i];
                for (let j = 0; j < ring.length; j++) {
                    const pt = ring[j];
                    if (pt)
                        fitPoints.push(pt);
                }
            }
            const normal = new Vec3();
            if (!fitPlaneNormal(fitPoints, toCamera, normal)) {
                normal.copy(toCamera);
            }
            return {
                position,
                normal,
                diag: diagPick
            };
        };
        this.pick = (x, y) => serializePick(() => pick(x, y));
        this.pickSurface = (x, y) => serializePick(() => pickSurface(x, y));
        // ★ PATCH(2026-09-05) 单像素遮挡判定：pin 世界点投影到屏幕，比较该像素处可见表面深度
        //   与 pin 距离；像素处有更近的表面 → 被遮挡。像素无表面(alpha≈0) → 不遮挡。
        this.occluded = (x, y, worldPoint) => serializePick(async () => {
            const sample = prepareSample(x, y);
            if (!sample) {
                return false;
            }
            const { width, height, screenX, screenY, pickCamera } = sample;
            const pixels = await readTexture(accumBuffer, screenX, screenY, accumTarget);
            const r = half2Float(pixels[0]);
            const transmittance = half2Float(pixels[3]);
            const alpha = 1 - transmittance;
            if (!Number.isFinite(r) || !Number.isFinite(alpha) || alpha < 1e-6) {
                return false;
            }
            const surface = getWorldPoint(pickCamera, screenX, screenY, width, height, r / alpha);
            if (!surface) {
                return false;
            }
            const camPos = pickCamera.position;
            const dSurf = Math.sqrt(
                (surface.x - camPos.x) * (surface.x - camPos.x) +
                (surface.y - camPos.y) * (surface.y - camPos.y) +
                (surface.z - camPos.z) * (surface.z - camPos.z)
            );
            const dPin = Math.sqrt(
                (worldPoint.x - camPos.x) * (worldPoint.x - camPos.x) +
                (worldPoint.y - camPos.y) * (worldPoint.y - camPos.y) +
                (worldPoint.z - camPos.z) * (worldPoint.z - camPos.z)
            );
            return dSurf < dPin - Math.max(0.01, dPin * 0.002);
        });
        this.release = () => {
            if (chunksPatched) {
                unregisterPickerShaderPatches(app);
                chunksPatched = false;
            }
            accumPass?.destroy();
            accumTarget?.destroy();
            accumBuffer?.destroy();
            // ★ 2026-09-16 修复「取点失败：Cannot read properties of null (reading 'readTextureAsync')」：
            //   destroy() 之后必须把引用也清掉，否则重建守卫 `if (!accumPass) initRasterAccum(...)`
            //   （ensureRendered 内）永远不触发 —— 销毁后的对象仍然"真"，于是后续一直读那个**已销毁的
            //   纹理**：Texture.destroy() 会把 this.device 置 null（vendor-engine 的 Texture.destroy），
            //   下一次 readTexture(accumBuffer, …) 就是 "device is null"。
            //   触发链（实测）：编辑器自动「吸附存量标柱」每批前调 release()（m12-entry.js snap:reanchor）
            //   → 之后 pick() 与 occluded() 双双抛错 ⇒ 编辑器里**点选拾取整体失效**（含「点击模型表面添加标注」）。
            accumPass = undefined;
            accumTarget = undefined;
            accumBuffer = undefined;
            cacheValid = false;
        };
    }
}

// ---------------------------------------------------------------------------
// WGSL compute shader: ray-march through the sparse voxel octree per pixel
// ---------------------------------------------------------------------------
const voxelOverlayWGSL = /* wgsl */ `

// Solid leaf sentinel: childMask=0xFF, baseOffset=0
const SOLID_LEAF_MARKER: u32 = 0xFF000000u;

// Maximum DDA steps to prevent infinite loops
const MAX_STEPS: u32 = 512u;

// Target wireframe edge width in pixels
const EDGE_PIXELS: f32 = 1.5;

// Wireframe edge alpha (1.0 = pure black opaque edges, matching the mesh
// overlay's wireframe pass).
const EDGE_ALPHA: f32 = 0.8;

// Interior fill alpha (matching the mesh overlay's surface alpha).
const FILL_ALPHA: f32 = 0.30;

struct Uniforms {
    invVP: mat4x4<f32>,
    screenWidth: u32,
    screenHeight: u32,
    gridMinX: f32,
    gridMinY: f32,
    gridMinZ: f32,
    voxelRes: f32,
    numVoxelsX: u32,
    numVoxelsY: u32,
    numVoxelsZ: u32,
    leafSize: u32,
    treeDepth: u32,
    projScaleY: f32,
    displayMode: u32,
    inverted: u32
};

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var<storage, read> nodes: array<u32>;
@group(0) @binding(2) var<storage, read> leafData: array<u32>;
@group(0) @binding(3) var outputTexture: texture_storage_2d<rgba8unorm, write>;

// ---- helpers ----

// Traverse the octree for block (bx, by, bz). Returns vec2u(result, skipLevel):
//   result: 0 = empty, 1 = solid, 2+ = mixed leaf (2 + leafDataIndex)
//   skipLevel: octree level for multi-block skipping (meaningful when result == 0 or 1)
fn queryBlock(bx: i32, by: i32, bz: i32) -> vec2u {
    let depth = uniforms.treeDepth;
    var nodeIndex: u32 = 0u;

    for (var level: u32 = depth - 1u; ; ) {
        let node = nodes[nodeIndex];

        // Solid leaf sentinel -- return level + 1 so the caller can skip 2^(level+1) blocks
        if (node == SOLID_LEAF_MARKER) {
            return vec2u(1u, level + 1u);
        }

        let childMask = (node >> 24u) & 0xFFu;

        // childMask == 0 means this is a mixed leaf node
        if (childMask == 0u) {
            let leafIdx = node & 0x00FFFFFFu;
            return vec2u(2u + leafIdx, 0u);
        }

        // Determine octant at this level
        let bitX = (u32(bx) >> level) & 1u;
        let bitY = (u32(by) >> level) & 1u;
        let bitZ = (u32(bz) >> level) & 1u;
        let octant = (bitZ << 2u) | (bitY << 1u) | bitX;

        // Check if child exists
        if ((childMask & (1u << octant)) == 0u) {
            return vec2u(0u, level);
        }

        // Compute child index
        let baseOffset = node & 0x00FFFFFFu;
        let prefix = (1u << octant) - 1u;
        let childOffset = countOneBits(childMask & prefix);
        nodeIndex = baseOffset + childOffset;

        if (level == 0u) { break; }
        level -= 1u;
    }

    // Reached leaf level
    let node = nodes[nodeIndex];
    if (node == SOLID_LEAF_MARKER) {
        return vec2u(1u, 0u);
    }
    let leafIdx = node & 0x00FFFFFFu;
    return vec2u(2u + leafIdx, 0u);
}

// Ray-AABB intersection returning (tNear, tFar). If tNear > tFar → miss.
fn intersectAABB(ro: vec3f, invDir: vec3f, bmin: vec3f, bmax: vec3f) -> vec2f {
    let t1 = (bmin - ro) * invDir;
    let t2 = (bmax - ro) * invDir;
    let tmin = min(t1, t2);
    let tmax = max(t1, t2);
    let tNear = max(max(tmin.x, tmin.y), tmin.z);
    let tFar  = min(min(tmax.x, tmax.y), tmax.z);
    return vec2f(tNear, tFar);
}

// Compute wireframe edge factor (0 = interior, 1 = on edge) for a hit point on a voxel cube.
// Uses the median of the three per-axis face distances so it works on ANY face.
fn edgeFactor(hitPos: vec3f, voxMin: vec3f, voxSize: f32, edgeWidth: f32) -> f32 {
    let local = (hitPos - voxMin) / voxSize;

    // Distance to nearest face boundary for each axis
    let fx = min(local.x, 1.0 - local.x);
    let fy = min(local.y, 1.0 - local.y);
    let fz = min(local.z, 1.0 - local.z);

    // Median of three values = second smallest = edge distance.
    // On a face, one of fx/fy/fz is ~0 (the face normal axis).
    // The median gives the smaller of the other two = distance to nearest edge.
    let edgeDist = max(min(fx, fy), min(max(fx, fy), fz));

    return 1.0 - smoothstep(0.0, edgeWidth, edgeDist);
}

// Shade a voxel hit, returning premultiplied RGBA. Uses the same face-axis
// grayscale palette as the mesh collision overlay (0.85 / 0.55 / 0.30 by
// dominant axis), with pure black at face edges to mimic that overlay's
// wireframe pass.
fn shadeVoxelHit(hitPos: vec3f, voxMin: vec3f, voxelRes: f32, ro: vec3f) -> vec4f {
    let dist = length(hitPos - ro);
    let pixelWorld = 2.0 * dist / (f32(uniforms.screenHeight) * uniforms.projScaleY);
    let ew = clamp(EDGE_PIXELS * pixelWorld / voxelRes, 0.01, 0.5);

    let ef = edgeFactor(hitPos, voxMin, voxelRes, ew);

    let local = (hitPos - voxMin) / voxelRes;
    let fx = min(local.x, 1.0 - local.x);
    let fy = min(local.y, 1.0 - local.y);
    let fz = min(local.z, 1.0 - local.z);

    var faceAxis: u32 = 0u;
    if (fy <= fx && fy <= fz) {
        faceAxis = 1u;
    } else if (fz <= fx) {
        faceAxis = 2u;
    }

    var baseColor: vec3f;
    if (faceAxis == 0u) { baseColor = vec3f(0.85); }
    else if (faceAxis == 1u) { baseColor = vec3f(0.55); }
    else { baseColor = vec3f(0.30); }

    // Mix the surface base color toward black as the edge factor approaches 1
    // and ramp alpha from FILL_ALPHA up to EDGE_ALPHA so face edges read as
    // opaque black lines while the interior stays at the surface tint.
    let color = mix(baseColor, vec3f(0.0), ef);
    let alpha = mix(FILL_ALPHA, EDGE_ALPHA, ef);

    return vec4f(color * alpha, alpha);
}

// Blue (0) -> Cyan (0.25) -> Green (0.5) -> Yellow (0.75) -> Red (1.0)
fn heatmap(t: f32) -> vec3f {
    let c = clamp(t, 0.0, 1.0);
    let r = clamp(min(c - 0.5, 1.0) * 2.0, 0.0, 1.0);
    let g = select(clamp(c * 4.0, 0.0, 1.0), clamp((1.0 - c) * 4.0, 0.0, 1.0), c > 0.5);
    let b = clamp(1.0 - c * 2.0, 0.0, 1.0);
    return vec3f(r, g, b);
}

// ---- main ----

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
    let px = i32(gid.x);
    let py = i32(gid.y);
    let sw = i32(uniforms.screenWidth);
    let sh = i32(uniforms.screenHeight);

    if (px >= sw || py >= sh) {
        return;
    }

    // Reconstruct world-space ray from pixel coordinates
    let ndcX = (f32(px) + 0.5) / f32(sw) * 2.0 - 1.0;
    let ndcY = -((f32(py) + 0.5) / f32(sh) * 2.0 - 1.0);

    let clipNear = vec4f(ndcX, ndcY, 0.0, 1.0);
    let clipFar  = vec4f(ndcX, ndcY, 1.0, 1.0);

    var worldNear = uniforms.invVP * clipNear;
    worldNear = worldNear / worldNear.w;
    var worldFar = uniforms.invVP * clipFar;
    worldFar = worldFar / worldFar.w;

    let ro = worldNear.xyz;
    let rd = normalize(worldFar.xyz - worldNear.xyz);

    // Grid AABB
    let gridMin = vec3f(uniforms.gridMinX, uniforms.gridMinY, uniforms.gridMinZ);
    let gridMax = gridMin + vec3f(
        f32(uniforms.numVoxelsX),
        f32(uniforms.numVoxelsY),
        f32(uniforms.numVoxelsZ)
    ) * uniforms.voxelRes;

    let invDir = 1.0 / rd;
    let gridHit = intersectAABB(ro, invDir, gridMin, gridMax);

    if (gridHit.x > gridHit.y) {
        textureStore(outputTexture, vec2i(px, py), vec4f(0.0));
        return;
    }

    let tEntry = max(gridHit.x, 0.0) + 0.0001;

    // Entry point in voxel-index space
    let entryWorld = ro + rd * tEntry;
    let voxelRes = uniforms.voxelRes;
    let lsf = f32(uniforms.leafSize);
    let blockRes = voxelRes * lsf;
    let leafSz = i32(uniforms.leafSize);

    // Block-level DDA setup
    let entryBlock = (entryWorld - gridMin) / blockRes;
    let numBlocksX = i32(uniforms.numVoxelsX / uniforms.leafSize);
    let numBlocksY = i32(uniforms.numVoxelsY / uniforms.leafSize);
    let numBlocksZ = i32(uniforms.numVoxelsZ / uniforms.leafSize);

    var bx = clamp(i32(floor(entryBlock.x)), 0, numBlocksX - 1);
    var by = clamp(i32(floor(entryBlock.y)), 0, numBlocksY - 1);
    var bz = clamp(i32(floor(entryBlock.z)), 0, numBlocksZ - 1);

    let stepX = select(-1, 1, rd.x >= 0.0);
    let stepY = select(-1, 1, rd.y >= 0.0);
    let stepZ = select(-1, 1, rd.z >= 0.0);

    let tDeltaX = abs(blockRes / rd.x);
    let tDeltaY = abs(blockRes / rd.y);
    let tDeltaZ = abs(blockRes / rd.z);

    // tMax: t value to reach next block boundary along each axis
    let blockMinWorld = gridMin + vec3f(f32(bx), f32(by), f32(bz)) * blockRes;
    let nextBoundX = select(blockMinWorld.x, blockMinWorld.x + blockRes, rd.x >= 0.0);
    let nextBoundY = select(blockMinWorld.y, blockMinWorld.y + blockRes, rd.y >= 0.0);
    let nextBoundZ = select(blockMinWorld.z, blockMinWorld.z + blockRes, rd.z >= 0.0);

    var tMaxX = (nextBoundX - ro.x) / rd.x;
    var tMaxY = (nextBoundY - ro.y) / rd.y;
    var tMaxZ = (nextBoundZ - ro.z) / rd.z;

    let inv = uniforms.inverted != 0u;
    var totalWork: u32 = 0u;

    for (var step: u32 = 0u; step < MAX_STEPS; step++) {
        totalWork += 1u;

        let qResult = queryBlock(bx, by, bz);
        let blockResult = qResult.x;
        let skipLevel = qResult.y;

        // Normal: skip large empty regions.  Inverted: skip large solid regions.
        let shouldSkip = select(
            blockResult == 0u && skipLevel >= 1u,
            blockResult == 1u && skipLevel >= 1u,
            inv
        );

        if (shouldSkip) {
            let cellBlocks = i32(1u << skipLevel);
            let cellMask = ~(cellBlocks - 1);
            let cellXMin = bx & cellMask;
            let cellYMin = by & cellMask;
            let cellZMin = bz & cellMask;

            for (var skip: u32 = 0u; skip < 128u; skip++) {
                totalWork += 1u;

                if (tMaxX < tMaxY && tMaxX < tMaxZ) {
                    bx += stepX;
                    tMaxX += tDeltaX;
                    if (bx < cellXMin || bx >= cellXMin + cellBlocks) { break; }
                } else if (tMaxY < tMaxZ) {
                    by += stepY;
                    tMaxY += tDeltaY;
                    if (by < cellYMin || by >= cellYMin + cellBlocks) { break; }
                } else {
                    bz += stepZ;
                    tMaxZ += tDeltaZ;
                    if (bz < cellZMin || bz >= cellZMin + cellBlocks) { break; }
                }
            }
        } else {
            // Normal: enter voxel DDA for non-empty blocks.
            // Inverted: enter voxel DDA for non-solid blocks (empty or mixed).
            let enterDDA = select(blockResult != 0u, blockResult != 1u, inv);

            if (enterDDA) {
                let blockOrigin = gridMin + vec3f(f32(bx), f32(by), f32(bz)) * blockRes;

                let blockMax = blockOrigin + vec3f(blockRes);
                let bHit = intersectAABB(ro, invDir, blockOrigin, blockMax);
                let tBlockEntry = max(bHit.x, 0.0);

                // Voxel-level DDA within the block
                let entryVoxWorld = ro + rd * (tBlockEntry + 0.0001);
                let entryLocal = (entryVoxWorld - blockOrigin) / voxelRes;
                var vx = clamp(i32(floor(entryLocal.x)), 0, leafSz - 1);
                var vy = clamp(i32(floor(entryLocal.y)), 0, leafSz - 1);
                var vz = clamp(i32(floor(entryLocal.z)), 0, leafSz - 1);

                let vTDeltaX = abs(voxelRes / rd.x);
                let vTDeltaY = abs(voxelRes / rd.y);
                let vTDeltaZ = abs(voxelRes / rd.z);

                let voxOrigin = blockOrigin + vec3f(f32(vx), f32(vy), f32(vz)) * voxelRes;
                let vNextX = select(voxOrigin.x, voxOrigin.x + voxelRes, rd.x >= 0.0);
                let vNextY = select(voxOrigin.y, voxOrigin.y + voxelRes, rd.y >= 0.0);
                let vNextZ = select(voxOrigin.z, voxOrigin.z + voxelRes, rd.z >= 0.0);

                var vTMaxX = (vNextX - ro.x) / rd.x;
                var vTMaxY = (vNextY - ro.y) / rd.y;
                var vTMaxZ = (vNextZ - ro.z) / rd.z;

                var maskLo: u32 = 0u;
                var maskHi: u32 = 0u;
                if (blockResult > 1u) {
                    let leafIdx = blockResult - 2u;
                    maskLo = leafData[leafIdx * 2u];
                    maskHi = leafData[leafIdx * 2u + 1u];
                }

                for (var vStep: u32 = 0u; vStep < 12u; vStep++) {
                    totalWork += 1u;

                    var isSolid = false;

                    if (blockResult == 1u) {
                        isSolid = true;
                    } else {
                        let bitIndex = u32(vz) * 16u + u32(vy) * 4u + u32(vx);
                        isSolid = select(
                            (maskHi & (1u << (bitIndex - 32u))) != 0u,
                            (maskLo & (1u << bitIndex)) != 0u,
                            bitIndex < 32u
                        );
                    }

                    let isHit = select(isSolid, !isSolid, inv);

                    if (isHit) {
                        if (uniforms.displayMode == 0u) {
                            let voxMin = blockOrigin + vec3f(f32(vx), f32(vy), f32(vz)) * voxelRes;
                            let vHit = intersectAABB(ro, invDir, voxMin, voxMin + vec3f(voxelRes));
                            let hitPos = ro + rd * max(vHit.x, 0.0);
                            let result = shadeVoxelHit(hitPos, voxMin, voxelRes, ro);
                            textureStore(outputTexture, vec2i(px, py), result);
                        } else {
                            let effort = f32(totalWork) / 256.0;
                            let color = heatmap(effort);
                            textureStore(outputTexture, vec2i(px, py), vec4f(color, 1.0));
                        }
                        return;
                    }

                    // Advance voxel DDA
                    if (vTMaxX < vTMaxY && vTMaxX < vTMaxZ) {
                        vx += stepX;
                        vTMaxX += vTDeltaX;
                        if (vx < 0 || vx >= leafSz) { break; }
                    } else if (vTMaxY < vTMaxZ) {
                        vy += stepY;
                        vTMaxY += vTDeltaY;
                        if (vy < 0 || vy >= leafSz) { break; }
                    } else {
                        vz += stepZ;
                        vTMaxZ += vTDeltaZ;
                        if (vz < 0 || vz >= leafSz) { break; }
                    }
                }
            }

            // Advance block DDA
            if (tMaxX < tMaxY && tMaxX < tMaxZ) {
                bx += stepX;
                tMaxX += tDeltaX;
            } else if (tMaxY < tMaxZ) {
                by += stepY;
                tMaxY += tDeltaY;
            } else {
                bz += stepZ;
                tMaxZ += tDeltaZ;
            }
        }

        if (bx < 0 || by < 0 || bz < 0 ||
            bx >= numBlocksX || by >= numBlocksY || bz >= numBlocksZ) {
            break;
        }
    }

    textureStore(outputTexture, vec2i(px, py), vec4f(0.0));
}
`;
// ---------------------------------------------------------------------------
// VoxelDebugOverlay class
// ---------------------------------------------------------------------------
class VoxelDebugOverlay {
    app;
    camera;
    compute;
    storageTexture;
    overlayMaterial;
    nodesBuffer;
    leafDataBuffer;
    collision;
    currentWidth = 0;
    currentHeight = 0;
    invVP = new Mat4();
    vpTemp = new Mat4();
    /** Whether the overlay is currently rendering. */
    enabled = false;
    /** Display mode: 'overlay' for wireframe debug, 'heatmap' for effort visualization. */
    mode = 'overlay';
    constructor(app, collision, camera) {
        this.app = app;
        this.camera = camera;
        this.collision = collision;
        const device = app.graphicsDevice;
        // Upload SVO node array as a read-only storage buffer
        const nodesData = collision.nodes;
        const nodesByteSize = Math.max(nodesData.byteLength, 4);
        this.nodesBuffer = new StorageBuffer(device, nodesByteSize, BUFFERUSAGE_COPY_DST);
        if (nodesData.byteLength > 0) {
            this.nodesBuffer.write(0, nodesData, 0, nodesData.length);
        }
        // Upload leaf data as a read-only storage buffer
        const leafDataArr = collision.leafData;
        const leafByteSize = Math.max(leafDataArr.byteLength, 4);
        this.leafDataBuffer = new StorageBuffer(device, leafByteSize, BUFFERUSAGE_COPY_DST);
        if (leafDataArr.byteLength > 0) {
            this.leafDataBuffer.write(0, leafDataArr, 0, leafDataArr.length);
        }
        // Create the initial storage texture (will be resized on first update)
        this.currentWidth = Math.max(device.width, 1);
        this.currentHeight = Math.max(device.height, 1);
        this.storageTexture = this.createStorageTexture(this.currentWidth, this.currentHeight);
        // Create compute shader
        const shaderDefinition = {
            name: 'VoxelDebugOverlay',
            shaderLanguage: SHADERLANGUAGE_WGSL,
            cshader: voxelOverlayWGSL,
            computeUniformBufferFormats: {
                uniforms: new UniformBufferFormat(device, [
                    new UniformFormat('invVP', UNIFORMTYPE_MAT4),
                    new UniformFormat('screenWidth', UNIFORMTYPE_UINT),
                    new UniformFormat('screenHeight', UNIFORMTYPE_UINT),
                    new UniformFormat('gridMinX', UNIFORMTYPE_FLOAT),
                    new UniformFormat('gridMinY', UNIFORMTYPE_FLOAT),
                    new UniformFormat('gridMinZ', UNIFORMTYPE_FLOAT),
                    new UniformFormat('voxelRes', UNIFORMTYPE_FLOAT),
                    new UniformFormat('numVoxelsX', UNIFORMTYPE_UINT),
                    new UniformFormat('numVoxelsY', UNIFORMTYPE_UINT),
                    new UniformFormat('numVoxelsZ', UNIFORMTYPE_UINT),
                    new UniformFormat('leafSize', UNIFORMTYPE_UINT),
                    new UniformFormat('treeDepth', UNIFORMTYPE_UINT),
                    new UniformFormat('projScaleY', UNIFORMTYPE_FLOAT),
                    new UniformFormat('displayMode', UNIFORMTYPE_UINT),
                    new UniformFormat('inverted', UNIFORMTYPE_UINT)
                ])
            },
            computeBindGroupFormat: new BindGroupFormat(device, [
                new BindUniformBufferFormat('uniforms', SHADERSTAGE_COMPUTE),
                new BindStorageBufferFormat('nodes', SHADERSTAGE_COMPUTE, true),
                new BindStorageBufferFormat('leafData', SHADERSTAGE_COMPUTE, true),
                new BindStorageTextureFormat('outputTexture', PIXELFORMAT_RGBA8, TEXTUREDIMENSION_2D)
            ])
        };
        const shader = new Shader(device, shaderDefinition);
        // Create compute instance
        this.compute = new Compute(device, shader, 'VoxelDebugOverlay');
        // Create overlay material with premultiplied alpha blending and a custom
        // fragment shader that preserves the texture's alpha channel (the built-in
        // getTextureShaderDesc hardcodes alpha = 1.0, which prevents blending).
        this.overlayMaterial = new ShaderMaterial();
        this.overlayMaterial.cull = CULLFACE_NONE;
        this.overlayMaterial.blendType = BLEND_PREMULTIPLIED;
        this.overlayMaterial.depthTest = false;
        this.overlayMaterial.depthWrite = false;
        this.overlayMaterial.setParameter('colorMap', this.storageTexture);
        this.overlayMaterial.shaderDesc = {
            uniqueName: 'VoxelOverlayComposite',
            vertexGLSL: /* glsl */ `
                attribute vec2 vertex_position;
                uniform mat4 matrix_model;
                varying vec2 uv0;
                void main(void) {
                    gl_Position = matrix_model * vec4(vertex_position, 0, 1);
                    uv0 = vertex_position.xy + 0.5;
                }
            `,
            vertexWGSL: /* wgsl */ `
                attribute vertex_position: vec2f;
                uniform matrix_model: mat4x4f;
                varying uv0: vec2f;
                @vertex fn vertexMain(input: VertexInput) -> VertexOutput {
                    var output: VertexOutput;
                    output.position = uniform.matrix_model * vec4f(input.vertex_position, 0.0, 1.0);
                    output.uv0 = input.vertex_position.xy + vec2f(0.5);
                    return output;
                }
            `,
            fragmentGLSL: /* glsl */ `
                varying vec2 uv0;
                uniform sampler2D colorMap;
                void main(void) {
                    gl_FragColor = texture2D(colorMap, uv0);
                }
            `,
            fragmentWGSL: /* wgsl */ `
                varying uv0: vec2f;
                var colorMap: texture_2d<f32>;
                var colorMapSampler: sampler;
                @fragment fn fragmentMain(input: FragmentInput) -> FragmentOutput {
                    var output: FragmentOutput;
                    output.color = textureSample(colorMap, colorMapSampler, input.uv0);
                    return output;
                }
            `,
            attributes: { vertex_position: SEMANTIC_POSITION }
        };
        this.overlayMaterial.update();
    }
    createStorageTexture(width, height) {
        return new Texture(this.app.graphicsDevice, {
            name: 'VoxelOverlay-Storage',
            width,
            height,
            format: PIXELFORMAT_RGBA8,
            mipmaps: false,
            addressU: 3, // ADDRESS_CLAMP_TO_EDGE
            addressV: 3, // ADDRESS_CLAMP_TO_EDGE
            storage: true
        });
    }
    update() {
        if (!this.enabled)
            return;
        const { app, camera, compute, collision } = this;
        const device = app.graphicsDevice;
        const width = device.width;
        const height = device.height;
        if (width <= 0 || height <= 0)
            return;
        // Resize storage texture if screen dimensions changed
        if (width !== this.currentWidth || height !== this.currentHeight) {
            this.storageTexture.destroy();
            this.currentWidth = width;
            this.currentHeight = height;
            this.storageTexture = this.createStorageTexture(width, height);
            // Update the overlay material to reference the new texture
            this.overlayMaterial.setParameter('colorMap', this.storageTexture);
            this.overlayMaterial.update();
        }
        // Compute inverse view-projection matrix
        const cam = camera.camera;
        this.vpTemp.mul2(cam.projectionMatrix, cam.viewMatrix);
        this.invVP.copy(this.vpTemp).invert();
        // For legacy v1.0 data, pre-multiply invVP by R_z180 (negate X/Y rows)
        // to transform rays from PlayCanvas world space into the raw voxel space
        if (collision.flipXY) {
            const d = this.invVP.data;
            d[0] = -d[0];
            d[1] = -d[1];
            d[4] = -d[4];
            d[5] = -d[5];
            d[8] = -d[8];
            d[9] = -d[9];
            d[12] = -d[12];
            d[13] = -d[13];
        }
        // Set compute uniforms
        compute.setParameter('invVP', this.invVP.data);
        compute.setParameter('screenWidth', width);
        compute.setParameter('screenHeight', height);
        compute.setParameter('gridMinX', collision.gridMinX);
        compute.setParameter('gridMinY', collision.gridMinY);
        compute.setParameter('gridMinZ', collision.gridMinZ);
        compute.setParameter('voxelRes', collision.voxelResolution);
        compute.setParameter('numVoxelsX', collision.numVoxelsX);
        compute.setParameter('numVoxelsY', collision.numVoxelsY);
        compute.setParameter('numVoxelsZ', collision.numVoxelsZ);
        compute.setParameter('leafSize', collision.leafSize);
        compute.setParameter('treeDepth', collision.treeDepth);
        compute.setParameter('projScaleY', cam.projectionMatrix.data[5]);
        compute.setParameter('displayMode', this.mode === 'heatmap' ? 1 : 0);
        const camPos = camera.getPosition();
        let wx = camPos.x, wy = camPos.y;
        const wz = camPos.z;
        if (collision.flipXY) {
            wx = -wx;
            wy = -wy;
        }
        const ix = Math.floor((wx - collision.gridMinX) / collision.voxelResolution);
        const iy = Math.floor((wy - collision.gridMinY) / collision.voxelResolution);
        const iz = Math.floor((wz - collision.gridMinZ) / collision.voxelResolution);
        compute.setParameter('inverted', collision.isVoxelSolid(ix, iy, iz) ? 1 : 0);
        // Set storage buffers and output texture
        compute.setParameter('nodes', this.nodesBuffer);
        compute.setParameter('leafData', this.leafDataBuffer);
        compute.setParameter('outputTexture', this.storageTexture);
        // Dispatch compute shader
        const workgroupsX = Math.ceil(width / 8);
        const workgroupsY = Math.ceil(height / 8);
        compute.setupDispatch(workgroupsX, workgroupsY, 1);
        device.computeDispatch([compute], 'VoxelDebugOverlay');
        // Composite overlay on top of the scene
        app.drawTexture(0, 0, 2, 2, null, this.overlayMaterial);
    }
    destroy() {
        this.nodesBuffer?.destroy();
        this.leafDataBuffer?.destroy();
        this.storageTexture?.destroy();
    }
}

// String.replace wrapper that warns when the source substring is missing, so
// shader chunk patches against the engine fail loudly instead of silently
// producing the original chunk.
