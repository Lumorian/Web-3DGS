/* ===== M14 入场扩散动画（泼溅模型径向显隐）★ 新增模块（非从原 bundle 拆分） =====
 * 加载方式: 经典 <script> 顺序加载，排在 m13 之后（index.html）
 * 改动约定: 自研文件，改动标 ★ 并同步 CUSTOM_PATCHES.md
 *
 * 契约（勿改）：
 *   - 走引擎原生 work-buffer 注入：gsplat.setWorkBufferModifier({glsl,wgsl}) + setParameter()
 *     unified 模式下 entity.gsplat.material 为 null，不能用改材质的老办法
 *   - ★ unified 计算路径的 modifySplatCenter 收到的是【世界空间】坐标（legacy 顶点路径才是局部），
 *     所以圆心用 viewer.sceneBound.center，半径是世界单位
 *   - 半径/带宽/抖动全部按比例给，运行时乘 boundRadius → 任意模型自适应
 *
 * ★★ 2026-09-16 第三次改版：回到 DMH 的**真实算法**（距离遮罩），节奏照抄它的线上参数。
 *   由来：上一版把「对标 DMH」错认成 PlayCanvas **官方引擎示例** `reveal-radial.mjs` 的
 *   「点阵波 + 抬升波 + 双色染」。**DMH 并没有用它** —— 查它线上工程的场景数据（`2517209.json`）
 *   与 `__game-scripts.js`：`gsplatRevealRadial` 的着色器块就是下面这个简单遮罩，
 *   场景里给的属性是 speed=16 / acceleration=10 / endRadius=500000 / delay=0 /
 *   oscillationIntensity=0.15 / center=[0,0,0] / forceLegacy=true（运行时已复验一致）。
 *   那套点阵/抬升/染色已在本次改版中**整体删除**。
 *
 * ★ 时间换算（"太快了"的根因，也是本次改版的核心）：
 *   DMH 波前（局部单位）    r(t) = speed·t + 0.5·accel·t² = 16t + 5t²
 *   DMH 模型局部包围球半径  = hypot(504.1, 223.9, 506.7) ≈ 749（实测 mesh AABB 半尺寸）
 *   ⇒ 扫到模型侧面（r=504）≈ 8.6s；扫到最远角（r≈749）≈ **10.7s**
 *   ⇒ 归一化成「× boundRadius / 秒」：speed = 16/749 ≈ 0.0214、accel = 10/749 ≈ 0.0134
 *   ⇒ 对比上一版：speed 0.35 / accel 0.56（总时长 2.74s）**快了约 4 倍**，这就是观感差异的来源。
 *   ★★ 2026-09-17 再调：**这两个数已不作为默认值**。用户看过之后要求「起步放慢、收尾放快」，
 *      默认值改为 speed 0.009 / accel 0.0157（总时长不变、加速比 7.7×→19.7×）。见 DEFAULTS 处注释。
 *      下面这套 DMH 推导仍然成立，是"照抄对标"的基准线，改参数时可以拿它当参照。
 *   ★ 另：DMH 的 endRadius=500000 要 314 秒才触达 ⇒ 它其实**永不"结束"**，波只是一直往外扩。
 *     我们必须有终点（要摘 modifier），所以 endRadius 取 1.0（正好扫到包围球）。
 *     两者可见部分等价：波一旦越过模型，再往外推就没有视觉意义了。
 *   ★ 附带修正两处旧注释的错误：① 旧注释称 `0.35:0.56 与 DMH 的 16:10 同比例` —— 反了，
 *     0.35/0.56 = 0.625 而 16/10 = 1.6，两者互为倒数；② 旧注释称 DMH 用 delay=0 会让
 *     "点阵阶段被跳过" —— DMH 根本没有点阵阶段，它自始至终只有这一个遮罩。
 */
(() => {
  const DEFAULTS = {
    enabled: true,
    // ★ 参数集 = DMH 的线上属性名，但**空间量一律按 boundRadius 归一**（DMH 用的是它自己模型的
    //   局部单位：speed16 / accel10 / endRadius500000，换个模型直接废）。
    delay: 0,                  // 秒：波出发前等待。DMH 原值 0（属性语义：Delay = 等待多久才开始）
    // ★ 2026-09-17 节奏调整（用户："刚开始的速度放慢，后面的速度放快"）：不再照抄 DMH 的 16:10，
    //   换成更后置的曲线 —— **总时长不变**（10.72s @ endRadius 1.0R），但起步速度 0.0214 → 0.009
    //   （慢 2.4 倍），末端 0.165 → 0.178 R/s，加速比 7.7× → 19.7×。
    //   推导：总时长不变时，给定起步速度 v0 与比值 k = v/a，有 `a = 1/(0.5·t² + k·t)`；
    //         取 v0 = 0.009 ⇒ k = 0.5723 ⇒ a = 0.01573。（对照 DMH 原值：16:10 ⇒ 0.0214/0.0134。）
    //   ★ 已知取舍：endRadius 仍是 1.0R（AABB **角点**距离），而本模型最长半轴只有 0.727R
    //     ⇒ 波在 ~8.9s 就已扫完模型，最后 ~1.8s 画面不再变化。这段"空转尾巴"是**刻意保留**的：
    //     把 endRadius 收窄到 0.85R 能砍掉它（总时长→9.0s），但距离中心 >0.85R 的 splat 会在收尾
    //     那一瞬**一起冒出来**（突变），headless 验不了，故先不动。
    speed: 0.009,              // × boundRadius / 秒
    acceleration: 0.0157,      // × boundRadius / 秒²（speed:accel = 0.5723；DMH 原为 1.6）
    endRadius: 1.0,            // × boundRadius，波到此即完成（DMH 给 500000 = 永不结束，见文件头说明）
    oscillationIntensity: 0.0002,  // × boundRadius。DMH 0.15 ÷ 749 ≈ 0.0002 ⇒ **看不出来**，仅保留公式形态
    bandWidth: 0.0007,         // × boundRadius。DMH 在着色器里**硬编 0.5 个局部单位**（÷749 ≈ 0.0007）
                               //   ⇒ 实际是**近硬边**（一整个模型半径上只留一条比一个 splat 还窄的过渡带）。
                               //   旧版归一化后给了 0.06R（比 DMH 厚约 90 倍）⇒ 观感是"软边擦除"而非球形推进。
                               //   想要更柔的边就调大这个值。
    center: null,              // [x,y,z] 世界坐标，null = 用 sceneBound.center（DMH 用局部原点，见契约）
  };

  // 着色器块 = DMH 的 `GsplatRevealRadial.REVEAL_CHUNK`（逐字对应），只多了两处我们自己的东西：
  //   ① `uRevealDone` 收尾早退 —— 摘 modifier 之前先让本帧无副作用，避免摘除瞬间闪一帧；
  //   ② `uRevealBand` 取代它硬编的 0.5 —— 同值归一化（0.5 ÷ 749 ≈ 0.0007×R），换模型才不废。
  // 语义：波内 = 原样；波外 = `center` 推到 1e10（同时 scale=0，双保险）；边界带内 = 按 smoothstep 淡出。
  const CHUNK_GLSL = `
uniform float uRevealRadius;
uniform vec3  uRevealCenter;
uniform float uRevealOscillation;
uniform float uRevealBand;
uniform float uRevealTime;
uniform float uRevealDone;

// 有效半径 = 基础半径 + 边缘抖动（DMH 原式：sin(uRevealTime*3.0 + center.y*0.5)）
float revealEffectiveRadius(vec3 p) {
    return uRevealRadius + sin(uRevealTime * 3.0 + p.y * 0.5) * uRevealOscillation;
}

void modifySplatCenter(inout vec3 center) {
    if (uRevealDone > 0.5) { return; }
    if (length(center - uRevealCenter) > revealEffectiveRadius(center)) { center = vec3(1e10); }
}

void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {
    if (uRevealDone > 0.5) { return; }
    float dist = length(originalCenter - uRevealCenter);
    float r = revealEffectiveRadius(originalCenter);
    if (dist > r) { scale = vec3(0.0); }
    else if (dist > r - uRevealBand) {
        scale *= 1.0 - smoothstep(r - uRevealBand, r, dist);
    }
}

void modifySplatColor(vec3 center, inout vec4 color) {
    // reserved（DMH 同款：这个效果不动颜色）
}
`;

  // WGSL 版（引擎按 device.isWebGPU 二选一）——与上面 GLSL 逐句同构。
  //   ★ 有它 WebGPU 上才播得出来；此前传 null ⇒ WebGPU 静默不播。
  //   ★ 未验：三个接线入口恒带 `webgl=1`，WebGPU 路径目前实测面为零。若要开 WebGPU，先验这里。
  const CHUNK_WGSL = `
uniform uRevealRadius: f32;
uniform uRevealCenter: vec3f;
uniform uRevealOscillation: f32;
uniform uRevealBand: f32;
uniform uRevealTime: f32;
uniform uRevealDone: f32;

fn revealEffectiveRadius(p: vec3f) -> f32 {
    return uniform.uRevealRadius + sin(uniform.uRevealTime * 3.0 + p.y * 0.5) * uniform.uRevealOscillation;
}

fn modifySplatCenter(center: ptr<function, vec3f>) {
    if (uniform.uRevealDone > 0.5) { return; }
    if (length(*center - uniform.uRevealCenter) > revealEffectiveRadius(*center)) {
        *center = vec3f(1e10);
    }
}

fn modifySplatRotationScale(originalCenter: vec3f, modifiedCenter: vec3f, rotation: ptr<function, vec4f>, scale: ptr<function, vec3f>) {
    if (uniform.uRevealDone > 0.5) { return; }
    let dist = length(originalCenter - uniform.uRevealCenter);
    let r = revealEffectiveRadius(originalCenter);
    if (dist > r) {
        *scale = vec3f(0.0);
    } else if (dist > r - uniform.uRevealBand) {
        *scale = *scale * (1.0 - smoothstep(r - uniform.uRevealBand, r, dist));
    }
}

fn modifySplatColor(center: vec3f, color: ptr<function, vec4f>) {
    // reserved
}
`;

  const num = (v, d) => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : d);

  /** 配置规范化：返回 null 表示「显式关掉」；其余一律回落默认值。
   *  ★ 语义与 spec 4.1 一致：启动条件 = `intro=1 && settings.intro?.enabled !== false`
   *    ⇒ **配置缺席（或非对象）时必须照样播**，用 DEFAULTS；只有显式 `enabled: false` 才不播。
   *    早期版本在这里对缺席返回 null，导致「没配过 intro 的模型永远不播」——那是与需求相反的静默失效。 */
  const normalizeConfig = (raw) => {
    if (raw && typeof raw === 'object' && raw.enabled === false) return null;
    const cfg = { ...DEFAULTS };
    if (!raw || typeof raw !== 'object') return cfg;
    for (const k of ['delay', 'speed', 'acceleration', 'endRadius', 'oscillationIntensity', 'bandWidth']) {
      cfg[k] = num(raw[k], DEFAULTS[k]);
    }
    // ★ 波必须真的能前进、且必须真的能到达某个半径，否则 splat 永远 scale=0：
    //   门控会把标柱一起压住 ⇒ **整页空白**（比「模型不出现」更严重）。num() 接受 0，所以在这里补两道：
    //   speed>0（accel 允许为 0 = 匀速）；endRadius>0（=0 时 shader 的 `dist > r` 恒真 → 全隐）。
    if (!(cfg.speed > 0)) cfg.speed = DEFAULTS.speed;
    if (!(cfg.endRadius > 0)) cfg.endRadius = DEFAULTS.endRadius;
    const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && isFinite(n));
    if (vec3(raw.center)) cfg.center = raw.center.slice();
    return cfg;
  };

  let ctx = null;   // { viewer, gsplat, cfg, boundRadius, center, phase, elapsed, radius, ... }
  let pollTimer = 0;

  const state = () => (ctx ? {
    armed: ctx.armed,
    installed: ctx.installed,
    phase: ctx.phase,                                   // 0 = 等 delay 到齐；1 = 波在推进；4 = 已完成
    time: ctx.elapsed,                                  // 动画累计时间（秒；引擎自时钟）
    wave: ctx.waveWorld,                                // 波当前半径（世界单位）
    ratio: ctx.endRadiusWorld ? ctx.waveWorld / ctx.endRadiusWorld : 0,
    endRadius: ctx.endRadiusWorld,
    band: ctx.band,
    oscillation: ctx.osc,
    center: ctx.center,
  } : null);
  window.__introState = state;

  const app = () => (ctx && ctx.viewer && ctx.viewer.global ? ctx.viewer.global.app : null);

  /** 催帧（m10 已把 autoRender 置 false，不催帧动画会停） */
  const nudge = () => {
    const a = app();
    if (a && typeof a.renderNextFrame !== 'undefined') a.renderNextFrame = true;
  };

  /** 第一步（早）：注入块并把半径置 0 —— 一拿到 `viewer.modelEntity.gsplat` 就调用，**不等 sceneBound**。
   *  半径 0 不需要正确的圆心/半径（所有 splat 的 d > 0 ⇒ scale = 0 ⇒ 全隐），所以圆心/带宽先用占位值，
   *  等 sceneBound 就绪后再补真值（第二步）。目的：让「模型还没被看见就已藏住」，消掉开场
   *  「完整模型闪一下 → 啪一下全隐 → 空白 → 才开始扩散」。
   *  ★ 顺序有讲究：`gate(true)` 必须是最后一条实质语句 —— 若在它之前抛异常，门控不会被置真
   *    （标柱照常显示、页面正常）；异常路径由调用方的 catch + abort() 兜底（摘块 + 关门控）。 */
  const installHidden = () => {
    const gs = ctx.viewer.modelEntity.gsplat;
    // ★ GLSL + WGSL 双份（引擎按 device.isWebGPU 二选一）——WebGPU 上也能播（此前传 null ⇒ 静默不播）
    gs.setWorkBufferModifier({ glsl: CHUNK_GLSL, wgsl: CHUNK_WGSL });
    // 占位：半径 0 ⇒ 所有 splat scale=0（全隐）。圆心此步无关，等 sceneBound 就绪后由 applyStaticParams() 补真值。
    gs.setParameter('uRevealRadius', 0);
    gs.setParameter('uRevealCenter', [0, 0, 0]);
    gs.setParameter('uRevealOscillation', 0);
    gs.setParameter('uRevealBand', 0);
    gs.setParameter('uRevealTime', 0);
    gs.setParameter('uRevealDone', 0);
    ctx.gsplat = gs;
    ctx.installed = true;
    window.__ann3dIntroGate && window.__ann3dIntroGate(true);
    nudge();
    console.log('[intro] 块已注入（全隐，早注入；等 sceneBound 补圆心/半径）');
  };

  /** 放弃动画：所有异常/非法路径的唯一出口 —— 摘块 + 关门控 + 摘帧监听 + 清 ctx。
   *  ★ 硬保证：绝不留下「门控已置真而无人置假」的状态 —— 那会让模型与标柱一起消失（整页空白）。
   *    因此凡是 `gate(true)` 之后可能抛异常的路径，catch 里都必须调它。 */
  const abort = () => {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
    const c = ctx;
    ctx = null;
    if (a0) { try { a0.off('framerender', tick); } catch (e) { /* 忽略 */ } a0 = null; }
    if (c && c.viewer && c.viewer.global && c.viewer.global.app) {
      const a = c.viewer.global.app;
      if (typeof a.renderNextFrame !== 'undefined') a.renderNextFrame = true;
    }
    try { c && c.gsplat && c.gsplat.setWorkBufferModifier(null); } catch (e) { console.warn('[intro] 摘除失败:', e && e.message); }
    window.__ann3dIntroGate && window.__ann3dIntroGate(false);
  };

  // ★ 只依赖「每帧相对增量」的单调性，不对绝对时长做断言（headless 下 performance.now 被虚拟化）
  const tickNow = () => performance.now();
  let a0 = null;
  let lastPush = null;

  /** 推 uniform + 催帧（催帧必须保留，否则按需渲染下动画会停）。
   *  ★ 半径是时间的函数（r = speed·t + 0.5·accel·t²），所以动画期间**每帧都要推**：
   *    每次 setParameter 都会让引擎全量重算 work buffer（O(N) splats）—— 这是注入式动画的固有代价。
   *    静止的静态参数（圆心/抖动/带宽）只在 applyStaticParams() 里推一次。 */
  const push = () => {
    const gs = ctx && ctx.gsplat;
    if (!gs) return;
    if (lastPush !== ctx.elapsed) {
      lastPush = ctx.elapsed;
      const t = Math.max(0, ctx.elapsed - ctx.cfg.delay);
      gs.setParameter('uRevealTime', t);
      gs.setParameter('uRevealRadius', ctx.waveWorld);
    }
    nudge();
  };

  const finish = () => {
    const gs = ctx.gsplat;
    ctx.phase = 4;
    // ★ 收尾时把波钉在「至少已覆盖 endRadius」处，绝不让它倒退（采样序列里必须单调）。
    ctx.waveWorld = Math.max(ctx.waveWorld, ctx.endRadiusWorld);
    try {
      gs.setParameter('uRevealRadius', ctx.waveWorld);
      gs.setParameter('uRevealTime', Math.max(0, ctx.elapsed - ctx.cfg.delay));
      // ★ 顺序有讲究：先把块整体关掉（uRevealDone=1 → 三个函数直接 return）让本帧就无副作用，
      //   再摘除 modifier。反了会有一帧「波未走完但块已失效」的闪烁。
      gs.setParameter('uRevealDone', 1);
      nudge();
      gs.setWorkBufferModifier(null);
      // ★★ 2026-09-16 关键修复：**摘掉 modifier 不会让 work buffer 重建** —— 屏幕上保留的是
      //   「最后一次重建」的内容。本效果收尾时波已扫全场、最后一次重建本就等于真实值，
      //   所以多数情况看不出问题；但一旦时长被调短或被冻结在中途，就会停在「大部分还没显形」的
      //   状态 ⇒ **模型定在隐藏态不回来**（实测：不重建 bright≈2.9k，重建后≈213k）。
      //   workBufferUpdate = 1(ONCE) 会让引擎重建一次后自动回落 AUTO —— 这正是引擎为此留的口子。
      gs.workBufferUpdate = 1;
      nudge();
    } catch (e) { console.warn('[intro] 摘除失败:', e && e.message); }
    ctx.installed = false;
    window.__ann3dIntroGate && window.__ann3dIntroGate(false);
    ctx.armed = false;
    // ★★ 收尾期必须再催几帧：ONCE 重建是「本帧渲染**之后**」才落到 work buffer 的，
    //   只催一帧的话重建结果永远上不了屏（实测：催 1 帧 bright≈1.5k，手动催 4×800ms ≈213k）。
    //   留 5 帧后由 tick 自行解绑。
    ctx.linger = 5;
    console.log('[intro] 扩散完成，已摘除（收尾催帧 5 帧后解绑）');
  };

  /** 静态参数就绪后写一次（第二步）。比例 → 绝对的换算**只在这里**做一次：shader 里全是世界单位。 */
  const applyStaticParams = () => {
    const c = ctx.cfg;
    const R = ctx.boundRadius;
    ctx.center = c.center ? c.center.slice() : ctx.defaultCenter;
    ctx.speedWorld = c.speed * R;
    ctx.accelWorld = c.acceleration * R;
    ctx.endRadiusWorld = c.endRadius * R;
    ctx.osc = c.oscillationIntensity * R;
    ctx.band = Math.max(c.bandWidth * R, 1e-6);
    // 波到达 endRadius 的时刻（比例单位下 R 约掉）：speed·t + 0.5·accel·t² = endRadius
    const tEnd = c.acceleration > 0
      ? (-c.speed + Math.sqrt(c.speed * c.speed + 2 * c.acceleration * c.endRadius)) / c.acceleration
      : c.endRadius / c.speed;
    ctx.completionTime = c.delay + tEnd;
    const gs = ctx.gsplat;
    gs.setParameter('uRevealCenter', ctx.center);
    gs.setParameter('uRevealOscillation', ctx.osc);
    gs.setParameter('uRevealBand', ctx.band);
  };

  const tick = () => {
    if (!ctx) return;
    if (ctx.phase === 4) {
      // 收尾期：多催几帧，保证 work buffer 的 ONCE 重建真的上屏；催完自行解绑
      if (ctx.linger > 0) {
        ctx.linger--;
        // ★ 每帧重申 workBufferUpdate=1：组件 setter 只在「赋值那一刻」把值传导给 placement，
        //   而 placement 可能在此期间被引擎重建（实测代码路径里就发生了：组件=1 而 placement=0
        //   ⇒ 那次强制重建是空的，模型定在隐藏态）。逐帧重申等价于手动验证过的做法（4 帧后恢复）。
        try { ctx.gsplat.workBufferUpdate = 1; } catch (e) { /* 忽略 */ }
        nudge();
      }
      else if (a0) { a0.off('framerender', tick); }
      return;
    }
    // ★ 用真实经过时间推进（DMH 也是 `_elapsed += dt`），单帧步长不封顶：
    //   若按帧推进，「总时长 ÷ 每帧上限」= 硬性帧数，慢机器上就是 帧数×单帧耗时（大模型单帧要几百 ms
    //   ⇒ 连续十几秒满负荷 = 页面卡死）；而每帧都会触发 work buffer 全量重算（O(N splats)）。
    //   用真实时间后：**无论快慢，入场动画只占 ~completionTime 秒墙钟**。
    //   下界仍取 0（时钟回跳会让 dt 为负 ⇒ 波倒退、破坏探针单调性断言）；上界不设 —— 切标签页回来时
    //   时间已过完，动画直接收尾（= 模型完整显示），这正是对标行为。
    const dt = Math.max(0, (tickNow() - ctx.lastAt) / 1000);
    ctx.lastAt = tickNow();
    ctx.elapsed += dt;
    const t = Math.max(0, ctx.elapsed - ctx.cfg.delay);
    ctx.waveWorld = ctx.speedWorld * t + 0.5 * ctx.accelWorld * t * t;
    if (ctx.elapsed >= ctx.completionTime) { finish(); return; }
    ctx.phase = 1;
    push();
  };

  /** 启动状态机（第二步的最后一步）。返回 false = 无法启动 → 调用方必须 abort()（否则门控恒真 = 整页空白）。 */
  const startTicking = () => {
    const a = app();
    if (!a) { console.warn('[intro] 无 app，放弃动画'); return false; }
    a0 = a;
    ctx.lastAt = tickNow();
    lastPush = null;
    a.on('framerender', tick);
    a.renderNextFrame = true;
    console.log('[intro] 状态机启动：delay =', ctx.cfg.delay, 's，预计总时长', ctx.completionTime.toFixed(2), 's');
    return true;
  };

  window.__introBoot = (viewer) => {
    if (ctx) return;
    const urlWantsIntro = !!(window.sse && window.sse.config && window.sse.config.intro);
    // ★ 未请求入场动画的页面（编辑器、画廊网格、以及一切不带 ?intro 的入口）**完全不介入且不打日志**：
    //   这是每页都会走到的零影响路径，旧版这里 console.log 会污染所有页面的控制台。
    if (!urlWantsIntro) return;
    const app0 = viewer && viewer.global && viewer.global.app;
    if (!app0 || !app0.systems || !app0.systems.gsplat) { console.warn('[intro] 引擎无 gsplat 系统，跳过'); return; }
    Promise.resolve(window.sse && window.sse.settings).then((settings) => {
      const cfg = normalizeConfig(settings && settings.intro);
      // ★ 只有「显式关掉」才会走到这里（配置缺席=默认路径，用 DEFAULTS 照常播）
      if (!cfg) { console.log('[intro] settings.intro.enabled === false，显式关掉，不播'); return; }
      ctx = { viewer, gsplat: null, cfg, boundRadius: 0, defaultCenter: [0, 0, 0], center: [0, 0, 0], phase: 0, elapsed: 0, lastAt: 0, waveWorld: 0, speedWorld: 0, accelWorld: 0, endRadiusWorld: 0, osc: 0, band: 0, completionTime: 0, linger: 0, installed: false, armed: true };
      // ★ 两步注入（消「完整模型闪一下」）：海报在「模型已渲染的第一帧」就隐藏（m03 loaded:changed /
      //   m10 firstFrame），而旧实现要等 modelEntity **与** sceneBound 同时就绪后的下一次 100ms 轮询才注入
      //   ⇒ 快机上先看到若干帧完整模型、再整片隐掉。拆成：
      //     ① 拿到 viewer.modelEntity.gsplat 立刻注入块 + 半径 0（半径 0 不需要正确的圆心/半径，
      //        故不必等 sceneBound）——已实测：早于 modelLoadedFinal 注入不阻塞加载；
      //     ② sceneBound 就绪后再补 center / boundRadius / band，然后才启动状态机。
      //   两步各自 60s 上限（流式模型 10~20s；第①步用更细节奏，见下）。
      // ★ 节奏（实测取证）：注入早晚**只由第①步的 tick 决定** —— m10 里 `viewer.modelEntity` 与
      //   `viewer.sceneBound` 是同一次赋值（探针实测相差 2~3ms，同一个同步块），所以「等 sceneBound」不是
      //   延迟来源；真正的延迟是 100ms 轮询的相位 —— 探针实测「该抓到 modelEntity 的那个 tick」被首帧重活
      //   饿到 400~500ms 后才跑，而 modelLoadedFinal / 首帧 / 海报隐藏全在这段窗口里 ⇒ 完整模型可见（闪一下）。
      //   故第①步用 25ms 细节奏（不是 0、不是 rAF 空转，且只在「等 modelEntity」这一小段生效，模型一出现
      //   就停）；第②步模型已藏住、不赶时间，回到 100ms / m13 同款范式。
      const POLL_MS_ENTITY = 25;    // 等 modelEntity：2400 次 × 25ms ≈ 60s 上限
      const POLL_MS_BOUND = 100;    // 等 sceneBound：600 次 × 100ms = 60s 上限
      let left = 2400;
      let step = 0;   // 0 = 等 modelEntity.gsplat；1 = 等 sceneBound
      const pollOnce = () => {
        if (!ctx) { clearInterval(pollTimer); pollTimer = 0; return; }
        const v = ctx.viewer;
        if (step === 0) {
          const ent = v && v.modelEntity;
          if (!(ent && ent.gsplat)) {
            if (--left <= 0) {
              clearInterval(pollTimer); pollTimer = 0;
              console.warn('[intro] 60s 未拿到 modelEntity，放弃（未注入，页面不受影响）');
              ctx = null;
            }
            return;
          }
          try { installHidden(); } catch (e) { console.error('[intro] 注入失败，放弃动画:', e); abort(); return; }
          step = 1;
          // ★ 换档：第②步不赶时间 → 回到 100ms（setInterval 的周期是创建时固定的，必须重建）
          clearInterval(pollTimer); pollTimer = 0;
          left = 600;
          pollTimer = setInterval(pollOnce, POLL_MS_BOUND);
          // 不 return：同一 tick 里 sceneBound 若已就绪就直接进第二步（m10 里两者是同一次赋值）
        }
        const sb = v && v.sceneBound;
        if (sb && sb.halfExtents) {
          clearInterval(pollTimer); pollTimer = 0;
          const R = Math.hypot(sb.halfExtents.x, sb.halfExtents.y, sb.halfExtents.z);
          // ★ boundRadius 非法（NaN/0）时必须**放弃动画**：若留着块就会卡在半径 0 —— 模型与标柱一起消失
          //   （整页空白）。此时块可能已在第一步注入 → 必须摘掉它并关掉门控。
          if (!(Number.isFinite(R) && R > 0)) {
            console.warn('[intro] boundRadius 非法（' + R + '），放弃动画（摘块 + 关门控，模型与标柱照常显示）');
            abort();
            return;
          }
          ctx.boundRadius = R;
          ctx.defaultCenter = [sb.center.x, sb.center.y, sb.center.z];
          try {
            applyStaticParams();          // 写静态 uniform（此刻半径仍为 0 ⇒ 画面不变）
            if (!startTicking()) { abort(); return; }
          } catch (e) {
            // ★ 到这里 gate(true) 已在第一步生效过 —— 必须 abort() 关门控，否则整页空白
            console.error('[intro] 补参数/启动失败，放弃动画:', e);
            abort();
            return;
          }
          console.log('[intro] 圆心/半径就绪，boundRadius =', R.toFixed(3));
          return;
        }
        if (--left <= 0) { clearInterval(pollTimer); pollTimer = 0; console.warn('[intro] sceneBound 60s 未就绪，放弃'); abort(); }
      };
      pollTimer = setInterval(pollOnce, POLL_MS_ENTITY);
    }).catch((e) => console.error('[intro] settings 读取失败:', e));
  };
})();
