/* ===== M11 XR扩展 =====
 * 物理拆分模块 (M11)
 * 原始范围: index.js 第 88920~89875 行  (源: index.bundle-legacy.js)
 * 加载方式: 经典 <script> 顺序加载，与相邻模块共享全局作用域
 * 改动约定: 可直接编辑本文件；自研改动标 ★ 并同步 CUSTOM_PATCHES.md
 */
class XrControllers extends Script {
    static scriptName = 'xrControllers';

    /**
     * The base URL for fetching the WebXR input profiles.
     *
     * @attribute
     * @type {string}
     */
    basePath = 'https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets/dist/profiles';

    /**
     * Map of input sources to their controller data (entity, joint mappings, and asset).
     *
     * @type {Map<XrInputSource, { entity: import('playcanvas').Entity, jointMap: Map, asset: import('playcanvas').Asset }>}
     */
    controllers = new Map();

    /**
     * Set of input sources currently being loaded (to handle race conditions).
     *
     * @type {Set<XrInputSource>}
     * @private
     */
    _pendingInputSources = new Set();

    /**
     * Whether controller models are currently visible.
     *
     * @type {boolean}
     * @private
     */
    _visible = true;

    /**
     * Bound event handlers for proper cleanup.
     *
     * @type {{ onAdd: (inputSource: XrInputSource) => void, onRemove: (inputSource: XrInputSource) => void, onXrEnd: () => void } | null}
     * @private
     */
    _handlers = null;

    initialize() {
        if (!this.app.xr) {
            console.error('XrControllers script requires XR to be enabled on the application');
            return;
        }

        // Create bound handlers for proper cleanup
        this._handlers = {
            onAdd: this._onInputSourceAdd.bind(this),
            onRemove: this._onInputSourceRemove.bind(this),
            onXrEnd: this._onXrEnd.bind(this)
        };

        // Listen for input source changes
        this.app.xr.input.on('add', this._handlers.onAdd);
        this.app.xr.input.on('remove', this._handlers.onRemove);

        // Listen for XR session end to clean up all controllers
        this.app.xr.on('end', this._handlers.onXrEnd);

        // Clean up on script destroy
        this.once('destroy', () => {
            this._onDestroy();
        });
    }

    /**
     * Cleans up all resources when the script is destroyed.
     *
     * @private
     */
    _onDestroy() {
        if (this._handlers && this.app.xr) {
            this.app.xr.input.off('add', this._handlers.onAdd);
            this.app.xr.input.off('remove', this._handlers.onRemove);
            this.app.xr.off('end', this._handlers.onXrEnd);
        }

        // Destroy all controller entities
        this._destroyAllControllers();

        this._handlers = null;
        this._pendingInputSources.clear();
    }

    /**
     * Handles XR session end by cleaning up all controllers.
     *
     * @private
     */
    _onXrEnd() {
        this._destroyAllControllers();
        this._pendingInputSources.clear();
    }

    /**
     * Destroys a single controller and its associated resources.
     *
     * @param {XrInputSource} inputSource - The input source to destroy.
     * @private
     */
    _destroyController(inputSource) {
        const controller = this.controllers.get(inputSource);
        if (!controller) return;

        controller.entity.destroy();

        if (controller.asset) {
            this.app.assets.remove(controller.asset);
            controller.asset.unload();
        }

        this.controllers.delete(inputSource);
        this.app.fire('xr:controller:remove', inputSource);
    }

    /**
     * Destroys all controller entities and clears the map.
     *
     * @private
     */
    _destroyAllControllers() {
        for (const inputSource of this.controllers.keys()) {
            this._destroyController(inputSource);
        }
    }

    /**
     * Tries to load profiles sequentially, returning the first successful result.
     *
     * @param {XrInputSource} inputSource - The input source.
     * @param {string[]} profiles - Array of profile IDs to try.
     * @param {number} [index=0] - Current index in the profiles array.
     * @returns {Promise<{ profileId: string, asset: import('playcanvas').Asset } | null>} The result or null.
     * @private
     */
    async _tryLoadProfiles(inputSource, profiles, index = 0) {
        if (index >= profiles.length) return null;
        if (!this._pendingInputSources.has(inputSource)) return null;

        const result = await this._loadProfile(inputSource, profiles[index]);
        if (result) return result;

        return this._tryLoadProfiles(inputSource, profiles, index + 1);
    }

    /**
     * Called when an input source is added.
     *
     * @param {XrInputSource} inputSource - The input source that was added.
     * @private
     */
    async _onInputSourceAdd(inputSource) {
        if (!inputSource.profiles?.length) {
            console.warn('XrControllers: No profiles available for input source');
            return;
        }

        // Track this input source as pending to handle race conditions
        this._pendingInputSources.add(inputSource);

        // Load profiles sequentially and stop on first success
        const successfulResult = await this._tryLoadProfiles(inputSource, inputSource.profiles);

        // Check if input source was removed during loading
        if (!this._pendingInputSources.has(inputSource)) {
            // Clean up the loaded asset if we got one
            if (successfulResult?.asset) {
                this.app.assets.remove(successfulResult.asset);
                successfulResult.asset.unload();
            }
            return;
        }

        // Remove from pending set
        this._pendingInputSources.delete(inputSource);

        if (successfulResult) {
            const { asset } = successfulResult;
            const container = asset.resource;
            const entity = container.instantiateRenderEntity();
            this.app.root.addChild(entity);

            // Apply current visibility state
            entity.enabled = this._visible;

            // Build joint map for hand tracking
            const jointMap = new Map();
            if (inputSource.hand) {
                for (const joint of inputSource.hand.joints) {
                    const jointEntity = entity.findByName(joint.id);
                    if (jointEntity) {
                        jointMap.set(joint, jointEntity);
                    }
                }
            }

            this.controllers.set(inputSource, { entity, jointMap, asset });

            // Fire event for other scripts to coordinate
            this.app.fire('xr:controller:add', inputSource, entity);
        } else {
            console.warn('XrControllers: No compatible profiles found for input source');
        }
    }

    /**
     * Loads a single profile and its model.
     *
     * @param {XrInputSource} inputSource - The input source.
     * @param {string} profileId - The profile ID to load.
     * @returns {Promise<{ profileId: string, asset: import('playcanvas').Asset } | null>} The result or null on failure.
     * @private
     */
    async _loadProfile(inputSource, profileId) {
        const profileUrl = `${this.basePath}/${profileId}/profile.json`;

        try {
            const response = await fetch(profileUrl);
            if (!response.ok) {
                return null;
            }

            const profile = await response.json();
            const layoutPath = profile.layouts[inputSource.handedness]?.assetPath || '';
            const assetPath = `${this.basePath}/${profile.profileId}/${inputSource.handedness}${layoutPath.replace(/^\/?(left|right)/, '')}`;

            // Load the model
            const asset = await new Promise((resolve, reject) => {
                this.app.assets.loadFromUrl(assetPath, 'container', (err, asset) => {
                    if (err) reject(err);
                    else resolve(asset);
                });
            });

            return { profileId, asset };
        } catch (error) {
            // Silently fail for individual profiles - we'll try the next one
            return null;
        }
    }

    /**
     * Called when an input source is removed.
     *
     * @param {XrInputSource} inputSource - The input source that was removed.
     * @private
     */
    _onInputSourceRemove(inputSource) {
        // Remove from pending set if still loading
        this._pendingInputSources.delete(inputSource);
        this._destroyController(inputSource);
    }

    /**
     * Sets the visibility state of controller models.
     *
     * @type {boolean}
     */
    set visible(value) {
        if (this._visible === value) return;

        this._visible = value;

        for (const [, controller] of this.controllers) {
            controller.entity.enabled = value;
        }
    }

    /**
     * Gets the visibility state of controller models.
     *
     * @type {boolean}
     */
    get visible() {
        return this._visible;
    }

    update(dt) {
        if (!this.app.xr?.active || !this._visible) return;

        for (const [inputSource, { entity, jointMap }] of this.controllers) {
            if (inputSource.hand) {
                // Update hand joint positions
                for (const [joint, jointEntity] of jointMap) {
                    jointEntity.setPosition(joint.getPosition());
                    jointEntity.setRotation(joint.getRotation());
                }
            } else {
                // Update controller position
                const position = inputSource.getPosition();
                const rotation = inputSource.getRotation();
                if (position) entity.setPosition(position);
                if (rotation) entity.setRotation(rotation);
            }
        }
    }
}

/** @import { XrInputSource } from 'playcanvas' */

/**
 * Handles VR navigation with support for teleportation, smooth locomotion, snap or smooth
 * turning, and snap vertical movement. All methods can be enabled simultaneously, allowing
 * users to choose their preferred navigation method on the fly.
 *
 * Teleportation: Point and teleport using trigger/pinch gestures
 * Smooth Locomotion: Use left thumbstick for XZ movement
 * Turning: Right thumbstick X-axis — snap turn (default) or continuous smooth turn, selected
 *   via {@link XrNavigation#turnMode}
 * Snap Vertical: Use right thumbstick Y-axis to snap up/down (right grip for larger jumps)
 *
 * This script should be attached to a parent entity of the camera entity used for the XR
 * session. The entity hierarchy should be: XrNavigationEntity > CameraEntity for proper
 * locomotion handling. Use it in conjunction with the `XrControllers` script.
 */
class XrNavigation extends Script {
    static scriptName = 'xrNavigation';

    /**
     * Enable teleportation navigation using trigger/pinch gestures.
     * @attribute
     */
    enableTeleport = true;

    /**
     * Enable smooth locomotion using thumbsticks.
     * @attribute
     */
    enableMove = true;

    /**
     * Speed of smooth locomotion movement in meters per second.
     * @attribute
     * @range [0.1, 10]
     * @enabledif {enableMove}
     */
    movementSpeed = 1.5;

    /**
     * Selects the right-thumbstick turn behaviour. One of:
     * - `'snap'`: discrete rotation of {@link XrNavigation#rotateSpeed} degrees per gesture
     *   (default; existing behaviour).
     * - `'smooth'`: continuous rotation at {@link XrNavigation#smoothTurnSpeed} degrees/second
     *   while the thumbstick is past {@link XrNavigation#smoothTurnThreshold}.
     * - `'none'`: thumbstick X is ignored.
     * @attribute
     * @enabledif {enableMove}
     */
    turnMode = 'snap';

    /**
     * Angle in degrees for each snap turn. Used when {@link XrNavigation#turnMode} is `'snap'`.
     * @attribute
     * @range [15, 180]
     * @enabledif {enableMove}
     */
    rotateSpeed = 45;

    /**
     * Thumbstick deadzone threshold for movement.
     * @attribute
     * @range [0, 0.5]
     * @precision 0.01
     * @enabledif {enableMove}
     */
    movementThreshold = 0.1;

    /**
     * Thumbstick threshold to trigger snap turning.
     * @attribute
     * @range [0.1, 1]
     * @precision 0.01
     * @enabledif {enableMove}
     */
    rotateThreshold = 0.5;

    /**
     * Thumbstick threshold to reset snap turn state.
     * @attribute
     * @range [0.05, 0.5]
     * @precision 0.01
     * @enabledif {enableMove}
     */
    rotateResetThreshold = 0.25;

    /**
     * Rotation speed in degrees per second when {@link XrNavigation#turnMode} is `'smooth'`.
     * @attribute
     * @range [30, 360]
     * @enabledif {enableMove}
     */
    smoothTurnSpeed = 90;

    /**
     * Deadzone for the right-thumbstick X-axis when {@link XrNavigation#turnMode} is `'smooth'`.
     * Below this magnitude the stick is treated as centred.
     * @attribute
     * @range [0, 0.5]
     * @precision 0.01
     * @enabledif {enableMove}
     */
    smoothTurnThreshold = 0.15;

    /**
     * Maximum distance for teleportation in meters.
     * @attribute
     * @range [1, 50]
     * @enabledif {enableTeleport}
     */
    maxTeleportDistance = 10;

    /**
     * Radius of the teleport target indicator circle.
     * @attribute
     * @range [0.1, 2]
     * @precision 0.1
     * @enabledif {enableTeleport}
     */
    teleportIndicatorRadius = 0.2;

    /**
     * Number of segments for the teleport indicator circle.
     * @attribute
     * @range [8, 64]
     * @enabledif {enableTeleport}
     */
    teleportIndicatorSegments = 16;

    /**
     * Color for valid teleportation areas.
     * @attribute
     * @enabledif {enableTeleport}
     */
    validTeleportColor = new Color(0, 1, 0);

    /**
     * Color for invalid teleportation areas.
     * @attribute
     * @enabledif {enableTeleport}
     */
    invalidTeleportColor = new Color(1, 0, 0);

    /**
     * Color for controller rays.
     * @attribute
     * @enabledif {enableMove}
     */
    controllerRayColor = new Color(1, 1, 1);

    /**
     * Enable snap vertical movement using right thumbstick Y (controllers only).
     * @attribute
     */
    enableSnapVertical = true;

    /**
     * Height in meters for each vertical snap.
     * @attribute
     * @range [0.1, 2]
     * @precision 0.1
     * @enabledif {enableSnapVertical}
     */
    snapVerticalHeight = 0.5;

    /**
     * Height in meters for each vertical snap when holding right grip (boost).
     * @attribute
     * @range [0.5, 10]
     * @precision 0.5
     * @enabledif {enableSnapVertical}
     */
    snapVerticalBoostHeight = 2.0;

    /**
     * Thumbstick Y threshold to trigger vertical snap.
     * @attribute
     * @range [0.1, 1]
     * @precision 0.01
     * @enabledif {enableSnapVertical}
     */
    snapVerticalThreshold = 0.5;

    /**
     * Thumbstick Y threshold to reset vertical snap state.
     * @attribute
     * @range [0.05, 0.5]
     * @precision 0.01
     * @enabledif {enableSnapVertical}
     */
    snapVerticalResetThreshold = 0.25;

    /** @type {Set<XrInputSource>} */
    inputSources = new Set();

    /** @type {Map<XrInputSource, boolean>} */
    activePointers = new Map();

    /** @type {Map<XrInputSource, { handleSelectStart: Function, handleSelectEnd: Function }>} */
    inputHandlers = new Map();

    // Rotation state for snap turning
    lastRotateValue = 0;

    // Vertical state for snap vertical movement
    lastVerticalValue = 0;

    // Pre-allocated objects for performance (object pooling)
    tmpVec2A = new Vec2();

    tmpVec2B = new Vec2();

    tmpVec3A = new Vec3();

    tmpVec3B = new Vec3();

    // Color objects
    validColor = new Color();

    invalidColor = new Color();

    rayColor = new Color();

    // Camera reference for movement calculations
    /** @type {import('playcanvas').Entity | null} */
    cameraEntity = null;

    initialize() {
        if (!this.app.xr) {
            console.error('XrNavigation script requires XR to be enabled on the application');
            return;
        }

        // Log enabled navigation methods
        const methods = [];
        if (this.enableTeleport) methods.push('teleportation');
        if (this.enableMove) methods.push('smooth movement');
        if (this.enableSnapVertical) methods.push('snap vertical');
        console.log(`XrNavigation: Enabled methods - ${methods.join(', ')}`);

        if (!this.enableTeleport && !this.enableMove && !this.enableSnapVertical) {
            console.warn('XrNavigation: All navigation methods are disabled. Navigation will not work.');
        }

        // Initialize color objects from Color attributes
        this.validColor.copy(this.validTeleportColor);
        this.invalidColor.copy(this.invalidTeleportColor);
        this.rayColor.copy(this.controllerRayColor);

        // Find camera entity - should be a child of this entity
        const cameraComponent = this.entity.findComponent('camera');
        this.cameraEntity = cameraComponent ? cameraComponent.entity : null;

        if (!this.cameraEntity) {
            console.warn('XrNavigation: Camera entity not found. Looking for camera in children...');

            // First try to find by name - cast to Entity since we know it should be one
            const foundByName = this.entity.findByName('camera');
            this.cameraEntity = /** @type {import('playcanvas').Entity | null} */ (foundByName);

            // If not found, search children for entity with camera component
            if (!this.cameraEntity) {
                for (const child of this.entity.children) {
                    const childEntity = /** @type {import('playcanvas').Entity} */ (child);
                    if (childEntity.camera) {
                        this.cameraEntity = childEntity;
                        break;
                    }
                }
            }

            if (!this.cameraEntity) {
                console.error('XrNavigation: No camera entity found. Movement calculations may not work correctly.');
            }
        }

        this.app.xr.input.on('add', (inputSource) => {
            const handleSelectStart = () => {
                this.activePointers.set(inputSource, true);
            };

            const handleSelectEnd = () => {
                this.activePointers.set(inputSource, false);
                // Only teleport when teleportation is enabled. Otherwise a select/pinch gesture
                // (e.g. used to click a UI element) would still snap the rig to the floor point
                // under the ray.
                if (this.enableTeleport) {
                    this.tryTeleport(inputSource);
                }
            };

            // Attach the handlers
            inputSource.on('selectstart', handleSelectStart);
            inputSource.on('selectend', handleSelectEnd);

            // Store the handlers in the map
            this.inputHandlers.set(inputSource, { handleSelectStart, handleSelectEnd });
            this.inputSources.add(inputSource);
        });

        this.app.xr.input.on('remove', (inputSource) => {
            const handlers = this.inputHandlers.get(inputSource);
            if (handlers) {
                inputSource.off('selectstart', handlers.handleSelectStart);
                inputSource.off('selectend', handlers.handleSelectEnd);
                this.inputHandlers.delete(inputSource);
            }
            this.activePointers.delete(inputSource);
            this.inputSources.delete(inputSource);
        });
    }

    findPlaneIntersection(origin, direction) {
        // Find intersection with y=0 plane
        if (Math.abs(direction.y) < 0.00001) return null;  // Ray is parallel to plane

        const t = -origin.y / direction.y;
        if (t < 0) return null;  // Intersection is behind the ray

        return new Vec3(
            origin.x + direction.x * t,
            0,
            origin.z + direction.z * t
        );
    }

    tryTeleport(inputSource) {
        const origin = inputSource.getOrigin();
        const direction = inputSource.getDirection();

        const hitPoint = this.findPlaneIntersection(origin, direction);
        if (hitPoint) {
            // Adjust for camera's local XZ offset so the user's head ends up at the target
            if (this.cameraEntity) {
                const cameraLocalPos = this.cameraEntity.getLocalPosition();
                hitPoint.x -= cameraLocalPos.x;
                hitPoint.z -= cameraLocalPos.z;
            }

            const cameraY = this.entity.getPosition().y;
            hitPoint.y = cameraY;
            this.entity.setPosition(hitPoint);
        }
    }

    update(dt) {
        // Handle smooth locomotion and snap turning
        if (this.enableMove) {
            this.handleSmoothLocomotion(dt);
        }

        // Handle snap vertical movement (controllers only)
        if (this.enableSnapVertical) {
            this.handleSnapVertical();
        }

        // Handle teleportation
        if (this.enableTeleport) {
            this.handleTeleportation();
        }

        // Always show controller rays for debugging/visualization
        this.renderControllerRays();
    }

    handleSmoothLocomotion(dt) {
        if (!this.cameraEntity) return;

        for (const inputSource of this.inputSources) {
            // Require a gamepad with thumbstick axes (axes[2]/[3]). Hand-tracking sources
            // (e.g. Apple Vision Pro) report a gamepad with no axes, which would read as NaN.
            if (!inputSource.gamepad || inputSource.gamepad.axes.length < 4) continue;

            // Left controller - movement
            if (inputSource.handedness === 'left') {
                // Get thumbstick input (axes[2] = X, axes[3] = Y)
                this.tmpVec2A.set(inputSource.gamepad.axes[2], inputSource.gamepad.axes[3]);

                // Check if input exceeds deadzone
                if (this.tmpVec2A.length() > this.movementThreshold) {
                    this.tmpVec2A.normalize();

                    // Calculate camera-relative movement direction
                    const forward = this.cameraEntity.forward;
                    this.tmpVec2B.x = forward.x;
                    this.tmpVec2B.y = forward.z;
                    this.tmpVec2B.normalize();

                    // Calculate rotation angle based on camera yaw
                    const rad = Math.atan2(this.tmpVec2B.x, this.tmpVec2B.y) - Math.PI / 2;

                    // Apply rotation to movement vector
                    const t = this.tmpVec2A.x * Math.sin(rad) - this.tmpVec2A.y * Math.cos(rad);
                    this.tmpVec2A.y = this.tmpVec2A.y * Math.sin(rad) + this.tmpVec2A.x * Math.cos(rad);
                    this.tmpVec2A.x = t;

                    // Scale by movement speed and delta time
                    this.tmpVec2A.mulScalar(this.movementSpeed * dt);

                    // Apply movement to camera parent (this entity)
                    this.entity.translate(this.tmpVec2A.x, 0, this.tmpVec2A.y);
                }
            } else if (inputSource.handedness === 'right') { // Right controller - turning
                if (this.turnMode === 'smooth') {
                    this.handleSmoothTurning(inputSource, dt);
                } else if (this.turnMode === 'snap') {
                    this.handleSnapTurning(inputSource);
                }
                // 'none' → thumbstick X is ignored
            }
        }
    }

    handleSnapTurning(inputSource) {
        // Get rotation input from right thumbstick X-axis
        const rotate = -inputSource.gamepad.axes[2];

        // Hysteresis system to prevent multiple rotations from single gesture
        if (this.lastRotateValue > 0 && rotate < this.rotateResetThreshold) {
            this.lastRotateValue = 0;
        } else if (this.lastRotateValue < 0 && rotate > -this.rotateResetThreshold) {
            this.lastRotateValue = 0;
        }

        // Only rotate when thumbstick crosses threshold from neutral position
        if (this.lastRotateValue === 0 && Math.abs(rotate) > this.rotateThreshold) {
            this.lastRotateValue = Math.sign(rotate);

            if (this.cameraEntity) {
                // Rotate around camera position, not entity origin
                this.tmpVec3A.copy(this.cameraEntity.getLocalPosition());
                this.entity.translateLocal(this.tmpVec3A);
                this.entity.rotateLocal(0, Math.sign(rotate) * this.rotateSpeed, 0);
                this.entity.translateLocal(this.tmpVec3A.mulScalar(-1));
            }
        }
    }

    /**
     * Continuous turn at {@link XrNavigation#smoothTurnSpeed} degrees per second while the
     * right thumbstick X-axis is held past {@link XrNavigation#smoothTurnThreshold}. Rotates
     * around the camera's local position so the view pivots in place rather than orbiting
     * the rig origin.
     *
     * @param {XrInputSource} inputSource - The right-hand input source.
     * @param {number} dt - Frame delta time in seconds.
     */
    handleSmoothTurning(inputSource, dt) {
        const turn = -inputSource.gamepad.axes[2];
        if (Math.abs(turn) <= this.smoothTurnThreshold) return;
        if (!this.cameraEntity) return;

        this.tmpVec3A.copy(this.cameraEntity.getLocalPosition());
        this.entity.translateLocal(this.tmpVec3A);
        this.entity.rotateLocal(0, turn * this.smoothTurnSpeed * dt, 0);
        this.entity.translateLocal(this.tmpVec3A.mulScalar(-1));
    }

    /**
     * Handles snap vertical movement using right thumbstick Y.
     * Uses hysteresis to prevent multiple snaps from a single gesture.
     * Hold right grip for larger snap height (boost).
     *
     * @private
     */
    handleSnapVertical() {
        // Find right controller
        let rightController = null;

        for (const inputSource of this.inputSources) {
            // Require a gamepad with thumbstick axes — see handleSmoothLocomotion.
            if (!inputSource.gamepad || inputSource.gamepad.axes.length < 4) continue;
            if (inputSource.handedness === 'right') {
                rightController = inputSource;
                break;
            }
        }

        if (!rightController || !rightController.gamepad) return;

        // Get vertical input from right thumbstick Y axis (negative = up on stick)
        const vertical = -rightController.gamepad.axes[3];

        // Hysteresis system to prevent multiple snaps from single gesture
        if (this.lastVerticalValue > 0 && vertical < this.snapVerticalResetThreshold) {
            this.lastVerticalValue = 0;
        } else if (this.lastVerticalValue < 0 && vertical > -this.snapVerticalResetThreshold) {
            this.lastVerticalValue = 0;
        }

        // Only snap when thumbstick crosses threshold from neutral position
        if (this.lastVerticalValue === 0 && Math.abs(vertical) > this.snapVerticalThreshold) {
            this.lastVerticalValue = Math.sign(vertical);

            // Check if right grip is held for boost
            const rightGripPressed = rightController.gamepad.buttons[1]?.pressed;
            const snapHeight = rightGripPressed ?
                this.snapVerticalBoostHeight :
                this.snapVerticalHeight;

            // Apply vertical snap (positive = up, negative = down)
            this.entity.translate(0, Math.sign(vertical) * snapHeight, 0);
        }
    }

    handleTeleportation() {
        for (const inputSource of this.inputSources) {
            // Only show teleportation ray when trigger/select is pressed
            if (!this.activePointers.get(inputSource)) continue;

            const start = inputSource.getOrigin();
            const direction = inputSource.getDirection();

            const hitPoint = this.findPlaneIntersection(start, direction);

            if (hitPoint && this.isValidTeleportDistance(hitPoint)) {
                // Draw line to intersection point
                this.app.drawLine(start, hitPoint, this.validColor);
                this.drawTeleportIndicator(hitPoint);
            } else {
                // Draw full length ray if no intersection or invalid distance
                this.tmpVec3B.copy(direction).mulScalar(this.maxTeleportDistance).add(start);
                this.app.drawLine(start, this.tmpVec3B, this.invalidColor);
            }
        }
    }

    renderControllerRays() {
        // Only render controller rays when smooth movement is enabled
        // (teleport rays are handled separately in handleTeleportation)
        if (!this.enableMove) return;

        for (const inputSource of this.inputSources) {
            // Skip if currently teleporting (handled by handleTeleportation)
            if (this.activePointers.get(inputSource)) continue;

            const start = inputSource.getOrigin();
            this.tmpVec3B.copy(inputSource.getDirection()).mulScalar(2).add(start);
            this.app.drawLine(start, this.tmpVec3B, this.rayColor);
        }
    }

    isValidTeleportDistance(hitPoint) {
        const distance = hitPoint.distance(this.entity.getPosition());
        return distance <= this.maxTeleportDistance;
    }

    drawTeleportIndicator(point) {
        // Draw a circle at the teleport point using configurable attributes
        const segments = this.teleportIndicatorSegments;
        const radius = this.teleportIndicatorRadius;

        for (let i = 0; i < segments; i++) {
            const angle1 = (i / segments) * Math.PI * 2;
            const angle2 = ((i + 1) / segments) * Math.PI * 2;

            const x1 = point.x + Math.cos(angle1) * radius;
            const z1 = point.z + Math.sin(angle1) * radius;
            const x2 = point.x + Math.cos(angle2) * radius;
            const z2 = point.z + Math.sin(angle2) * radius;

            // Use pre-allocated vectors to avoid garbage collection
            this.tmpVec3A.set(x1, 0.01, z1);  // Slightly above ground to avoid z-fighting
            this.tmpVec3B.set(x2, 0.01, z2);

            this.app.drawLine(this.tmpVec3A, this.tmpVec3B, this.validColor);
        }
    }
}

// On entering/exiting AR, we need to set the camera clear color to transparent black
const initXr = (global) => {
    const { app, events, state, camera, renderer } = global;
    // Engine availability is backend-aware (2.20+): under WebGPU a session is only
    // reported available when it can start on the current device (browser exposes
    // XRGPUBinding, e.g. Safari on Apple Vision Pro). A session the WebGPU device
    // can't host may still run after reloading into WebGL, so keep the buttons
    // visible then — the UI offers that reload when the session can't start directly.
    let webglAR = false;
    let webglVR = false;
    const updateAvailable = () => {
        state.hasAR = app.xr.isAvailable('immersive-ar') || webglAR;
        state.hasVR = app.xr.isAvailable('immersive-vr') || webglVR;
    };
    updateAvailable();
    app.xr.on('available', updateAvailable);
    if (renderer === 'webgpu') {
        Promise.all([
            XrManager.isDeviceSupported(DEVICETYPE_WEBGL2, 'immersive-ar'),
            XrManager.isDeviceSupported(DEVICETYPE_WEBGL2, 'immersive-vr')
        ]).then(([ar, vr]) => {
            webglAR = ar;
            webglVR = vr;
            updateAvailable();
        });
    }
    const parent = camera.parent;
    const clearColor = new Color();
    const parentPosition = new Vec3();
    const parentRotation = new Quat();
    const cameraPosition = new Vec3();
    const cameraRotation = new Quat();
    const angles = new Vec3();
    parent.addComponent('script');
    parent.script.create(XrControllers);
    parent.script.create(XrNavigation);
    app.xr.on('start', () => {
        app.autoRender = true;
        // cache original camera rig positions and rotations
        parentPosition.copy(parent.getPosition());
        parentRotation.copy(parent.getRotation());
        cameraPosition.copy(camera.getPosition());
        cameraRotation.copy(camera.getRotation());
        cameraRotation.getEulerAngles(angles);
        // copy transform to parent to XR/VR mode starts in the right place
        parent.setPosition(cameraPosition.x, 0, cameraPosition.z);
        parent.setEulerAngles(0, angles.y, 0);
        if (app.xr.type === 'immersive-ar') {
            clearColor.copy(camera.camera.clearColor);
            camera.camera.clearColor = new Color(0, 0, 0, 0);
        }
    });
    app.xr.on('end', () => {
        app.autoRender = false;
        // restore camera to pre-XR state
        parent.setPosition(parentPosition);
        parent.setRotation(parentRotation);
        camera.setPosition(cameraPosition);
        camera.setRotation(cameraRotation);
        if (app.xr.type === 'immersive-ar') {
            camera.camera.clearColor = clearColor;
        }
        // Restore the canvas to the correct position in the DOM after exiting XR. In
        // some browsers (e.g. Chrome on Android) the canvas is moved to a new root
        // during XR, and needs to be moved back on exit.
        requestAnimationFrame(() => {
            document.body.prepend(app.graphicsDevice.canvas);
            app.renderNextFrame = true;
        });
    });
    const start = (type) => {
        camera.camera.nearClip = 0.01;
        camera.camera.farClip = 1000;
        app.xr.start(app.root.findComponent('camera'), type, 'local-floor');
    };
    events.on('startAR', () => start('immersive-ar'));
    events.on('startVR', () => start('immersive-vr'));
    events.on('inputEvent', (event) => {
        if (event === 'cancel' && app.xr.active) {
            app.xr.end();
        }
    });
};

