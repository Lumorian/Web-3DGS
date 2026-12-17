/**
 * TwinViewer UI 控制器
 * 负责：面板渲染、状态更新、事件绑定、postMessage 收发
 */
export class UIController {
  constructor(logger) {
    this.logger = logger;
    this.layers = {
      glb: { el: null, status: 'off' },
      ply: { el: null, status: 'off' },
      sog: { el: null, status: 'off' },
    };
    this.transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    this.previewIframes = {};
    this.onApplyTransform = null;
    this.onTogglePreview = null;
  }

  init() {
    this.cacheElements();
    this.renderLayerCards();
    this.renderTransformForm();
    this.bindEvents();
  }

  cacheElements() {
    this.panel = document.getElementById('left-panel');
    this.logEl = document.getElementById('log');
    this.hudFps = document.getElementById('hud-fps');
    this.hudEngine = document.getElementById('hud-engine');
    this.hudGlb = document.getElementById('hud-glb');
  }

  renderLayerCards() {
    const container = document.createElement('div');
    container.style.display = 'flex';
    container.style.flexDirection = 'column';
    container.style.gap = '12px';

    const configs = [
      { key: 'glb', title: 'GLB 机器', desc: 'PlayCanvas 进程内原生渲染' },
      { key: 'ply', title: 'PLY 高斯', desc: 'SuperSplat viewer26 iframe 预览' },
      { key: 'sog', title: 'SOG 流式', desc: 'SOG 流式 iframe 预览' },
    ];

    for (const cfg of configs) {
      const card = document.createElement('div');
      card.className = 'layer-card';
      card.innerHTML = `
        <h4>
          <span class="status-dot off" data-layer="${cfg.key}"></span>
          ${cfg.title}
        </h4>
        <p class="panel-subtitle">${cfg.desc}</p>
        <div class="layer-actions">
          ${cfg.key === 'glb'
            ? '<button data-action="load-glb">加载 GLB</button>'
            : `<button data-action="preview-${cfg.key}">预览 ${cfg.title.split(' ')[1]}</button>`}
          <button data-action="reset-${cfg.key}">重置</button>
        </div>
      `;
      container.appendChild(card);
    }

    // 插入到日志之前
    this.panel.insertBefore(container, this.logEl);
  }

  renderTransformForm() {
    const card = document.createElement('div');
    card.className = 'layer-card';
    card.innerHTML = `
      <h4>统一坐标变换</h4>
      <div class="transform-group">
        <label>Position</label>
        <input type="text" id="tf-pos" value="0,0,0" placeholder="x,y,z" />
        <label>Rotation</label>
        <input type="text" id="tf-rot" value="0,0,0" placeholder="x,y,z" />
        <label>Scale</label>
        <input type="text" id="tf-scl" value="1,1,1" placeholder="x,y,z" />
        <button class="apply-btn" id="tf-apply">应用变换</button>
      </div>
    `;
    this.panel.insertBefore(card, this.logEl);
  }

  bindEvents() {
    this.panel.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const action = btn.dataset.action;
      if (!action) return;

      if (action === 'load-glb') {
        this.onLoadGlb?.();
      } else if (action.startsWith('preview-')) {
        const key = action.replace('preview-', '');
        this.onTogglePreview?.(key, true);
      } else if (action.startsWith('reset-')) {
        const key = action.replace('reset-', '');
        this.onResetLayer?.(key);
      } else if (action === 'tf-apply') {
        this.applyTransformFromInputs();
      }
    });

    document.getElementById('tf-apply')?.addEventListener('click', () => this.applyTransformFromInputs());
  }

  applyTransformFromInputs() {
    const parse = (id) => {
      const raw = document.getElementById(id)?.value || '';
      return raw.split(',').map((v) => parseFloat(v.trim()) || 0);
    };
    this.transform = {
      position: parse('tf-pos'),
      rotation: parse('tf-rot'),
      scale: parse('tf-scl'),
    };
    this.onApplyTransform?.(this.transform);
    this.logger.info(`变换已应用: pos=${JSON.stringify(this.transform.position)} rot=${JSON.stringify(this.transform.rotation)} scl=${JSON.stringify(this.transform.scale)}`);
  }

  updateLayerStatus(key, status, text) {
    const dot = this.panel.querySelector(`.status-dot[data-layer="${key}"]`);
    if (!dot) return;
    dot.className = `status-dot ${status}`;
    if (text) {
      const title = dot.parentElement;
      const label = title.querySelector('span:not(.status-dot)');
      if (label) label.textContent = text;
    }
    this.layers[key].status = status;
  }

  setHudFps(fps) {
    if (this.hudFps) this.hudFps.textContent = fps;
  }

  setHudEngine(name) {
    if (this.hudEngine) this.hudEngine.textContent = name;
  }

  setHudGlb(status) {
    if (this.hudGlb) {
      this.hudGlb.textContent = status;
      this.hudGlb.parentElement.className = `hud-pill ${status === '已加载' ? 'success' : status === '加载中' ? 'warn' : 'error'}`;
    }
  }

  getPreviewContainer(key) {
    let id = `preview-${key}`;
    let container = document.getElementById(id);
    if (!container) {
      container = document.createElement('div');
      container.id = id;
      container.className = 'preview-card';
      container.innerHTML = `
        <div class="preview-header">
          <span>${key.toUpperCase()} 预览</span>
          <button data-close="${key}">×</button>
        </div>
        <iframe class="preview-frame" data-frame="${key}" allowfullscreen></iframe>
      `;
      document.getElementById('right-stack').appendChild(container);
      container.querySelector('button[data-close]')?.addEventListener('click', () => {
        this.hidePreview(key);
      });
    }
    return container;
  }

  showPreview(key, src) {
    const container = this.getPreviewContainer(key);
    container.classList.remove('hidden');
    const frame = container.querySelector(`iframe[data-frame="${key}"]`);
    if (frame && frame.src !== src) {
      frame.src = src;
    }
    this.previewIframes[key] = frame;
    this.updateLayerStatus(key, 'ready', `${key.toUpperCase()} 预览中`);
  }

  hidePreview(key) {
    const container = document.getElementById(`preview-${key}`);
    if (container) container.classList.add('hidden');
    const frame = container?.querySelector('iframe');
    if (frame) frame.src = 'about:blank';
    delete this.previewIframes[key];
    this.updateLayerStatus(key, 'off', key.toUpperCase());
  }
}
