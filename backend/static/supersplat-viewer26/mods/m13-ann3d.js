/* ===== M13 标注 3D 实体渲染（方案 A：引擎内，结构根治旋转漂移）★ PATCH(2026-09-06, Task 2) =====
 * 物理拆分模块 (M13)：经典 <script> 顺序加载，与 vendor-engine/m01~m12 共享全局作用域。
 * 全局 API（vendor-engine/m04/m09/m12 已验证）：Entity / Mesh / MeshInstance / PlaneGeometry /
 *   Texture / StandardMaterial / Vec3 / Quat / Mat4 / Color / PIXELFORMAT_RGBA8 / CULLFACE_BACK / FILTER_LINEAR。
 *
 * 协议（前缀 ann:*，本任务 sync + query + select + transform；click 为回传）：
 *   ann:sync  {items:[Ann3DItem]}  —— 全量/差量渲染数据（实体 reconcile：建/更/删）
 *   ann:query {ids?:[string]}      —— 查询实体坐标 → 回传 {type:'ann:query', items:[{id, world:[3], local:[3], visible}]}
 *   ann:select {id|null}           —— 选中高亮（编辑器选中态；null 清除）
 *   ann:transform {id, position?, rotation?, worldSize?} —— ★ PATCH(2026-09-06, Task 4) gizmo 实时回写
 *     （前端换算后的模型局部值；只更新已存在实体——全量语义（ann:sync）负责创建/删除/兜底）
 *   ann:click  —— 回传 {type:'ann:click', id}（hotspot DOM 交互触发：只读页（?pindblclick）=
 *                 右键 contextmenu；编辑器 = 左键 click 选中）
 *   ann:focus  —— 回传 {type:'ann:focus', id}（★ 2026-09-09 改动 17：只读页（?pindblclick）
 *                 hotspot 左键单击 = 聚焦中心轴；双击仍回传 ann:dblclick（幂等））
 *   Ann3DItem = { id, kind:'pin'|'text'|'media', position:[3]（模型局部坐标）, rotation:{x,y,z}（局部欧拉度,
 *                 顺序契约 = XYZ（three 语义）；引擎 setFromEulerAngles 三参为 ZYX → m13 内部 XYZ 复合构造，见 updateEntry IMP-1 注释）},
 *                 worldSize:{w,h}（最终世界尺寸）, text?, labelStyle?, dataUrl?, mediaKind?, mediaOrientation?,
 *                 visible?, maxDist?, minDist? }
 *
 * ★ 全链路语义（重要）：Ann3DItem.position 是模型局部坐标；实体挂 viewer.modelEntity 子节点，
 *   世界位姿由引擎层级矩阵自动计算（与前端 three/DOM 叠加层自行换算的根本差异 = 漂移根治点）。
 *
 * ★ Task 2 —— 每帧姿态 / LOD / 遮挡双层 / hotspot / 选中（prerender 驱动）：
 *   1. 引擎 PlaneGeometry 位于 XZ 平面（法线 +Y，vendor-engine.js:33548 已核实），三轴语义：
 *      localX = 纹理右、localY = 法线、localZ = 纹理上（顶点 z 随 v=1..0 递减 —— 见坐标构造）。
 *   2. 每帧世界四元数 = 基姿态 × upright 校正（uprightTextQuat 引擎版）：
 *      - 基姿态：竖直站立 = modelQuat × rotX(90°) × localQuat（rotX90 把 +Y 法线转到 +Z 朝向侧面；
 *        rotation {0,0,0} → 徽章「沿模型 +Z」站立 —— 与前端 T3 语义对齐）；
 *      - upright（D4 文字水平）：保持法线不变，把文字上方向对齐「相机 up 在切平面上的投影」；
 *      - 双面（D3）：backWorld = frontWorld × rotZ(180°)（★ 引擎平面法线 = 局部 +Y、文字上方向 = 局部 +Z，
 *        双面 180° 必须绕「文字上方向」轴 = 局部 Z —— 不是 T3 三片面语义里的 rotY(π)，两者平面法线轴位不同；
 *        front × rotZ(π) 后：法线翻向 −n（背面可见）、文字上方向不变、右向翻反 → 背面观察者文字正读不镜像）；
 *      - media 无轴语义（billboard 规则：非 pin 且 wall/缺省 orientation + 零旋转 → 面向相机；
 *        其余 = sticker 基姿态原样）。
 *   3. 尺寸归一（Ruling）：worldSize = 最终世界尺寸；setLocalScale(w/s, 1, h/s)，s = 模型世界 scale 最大分量。
 *   4. 实体/纹理变更后 app.renderNextFrame = true（本引擎 m10 autoRender=false 按需渲染）。
 *   5. setRotation/post-parent = 世界旋转（GraphNode 语义：local = inv(parentWorldRot) × worldQuat；
 *      setPosition/pre-parent = 局部位置 —— Task 2 双面/姿态代码只调用带父级后的 setRotation/setLocalScale）。
 *
 * ★ Task 3 —— media（图片/视频）并入 ann:sync（2026-09-06）：
 *   - kind==='media' 与 pin/text 共用 buildEntry/meshing/双面/姿态回路；纹理路径分 kind：
 *     图片（data:image/ dataUrl）= Image 解码 → canvas 烘焙 → texture.lock/unlock 确定上载（★ 2026-09-06
 *     修正：本引擎 setSource 对 HTMLImageElement 取 getBoundingClientRect（脱离 DOM 恒 0×0 → 1×1 元数据错乱），
 *     改走 typed-array 上载路径）；视频（mediaKind==='video' 或 data:video/ dataUrl）= m12 已验证路径：
 *     <video muted loop playsinline> + loadeddata → setSource，每帧 upload 由 prerender 循环驱动
 *     （entry.isVideo/entry.videoEl）；disposeEntry 同步 release（pause+src 清空）。
 *   - SEC 白名单扩展：dataUrl 仅接受 data:image/ 或 data:video/（http(s)/blob 异常源 → warn + 该项跳过）。
 *   - reconcile key 已含 dataUrl → 媒体源变化自动重建实体（无需额外 key 改造）。
 *   - m12 旧 media:upsert/remove 保留兼容（只对不发 ann:sync 的旧前端生效）；同 id 由本模块持有时
 *     由窗口钩子 window.__ann3dHasEntity 告知旧路径跳过（m13 权威，防重复实体/双渲染）。
 */
(() => {
  // ★ 缓存击穿版本号统一由 index.html `<script src ...?_cb=2026xxxx>` 维护（本文件不设 KEY_CB——
  //   曾设 `const KEY_CB='20260909'` 但零引用且与 index.html 失配，Task 5 清理）。
  const annEntities = new Map(); // id -> { entity, backEnt, front, frontXray, back, backXray, mesh, materials, texture, spec, hotspotDom, kind, key, occluded, lastOcclAt, lastLodAt, lastWorld, tintKey }
  let annSelectId = null;
  let annReady = false;

  // ★ 2026-09-15 入场扩散门控：m14 在泼溅模型扩散显形期间置真，抑制标柱上屏。
  //   只做「抑制」——绝不强制显示。m13 自己也会因 LOD/spec.visible 隐藏标注，
  //   所以下面三处都必须写成 AND 进 m13 自己的判定（写成「门控结束就 enabled=true」会覆盖掉 LOD）。
  //   未调用时恒为 false → 无入场动画的页面（编辑器）行为零变化。
  let introRevealActive = false;
  window.__ann3dIntroGate = (on) => { introRevealActive = !!on; };

  // ====================================================================
  // 纯数学区（引擎 +Y 法线为基 —— T3 uprightLabelQuat 的引擎移植）
  // ====================================================================
  const Q_ROT_X90 = new Quat().setFromEulerAngles(90, 0, 0);   // 竖直站立基姿态（+Y 法线 → +Z 朝向侧）
  const Q_ROT_Z180 = new Quat().setFromEulerAngles(0, 0, 180); // 双面：绕「文字上方向」（局部 Z）π
  const _qModel = new Quat();
  const _qLocal = new Quat();
  // ★ IMP-1(2026-09-06)：欧拉 XYZ 复合构造 scratch（按轴单段，见 updateEntry 注释）
  const _qEulerY = new Quat();
  const _qEulerZ = new Quat();
  const _qBase = new Quat();
  const _qFront = new Quat();
  const _qBack = new Quat();
  const _n = new Vec3();
  const _u = new Vec3();
  const _r = new Vec3();
  const _vTmp = new Vec3();
  const _vCpy = new Vec3();
  const _modelWtm = new Mat4();
  const _basisMat = new Mat4();
  const _sv = new Vec3();
  const _viewPt = new Vec3();
  const _camPos = new Vec3();
  const _C_HI = new Color(1, 1, 1);       // 选中（或无可选态）：白色原样
  const _C_DIM = new Color(0.788, 0.788, 0.788); // 编辑态未选中：0xc9c9c9（与 T3 一致）

  /* ====================================================================
   * ★ PATCH(2026-09-14) 聚焦流光 —— 只读页单击聚焦：该标注卡【边框上一段亮光绕行】
   * （≈2.5s/圈，带两层拖尾；用户选定样式，对标 reactbits ElectricBorder/StarBorder 的绕边流光）
   *
   * 数据：ann:sync item.focused（该条被聚焦）+ item.flow = { ix, iy, rr }（卡面框画布归一几何）。
   * 渲染：一块 SVG 覆盖层（挂 iframe document.body —— 同 hotspot 的坑：#ui 被 ?noui=1 隐藏），
   *   4 条【同一条路径】描边叠画 = 亮头 + 2 层拖尾（drop-shadow 出光晕），只有 dash 段可见。
   * 几何：卡面四角 = worldSize × 世界矩阵【单位】基向量（在卡面自身平面内按 flow.ix/iy 内缩）
   *   → worldToScreen 逐角投影。★ 不读 getLocalScale（本引擎返回合成 scale，含模型 scale →
   *   实测框被放大 3.8 倍）；也不用 hotspot 的「距离 × k」近似方框（俯仰/边缘视角下卡面投影
   *   是梯形，近似方框会让亮光明显离开描边 —— hotspot 有 1.3 倍外扩 + 44px 下限兜底，本层没有）。
   * 相位：本模块【自己的 rAF】推进 stroke-dashoffset —— 不写 renderNextFrame，
   *   场景静止时依旧是 autoRender=false 按需渲染（聚焦常驻也不产生引擎帧预算）。
   * 收层：applySync 本批无聚焦条目 → 立即收（静止时可能没有下一帧）；渲染帧里聚焦条目
   *   被 LOD/visible/相机背面挡掉（updateEntry 早退）→ 由 updateAll 尾部统一收。
   * ==================================================================== */
  const FLOW_OPTS = { periodMs: 2500, headFrac: 0.16, tails: [0.1, 0.14] };
  const FLOW_COLORS = { head: '#eaf9ff', tail0: '#8fd4ff', tail1: '#0a9eff', glow: 'rgba(10,158,255,0.85)' };
  let flowEls = null;        // { svg, head, tails:[…], paths:[…] }（惰性创建）
  let flowActive = false;    // 覆盖层当前可见（rAF 只在 active 期间跑）
  let flowRaf = 0;
  let flowTouched = false;   // 本渲染帧是否更新过（updateAll 尾部据此收层）
  let flowFrameOwner = null; // 本渲染帧的聚焦 id（一帧只认一个；updateAll 起始复位）
  let flowId = null;         // 当前聚焦 id（变化 → 相位归零：新卡从顶边重新出发）
  let flowStartAt = 0;
  let flowLen = 0;           // 屏幕路径周长（getTotalLength；按 d 缓存 —— dash 相位以它为周期）
  let flowLenKey = '';
  let flowPathD = '';
  let flowStrokeW = 0;
  const _wtmFlow = new Mat4();
  const _vLocal = new Vec3();
  const _vView = new Vec3();
  const _vScr = new Vec3();
  const _flowPts = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];

  /* 聚焦流光纯数学（不依赖引擎全局 Entity/Vec3/Mat4 —— 前端单测按标记块抽取求值，
   * 见 web-frontend/src/components/3d/annotations/m13FlowMath.test.ts；测的是本实现，非副本）。
   * ★ 块内只用普通字符串（不得出现模板串/反引号）—— 抽取器会拒绝。 */
  /* ===================== ann3d-flow-pure:begin ===================== */

  /** 卡面框四角在【画布归一坐标】中的 (u,v) —— 顺序：左上 → 右上 → 右下 → 左下（v 向上为 1）。
   *  归一坐标再按「世界尺寸 × 单位世界基向量」映射成世界点 = 内缩在**卡面自身平面内**完成
   *  （屏幕空间内缩在梯形投影下会系统性偏移：透视不是仿射）。 */
  const flowCornerUV = (ix, iy) => [
    { u: ix, v: 1 - iy },
    { u: 1 - ix, v: 1 - iy },
    { u: 1 - ix, v: iy },
    { u: ix, v: iy },
  ];

  /** 每角实际倒角半径：r 钳到「相邻最短边的一半」；退化（重合点/掠射角投影）→ 0（不倒角）。 */
  const flowCornerRadii = (pts, r) => {
    const n = pts.length;
    const out = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const prev = pts[(i + n - 1) % n];
      const next = pts[(i + 1) % n];
      const dp = Math.hypot(prev.x - p.x, prev.y - p.y);
      const dn = Math.hypot(next.x - p.x, next.y - p.y);
      const lim = Math.min(dp, dn) / 2;
      out.push(lim > 1e-6 ? Math.min(Math.max(r, 0), lim) : 0);
    }
    return out;
  };

  /** 四角 → 圆角四边形路径（每角以 Q 二次曲线倒角，控制点 = 角点；r ≤ 0 走纯多边形）。
   *  数值截到 2 位小数（屏幕像素级足够，且让「相机静止时 d 不变」成立 —— 缓存据此生效）。 */
  const flowRoundedPathD = (pts, r) => {
    const n = pts.length;
    const radii = flowCornerRadii(pts, r);
    const f = (v) => { const q = Math.round(v * 100) / 100; return String(q === 0 ? 0 : q); };
    const along = (p, q, dist) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 1e-9) return { x: p.x, y: p.y };
      return { x: p.x + ((q.x - p.x) / len) * dist, y: p.y + ((q.y - p.y) / len) * dist };
    };
    let out = '';
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const ri = radii[i];
      const a = ri > 0 ? along(p, pts[(i + n - 1) % n], ri) : p;
      const b = ri > 0 ? along(p, pts[(i + 1) % n], ri) : p;
      out += (i === 0 ? 'M' : 'L') + f(a.x) + ' ' + f(a.y);
      if (ri > 0) out += 'Q' + f(p.x) + ' ' + f(p.y) + ' ' + f(b.x) + ' ' + f(b.y);
    }
    return out + 'Z';
  };

  /** 时间 → 各段 dash 参数。相位 = (elapsed/period) 圈（时间驱动：投影大小变化时圈速恒定）。
   *  dashoffset = −start（SVG 语义：首个 dash 自路径 start 处开始）；拖尾依次接在亮头之后。
   *  退化长度（未投影出周长）→ 全部返回有限值（不产 NaN/Infinity）。 */
  const flowDashState = (len, elapsedMs, opts) => {
    const o = opts || {};
    const period = Number(o.periodMs) > 0 ? Number(o.periodMs) : 2500;
    const headFrac = Number.isFinite(o.headFrac) ? o.headFrac : 0.16;
    const tails = Array.isArray(o.tails) ? o.tails : [0.1, 0.14];
    const L = Number.isFinite(len) && len > 1e-3 ? len : 0;
    const t = Number.isFinite(elapsedMs) ? elapsedMs : 0;
    const p = L > 0 ? ((((t % period) + period) % period) / period) * L : 0;
    const round2 = (v) => Math.round(v * 100) / 100;
    const norm = (start) => {
      if (L <= 0) return 0;
      const s = ((start % L) + L) % L;
      return s === 0 ? 0 : -s;
    };
    const dash = (frac) => {
      const d = L > 0 ? Math.max(0.01, Math.min(L, (Number.isFinite(frac) ? frac : 0) * L)) : 0.01;
      const gap = L > 0 ? Math.max(0.01, L - d) : 0.01;
      return round2(d) + ' ' + round2(gap);
    };
    const outTails = [];
    let acc = 0;
    for (const tf of tails) {
      acc += Number.isFinite(tf) ? tf : 0;
      outTails.push({ dasharray: dash(tf), dashoffset: norm(p - acc * L) });
    }
    return { head: { dasharray: dash(headFrac), dashoffset: norm(p) }, tails: outTails, len: L, phase: p };
  };
  /* ===================== ann3d-flow-pure:end ===================== */

  /** 协议 flow 字段净化（父窗口消息：非法值 → 不画，不猜） */
  const flowGeomOf = (spec) => {
    const f = spec ? spec.flow : null;
    if (!f || typeof f !== 'object') return null;
    const ix = Number(f.ix);
    const iy = Number(f.iy);
    const rr = Number(f.rr);
    if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(rr)) return null;
    const clamp = (v, hi) => Math.max(0, Math.min(hi, v));
    return { ix: clamp(ix, 0.45), iy: clamp(iy, 0.45), rr: clamp(rr, 2) };
  };

  /** 覆盖层惰性创建（4 条同路径描边：由弱到强叠画 —— 亮头压最上层）。 */
  const ensureFlowLayer = () => {
    if (flowEls) return flowEls;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ann3d-flow');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;' +
      'z-index:9;overflow:visible;display:none;';
    const g = document.createElementNS(NS, 'g');
    g.style.filter = 'drop-shadow(0 0 3px ' + FLOW_COLORS.glow + ')';
    const mkPath = (stroke, opacity) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', stroke);
      p.setAttribute('stroke-opacity', String(opacity));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      g.appendChild(p);
      return p;
    };
    const tail1 = mkPath(FLOW_COLORS.tail1, 0.32); // 最外层最淡
    const tail0 = mkPath(FLOW_COLORS.tail0, 0.6);
    const head = mkPath(FLOW_COLORS.head, 0.95);
    svg.appendChild(g);
    document.body.appendChild(svg); // ★ 必须挂 body（#ui 被 ?noui=1 置 display:none —— 同 hotspot 2026-09-08 的坑）
    flowEls = { svg, head, tails: [tail0, tail1], paths: [tail1, tail0, head] };
    return flowEls;
  };

  const hideFlowLayer = () => {
    flowTouched = false;
    flowId = null; // 相位与新聚焦一起归零（下次聚焦从顶边重新出发）
    if (!flowActive) return;
    flowActive = false;
    if (flowRaf) { try { cancelAnimationFrame(flowRaf); } catch { /* ignore */ } flowRaf = 0; }
    if (flowEls) flowEls.svg.style.display = 'none';
  };

  const showFlowLayer = () => {
    const els = ensureFlowLayer();
    if (els.svg.style.display !== 'block') els.svg.style.display = 'block';
    if (flowActive) return;
    flowActive = true;
    if (!flowRaf) flowRaf = requestAnimationFrame(flowTick);
  };

  const applyFlowDash = (el, s) => {
    if (!el || !s) return;
    if (el.__dashArr !== s.dasharray) { el.__dashArr = s.dasharray; el.setAttribute('stroke-dasharray', s.dasharray); }
    el.setAttribute('stroke-dashoffset', String(s.dashoffset));
  };

  /** 相位落地（每 rAF 一次；一帧 8 次属性写，无引擎帧开销） */
  const applyFlowPhase = (now) => {
    if (!flowEls || !(flowLen > 1e-3)) return;
    const st = flowDashState(flowLen, now - flowStartAt, FLOW_OPTS);
    applyFlowDash(flowEls.head, st.head);
    for (let i = 0; i < flowEls.tails.length; i++) applyFlowDash(flowEls.tails[i], st.tails[i]);
  };

  const flowTick = () => {
    flowRaf = 0;
    if (!flowActive || !flowEls) return;
    applyFlowPhase(performance.now());
    flowRaf = requestAnimationFrame(flowTick);
  };

  /** 聚焦条目本帧的卡面框 → 覆盖层路径（返回是否成功落地）。
   *  复用 updateEntry 本帧已算好的 cam/canvas；任一角在相机背面 → 本帧不画（同 hotspot 口径）。 */
  const updateFlowQuad = (e, spec, cam, canvas) => {
    const geom = flowGeomOf(spec);
    if (!geom || !e || !e.entity) return false;
    // 一帧只认一个聚焦条（协议上前端只传一条 focusedId；异常载荷下「第一条胜」而非逐帧换框抖动）
    const id = String(spec.id);
    if (flowFrameOwner !== null && flowFrameOwner !== id) return false;
    flowFrameOwner = id;
    // ★ 尺寸取协议 worldSize（契约：最终世界尺寸），基向量取世界矩阵的【单位】列 ——
    //   不读 getLocalScale()：本引擎返回的是合成 scale（含模型 scale），2026-09-14 探针实测
    //   卡面框被放大 3.8 倍（= 该模型 scale），亮光整圈飞到卡外。
    const ws = spec.worldSize;
    const w = ws && ws.w > 0 ? ws.w : 0;
    const h = ws && ws.h > 0 ? ws.h : 0;
    if (!(w > 0) || !(h > 0)) return false;
    _wtmFlow.copy(e.entity.getWorldTransform());
    const m = _wtmFlow.data; // 列主序：col0 = 局部 X（宽）、col2 = 局部 Z（纹理上）、col3 = 世界位置
    const ax = m[0], ay = m[1], az = m[2];
    const bx = m[8], by = m[9], bz = m[10];
    const al = Math.sqrt(ax * ax + ay * ay + az * az);
    const bl = Math.sqrt(bx * bx + by * by + bz * bz);
    if (!(al > 1e-9) || !(bl > 1e-9)) return false;
    const ox = m[12], oy = m[13], oz = m[14];
    const uv = flowCornerUV(geom.ix, geom.iy);
    for (let i = 0; i < 4; i++) {
      const du = (uv[i].u - 0.5) * w / al;
      const dv = (uv[i].v - 0.5) * h / bl;
      _vLocal.set(ox + du * ax + dv * bx, oy + du * ay + dv * by, oz + du * az + dv * bz);
      cam.viewMatrix.transformPoint(_vLocal, _vView);
      if (_vView.z >= 0) return false; // 相机背面
      cam.worldToScreen(_vLocal, _vScr);
      if (!Number.isFinite(_vScr.x) || !Number.isFinite(_vScr.y)) return false;
      _flowPts[i].x = _vScr.x;
      _flowPts[i].y = _vScr.y;
    }
    // 卡面屏幕高（左右两边均值）→ 圆角半径（rr 以画布高为基准）与描边粗细（随距离缩放）
    const hScreen = (Math.hypot(_flowPts[2].x - _flowPts[1].x, _flowPts[2].y - _flowPts[1].y) +
      Math.hypot(_flowPts[3].x - _flowPts[0].x, _flowPts[3].y - _flowPts[0].y)) / 2;
    const els = ensureFlowLayer();
    const d = flowRoundedPathD(_flowPts, Math.max(0, geom.rr * hScreen));
    if (d !== flowPathD) {
      flowPathD = d;
      for (let i = 0; i < els.paths.length; i++) els.paths[i].setAttribute('d', d);
      if (flowLenKey !== d) {
        flowLenKey = d;
        let L = 0;
        try { L = els.head.getTotalLength ? els.head.getTotalLength() : 0; } catch { L = 0; }
        flowLen = Number.isFinite(L) && L > 1e-3 ? L : 0;
      }
    }
    if (!(flowLen > 1e-3)) return false; // 周长拿不到（退化路径）→ 宁可不画，不画错
    const sw = Math.max(1.5, Math.min(6, 0.028 * hScreen));
    if (Math.abs(sw - flowStrokeW) > 0.05) {
      flowStrokeW = sw;
      for (let i = 0; i < els.paths.length; i++) els.paths[i].setAttribute('stroke-width', String(Math.round(sw * 100) / 100));
    }
    if (flowId !== id) { flowId = id; flowStartAt = performance.now(); }
    applyFlowPhase(performance.now());
    return true;
  };

  /** ★ 世界基底 → 引擎四元数（列序基底 [右, 法线, 文字上] 写入 Mat4 → setFromMat4）。
   *  ★ 镜像正确性三元耦合（2026-09-06 审查 MINOR-1）：「正面文字不镜像」实际依赖
   *    (a) 本基底矩阵 det<0 反射（列 [u×n, n, u]）+ (b) 引擎 Quat.setFromMat4 对 det<0
   *    负首列分支（vendor setFromMat4 检测 det<0 → 翻转第一列）+ (c) PlaneGeometry 顶点 u
   *    的几何翻转（buildEntry）三者共同作用；其中任一环被引擎升级/替换可能静默回归，
   *    回归信号 = 文字水平镜像（E2E 箭头徽章 './tmp/ann3d-verify-2.mjs' 截图人工核验）。 */

  /** billboard 判定（T3 resolveLabelSpec 规则的引擎移植：协议无 normal 字段 → wall+零旋转即 billboard）。 */
  const isBillboard = (spec) => {
    if (!spec || spec.kind === 'pin') return false;
    const rotZero = !(spec.rotation && (spec.rotation.x || spec.rotation.y || spec.rotation.z));
    const ori = spec.mediaOrientation;
    return ori === 'billboard' || ((ori == null || ori === 'wall') && rotZero);
  };

  /** ★ 2026-09-08 热点标注竖直 billboard（yaw-only）——对标 bilibili 沙盘 w9pIwoTpHy92p4X2 实测：
   *   标签始终正对相机【且恒竖直】：法线 = 「标签→相机」方向取水平分量（y≡0 → 永远垂直于地面），
   *   文字上方向恒世界 +Y（不随相机俯仰/滚转倾斜——与 uprightWorldQuat「up 靠相机」的区别正在于此：
   *   后者俯视时标签随相机倾斜）。
   *   基底 [r=u×n, n, u] 与 uprightWorldQuat 同代数（det<0 反射依赖 setFromMat4 负列分支 + 顶点翻转，
   *   文字不镜像的三元耦合不变）。退化（相机在标签正上/正下，水平分量≈0）→ null（调用方保持基姿态）。 */
  const yawBillboardQuat = (toCam, out) => {
    let x = toCam.x;
    let z = toCam.z;
    const l = Math.sqrt(x * x + z * z);
    if (l < 1e-9) return null;
    x /= l;
    z /= l;
    _n.set(x, 0, z);
    _u.set(0, 1, 0);
    _r.cross(_u, _n).normalize();
    const d = _basisMat.data;
    d[0] = _r.x; d[1] = _r.y; d[2] = _r.z; d[3] = 0;
    d[4] = _n.x; d[5] = _n.y; d[6] = _n.z; d[7] = 0;
    d[8] = _u.x; d[9] = _u.y; d[10] = _u.z; d[11] = 0;
    d[12] = 0; d[13] = 0; d[14] = 0; d[15] = 1;
    return out.setFromMat4(_basisMat);
  };

  // 徽章平面材质：unlit（useLighting=false）→ 用 emissive/emissiveMap 显示纹理（同 m12 media 修复黑化法）
  const buildPlaneMaterial = (texture, opts = {}) => {
    const m = new StandardMaterial();
    m.diffuse = new Color(0, 0, 0);
    m.emissive = new Color(1, 1, 1);
    m.emissiveMap = texture;
    m.opacityMap = texture;
    m.opacity = opts.opacity ?? 1;
    m.alphaTest = 0.01;
    // ★ 2026-09-10 根因修复（用户实测"热点标注不透、跟对标页完全不一样"）：本引擎的
    //   `Material.transparent` 是【只读 getter】（`get transparent() { return this._blendState.blend; }`，
    //   vendor-engine 全文无 setter；`_blendState` 默认 `blend = false`）——原 `m.transparent = true`
    //   是**静默无效赋值**，标注平面实际一直以 BLEND_NONE（不混合）+ alphaTest 二值抠像渲染：
    //   43% 透明玻璃被画成实心不透，只剩 alpha=0 处被抠掉（圆角看起来正常，故长期未被发现）。
    //   条纹探针实测（alpha 0.25/0.5/0.75/1.0 四条红条全部渲染成实心红、背景零透出）确证。
    //   真正开关是 blendType（同 m09/m12 既有写法）；BLEND_NORMAL = SRC_ALPHA/ONE_MINUS_SRC_ALPHA
    //   正对本模块的直通 alpha 纹理（canvas getImageData → lock/unlock，非预乘）。
    m.blendType = opts.transparent !== false ? BLEND_NORMAL : BLEND_NONE;
    m.depthTest = opts.depthTest ?? true;
    // ★ 2026-09-13 根因修复（用户实测"反方向查看时标签的透明会失效"）：主片原 `depthWrite = true`。
    //   病灶：本引擎的泼溅模型（GSplatManager）与标注平面同处**透明渲染队列**（按距离 back2front 排序），
    //   而模型整块只有一个绘制调用（排序距离 = 模型节点位置，非逐 splat）——相机转到标注背面
    //   （模型体量挡在中间）时，标注平面排序在模型**之前**绘制，其深度写把随后绘制的模型 splat
    //   在标注像素上全部深度剔除 → 卡片实际叠在**空背景**上 → 43% 玻璃被画成"实心暗板"（透明失效）。
    //   取证（tmp/reverse-fix-verify.mjs，贴面 50% 红卡 · 背向机位 · 绿通道=背景透出量）：
    //   depthWrite=true → 卡面绿通道 0~11（模型被擦净）；depthWrite=false → 135~176（模型透出）✓；
    //   正向机位两种设置逐像素一致（正向模型本就先画，无影响）。透明面片写深度属经典错误——
    //   X-ray 层（depthTest/depthWrite 双 false）本就是同一口径，主片与之对齐。
    m.depthWrite = opts.depthWrite ?? false;
    m.cull = CULLFACE_BACK; // 正面（front）背面剔除
    m.useLighting = false;
    m.update();
    return m;
  };

  // 纹理：dataUrl → Image → canvas 烘焙 → lock/unlock 上载（★ 2026-09-06 修正——本引擎 setSource 对
  //   HTMLImageElement 以 getBoundingClientRect 取尺寸（脱离 DOM 的 Image 恒 0×0 → 1×1 元数据错乱，
  //   E2E 多次表现为图片徽章/媒体时有时无）；图片改走确定性路径：canvas 烘焙到固定尺寸 → texture.lock
  //   填 CPU 像素 → unlock（内部 upload，typed-array 上载不依赖 getBoundingClientRect）→ onImageTex
  //   回调替换全部材质的 emissiveMap/opacityMap（同 m12「纹理加载后赋值 × 4 材质」语义）。
  //   视频：<video muted loop playsinline> + loadeddata → setSource（videoWidth 特判，尺寸确定）→
  //   每帧 prerender upload（同 m12 framerender 视频路径，含 SEC 白名单 data:video/）。
  //   无 dataUrl 时 2×2 空纹理占位；视频元素挂 texture.ann3dVideoEl → entry（upload/pause 驱动源）。
  const makeTexture = (app, spec, onImageTex) => {
    const texture = new Texture(app.graphicsDevice, { width: 2, height: 2, format: PIXELFORMAT_RGBA8, mipmaps: false });
    if (!spec.dataUrl) return texture;
    const du = String(spec.dataUrl);
    // ★ SEC(2026-09-06, Task 3)：仅接受 data:image/ 与 data:video/ 数据协议（拦截 http(s) 追踪/SSRF；
    //   Ruling：首版媒体仅支持 dataUrl 数据（图片+视频），异常数据源 → warn + 空纹理占位（reconcile 层已整条丢弃）
    if (!du.startsWith('data:image/') && !du.startsWith('data:video/')) {
      console.warn('[ann3d] 非 data:image/data:video dataUrl 拒绝（占位纹理）:', du.slice(0, 48));
      return texture;
    }
    const isVideo = spec.mediaKind === 'video' || du.startsWith('data:video/');
    if (isVideo) {
      // ★ 视频（逐字复用 m12 mediaMeshes 视频处理方式）：<video> 元素 + loadeddata 建源；
      //   每帧 upload 由 Task 3 的 prerender 循环驱动（entry.isVideo && videoEl.readyState>=2 → texture.upload()）
      const video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      video.addEventListener('loadeddata', () => {
        try {
          texture.setSource(video);
          // ★ 引擎 ready 后 autoRender=false（按需渲染，m10）：首帧就绪也请求一帧上屏
          if (app && typeof app.renderNextFrame !== 'undefined') app.renderNextFrame = true;
        }
        catch (e) { console.warn('[ann3d] video setSource fail:', e); }
      });
      video.addEventListener('error', () => console.warn('[ann3d] video dataUrl load fail:', du.slice(0, 48)));
      video.src = du;
      // ★ IMP-3 增量(2026-09-06)：脱离 DOM 的 <video>（createElement 不 append）帧解码停滞——
      //   headless Chromium/SwiftShader 实测：readyState=4、currentTime 前进，但 drawImage/texImage2D
      //   恒返回首帧 → 表面上载循环空转。挂到引擎 #ui 容器（隐藏/离屏，不占布局）：连接 DOM 后
      //   Chromium 帧管线实际解码（上方「framerender → renderNextFrame」钩子才真正推进画面）。
      //   与 m12 旧 media:upsert 视频路径同源问题（本修复不触及 m12 兼容路径）。
      const uiHost = document.getElementById('ui') || document.body;
      video.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0;pointer-events:none;';
      uiHost.appendChild(video);
      video.play().catch(() => { });
      texture.ann3dVideoEl = video;
    } else {
      // ★ 图片（data:image/）：Image 解码 → canvas 烘焙 → lock/unlock 确定上载 → onImageTex 替换材质
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const tw = img.naturalWidth || img.width || 2;
          const th = img.naturalHeight || img.height || 2;
          const tex = new Texture(app.graphicsDevice, { width: tw, height: th, format: PIXELFORMAT_RGBA8, mipmaps: false });
          const cv = document.createElement('canvas');
          cv.width = tw; cv.height = th;
          const cx = cv.getContext('2d');
          if (!cx) throw new Error('2d ctx unavailable');
          // ★ 2026-09-08 修复：texture.lock 像素行序 = v=0 首行，而本引擎 PlaneGeometry 顶面
          //   （localZ=文字上）uv.y=**1**（顶点 z 随 j 递减、uv 存 1−v —— vendor 33561~33576 核实），
          //   即「顶部采样纹理末行」→ 文字/图片纹理呈**上下倒置**（用户实测"1 变成 180° 翻转的 1"；
          //   媒体图片同病）。修复：烘焙时按行序翻转（垂直镜像回正），几何 u 镜像修复已在顶点级处理。
          cx.translate(0, th);
          cx.scale(1, -1);
          cx.drawImage(img, 0, 0);
          const idat = cx.getImageData(0, 0, tw, th).data;
          const px = tex.lock({ level: 0 });
          px.set(idat);
          tex.unlock(); // lock 后 unlock 自动 upload（typed-array 确定上载，无 setSource 尺寸坑）
          if (onImageTex) onImageTex(tex);
        }
        catch (e) { console.warn('[ann3d] image texture build fail:', e); }
      };
      img.onerror = () => console.warn('[ann3d] texture dataUrl load fail:', du.slice(0, 48));
      img.src = du;
    }
    return texture;
  };

  const buildEntry = (app, modelEntity, spec, modelScaleMax) => {
    const entity = new Entity('ann3d-' + spec.id);
    // ★ Task 2 修正：改用 setLocalPosition —— 本引擎 GraphNode.setPosition 在「未挂父级」时
    //   直接存 local，但 Task 2 的 reconcile 同键分支将在「已挂父级」状态下调用（世界语义，会错位）。
    //   协议 position = 模型局部 → 统一 setLocalPosition（挂父前后行为一致）。
    entity.setLocalPosition(spec.position[0], spec.position[1], spec.position[2]);
    // ★ IMP-1(2026-09-06)：不再在此用 setLocalEulerAngles 初始赋值 —— 引擎 GraphNode.setLocalEulerAngles
    //   走本地 ZYX 序（vendor-engine.js:19028 转 localRotation.setFromEulerAngles），与前端 XYZ 契约错序；
    //   且该赋值只存活到首帧 prerender（updateEntry 每帧覆写，Task 2 姿态回路垄断），删掉使欧拉构造
    //   契约单点维护（唯一 XYZ 复合构造点 = updateEntry，附注释）。
    entity.enabled = spec.visible !== false && !introRevealActive; // ★ 门控 AND 进 m13 自身判定（抑制不强制）
    modelEntity.addChild(entity); // ★ 挂模型子节点 → 世界位姿由引擎层级矩阵自动计算（漂移根治点）
    const geo = new PlaneGeometry({ widthSegments: 1, lengthSegments: 1 });
    // ★ 2026-09-06 实测（箭头徽章 E2E）：本引擎 PlaneGeometry 的顶面（+Y 法线侧）纹理
    //   呈【水平镜像】（其 (X=右, Y=法线, Z=文字上) 局部系与 three.js 面片互为镜像）。
    //   修复：顶点 u 坐标一次性翻转（u' = 1−u）—— 正/背双面均在「旋转/双面 rotZ(π)」后
    //   保持文字正向可读（镜像关系在几何级消解，不动索引/法线）。
    const uvs = geo.uvs;
    for (let i = 0; i < uvs.length; i += 2) uvs[i] = 1 - uvs[i];
    const mesh = Mesh.fromGeometry(app.graphicsDevice, geo);
    // ★ 图片纹理异步就绪后替换材质贴图（OnImageTex 回调；e 在 buildEntry 尾部赋值，闭包读取最新引用）
    let e = null;
    const texture = makeTexture(app, spec, (tex) => {
      if (!e || e.disposed) { try { tex.destroy(); } catch { /* ignore */ } return; }
      try { e.texture.destroy(); } catch { /* ignore */ }
      for (const m of (e.materials || [])) {
        try { m.emissiveMap = tex; m.opacityMap = tex; m.update(); } catch { /* ignore */ }
      }
      e.texture = tex;
      // ★ 引擎 ready 后 autoRender=false（按需渲染，m10）：新纹理替换也请求一帧上屏
      if (app && typeof app.renderNextFrame !== 'undefined') app.renderNextFrame = true;
    });
    // ★ Task 3：视频纹理挂载（每帧 upload / dispose pause 由 entry.videoEl + entry.isVideo 驱动；图片为 null）
    const videoEl = texture.ann3dVideoEl || null;
    // —— 双面 + 遮挡双层（Task 2）：front/back 各自身网 x 高亮 X-ray（depthTest:false 的可点可见层） ——
    const frontMat = buildPlaneMaterial(texture);
    const frontXrayMat = buildPlaneMaterial(texture, { opacity: 0, depthTest: false, depthWrite: false });
    const backMat = buildPlaneMaterial(texture);
    const backXrayMat = buildPlaneMaterial(texture, { opacity: 0, depthTest: false, depthWrite: false });
    const front = new MeshInstance(mesh, frontMat);
    const frontXray = new MeshInstance(mesh, frontXrayMat);
    entity.addComponent('render', { meshInstances: [front, frontXray] });
    // 背面孪生实体（子节点）：相同的世界位置/scale，rotation = front × rotZ(180°)（引擎双面）
    const backEnt = new Entity('ann3d-back-' + spec.id);
    const back = new MeshInstance(mesh, backMat);
    const backXray = new MeshInstance(mesh, backXrayMat);
    backEnt.addComponent('render', { meshInstances: [back, backXray] });
    entity.addChild(backEnt);
    // ★ 2026-09-13：四个平面统一 drawBucket = 0（引擎排序键 `_sortKeyDynamic = _drawBucket×1e9 + 距离`，
    //   sortBackToFront 降序 → 键最小者**最后**绘制）→ 标注恒排在泼溅模型（bucket 127）之后。
    //   否则反方向机位下模型排在标注之后，后画的模型 splat 会盖掉 X-ray 层（"浮在模型上可见"不成立）。
    for (const mi of [front, frontXray, back, backXray]) mi.drawBucket = 0;
    // worldSize = 最终世界尺寸：平面 X(宽)×Z(高)；scale 归一（模型 scale 除回）由每帧 updateEntry 维护
    // —— buildEntry 先给一次初值（s=modelScaleMax），避免首帧前未归一（pre-parent 语义 setLocalScale 恒 local）
    const w = spec.worldSize && spec.worldSize.w > 0 ? spec.worldSize.w : 1;
    const h = spec.worldSize && spec.worldSize.h > 0 ? spec.worldSize.h : 1;
    const s = Math.max(modelScaleMax, 1e-9);
    entity.setLocalScale(w / s, 1, h / s);
    // —— hotspot DOM（Task 2：默认编辑态有效；ann:interactive 开闭后续任务）——
    // class 前缀 ann3d-（与既有 ann- 前缀隔离 —— Ruling）；48px 命中圈 + 半透明可辨圆点；
    // position:absolute + translate(-50%,-50%) 居中于世界锚点投影；pointer-events:auto（仅自身，穿透外部）。
    const hotspotDom = document.createElement('div');
    hotspotDom.className = 'ann3d-hotspot';
    // ★ 2026-09-08 修复（用户实测）：去掉白色半透明屏障 —— 此前 bg rgba(255,255,255,0.22)+边框
    //   会在标柱上层叠一层白蒙蒙的可见框，视觉难看（用户：点击的是标柱本身，而非附加的白色蒙层）。
    //   现在为纯透明命中层：只保留 pointer-events（点击仍 100% 落在标柱上），背景/边框全透明；
    //   尺寸仍由 updateEntry 每帧按标注投影 px 设置（世界尺寸变化自动随形铺满——见下）。
    hotspotDom.style.cssText = 'position:absolute;transform:translate(-50%,-50%);' +
      'pointer-events:auto;z-index:10;cursor:pointer;box-sizing:border-box;' +
      'border-radius:8px;border:1px solid transparent;display:none;';
    // ★ 2026-09-09（改动 16）只读页交互触发 = 右键：用户实测「左键单击热点即触发交互（弹窗/新窗口），
    //   双击聚焦（ann:dblclick → 前端 focus）在第一击就被打断——单击先开弹窗无法聚焦」。修复：只读页
    //   （?pindblclick，展厅/发布页）hotspot 改挂 contextmenu（右键）回传 ann:click + preventDefault
    //   （禁原生右键菜单）+ stopPropagation（hotspot 在 body，事件不达 canvas）；左键单击不再回传 →
    //   双击（click×2 无副作用）照常回传 ann:dblclick 聚焦。编辑器（无 pindblclick）保持左键
    //   click 选中——hotspot 在 #ui 覆盖层，stopPropagation 后画布拾取不受影响，编辑交互不变。
    //   ★ 2026-09-09（改动 17）：用户验收变更——只读页左键单击热点 = 聚焦（不再要求双击）。
    //   单击回传 ann:focus{id}（消息名区分于右键的 ann:click 弹窗）；双击保留 ann:dblclick
    //   （两次单击已各触发一次聚焦，幂等无副作用）。
    if (globalThis.sse?.config?.pindblclick) {
      hotspotDom.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        try { window.parent.postMessage({ type: 'ann:click', id: String(spec.id) }, '*'); } catch { /* ignore */ }
      });
      hotspotDom.addEventListener('click', (ev) => {
        ev.stopPropagation();
        try { window.parent.postMessage({ type: 'ann:focus', id: String(spec.id) }, '*'); } catch { /* ignore */ }
      });
    } else {
      hotspotDom.addEventListener('click', (ev) => {
        ev.stopPropagation();
        try { window.parent.postMessage({ type: 'ann:click', id: String(spec.id) }, '*'); } catch { /* ignore */ }
      });
    }
    // ★ 双击设为中心轴（2026-09-07 改动 15）：双击热点标柱 → ann:dblclick{id} 回传 → 前端
    //   focus（复用 m12 focus：瞬移+lookAt+orbitTarget:set+snap+cameraMode='orbit'）→ 航拍模式绕标柱
    //   锚点（e.lastWorld）旋转；aerial 钳制（m05 setAerialLimits）照常生效。与 click 相同 stopPropagation
    //   （hotspot 在 #ui 覆盖层上，事件不达 canvas，M08 dblclick 模式切换不触发，无冲突）。
    hotspotDom.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      try { window.parent.postMessage({ type: 'ann:dblclick', id: String(spec.id) }, '*'); } catch { /* ignore */ }
    });
    // ★ 2026-09-08 修正（实测取证）：必须挂 document.body —— #ui 被 ?noui=1（前端 iframe 恒定值）加
    //   .hidden{display:none!important}，挂在 #ui 下的 hotspot 从未可点（0×0 布局、不拦截指针）→
    //   ann:click/ann:dblclick 在新引擎全链路首日就不可达（此前编辑器选中走 DOM Pin、发布页未验证）。
    //   body 为 static（index.css body 仅 overflow:hidden），absolute 子元素定位基准=初始包含块（视口），
    //   与画布 CSS px 坐标一致（canvas position:fixed top:0 left:0），不受 body margin 影响。
    document.body.appendChild(hotspotDom);
    e = {
      entity, backEnt, front, frontXray, back, backXray, mesh,
      materials: [frontMat, frontXrayMat, backMat, backXrayMat], texture,
      videoEl, isVideo: !!videoEl,
      spec, hotspotDom, kind: spec.kind, key: '',
      occluded: false, lastOcclAt: 0, lastLodAt: 0,
      lastWorld: new Vec3(), tintKey: '__unset'
    };
    return e;
  };

  const reconcile = (items, modelEntity, app) => {
    // ★ 模型世界 scale 最大分量（Ruling：worldSize = 最终世界尺寸，需除回模型 scale）
    let modelScaleMax = 1;
    try {
      const sc = modelEntity.getScale ? modelEntity.getScale() : null;
      if (sc) modelScaleMax = Math.max(Math.abs(sc.x), Math.abs(sc.y), Math.abs(sc.z), 1e-9);
    } catch { /* 兜底 1 */ }
    const seen = new Set();
    for (const it of items) {
      // ★ MINOR(2026-09-06)：逐项校验（id/kind/position），单项非法不抛断整批
      if (!it || it.id === undefined) continue;
      const id = String(it.id);
      seen.add(id); // ★ 该项在本次全量 sync 中声明存在——非法项只丢自己，不得牵连修剪其余实体
      if (!it.kind || !Array.isArray(it.position) || it.position.length !== 3 || !it.position.every(Number.isFinite)) {
        console.warn('[ann3d] 非法项忽略（kind/position 校验，需 3 元组且全有限）:', String(it.id).slice(0, 48));
        const old = annEntities.get(id);
        if (old) { disposeEntry(app, old); annEntities.delete(id); }
        continue;
      }
      // ★ SEC(2026-09-06, Task 3)：dataUrl 仅接受 data:image/ 或 data:video/（拦截 http(s) 追踪/SSRF；
      //   Ruling：媒体首版仅支持 dataUrl 数据（图片+视频）；异常数据源 → warn + 该项跳过（降级为删除）
      if (it.dataUrl !== undefined && it.dataUrl !== null &&
          !String(it.dataUrl).startsWith('data:image/') && !String(it.dataUrl).startsWith('data:video/')) {
        console.warn('[ann3d] 非 data:image/data:video dataUrl 拒绝（该条不建实体）:', String(it.dataUrl).slice(0, 48));
        const old = annEntities.get(id);
        if (old) { disposeEntry(app, old); annEntities.delete(id); }
        continue;
      }
      const key = `${it.kind}|${it.text}|${it.labelStyle}|${it.dataUrl}|${it.worldSize?.w}|${it.worldSize?.h}`;
      const old = annEntities.get(id);
      if (old && old.key === key) {
        // ★ 同键（内容未变）但 position 可能已变（拖拽/Gizmo/undo 回写）——同步本地位姿
        // ★ MINOR(2026-09-06)：visible 同步；rotation/每帧姿态由 Task 2 每帧系统接管
        old.spec = it;
        old.entity.setLocalPosition(it.position[0], it.position[1], it.position[2]);
        old.entity.enabled = it.visible !== false && !introRevealActive; // ★ 门控 AND 进 m13 自身判定（抑制不强制）
        continue;
      }
      if (old) { disposeEntry(app, old); annEntities.delete(id); }
      const e = buildEntry(app, modelEntity, it, modelScaleMax);
      e.key = key;
      annEntities.set(id, e);
    }
    for (const [id, e] of Array.from(annEntities.entries())) {
      if (!seen.has(id)) { disposeEntry(app, e); annEntities.delete(id); }
    }
  };
  // ★ 完整释放（仿 m12 media:remove 清理段）：removeChild + 实体销毁 + mesh.destroy + texture.destroy + 材质 destroy + DOM 移除
  //   Task 3 增补：视频元素 release（pause + src 清空，同 m12 media:remove 的 videoEl.pause）
  const disposeEntry = (app, e) => {
    e.disposed = true; // ★ 异步纹理回调防穿越：已释放实体不再接受材质替换
    const ve = e.videoEl;
    if (ve) {
      try { ve.pause?.(); } catch { /* ignore */ }
      try { ve.removeAttribute('src'); ve.load?.(); } catch { /* ignore */ }
      try { ve.remove?.(); } catch { /* ignore */ } // ★ IMP-3 增量：视频已挂 DOM（makeTexture 隐藏挂载），释放时移除
    }
    try { e.entity?.remove?.(); } catch { /* ignore */ }
    try { e.entity?.destroy?.(); } catch { /* ignore */ }
    try { e.mesh?.destroy?.(); } catch { /* ignore */ }
    try { e.texture?.destroy?.(); } catch { /* ignore */ }
    for (const m of (e.materials || [])) { try { m?.destroy?.(); } catch { /* ignore */ } }
    try { e.hotspotDom?.remove?.(); } catch { /* ignore */ }
  };

  // ====================================================================
  // 每帧更新（app.on('prerender') 驱动 —— Task 2 核心）
  // ====================================================================
  const applyMaterialState = (e, id, selNow) => {
    // 遮挡双层：★ 2026-09-13 用户裁定「遮挡时保持自身透明度」（反方向查看透明失效修复的收尾口径）——
    //   旧口径：主片恒 1 + 遮挡时 X-ray 0.9 **双层叠加** → 实际比配置的透明度更实（43% 玻璃 ≈ 65%），
    //   且 X-ray 排在模型之前时被模型盖住、排在之后才浮在模型上（可见性本身不稳）。
    //   新口径：遮挡时**主片让位（0）、X-ray 单层以卡片自身 alpha（1.0 → 即纹理 alpha）绘制**
    //   （X-ray 本就 depthTest:false → 浮在模型之上可见）→ 遮挡/不遮挡两种状态观感一致，
    //   都是配置的玻璃透明度；X-ray 只承担「穿墙可见」，不再承担「加实」。
    //   ★ 配套：buildEntry 把四个实例 drawBucket 置 0 → 排序键恒小于模型（bucket 127）→ 标注
    //   永远在模型之后绘制（否则模型后画会把 X-ray 盖掉，"浮在模型上可见"不成立）。
    const mo = e.occluded ? 0 : 1;
    const xo = e.occluded ? 1 : 0;
    for (const [m, v] of [[e.front, mo], [e.back, mo], [e.frontXray, xo], [e.backXray, xo]]) {
      const mat = m.material;
      if (mat.opacity !== v) { try { mat.opacity = v; mat.update(); } catch { /* ignore */ } }
    }
    // 选中高亮（T3 语义：selId 态 → 选中 0xffffff / 未选中 0xc9c9c9；无 selId → 全白）
    const tintKey = selNow === null ? 'none' : (id === selNow ? 'sel' : 'dim');
    if (e.tintKey !== tintKey) {
      e.tintKey = tintKey;
      const col = tintKey === 'dim' ? _C_DIM : _C_HI;
      try {
        e.front.material.emissive.copy(col);
        e.back.material.emissive.copy(col);
        e.frontXray.material.emissive.copy(col);
        e.backXray.material.emissive.copy(col);
        e.front.material.update();
        e.back.material.update();
        e.frontXray.material.update();
        e.backXray.material.update();
      } catch { /* ignore */ }
    }
  };

  const updateEntry = (viewer, e, now) => {
    const spec = e.spec;
    const entity = e.entity;
    const camEnt = viewer.global?.camera;
    const app = viewer.global?.app;
    if (!camEnt || !app) return;
    entity.getWorldTransform().getTranslation(e.lastWorld); // 世界锚点（位置只读 —— 旋转前后不变，漂移根治断言依据）
    const dist = _camPos.distance(e.lastWorld);
    // —— LOD（节流 1s；brief 节奏）——
    // ★ MIN-1(2026-09-06)：节流缓存只维护 maxDist/minDist —— visible 是「最新 spec」即时判定，
    //   否则同键 ann:sync 的 visible=false 会被陈旧 e.vis 覆盖最长 1s（实体闪烁掉帧可见）。
    if (now - e.lastLodAt >= 1000) {
      e.lastLodAt = now;
      const md = Number(spec.maxDist) || 0;
      const mi = Number(spec.minDist) || 0;
      e.vis = (md > 0 ? dist <= md : true) && (mi > 0 ? dist >= mi : true);
    }
    const vis = spec.visible !== false && e.vis !== false;
    // ★ 入场扩散门控：抑制期间连 hotspot DOM 一起收（否则实体关了 DOM 还浮着）
    const effectiveVis = vis && !introRevealActive;
    entity.enabled = effectiveVis;
    if (!effectiveVis) {
      e.hotspotDom.style.display = 'none';
      return;
    }
    // —— 每帧姿态（★ 只读 spec —— 同键 rotation 变更也在每帧生效）——
    // ★ IMP-1(2026-09-06)：欧拉顺序契约 = XYZ（three 语义，与前端 GizmoController
    //   TMP_EULER.setFromQuaternion(TMP_LQ,'XYZ') / labelTransform setFromEuler 'XYZ' 一致）。
    //   引擎 Quat.setFromEulerAngles(x,y,z) 三参 = three 'ZYX'（vendor-engine.js:3012 数值核实：
    //   (30°,40°,50°) 两序最大分量差 ~0.28 / 转角差 ~44.8°）——多轴局部欧拉若直接三参构造，
    //   gizmo 拉手回写/旧数据带入后朝向与前端错序跳变（单轴测试全部通过是因为单轴序无关）。
    //   修正：XYZ 复合构造 q = qX ⊗ qY ⊗ qZ（qx·qy·qz，与 three 'XYZ' 逐位相等——已数值验证
    //   1.1e-16 误差；单轴段用 setFromEulerAngles 无顺序歧义）。
    _qEulerY.setFromEulerAngles(0, Number(spec.rotation?.y) || 0, 0);
    _qEulerZ.setFromEulerAngles(0, 0, Number(spec.rotation?.z) || 0);
    _qLocal.setFromEulerAngles(Number(spec.rotation?.x) || 0, 0, 0).mul(_qEulerY).mul(_qEulerZ);
    _qBase.mul2(_qModel, Q_ROT_X90).mul(_qLocal); // 基姿态 = modelQuat × rotX(90°) × localQuat
    let frontQ = null;
    if (isBillboard(spec)) {
      // media 无轴（默认/零旋转/wall）：法线面向相机。★ 2026-09-08 与 pin/text 统一为 yaw-only
      //   （恒竖直 billboard，对标参照页——旧 uprightWorldQuat 的 up 靠「相机 up 切平面投影」，
      //   俯视/航拍时标签随相机倾斜，与参照页「始终正对+竖直」不符）。
      _vTmp.sub2(_camPos, e.lastWorld);
      frontQ = yawBillboardQuat(_vTmp, _qFront);
    } else if (spec.kind === 'pin' || spec.kind === 'text') {
      const rotZero = !(spec.rotation && (spec.rotation.x || spec.rotation.y || spec.rotation.z));
      // ★ 2026-09-08 修正「标签随视角旋转」（用户实测 + 对标 bilibili 沙盘 w9pIwoTpHy92p4X2）：
      //   参照页标签始终「正对相机 + 恒竖直」（截图核验：环绕/俯仰皆不变）。两版旧实现都有问题：
      //   ① uprightWorldQuat（up 靠相机切平面投影）→ 环绕时 roll 风车；② 固定基姿态 → 侧视时
      //   标签背对/侧对镜头。新：只读页（?pindblclick，展厅/发布页）+ rotation 零（默认竖直站立）
      //   yaw-only billboard —— 法线 = 相机方向的水平分量（永贴地面垂直）、up 恒世界 +Y（相机俯仰/滚转
      //   不影响）；编辑器（无 pindblclick）或用户手转过的标注保持基姿态（rotation 优先，自由朝向）。
      if (globalThis.sse?.config?.pindblclick && rotZero) {
        _vTmp.sub2(_camPos, e.lastWorld);
        frontQ = yawBillboardQuat(_vTmp, _qFront);
      } else {
        _qFront.copy(_qBase);
        frontQ = _qFront;
      }
    } else {
      // media sticker（vertical / 非 billboard）：基姿态原样（精确张贴语义）
      _qFront.copy(_qBase);
      frontQ = _qFront;
    }
    if (frontQ === null) _qFront.copy(_qBase); // 双退化兜底：保持基姿态（T3 同）
    // ★ setRotation（已挂父级）= 设置「世界旋转」（GraphNode 内部换算 local = inv(parentRot) × q）——
    //   无需手工 modelQuat⁻¹ 逆乘。
    entity.setRotation(_qFront);
    _qBack.mul2(_qFront, Q_ROT_Z180); // 双面 = front × rotZ(180°)
    e.backEnt.setRotation(_qBack);
    // —— 尺寸归一（Ruling：worldSize 为最终世界尺寸，除以模型 scale max）——
    const w = spec.worldSize && spec.worldSize.w > 0 ? spec.worldSize.w : 1;
    const h = spec.worldSize && spec.worldSize.h > 0 ? spec.worldSize.h : 1;
    entity.setLocalScale(w / viewer.modelScaleMax, 1, h / viewer.modelScaleMax);
    // —— hotspot DOM 投影（worldToScreen；视锥外/背面隐藏；同 m04 _updatePositions）——
    const rawCam = camEnt.camera;
    if (!rawCam) return;
    const canvas = app.graphicsDevice.canvas;
    const cw = canvas.clientWidth || 1;
    const ch = canvas.clientHeight || 1;
    rawCam.viewMatrix.transformPoint(e.lastWorld, _viewPt);
    if (_viewPt.z >= 0) { e.hotspotDom.style.display = 'none'; return; } // 相机背面
    // ★ 2026-09-06 审查修（IMPORTANT-1）：CameraComponent.worldToScreen 输出即 **CSS px**
    //   （内部乘 graphicsDevice.clientRect = canvas.getBoundingClientRect()，vendor 53611/54268 核实；
    //   m04 官方标注同样直接 screenPos.x+'px'）。此前 /devScale（canvas.width/clientWidth）在 dpr≠1 时
    //   把 hotspot 错位到 1/dpr 处 —— 直接使用原始值。
    rawCam.worldToScreen(e.lastWorld, _sv);
    // ★ 2026-09-08 对标（bilibili 沙盘 w9pIwoTpHy92p4X2）：hotspot 尺寸 = 标注面板投影 px（整块面板均可
    //   单击/双击——参照页布局中是整块标签板响应点击，此前固定 44px 只有面板中心可命中，其余部位穿透
    //   到画布）。按距离线性投影：pxH = worldH × (ch/2) / (d·tan(fov/2))（pxW 同角比例），clamp [44, 440]；
    //   pin（0.21×0.11 world）在常见距离下 <44 仍钳为 44px 命中圈，文本/媒体面板则得到真实大热区。
    {
        const wsp = spec.worldSize && spec.worldSize.w > 0 ? spec.worldSize.w : 0;
        const hsp = spec.worldSize && spec.worldSize.h > 0 ? spec.worldSize.h : 0;
        if (wsp > 0 && hsp > 0) {
            const fovRad = ((rawCam.fov || 60) * Math.PI) / 180;
            const k = (ch / 2) / (dist * Math.max(1e-6, Math.tan(fovRad / 2)));
            const pad = 1.3;
            e.hotspotDom.style.width = Math.max(44, Math.min(440, wsp * k * pad)) + 'px';
            e.hotspotDom.style.height = Math.max(44, Math.min(440, hsp * k * pad)) + 'px';
        }
    }
    e.hotspotDom.style.display = 'block';
    e.hotspotDom.style.left = _sv.x + 'px';
    e.hotspotDom.style.top = _sv.y + 'px';
    // —— 遮挡（节流 250ms；m09 picker.occluded 单像素可见深度对比；异步回填）——
    //   采样 NDC 用 CSS 尺寸：picker.prepareSample 以 x∈[0,1] × device.width ——
    //   CSS px / CSS px = 归一比例（dpr 无关；同 m12 occluded 用法 sv.x/rect.width）。
    if (now - e.lastOcclAt >= 250 && viewer.picker && typeof viewer.picker.occluded === 'function') {
      e.lastOcclAt = now;
      const nx = Math.min(1, Math.max(0, _sv.x / cw));
      const ny = Math.min(1, Math.max(0, _sv.y / ch));
      _vCpy.copy(e.lastWorld); // ★ 异步回填使用位置快照（避免读回时引用已更新）
      viewer.picker.occluded(nx, ny, _vCpy).then((occl) => { e.occluded = !!occl; }).catch(() => { });
    }
    applyMaterialState(e, String(spec.id), annSelectId);
    // ★ 2026-09-14 聚焦流光：仅聚焦条目（早退分支——LOD/visible/相机背面——到不了这里，由 updateAll 尾部收层）
    if (spec.focused === true && updateFlowQuad(e, spec, rawCam, canvas)) {
      flowTouched = true;
      showFlowLayer();
    }
  };

  const updateAll = (viewer) => {
    try {
      flowTouched = false; // ★ 聚焦流光：本帧是否更新（尾部据此收层）
      flowFrameOwner = null; // ★ 本帧聚焦归属复位（一帧只认一个聚焦条）
      if (!viewer.modelEntity || !annEntities.size) { hideFlowLayer(); return; }
      const camEnt = viewer.global?.camera;
      if (!camEnt) return;
      // 每帧只取一次的共享量
      _modelWtm.copy(viewer.modelEntity.getWorldTransform());
      _qModel.setFromMat4(_modelWtm);
      const sc = viewer.modelEntity.getScale ? viewer.modelEntity.getScale() : null;
      viewer.modelScaleMax = sc ? Math.max(Math.abs(sc.x), Math.abs(sc.y), Math.abs(sc.z), 1e-9) : 1;
      _camPos.copy(camEnt.getPosition()); // GraphNode.getPosition() 无参（返回内部 scratch 的世界位置）
      const now = performance.now();
      for (const [, e] of annEntities) {
        try { updateEntry(viewer, e, now); } catch (err) { console.warn('[ann3d] 单实体更新失败:', e.spec?.id, err?.message); }
        // ★ Task 3：视频纹理每帧 upload（HTML 视频纹理需手动上传——复用 m12 mediaMeshes 视频路径；
        //   Ruling：upload 只在存在视频实体时执行（isVideo 恒 false ⇒ 零开销），且仅 readyState>=2 有帧可传）
        if (e.isVideo && e.videoEl && e.videoEl.readyState >= 2) {
          try { e.texture.upload(); } catch { /* 视频帧未就绪跳过 */ }
        }
      }
      // ★ 2026-09-14 聚焦流光：本帧无聚焦条目落地（聚焦被取消/LOD 隐藏/相机背面/实体删除）→ 收层
      if (!flowTouched) hideFlowLayer();
    } catch (err) { /* 单帧异常不阻断（同 m12 容错） */ }
  };

  // 协议入口：main() 末尾 window.__ann3dBoot(viewer) 挂接（viewer ready 后，modelEntity/global.app 可用）
  window.__ann3dBoot = (viewer) => {
    if (annReady) return;
    annReady = true;
    // ★ IMPORTANT(2026-09-06)：viewer.modelEntity 在 m10 的 Promise.all().then 内后置赋值
    //   （流式模型加载 10-20s），而本函数在 main() 末尾同步执行（此时 modelEntity=null）。
    //   早到的 ann:sync 必须暂存，待 modelEntity 就绪后自动重放一次（宿主模型加载后不保证重发）。
    let pendingItems = null;
    let pendingTimer = 0;
    const applySync = (items) => {
      // ★ Import-R2(2026-09-06)：items 均为 Array（调用处已验证），空数组是协议合法的「清空」信号
      //   ——必须照常进入 reconcile（seen 空 → prune 全部实体）；此前空数组被丢弃导致残留、ann:query 持续回传
      if (!items) return;
      try {
        reconcile(items, viewer.modelEntity, viewer.global.app);
        // ★ 2026-09-14 聚焦流光：本批无聚焦条目 → 立即收层（场景静止时可能根本没有下一帧来收）
        if (!items.some((it) => it && it.focused === true && it.flow)) hideFlowLayer();
        // ★ 引擎 ready 后 autoRender=false（按需渲染，m10）：新增实体必须主动请求一帧，否则徽章不上屏
        const app = viewer.global && viewer.global.app;
        if (app && typeof app.renderNextFrame !== 'undefined') app.renderNextFrame = true;
      }
      catch (e) {
        console.error('[ann3d] ❌ ann:sync 失败:', e);
      }
    };
    const queueSync = (items) => {
      if (viewer.modelEntity) { applySync(items); return; }
      console.warn('[ann3d] modelEntity 未就绪，暂存待重放:', items.length, '项');
      pendingItems = items; // 全量语义：后到的 sync 覆盖暂存
      if (pendingTimer) return;
      let left = 300; // 100ms × 300 = 30s（流式模型典型 10-20s 内就绪）
      pendingTimer = setInterval(() => {
        if (viewer.modelEntity) {
          clearInterval(pendingTimer);
          pendingTimer = 0;
          const its = pendingItems;
          pendingItems = null;
          console.log('[ann3d] modelEntity 就绪，重放暂存 sync（' + (its ? its.length : 0) + ' 项）');
          applySync(its);
        }
        else if (--left <= 0) {
          clearInterval(pendingTimer);
          pendingTimer = 0;
          console.warn('[ann3d] modelEntity 30s 未就绪，放弃重放（' + (pendingItems ? pendingItems.length : 0) + ' 项仍暂存）');
        }
      }, 100);
    };
    // ★ Task 2：每帧姿态/遮挡/hotspot 由 prerender 钩子驱动（Entity 数据更新随渲染帧；m10 autoRender=false 下
    //   相机/输入变化照常出帧 → 本钩子被逐帧调用；实体&纹理变更后上方 applySync 已请求 renderNextFrame）
    viewer.global.app.on('prerender', () => updateAll(viewer));
    // ★ IMP-3(2026-09-06)：静止时视频冻结修复 —— m10 autoRender=false（按需渲染）下「相机/输入不动 ⇒
    //   不出帧 ⇒ prerender 不跑 ⇒ m13 视频 texture.upload() 停滞」：video 元素在播但表面纹理画面冻结。
    //   framerender 钩子兜底：存在「视频实体且视频帧已就绪且实体可见」→ renderNextFrame = true
    //   （frameloop 检查点在 framerender 之后、render() 之前 —— vendor-engine.js:50191 核实），
    //   视频实体存在期间恢复连续出帧（prerender 内的 upload 随帧推进）；无视频实体时零额外开销。
    viewer.global.app.on('framerender', () => {
      if (!annEntities.size) return;
      for (const [, e] of annEntities) {
        if (e.isVideo && e.videoEl && e.videoEl.readyState >= 2 && e.entity.enabled) {
          const app = viewer.global && viewer.global.app;
          if (app && typeof app.renderNextFrame !== 'undefined') app.renderNextFrame = true;
          return;
        }
      }
    });
    // ★ Task 3：只读去重钩子（m12 旧 media:upsert/remove 兼容用——同 id 已由 m13 持有 → 旧路径跳过，防重复实体）
    window.__ann3dHasEntity = (id) => annEntities.has(String(id));
    // ★ Task 2：调试/E2E 状态快照（世界四元数 + 正交关系断言用；只读，无副作用）
    window.__ann3dState = () => {
      const camEnt = viewer.global?.camera;
      const camQ = camEnt ? new Quat().copy(camEnt.getRotation()) : null;
      const out = { selectId: annSelectId, camUp: null, camRight: null, camPos: null, entries: [] };
      // ★ 2026-09-14 聚焦流光诊断（只读）：探针据此断言「亮光在卡边框上、且逐帧在动」
      out.flow = {
        active: flowActive, id: flowId, len: flowLen, d: flowPathD,
        // ★ 相位时钟（探针断言「相位跟随时间、不因出帧/截图复位」用；只读）
        startedAt: flowStartAt, nowMs: performance.now(),
        dashoffset: flowEls && flowEls.head ? flowEls.head.getAttribute('stroke-dashoffset') : null,
        dasharray: flowEls && flowEls.head ? flowEls.head.getAttribute('stroke-dasharray') : null,
        stroke: flowEls && flowEls.head ? flowEls.head.getAttribute('stroke-width') : null,
        bbox: flowEls && flowEls.head && flowActive && flowEls.head.getBBox
          ? (() => { const b = flowEls.head.getBBox(); return [b.x, b.y, b.width, b.height]; })()
          : null,
      };
      if (camQ) {
        const up = new Vec3(0, 1, 0); camQ.transformVector(up, up);
        const rt = new Vec3(1, 0, 0); camQ.transformVector(rt, rt);
        out.camUp = [up.x, up.y, up.z];
        out.camRight = [rt.x, rt.y, rt.z];
        out.camPos = [camEnt.getPosition().x, camEnt.getPosition().y, camEnt.getPosition().z];
      }
      for (const [id, e] of annEntities) {
        const w = e.lastWorld;
        try {
          const fq = e.entity.getRotation();   // 世界四元数（Task 2 每帧写入的真值）
          const n = new Vec3(0, 1, 0); fq.transformVector(n, n);
          const u = new Vec3(0, 0, 1); fq.transformVector(u, u);
          const bq = e.backEnt ? e.backEnt.getRotation() : null;
          out.entries.push({
            id, enabled: e.entity.enabled, occluded: !!e.occluded,
            world: [w.x, w.y, w.z],
            n: [n.x, n.y, n.z], u: [u.x, u.y, u.z],
            // ★ fix R1(2026-09-06) 只读诊断：mediaOrientation 到达（E2E vertical/billboard 断言用）
            mediaOrientation: e.spec ? e.spec.mediaOrientation : undefined,
            // ★ 2026-09-14 聚焦流光：协议字段到达情况（探针断言 focused/flow 已下发到引擎）
            focused: e.spec ? e.spec.focused === true : false,
            flow: e.spec ? (e.spec.flow || null) : null,
            frontQ: [fq.x, fq.y, fq.z, fq.w],
            backQ: bq ? [bq.x, bq.y, bq.z, bq.w] : null,
            // ★ Task 3：视频诊断（E2E readyState/尺寸断言；只读）
            video: e.videoEl ? { readyState: e.videoEl.readyState, paused: !!e.videoEl.paused, vw: e.videoEl.videoWidth, vh: e.videoEl.videoHeight } : null
          });
        } catch { /* 单实体跳过 */ }
      }
      return out;
    };
    window.addEventListener('message', (ev) => {
      // ★ SEC(2026-09-06)：仅接受父窗口（宿主页面）消息，防第三方 iframe 注入 ann:* 指令
      if (ev.source !== window.parent) return;
      // ★ SEC-3(2026-09-06)：origin 同主机校验：编辑器(5173/5174/5175/5176/8080/局域网IP/生产同主机反代)
      //   均与引擎同 hostname（仅端口不同）；跨域站点父窗口被挡
      let evHost = '';
      try { evHost = new URL(ev.origin).hostname; } catch { return; }
      if (evHost !== location.hostname) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      if (msg.type === 'ann:sync' && Array.isArray(msg.items)) {
        queueSync(msg.items);
      } else if (msg.type === 'ann:select') {
        // ★ Task 2：选中高亮监听（编辑器列表/属性面板选中态；null 清除；id 类型统一字符串）
        annSelectId = (msg.id === null || msg.id === undefined) ? null : String(msg.id);
        const app = viewer.global && viewer.global.app;
        if (app && typeof app.renderNextFrame !== 'undefined') app.renderNextFrame = true;
      } else if (msg.type === 'ann:transform') {
        // ★ PATCH(2026-09-06, Task 4) ann:transform —— gizmo 拖拽实时回写（前端换算后的模型局部值；
        //   松手全量兜底 = 前端 ann:sync 同 id reconcile）。只更新已存在实体（缺省项留旧值）：
        //   spec 引用刷新 → 每帧姿态/尺寸归一（updateEntry 只读 spec）自动跟进；position 直接落实体。
        const te = (msg.id !== undefined && msg.id !== null) ? annEntities.get(String(msg.id)) : null;
        if (te) {
          const np = (Array.isArray(msg.position) && msg.position.length === 3) ? msg.position : null;
          const nr = (msg.rotation && typeof msg.rotation === 'object') ? msg.rotation : null;
          const ns = (msg.worldSize && typeof msg.worldSize === 'object') ? msg.worldSize : null;
          const spec = te.spec || {};
          const next = {
            ...spec,
            position: np
              ? [Number(np[0]) || 0, Number(np[1]) || 0, Number(np[2]) || 0]
              : spec.position,
            rotation: nr
              ? { x: Number(nr.x) || 0, y: Number(nr.y) || 0, z: Number(nr.z) || 0 }
              : spec.rotation,
            worldSize: ns
              ? {
                  w: Number(ns.w) > 0 ? Number(ns.w) : (spec.worldSize?.w || 1),
                  h: Number(ns.h) > 0 ? Number(ns.h) : (spec.worldSize?.h || 1),
                }
              : spec.worldSize,
          };
          te.spec = next;
          if (next.position) te.entity.setLocalPosition(next.position[0], next.position[1], next.position[2]);
          const app = viewer.global && viewer.global.app;
          if (app && typeof app.renderNextFrame !== 'undefined') app.renderNextFrame = true;
        }
      } else if (msg.type === 'ann:query') {
        const out = [];
        // ★ MINOR(2026-09-06)：ids 非数组则兜底查询全部（字符串/数字不再抛 TypeError）
        const ids = Array.isArray(msg.ids) ? msg.ids : null;
        for (const id of (ids || Array.from(annEntities.keys()))) {
          const e = annEntities.get(String(id));
          if (!e) continue;
          const w = e.entity.getWorldTransform().getTranslation(new Vec3());
          out.push({
            id: String(id),
            world: [w.x, w.y, w.z],
            local: [e.entity.getLocalPosition().x, e.entity.getLocalPosition().y, e.entity.getLocalPosition().z],
            visible: e.entity.enabled
          });
        }
        window.parent.postMessage({ type: 'ann:query', items: out }, '*');
      }
    });
    console.log('[ann3d] M13 标注实体协议已挂接（ann:sync / ann:query / ann:select，每帧姿态/双面/遮挡/hotspot）');
  };
})();
