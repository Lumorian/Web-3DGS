/**
 * TwinViewer v1.1 — PlayCanvas 进程内复合场景骨架
 *
 * 架构：
 *   - 进程内层（本文件）：PlayCanvas 应用，负责 GLB 机器模型、场景、相机、灯光、HUD。
 *   - 叠加层（index.html 内 iframe）：PLY 高斯（viewer26）、SOG 流式（sog-viewer），
 *     与主场景共享统一的 position/rotation/scale 变换参数，实现视觉坐标对齐。
 *   - 通信：父页通过 URL 参数初始化；外部通过 window.postMessage 与本 viewer 交互。
 *
 * 静态挂载（backend/app/main.py）：
 *   /app/twin-dashboard/*  ->  web3D/backend/static/twin-dashboard/*
 *   /static-models/*       ->  web3D/models/*
 */
(function () {
  'use strict';

  // --------------------------------------------------------------------------
  // URL 参数解析
  // --------------------------------------------------------------------------
  const params = new URLSearchParams(location.search);
  const cfg = {
    glb: params.get('glb') || '/static-models/generated/instantmesh_1777609370/model.glb',
    ply: params.get('ply') || '/static-models/supersplat/05f8e1af/bonsai.ply',
    sog: params.get('sog') || '/static-models/converted/8f3b2a5c-8f1a-4877-a011-b4794e35eb96/model.sog',
    pos: parseVec3(params.get('pos'), [0, 0, 0]),
    rot: parseVec3(params.get('rot'), [0, 0, 0]),
    scale: parseVec3(params.get('scale'), [1, 1, 1]),
    cameraPos: parseVec3(params.get('camPos'), [3, 2.5, 4]),
    cameraTarget: parseVec3(params.get('camTarget'), [0, 0.5, 0]),
    showGrid: params.get('grid') !== 'false',
    showHud: params.get('hud') !== 'false',
  };

  function parseVec3(str, fallback) {
    if (!str) return fallback;
    const arr = str.split(',').map(Number).filter(n => !Number.isNaN(n));
    return arr.length === 3 ? arr : fallback;
  }

  // --------------------------------------------------------------------------
  // 状态机
  // --------------------------------------------------------------------------
  const state = {
    app: null,
    modelRoot: null,       // GLB 机器根实体
    glbLoaded: false,
    glbError: null,
    frames: 0,
    startTime: performance.now(),
    transform: {
      position: cfg.pos.slice(),
      rotation: cfg.rot.slice(),
      scale: cfg.scale.slice(),
    },
    layers: {
      glb: { status: 'loading', message: '正在加载 GLB 机器模型…' },
      ply: { status: 'pending', message: '等待 PLY 高斯层初始化…' },
      sog: { status: 'pending', message: '等待 SOG 流式层初始化…' },
    },
  };

  // --------------------------------------------------------------------------
  // DOM 准备
  // --------------------------------------------------------------------------
  const canvas = document.getElementById('application-canvas');
  const hudEl = document.getElementById('twin-hud');
  const logEl = document.getElementById('twin-log');

  function log(msg, type = 'info') {
    if (!logEl) return;
    const line = document.createElement('div');
    line.className = `log-line log-${type}`;
    line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logEl.appendChild(line);
    logEl.scrollTop = logEl.scrollHeight;
  }

  // --------------------------------------------------------------------------
  // PlayCanvas 初始化
  // --------------------------------------------------------------------------
  if (typeof pc === 'undefined') {
    const err = 'PlayCanvas (pc) 未加载，请检查 playcanvas.min.js 是否已引入';
    updateLayer('glb', 'error', err);
    log(err, 'error');
    return;
  }

  const app = new pc.Application(canvas, {
    mouse: new pc.Mouse(canvas),
    touch: 'ontouchstart' in window ? new pc.TouchDevice(canvas) : null,
    elementInput: new pc.ElementInput(canvas),
  });
  state.app = app;
  app.start();
  app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
  app.setCanvasResolution(pc.RESOLUTION_AUTO);

  // 窗口resize
  window.addEventListener('resize', () => app.resizeCanvas());

  // 场景基础
  app.scene.ambientLight = new pc.Color(0.15, 0.17, 0.22);
  app.scene.exposure = 1.2;

  // 相机
  const camera = new pc.Entity('Camera');
  camera.addComponent('camera', {
    clearColor: new pc.Color(0.05, 0.07, 0.1),
    fov: 50,
    nearClip: 0.01,
    farClip: 1000,
  });
  camera.setPosition(cfg.cameraPos[0], cfg.cameraPos[1], cfg.cameraPos[2]);
  camera.lookAt(cfg.cameraTarget[0], cfg.cameraTarget[1], cfg.cameraTarget[2]);
  app.root.addChild(camera);

  // 灯光
  const light = new pc.Entity('DirectionalLight');
  light.addComponent('light', {
    type: 'directional',
    color: new pc.Color(1, 0.98, 0.95),
    intensity: 1.5,
    castShadows: true,
    shadowBias: 0.2,
    normalOffsetBias: 0.05,
  });
  light.setEulerAngles(55, 30, 0);
  app.root.addChild(light);

  const fillLight = new pc.Entity('FillLight');
  fillLight.addComponent('light', {
    type: 'directional',
    color: new pc.Color(0.6, 0.75, 1),
    intensity: 0.6,
  });
  fillLight.setEulerAngles(-30, -120, 0);
  app.root.addChild(fillLight);

  // 网格地面
  if (cfg.showGrid) {
    createGrid(app.root, 20, 1);
  }

  // 坐标轴指示器（场景原点）
  createAxisIndicator(app.root);

  // --------------------------------------------------------------------------
  // 模型根节点（所有可联动变换对象的挂载点）
  // --------------------------------------------------------------------------
  const modelRoot = new pc.Entity('ModelRoot');
  app.root.addChild(modelRoot);
  state.modelRoot = modelRoot;
  applyTransform(modelRoot, state.transform);

  // --------------------------------------------------------------------------
  // 加载 GLB 机器模型（进程内）
  // --------------------------------------------------------------------------
  updateLayer('glb', 'loading', `正在加载 GLB：${cfg.glb}`);
  log(`开始加载 GLB 机器模型：${cfg.glb}`);

  const glbAsset = new pc.Asset('machine-glb', 'container', { url: cfg.glb, filename: 'model.glb' });
  glbAsset.on('load', () => {
    try {
      const renderEntity = glbAsset.resource.instantiateRenderEntity();
      renderEntity.name = 'MachineModel';
      // 归一化缩放，让模型落进合理尺寸
      normalizeEntity(renderEntity);
      modelRoot.addChild(renderEntity);
      state.glbLoaded = true;
      updateLayer('glb', 'loaded', 'GLB 机器模型加载完成');
      log('GLB 机器模型加载完成', 'success');
      broadcastState();
    } catch (e) {
      onGlbError(e);
    }
  });
  glbAsset.on('error', (err) => onGlbError(err));
  app.assets.add(glbAsset);
  app.assets.load(glbAsset);

  function onGlbError(err) {
    state.glbError = err instanceof Error ? err.message : String(err);
    updateLayer('glb', 'error', `GLB 加载失败：${state.glbError}`);
    log(`GLB 加载失败：${state.glbError}`, 'error');
    broadcastState();
  }

  // --------------------------------------------------------------------------
  // 渲染循环 / FPS
  // --------------------------------------------------------------------------
  app.on('update', (dt) => {
    state.frames++;
    // 缓慢旋转模型根节点用于展示（可关闭）
    // modelRoot.rotate(0, 2 * dt, 0);
  });

  setInterval(() => {
    const fps = Math.round((state.frames * 1000) / (performance.now() - state.startTime));
    const el = document.getElementById('hud-fps');
    if (el) el.textContent = String(fps);
  }, 1000);

  // --------------------------------------------------------------------------
  // 公共 API（外部通过 postMessage 调用）
  // --------------------------------------------------------------------------
  window.TwinViewer = {
    getState: () => ({
      transform: state.transform,
      layers: state.layers,
      glbLoaded: state.glbLoaded,
      glbError: state.glbError,
    }),
    setTransform: (t) => {
      if (t.position) state.transform.position = parseVec3(t.position.join(','), state.transform.position);
      if (t.rotation) state.transform.rotation = parseVec3(t.rotation.join(','), state.transform.rotation);
      if (t.scale) state.transform.scale = parseVec3(t.scale.join(','), state.transform.scale);
      applyTransform(modelRoot, state.transform);
      broadcastState();
    },
    setCamera: (pos, target) => {
      if (pos) camera.setPosition(pos[0], pos[1], pos[2]);
      if (target) camera.lookAt(target[0], target[1], target[2]);
    },
    log,
    updateLayer,
  };

  // 接收父页 / 叠加层消息
  window.addEventListener('message', (ev) => {
    const data = ev.data || {};
    switch (data.type) {
      case 'TWIN_SET_TRANSFORM':
        window.TwinViewer.setTransform(data.transform || {});
        break;
      case 'TWIN_SET_CAMERA':
        window.TwinViewer.setCamera(data.position, data.target);
        break;
      case 'TWIN_LAYER_STATUS':
        // 叠加层上报自己的加载状态
        if (data.layer && state.layers[data.layer]) {
          updateLayer(data.layer, data.status, data.message);
        }
        break;
      case 'TWIN_GET_STATE':
        ev.source.postMessage({ type: 'TWIN_STATE', state: window.TwinViewer.getState() }, ev.origin);
        break;
      default:
        break;
    }
  });

  // 页面加载完成后广播一次初始状态，方便叠加层同步
  window.addEventListener('load', () => {
    broadcastState();
    updateLayer('ply', 'pending', '等待 PLY 高斯层就绪…');
    updateLayer('sog', 'pending', '等待 SOG 流式层就绪…');
  });

  // --------------------------------------------------------------------------
  // 辅助函数
  // --------------------------------------------------------------------------
  function updateLayer(layer, status, message) {
    state.layers[layer] = { status, message };
    const el = document.getElementById(`layer-${layer}`);
    if (el) {
      el.className = `layer-row layer-${status}`;
      el.querySelector('.layer-status').textContent = statusText(status);
      el.querySelector('.layer-message').textContent = message;
    }
    log(`[${layer.toUpperCase()}] ${status} - ${message}`);
  }

  function statusText(status) {
    const map = { pending: '等待', loading: '加载中', loaded: '已加载', error: '错误' };
    return map[status] || status;
  }

  function applyTransform(entity, t) {
    if (!entity) return;
    entity.setPosition(t.position[0], t.position[1], t.position[2]);
    entity.setEulerAngles(t.rotation[0], t.rotation[1], t.rotation[2]);
    entity.setLocalScale(t.scale[0], t.scale[1], t.scale[2]);
  }

  function normalizeEntity(entity) {
    // 简单包围盒归一化：让模型最大尺寸约为 1.5 单位
    const meshes = [];
    collectMeshes(entity, meshes);
    if (!meshes.length) return;
    let min = new pc.Vec3(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
    let max = new pc.Vec3(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);
    meshes.forEach(mesh => {
      const aabb = mesh.aabb;
      min.x = Math.min(min.x, aabb.center.x - aabb.halfExtents.x);
      min.y = Math.min(min.y, aabb.center.y - aabb.halfExtents.y);
      min.z = Math.min(min.z, aabb.center.z - aabb.halfExtents.z);
      max.x = Math.max(max.x, aabb.center.x + aabb.halfExtents.x);
      max.y = Math.max(max.y, aabb.center.y + aabb.halfExtents.y);
      max.z = Math.max(max.z, aabb.center.z + aabb.halfExtents.z);
    });
    const size = new pc.Vec3().sub2(max, min);
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const scale = 1.5 / maxDim;
    entity.setLocalScale(scale, scale, scale);
    // 把模型底部放到 y=0
    entity.setPosition(0, -min.y * scale, 0);
  }

  function collectMeshes(entity, out) {
    if (entity.render && entity.render.meshInstances) {
      out.push(...entity.render.meshInstances);
    }
    for (let i = 0; i < entity.children.length; i++) {
      collectMeshes(entity.children[i], out);
    }
  }

  function createGrid(parent, size, step) {
    const color = new pc.Color(0.22, 0.28, 0.36, 0.6);
    const half = size / 2;
    for (let i = -half; i <= half; i += step) {
      createLine(parent, [i, 0, -half], [i, 0, half], color);
      createLine(parent, [-half, 0, i], [half, 0, i], color);
    }
  }

  function createLine(parent, from, to, color) {
    const entity = new pc.Entity('grid-line');
    const material = new pc.StandardMaterial();
    material.diffuse = color;
    material.emissive = color;
    material.update();

    const device = app.graphicsDevice;
    const positions = new Float32Array([from[0], from[1], from[2], to[0], to[1], to[2]]);
    const mesh = new pc.Mesh(device);
    mesh.setPositions(positions);
    mesh.update(pc.PRIMITIVE_LINES);

    const meshInstance = new pc.MeshInstance(mesh, material);
    entity.addComponent('render', { meshInstances: [meshInstance] });
    parent.addChild(entity);
  }

  function createAxisIndicator(parent) {
    const origin = new pc.Entity('AxisOrigin');
    origin.setPosition(0, 0.01, 0);
    const colors = {
      x: new pc.Color(1, 0.2, 0.2),
      y: new pc.Color(0.2, 1, 0.2),
      z: new pc.Color(0.2, 0.4, 1),
    };
    createLine(origin, [0, 0, 0], [0.5, 0, 0], colors.x);
    createLine(origin, [0, 0, 0], [0, 0.5, 0], colors.y);
    createLine(origin, [0, 0, 0], [0, 0, 0.5], colors.z);
    parent.addChild(origin);
  }

  function broadcastState() {
    window.parent.postMessage({ type: 'TWIN_STATE', state: window.TwinViewer.getState() }, '*');
  }

  log('TwinViewer PlayCanvas 进程内场景初始化完成');
})();
