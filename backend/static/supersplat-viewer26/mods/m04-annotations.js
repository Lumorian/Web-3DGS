/* ===== M04 标注系统 =====
 * 物理拆分模块 (M04)
 * 原始范围: index.js 第 82110~82871 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
// clamp the vertices of the hotspot so it is never clipped by the near or far plane
const depthClampGlsl = `
    float f = gl_Position.z / gl_Position.w;
    if (f > 1.0) {
        gl_Position.z = gl_Position.w;
    } else if (f < -1.0) {
        gl_Position.z = -gl_Position.w;
    }
`;
const depthClampWgsl = `
    let f = output.position.z / output.position.w;
    if (f > 1.0) {
        output.position.z = output.position.w;
    } else if (f < -1.0) {
        output.position.z = -output.position.w;
    }
`;
const vec$1 = new Vec3();
/**
 * A script for creating interactive 3D annotations in a scene. Each annotation consists of:
 *
 * - A 3D hotspot that maintains constant screen-space size. The hotspot is rendered with muted
 * appearance when obstructed by geometry but is still clickable. The hotspot relies on an
 * invisible DOM element that matches the hotspot's size and position to detect clicks.
 * - An annotation panel that shows title and description text.
 */
class Annotation extends Script {
    static scriptName = 'annotation';
    static hotspotSize = 25;
    static hotspotColor = new Color(0.8, 0.8, 0.8);
    static hoverColor = new Color(1.0, 0.4, 0.0);
    static parentDom = null;
    static styleSheet = null;
    static camera = null;
    static tooltipDom = null;
    static titleDom = null;
    static textDom = null;
    static layers = [];
    static mesh = null;
    static activeAnnotation = null;
    static hoverAnnotation = null;
    static opacity = 1.0;
    /**
     * @attribute
     */
    label;
    /**
     * @attribute
     */
    title;
    /**
     * @attribute
     */
    text;
    /**
     * @private
     */
    hotspotDom = null;
    /**
     * @private
     */
    texture = null;
    /**
     * @private
     */
    materials = [];
    /**
     * Injects required CSS styles into the document.
     * @param {number} size - The size of the hotspot in screen pixels.
     * @private
     */
    static _injectStyles(size) {
        const css = `
            .pc-annotation {
                display: block;
                position: absolute;
                background-color: rgba(0, 0, 0, 0.8);
                color: white;
                padding: 8px;
                border-radius: 4px;
                font-size: 14px;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
                pointer-events: none;
                max-width: 200px;
                word-wrap: break-word;
                overflow-x: visible;
                white-space: normal;
                width: fit-content;
                opacity: 0;
                transition: opacity 0.2s ease-in-out;
                visibility: hidden;
            }

            .pc-annotation-title {
                font-weight: bold;
                margin-bottom: 4px;
            }

            /* Tooltip arrow */
            .pc-annotation.arrow-right::before,
            .pc-annotation.arrow-left::before {
                content: "";
                position: absolute;
                top: var(--arrow-top, 50%);
                transform: translateY(-50%);
                border-top: 8px solid transparent;
                border-bottom: 8px solid transparent;
            }

            .pc-annotation.arrow-right::before {
                left: -8px;
                border-right: 8px solid rgba(0, 0, 0, 0.8);
            }

            .pc-annotation.arrow-left::before {
                right: -8px;
                border-left: 8px solid rgba(0, 0, 0, 0.8);
            }

            .pc-annotation-hotspot {
                display: none;
                position: absolute;
                width: ${size + 5}px;
                height: ${size + 5}px;
                opacity: 0;
                cursor: pointer;
                transform: translate(-50%, -50%);
            }
        `;
        const style = document.createElement('style');
        style.textContent = css;
        document.head.appendChild(style);
        Annotation.styleSheet = style;
    }
    /**
     * Initialize static resources.
     * @param {AppBase} app - The application instance
     * @private
     */
    static _initializeStatic(app) {
        if (Annotation.styleSheet) {
            return;
        }
        Annotation._injectStyles(Annotation.hotspotSize);
        if (Annotation.parentDom === null) {
            Annotation.parentDom = document.body;
        }
        const { layers } = app.scene;
        const worldLayer = layers.getLayerByName('World');
        const createLayer = (name, semitrans) => {
            const layer = new Layer({ name: name });
            const idx = semitrans ? layers.getTransparentIndex(worldLayer) : layers.getOpaqueIndex(worldLayer);
            layers.insert(layer, idx + 1);
            return layer;
        };
        Annotation.layers = [
            createLayer('HotspotBase', false),
            createLayer('HotspotOverlay', true)
        ];
        if (Annotation.camera === null) {
            Annotation.camera = app.root.findComponent('camera').entity;
        }
        Annotation.camera.camera.layers = [
            ...Annotation.camera.camera.layers,
            ...Annotation.layers.map(layer => layer.id)
        ];
        Annotation.mesh = Mesh.fromGeometry(app.graphicsDevice, new PlaneGeometry({
            widthSegments: 1,
            lengthSegments: 1
        }));
        // Initialize tooltip dom
        Annotation.tooltipDom = document.createElement('div');
        Annotation.tooltipDom.className = 'pc-annotation';
        Annotation.titleDom = document.createElement('div');
        Annotation.titleDom.className = 'pc-annotation-title';
        Annotation.tooltipDom.appendChild(Annotation.titleDom);
        Annotation.textDom = document.createElement('div');
        Annotation.textDom.className = 'pc-annotation-text';
        Annotation.tooltipDom.appendChild(Annotation.textDom);
        Annotation.parentDom.appendChild(Annotation.tooltipDom);
    }
    /**
     * Creates a circular hotspot texture.
     * @param {AppBase} app - The PlayCanvas AppBase
     * @param {string} label - Label text to draw on the hotspot
     * @param {number} [size] - The texture size (should be power of 2)
     * @param {number} [borderWidth] - The border width in pixels
     * @returns {Texture} The hotspot texture
     * @private
     */
    static _createHotspotTexture(app, label, size = 64, borderWidth = 6) {
        // Create canvas for hotspot texture
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        // First clear with stroke color at zero alpha
        ctx.fillStyle = 'white';
        ctx.globalAlpha = 0;
        ctx.fillRect(0, 0, size, size);
        ctx.globalAlpha = 1.0;
        // Draw dark circle with light border
        const centerX = size / 2;
        const centerY = size / 2;
        const radius = (size / 2) - 4; // Leave space for border
        // Draw main circle
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.fillStyle = 'black';
        ctx.fill();
        // Draw border
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.lineWidth = borderWidth;
        ctx.strokeStyle = 'white';
        ctx.stroke();
        // Draw text
        ctx.font = 'bold 32px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'white';
        ctx.fillText(label, Math.floor(canvas.width / 2), Math.floor(canvas.height / 2) + 1);
        // get pixel data
        const imageData = ctx.getImageData(0, 0, size, size);
        const data = imageData.data;
        // set the color channel of semitransparent pixels to white so the blending at
        // the edges is correct
        for (let i = 0; i < data.length; i += 4) {
            const a = data[i + 3];
            if (a < 255) {
                data[i] = 255;
                data[i + 1] = 255;
                data[i + 2] = 255;
            }
        }
        const texture = new Texture(app.graphicsDevice, {
            width: size,
            height: size,
            format: PIXELFORMAT_RGBA8,
            magFilter: FILTER_LINEAR,
            minFilter: FILTER_LINEAR,
            mipmaps: false,
            levels: [new Uint8Array(data.buffer)]
        });
        return texture;
    }
    /**
     * Creates a material for hotspot rendering.
     * @param {Texture} texture - The texture to use for emissive and opacity
     * @param {object} [options] - Material options
     * @param {number} [options.opacity] - Base opacity multiplier
     * @param {boolean} [options.depthTest] - Whether to perform depth testing
     * @param {boolean} [options.depthWrite] - Whether to write to depth buffer
     * @returns {StandardMaterial} The configured material
     * @private
     */
    static _createHotspotMaterial(texture, { opacity = 1, depthTest = true, depthWrite = true } = {}) {
        const material = new StandardMaterial();
        // Base properties
        material.diffuse = Color.BLACK;
        material.emissive.copy(Annotation.hotspotColor);
        material.emissiveMap = texture;
        material.opacityMap = texture;
        // Alpha properties
        material.opacity = opacity;
        material.alphaTest = 0.01;
        material.blendState = new BlendState(true, BLENDEQUATION_ADD, BLENDMODE_SRC_ALPHA, BLENDMODE_ONE_MINUS_SRC_ALPHA, BLENDEQUATION_ADD, BLENDMODE_ONE, BLENDMODE_ONE);
        // Depth properties
        material.depthTest = depthTest;
        material.depthWrite = depthWrite;
        // Rendering properties
        material.cull = CULLFACE_NONE;
        material.useLighting = false;
        material.shaderChunks.glsl.add({
            'litUserMainEndVS': depthClampGlsl
        });
        material.shaderChunks.wgsl.add({
            'litUserMainEndVS': depthClampWgsl
        });
        material.update();
        return material;
    }
    initialize() {
        // Ensure static resources are initialized
        Annotation._initializeStatic(this.app);
        // Create texture
        this.texture = Annotation._createHotspotTexture(this.app, this.label);
        // Create material the base and overlay material
        this.materials = [
            Annotation._createHotspotMaterial(this.texture, {
                opacity: 1,
                depthTest: true,
                depthWrite: true
            }),
            Annotation._createHotspotMaterial(this.texture, {
                opacity: 0.25,
                depthTest: false,
                depthWrite: false
            })
        ];
        const base = new Entity('base');
        const baseMi = new MeshInstance(Annotation.mesh, this.materials[0]);
        baseMi.cull = false;
        base.addComponent('render', {
            layers: [Annotation.layers[0].id],
            meshInstances: [baseMi]
        });
        const overlay = new Entity('overlay');
        const overlayMi = new MeshInstance(Annotation.mesh, this.materials[1]);
        overlayMi.cull = false;
        overlay.addComponent('render', {
            layers: [Annotation.layers[1].id],
            meshInstances: [overlayMi]
        });
        this.entity.addChild(base);
        this.entity.addChild(overlay);
        // Create hotspot dom
        this.hotspotDom = document.createElement('div');
        this.hotspotDom.className = 'pc-annotation-hotspot';
        // Add click handlers
        this.hotspotDom.addEventListener('click', (e) => {
            e.stopPropagation();
            this.showTooltip();
        });
        const leave = () => {
            if (Annotation.hoverAnnotation === this) {
                Annotation.hoverAnnotation = null;
                this.setHover(false);
            }
        };
        const enter = () => {
            if (Annotation.hoverAnnotation !== null) {
                Annotation.hoverAnnotation.setHover(false);
            }
            Annotation.hoverAnnotation = this;
            this.setHover(true);
        };
        this.hotspotDom.addEventListener('pointerenter', enter);
        this.hotspotDom.addEventListener('pointerleave', leave);
        document.addEventListener('click', () => {
            if (Annotation.activeAnnotation === this) {
                this.hideTooltip();
            }
        });
        Annotation.parentDom.appendChild(this.hotspotDom);
        // Clean up on entity destruction
        this.on('destroy', () => {
            this.hotspotDom.remove();
            if (Annotation.activeAnnotation === this) {
                this.hideTooltip();
            }
            this.materials.forEach(mat => mat.destroy());
            this.materials = [];
            this.texture.destroy();
            this.texture = null;
        });
        this.app.on('prerender', () => {
            this._update();
        });
    }
    /**
     * Update screen-space elements and materials for this annotation. Called each frame from the
     * prerender callback, and also directly from showTooltip to ensure the tooltip is positioned
     * correctly even when the camera hasn't moved (e.g. annotations sharing the same camera pose).
     * @private
     */
    _update() {
        if (!Annotation.camera)
            return;
        const position = this.entity.getPosition();
        const screenPos = Annotation.camera.camera.worldToScreen(position);
        const { viewMatrix } = Annotation.camera.camera;
        viewMatrix.transformPoint(position, vec$1);
        if (vec$1.z >= 0) {
            this._hideElements();
            return;
        }
        this._updatePositions(screenPos);
        this._updateRotationAndScale(-vec$1.z);
        // update material opacity and also directly on the uniform so we
        // can avoid a full material update
        this.materials[0].opacity = Annotation.opacity;
        this.materials[1].opacity = 0.25 * Annotation.opacity;
        this.materials[0].setParameter('material_opacity', Annotation.opacity);
        this.materials[1].setParameter('material_opacity', 0.25 * Annotation.opacity);
    }
    /**
     * Set the hover state of the annotation.
     * @param hover - Whether the annotation is hovered
     * @private
     */
    setHover(hover) {
        this.materials.forEach((material) => {
            material.emissive.copy(hover ? Annotation.hoverColor : Annotation.hotspotColor);
            material.update();
        });
        this.fire('hover', hover);
    }
    /**
     * @private
     */
    showTooltip() {
        Annotation.activeAnnotation = this;
        Annotation.tooltipDom.style.visibility = 'visible';
        Annotation.tooltipDom.style.opacity = '1';
        Annotation.titleDom.textContent = this.title;
        Annotation.textDom.textContent = this.text;
        // Immediately update incase the camera doesn't move
        this._update();
        this.fire('show', this);
    }
    /**
     * @private
     */
    hideTooltip() {
        Annotation.activeAnnotation = null;
        Annotation.tooltipDom.style.opacity = '0';
        // Wait for fade out before hiding
        setTimeout(() => {
            if (Annotation.tooltipDom.style.opacity === '0') {
                Annotation.tooltipDom.style.visibility = 'hidden';
                this.fire('hide');
            }
        }, 200); // Match the transition duration
    }
    /**
     * Hide all elements when annotation is behind camera.
     * @private
     */
    _hideElements() {
        this.hotspotDom.style.display = 'none';
        if (Annotation.activeAnnotation === this) {
            Annotation.tooltipDom.style.visibility = 'hidden';
            Annotation.tooltipDom.style.opacity = '0';
        }
    }
    /**
     * Update screen-space positions of HTML elements.
     * @param {Vec3} screenPos - Screen coordinate
     * @private
     */
    _updatePositions(screenPos) {
        // Show and position hotspot
        this.hotspotDom.style.display = 'block';
        this.hotspotDom.style.left = `${screenPos.x}px`;
        this.hotspotDom.style.top = `${screenPos.y}px`;
        // Re-show tooltip if it was hidden while behind camera
        if (Annotation.activeAnnotation === this) {
            Annotation.tooltipDom.style.visibility = 'visible';
            Annotation.tooltipDom.style.opacity = '1';
        }
        // Position tooltip, clamped to viewport
        if (Annotation.activeAnnotation === this) {
            const tooltip = Annotation.tooltipDom;
            const margin = 8;
            const arrowOffset = 25;
            const tw = tooltip.offsetWidth;
            const th = tooltip.offsetHeight;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            // Default position: to the right of hotspot, vertically centered
            let left = screenPos.x + arrowOffset;
            let top = screenPos.y - th / 2;
            let flipped = false;
            // If tooltip overflows right edge, flip to left side of hotspot
            if (left + tw > vw - margin) {
                left = screenPos.x - arrowOffset - tw;
                flipped = true;
            }
            // Clamp horizontal
            left = Math.max(margin, Math.min(left, vw - tw - margin));
            // Clamp vertical
            top = Math.max(margin, Math.min(top, vh - th - margin));
            // Position arrow to point at the hotspot, clamped within the tooltip
            const arrowY = Math.max(16, Math.min(screenPos.y - top, th - 16));
            tooltip.style.setProperty('--arrow-top', `${arrowY}px`);
            tooltip.classList.toggle('arrow-right', !flipped);
            tooltip.classList.toggle('arrow-left', flipped);
            tooltip.style.transform = 'none';
            tooltip.style.left = `${left}px`;
            tooltip.style.top = `${top}px`;
        }
    }
    /**
     * Update 3D rotation and scale of hotspot planes.
     * @param {number} viewDepth - The view-space depth (positive distance along the camera's forward direction)
     * @private
     */
    _updateRotationAndScale(viewDepth) {
        // Copy camera rotation to align with view plane
        const cameraRotation = Annotation.camera.getRotation();
        this._updateHotspotTransform(this.entity, cameraRotation);
        // Calculate scale based on view depth to maintain constant screen size
        const scale = this._calculateScreenSpaceScale(viewDepth);
        this.entity.setLocalScale(scale, scale, scale);
    }
    /**
     * Update rotation of a single hotspot entity.
     * @param {Entity} hotspot - The hotspot entity to update
     * @param {Quat} cameraRotation - The camera's current rotation
     * @private
     */
    _updateHotspotTransform(hotspot, cameraRotation) {
        hotspot.setRotation(cameraRotation);
        hotspot.rotateLocal(90, 0, 0);
    }
    /**
     * Calculate scale factor to maintain constant screen-space size.
     * @param {number} viewDepth - The view-space depth (positive distance along the camera's forward direction)
     * @returns {number} The scale to apply to hotspot entities
     * @private
     */
    _calculateScreenSpaceScale(viewDepth) {
        // Use the canvas's CSS/client height instead of graphics device height
        const canvas = this.app.graphicsDevice.canvas;
        const screenHeight = canvas.clientHeight;
        // Use view-space depth (not Euclidean distance) to match the projection matrix
        const projMatrix = Annotation.camera.camera.projectionMatrix;
        const worldSize = (Annotation.hotspotSize / screenHeight) * (2 * viewDepth / projMatrix.data[5]);
        return worldSize;
    }
}

class Annotations {
    annotations;
    parentDom;
    _global;
    _parent;
    _scriptMap = new Map();
    constructor(global, hasCameraFrame) {
        // create dom parent
        const parentDom = document.createElement('div');
        parentDom.id = 'annotations';
        Annotation.parentDom = parentDom;
        document.querySelector('#ui').appendChild(parentDom);
        this.annotations = global.settings.annotations;
        this.parentDom = parentDom;
        this._global = global;
        this._parent = global.app.root;
        const { state } = global;
        const updateVisibility = () => {
            const firstPersonGamingControls = ((state.cameraMode === 'walk' || state.cameraMode === 'fly') &&
                state.gamingControls);
            const hidden = !state.showAnnotations || state.controlsHidden || firstPersonGamingControls;
            parentDom.style.display = hidden ? 'none' : 'block';
            Annotation.opacity = hidden ? 0.0 : 1.0;
            if (hidden && Annotation.activeAnnotation) {
                Annotation.activeAnnotation.hideTooltip();
            }
            if (this.annotations.length > 0) {
                global.app.renderNextFrame = true;
            }
        };
        global.events.on('controlsHidden:changed', updateVisibility);
        global.events.on('showAnnotations:changed', updateVisibility);
        global.events.on('cameraMode:changed', updateVisibility);
        global.events.on('gamingControls:changed', updateVisibility);
        updateVisibility();
        if (hasCameraFrame) {
            Annotation.hotspotColor.gamma();
            Annotation.hoverColor.gamma();
        }
        // handle navigator requesting an annotation to be shown
        global.events.on('annotation.navigate', (ann) => {
            const script = this._scriptMap.get(ann);
            if (script) {
                script.showTooltip();
            }
        });
        this._build(this.annotations);
    }
    /**
     * 销毁当前所有标注实体（清空 DOM 热点 + 世界空间实体）。
     * @private
     */
    _clear() {
        const { app, events } = this._global;
        // 移除旧实体
        for (const ann of this._scriptMap.keys()) {
            // 通过 script 找到所属 entity 并销毁
            const script = this._scriptMap.get(ann);
            if (script && script.entity) {
                script.entity.destroy();
            }
        }
        this._scriptMap.clear();
        app.renderNextFrame = true;
    }
    /**
     * 根据标注数据数组重建标注（全量同步）。
     * 用于运行时通过 postMessage 下发的动态标注，复用引擎原生 3D 标注渲染。
     * @param list - 标注数据数组（{ position, title, text }）
     */
    syncFromData(list) {
        this._clear();
        this.annotations = list || [];
        this._build(this.annotations);
    }
    /**
     * 根据当前 annotations 数据创建标注实体与 DOM 热点。
     * @param list - 标注数据数组
     * @private
     */
    _build(list) {
        const { app, events } = this._global;
        const parent = this._parent;
        for (let i = 0; i < list.length; i++) {
            const ann = list[i];
            if (!ann || !Array.isArray(ann.position) || ann.position.length !== 3)
                continue;
            const entity = new Entity();
            entity.addComponent('script');
            entity.script.create(Annotation);
            const script = entity.script;
            script.annotation.label = (i + 1).toString();
            script.annotation.title = ann.title;
            script.annotation.text = ann.text;
            entity.setPosition(ann.position[0], ann.position[1], ann.position[2]);
            parent.addChild(entity);
            this._scriptMap.set(ann, script.annotation);
            // handle an annotation being activated/shown
            script.annotation.on('show', () => {
                events.fire('annotation.activate', ann);
            });
            script.annotation.on('hide', () => {
                events.fire('annotation.deactivate');
            });
            // re-render if hover state changes
            script.annotation.on('hover', (hover) => {
                app.renderNextFrame = true;
            });
        }
    }
}

/**
 * Creates a figure-8 (lemniscate / infinity sign) camera animation track.
 * The camera traces a horizontal figure-8 centered at its initial position
 * while looking at the target point.
 *
 * @param position - Starting location of the camera.
 * @param target - Target point the camera looks at.
 * @param fov - The camera field of view.
 * @param size - Controls the scale of the figure-8 path. The left-right extent equals `size`
 * and the forward-back extent is half that (`size * 0.5`).
 * @param keys - The number of keyframes in the animation.
 * @param duration - The duration of the animation in seconds.
 * @returns The animation track object containing position and target keyframes.
 */
const createFigure8Track = (position, target, fov, size = 1, keys = 24, duration = 20) => {
    const times = new Array(keys).fill(0).map((_, i) => i / keys * duration);
    const positions = [];
    const targets = [];
    const fovs = new Array(keys).fill(fov);
    const amplitude = size * 0.5;
    const dx = position.x - target.x;
    const dz = position.z - target.z;
    const horizontalDist = Math.sqrt(dx * dx + dz * dz);
    // compute local horizontal axes relative to camera-target direction
    let rightX, rightZ;
    let fwdX, fwdZ;
    if (horizontalDist > 0.001) {
        fwdX = dx / horizontalDist;
        fwdZ = dz / horizontalDist;
        rightX = -fwdZ;
        rightZ = fwdX;
    }
    else {
        fwdX = 0;
        fwdZ = 1;
        rightX = 1;
        rightZ = 0;
    }
    for (let i = 0; i < keys; ++i) {
        const t = i / keys * Math.PI * 2;
        // lemniscate offsets: sin(t) for left-right, sin(2t)/2 for forward-back
        const offsetRight = amplitude * Math.sin(t);
        const offsetFwd = amplitude * Math.sin(2 * t) / 2;
        positions.push(position.x + rightX * offsetRight + fwdX * offsetFwd);
        positions.push(position.y);
        positions.push(position.z + rightZ * offsetRight + fwdZ * offsetFwd);
        targets.push(target.x);
        targets.push(target.y);
        targets.push(target.z);
    }
    return {
        name: 'figure8',
        duration,
        frameRate: 1,
        loopMode: 'repeat',
        interpolation: 'spline',
        smoothness: 1,
        keyframes: {
            times,
            values: {
                position: positions,
                target: targets,
                fov: fovs
            }
        }
    };
};

/**
 * Creates a rotation animation track
 *
 * @param position - Starting location of the camera.
 * @param target - Target point around which to rotate
 * @param fov - The camera field of view.
 * @param keys - The number of keys in the animation.
 * @param duration - The duration of the animation in seconds.
 * @returns - The animation track object containing position and target keyframes.
 */
const createRotateTrack = (position, target, fov, keys = 12, duration = 20) => {
    const times = new Array(keys).fill(0).map((_, i) => i / keys * duration);
    const positions = [];
    const targets = [];
    const fovs = new Array(keys).fill(fov);
    const dx = position.x - target.x;
    const dy = position.y - target.y;
    const dz = position.z - target.z;
    const horizontalRadius = Math.sqrt(dx * dx + dz * dz);
    const totalDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // when the offset is nearly vertical, use a fraction of the total distance
    // as the orbit radius so the camera actually moves in a circle
    const minRadius = totalDist * 0.3;
    const radius = Math.max(horizontalRadius, minRadius);
    const startAngle = Math.atan2(dx, dz);
    for (let i = 0; i < keys; ++i) {
        const angle = startAngle - i / keys * Math.PI * 2;
        positions.push(target.x + radius * Math.sin(angle));
        positions.push(target.y + dy);
        positions.push(target.z + radius * Math.cos(angle));
        targets.push(target.x);
        targets.push(target.y);
        targets.push(target.z);
    }
    return {
        name: 'rotate',
        duration,
        frameRate: 1,
        loopMode: 'repeat',
        interpolation: 'spline',
        smoothness: 1,
        keyframes: {
            times,
            values: {
                position: positions,
                target: targets,
                fov: fovs
            }
        }
    };
};

/**
 * Damping function to smooth out transitions.
 *
 * @param damping - Damping factor (0 < damping < 1).
 * @param dt - Delta time in seconds.
 * @returns - Damping factor adjusted for the delta time.
 */
