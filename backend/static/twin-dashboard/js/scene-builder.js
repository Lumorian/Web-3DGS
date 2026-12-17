/**
 * PlayCanvas 场景构建器
 * 负责：初始化应用、相机、灯光、网格、坐标轴、GLB 加载
 */
export class SceneBuilder {
  constructor(canvas, logger) {
    this.canvas = canvas;
    this.logger = logger;
    this.app = null;
    this.glbEntity = null;
    this.glbContainer = null;
    this.onLoaded = null;
  }

  async init() {
    this.app = new pc.Application(this.canvas, {
      mouse: new pc.Mouse(this.canvas),
      touch: new pc.TouchDevice(this.canvas),
      elementInput: new pc.ElementInput(this.canvas),
    });
    this.app.start();
    this.app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
    this.app.setCanvasResolution(pc.RESOLUTION_AUTO);

    const resize = () => this.app.resizeCanvas();
    window.addEventListener('resize', resize);

    this.app.scene.ambientLight = new pc.Color(0.4, 0.4, 0.45);

    this.createCamera();
    this.createLights();
    this.createGrid();
    this.createAxisGizmo();

    this.app.on('update', (dt) => this.onUpdate?.(dt));
    return this.app;
  }

  createCamera() {
    const camera = new pc.Entity('Camera');
    camera.addComponent('camera', {
      clearColor: new pc.Color(0.043, 0.058, 0.098, 1),
      fov: 45,
      near: 0.1,
      far: 1000,
    });
    camera.setPosition(3, 2.5, 4);
    camera.lookAt(pc.Vec3.ZERO);
    this.app.root.addChild(camera);
    this.camera = camera;
  }

  createLights() {
    const light = new pc.Entity('DirectionalLight');
    light.addComponent('light', { type: 'directional', intensity: 1.2 });
    light.setEulerAngles(45, 30, 0);
    this.app.root.addChild(light);

    const fill = new pc.Entity('FillLight');
    fill.addComponent('light', { type: 'directional', intensity: 0.4 });
    fill.setEulerAngles(-30, -60, 0);
    this.app.root.addChild(fill);
  }

  createGrid() {
    const color = new pc.Color(0.2, 0.25, 0.35);
    const size = 10;
    const steps = 20;
    const step = size / steps;

    for (let i = 0; i <= steps; i++) {
      const pos = -size / 2 + i * step;
      this.addLine([pos, 0, -size / 2], [pos, 0, size / 2], color);
      this.addLine([-size / 2, 0, pos], [size / 2, 0, pos], color);
    }
  }

  addLine(from, to, color) {
    const entity = new pc.Entity();
    entity.addComponent('render', { type: 'box' });
    entity.setLocalScale(0.005, 0.005, new pc.Vec3(from[0] - to[0], from[1] - to[1], from[2] - to[2]).length());
    entity.setPosition((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2);
    entity.render.material = new pc.StandardMaterial();
    entity.render.material.emissive = color;
    entity.render.material.update();
    this.app.root.addChild(entity);
  }

  createAxisGizmo() {
    const origin = [0, 0.01, 0];
    this.addLine(origin, [1, 0.01, 0], new pc.Color(1, 0.3, 0.3));
    this.addLine(origin, [0, 1.01, 0], new pc.Color(0.3, 1, 0.3));
    this.addLine(origin, [0, 0.01, 1], new pc.Color(0.3, 0.5, 1));
  }

  async loadGlb(url) {
    this.logger.info(`开始加载 GLB: ${url}`);
    if (!this.app) throw new Error('PlayCanvas 应用未初始化');

    return new Promise((resolve, reject) => {
      this.app.assets.loadFromUrl(url, 'container', (err, asset) => {
        if (err || !asset) {
          this.logger.error(`GLB 加载失败: ${err?.message || url}`);
          reject(err || new Error('加载失败'));
          return;
        }
        this.glbContainer = asset.resource;
        this.glbEntity = this.glbContainer.instantiateRenderEntity();
        this.normalizeAndPlace(this.glbEntity);
        this.app.root.addChild(this.glbEntity);
        this.logger.info('GLB 加载成功并已归一化放置');
        this.onLoaded?.(this.glbEntity);
        resolve(this.glbEntity);
      });
    });
  }

  normalizeAndPlace(entity) {
    // 计算包围盒并归一化缩放到底座中心
    const aabb = new pc.BoundingBox();
    let hasMesh = false;
    entity.findComponents('render').forEach((render) => {
      const meshInstances = render.meshInstances;
      if (!meshInstances?.length) return;
      meshInstances.forEach((mi) => {
        if (!hasMesh) {
          aabb.copy(mi.aabb);
          hasMesh = true;
        } else {
          aabb.add(mi.aabb);
        }
      });
    });

    if (!hasMesh) return;

    const center = aabb.center;
    const size = aabb.halfExtents.length();
    const scale = size > 0 ? 1.5 / size : 1;

    entity.setPosition(-center.x * scale, -aabb.halfExtents.y * 2 * scale + 0.01, -center.z * scale);
    entity.setLocalScale(scale, scale, scale);
  }

  applyTransform({ position, rotation, scale }) {
    if (!this.glbEntity) return;
    this.glbEntity.setLocalPosition(position[0], position[1], position[2]);
    this.glbEntity.setEulerAngles(rotation[0], rotation[1], rotation[2]);
    this.glbEntity.setLocalScale(scale[0], scale[1], scale[2]);
  }
}
