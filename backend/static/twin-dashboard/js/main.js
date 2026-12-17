/**
 * TwinViewer v1.1 入口
 * 组合 SceneBuilder + UIController + Logger，初始化复合场景
 */
import { Logger } from './logger.js';
import { UIController } from './ui-controller.js';
import { SceneBuilder } from './scene-builder.js';
import { TWIN_CONFIG } from './config.js';

(async function bootstrap() {
  const logger = new Logger('log');
  logger.info('TwinViewer v1.1 启动');

  const canvas = document.createElement('canvas');
  document.getElementById('viewport').appendChild(canvas);

  const scene = new SceneBuilder(canvas, logger);
  const ui = new UIController(logger);

  try {
    await scene.init();
    ui.init();
    logger.info('PlayCanvas 场景初始化完成');

    ui.setHudEngine('PlayCanvas');
    ui.updateLayerStatus('glb', 'loading', 'GLB 加载中');

    // GLB 加载入口
    ui.onLoadGlb = async () => {
      ui.updateLayerStatus('glb', 'loading', 'GLB 加载中');
      ui.setHudGlb('加载中');
      try {
        await scene.loadGlb(TWIN_CONFIG.defaultModels.glb);
        ui.updateLayerStatus('glb', 'ready', 'GLB 已加载');
        ui.setHudGlb('已加载');
      } catch (e) {
        ui.updateLayerStatus('glb', 'error', 'GLB 失败');
        ui.setHudGlb('失败');
        logger.error(e.message);
      }
    };

    // 统一变换应用
    ui.onApplyTransform = (transform) => {
      scene.applyTransform(transform);
      // 向 iframe 子页面广播（若后续需要）
      Object.values(ui.previewIframes).forEach((frame) => {
        if (frame?.contentWindow) {
          frame.contentWindow.postMessage({ type: 'twin:transform', payload: transform }, '*');
        }
      });
    };

    // PLY / SOG 预览
    ui.onTogglePreview = (key, show) => {
      if (!show) {
        ui.hidePreview(key);
        return;
      }
      const path = TWIN_CONFIG.viewerPaths[key];
      const model = encodeURIComponent(TWIN_CONFIG.defaultModels[key]);
      const src = `${path}?content=${model}`;
      ui.showPreview(key, src);
      logger.info(`打开 ${key.toUpperCase()} 预览: ${src}`);
    };

    ui.onResetLayer = (key) => {
      if (key === 'glb') {
        scene.applyTransform({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
      }
      ui.hidePreview(key);
      logger.info(`重置 ${key.toUpperCase()} 图层`);
    };

    // 初始自动加载 GLB
    await ui.onLoadGlb();

    // FPS 统计
    let frames = 0;
    let last = performance.now();
    scene.onUpdate = () => {
      frames++;
      const now = performance.now();
      if (now - last >= 1000) {
        ui.setHudFps(`${frames} FPS`);
        frames = 0;
        last = now;
      }
    };

    // 暴露全局 API 供父页 / 调试使用
    window.TwinViewer = {
      scene,
      ui,
      loadGlb: ui.onLoadGlb,
      applyTransform: ui.onApplyTransform,
      showPreview: ui.onTogglePreview,
      hidePreview: ui.hidePreview.bind(ui),
    };
  } catch (e) {
    logger.error(`初始化失败: ${e.message}`);
  }
})();
