// 手机端渲染验证：核心渲染(Spark)直接复用 + 流式(streaming)流畅 + 格式齐全
import pw from 'file:///C:/Users/boston/AppData/Local/Temp/pw/node_modules/playwright/index.js';
const { chromium } = pw;

const BASE = 'http://localhost:8137';
const OUT = 'mobile-apps/capacitor-app/'; // 截图保存目录前缀

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: [
    '--no-sandbox', '--disable-dev-shm-usage',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--enable-webgl', '--window-size=440,880',
  ],
});

const page = await browser.newPage({ viewport: { width: 440, height: 880 } });
await page.addInitScript(() => {
  window.__msgs = [];
  window.addEventListener('message', (e) => {
    const d = e.data;
    window.__msgs.push(typeof d === 'string' ? d : (d && d.type) || 'obj');
  });
});

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + e.message));

const results = {};

// ───────────── A. 画廊：格式支持校验 ─────────────
console.log('[A] 加载画廊 index.html ...');
await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await page.waitForSelector('.card', { timeout: 25000 });
await sleep(1500);

const gallery = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.card')];
  const unsupportedPills = [...document.querySelectorAll('.uns, .unsupported')].length;
  const text = document.body.innerText;
  const bad = cards.filter(c => c.innerText.includes('暂不支持')).length;
  return { cardCount: cards.length, unsupportedPills, badCards: bad, hasUnsupportedText: text.includes('暂不支持') };
});
results.gallery = gallery;
console.log('   卡片数:', gallery.cardCount, '| 误标“暂不支持”卡片:', gallery.badCards, '| 含暂不支持文案:', gallery.hasUnsupportedText);

// 从 API 取格式分布，确认 spz/splat/streaming 有真实模型
const api = await (await fetch(BASE + '/api/v1/models/public')).json();
const dist = {};
for (const m of api.data) dist[m.format] = (dist[m.format] || 0) + 1;
console.log('   模型格式分布:', dist);
const pick = (fmt, predicate) => api.data.find(m => m.format === fmt && (!predicate || predicate(m)));
results.formatDist = dist;

// ───────────── 通用 viewer 验证 ─────────────
async function testViewer(label, fmt, viewerPath, extraParams = {}) {
  const m = pick(fmt, extraParams.predicate);
  if (!m) { console.log(`[${label}] 无 ${fmt} 模型，跳过`); results[label] = { skipped: true }; return; }
  const content = BASE + m.model_url;
  const p = new URLSearchParams();
  p.set('content', content);
  p.set('format', fmt);
  if (m.file_size) p.set('fileSize', String(m.file_size));
  // SuperSplat viewer26 在 headless swiftshader 下必须用 WebGL 后端
  if (viewerPath === 'viewer.html') {
    p.set('webgl', '1');
    p.set('noui', '1');
    p.set('noanim', '1');
  }
  if (extraParams.params) {
    for (const [k, v] of Object.entries(extraParams.params)) p.set(k, v);
  }
  const url = `${BASE}/${viewerPath}?${p.toString()}`;
  console.log(`[${label}] ${fmt} -> ${viewerPath}  内容: ${content}`);
  await page.evaluate(() => { window.__msgs = []; });
  await page.goto(url, { waitUntil: 'load' });

  let ok = false, err = null, firstFrameAt = null, progressMax = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 35000) {
    const st = await page.evaluate(() => {
      const msgs = window.__msgs || [];
      let prog = 0;
      for (const x of msgs) {
        if (typeof x === 'string' && x.startsWith('viewer:progress')) {
          try { const o = JSON.parse(x); if (typeof o.progress === 'number') prog = Math.max(prog, o.progress); } catch {}
        } else if (x && typeof x === 'object' && typeof x.progress === 'number') {
          prog = Math.max(prog, x.progress <= 1 ? x.progress * 100 : x.progress);
        }
      }
      // 必须以 viewer:first-frame / model-ready 为准；canvas.width 创建即大于 1，会误报
      const ok = msgs.some(x => x === 'viewer:first-frame' || x === 'model-ready');
      const err = msgs.find(x => typeof x === 'string' && x.startsWith('viewer:error'));
      return { ok, err: err || null, prog };
    });
    progressMax = Math.max(progressMax, st.prog);
    if (st.err) { err = st.err; break; }
    if (st.ok) { ok = true; firstFrameAt = ((Date.now() - t0) / 1000).toFixed(1) + 's'; break; }
    await sleep(500);
  }
  const shot = `_shot_${label}.png`;
  await page.screenshot({ path: shot });
  results[label] = { ok, err, firstFrameAt, progressMax: Math.round(progressMax), fileSizeMB: ((m.file_size||0)/1048576).toFixed(1) };
  console.log(`   结果: ok=${ok} err=${err || '无'} 首帧=${firstFrameAt || '未触发'} 进度峰值=${Math.round(progressMax)}% 截图=${shot}`);
}

await testViewer('ply_spark', 'ply', 'spark-viewer.html');
// 流式模型(meta.json + webp 分页) 官网由 Spark PagedSplats 渲染 —— 手机端同样用 spark-viewer.html
await testViewer('streaming_spark', 'streaming', 'spark-viewer.html');
await testViewer('spz_playcanvas', 'spz', 'viewer.html');
await testViewer('splat_playcanvas', 'splat', 'viewer.html');
// GLB（中文路径已 % 编码，验证服务会 unquote，正常可达）
await testViewer('glb_three', 'glb', 'mesh-viewer.html');

results.consoleErrors = consoleErrors.slice(0, 20);
console.log('\n=== 控制台错误(前20) ===');
consoleErrors.slice(0, 20).forEach(e => console.log('  ', e));

await browser.close();
console.log('\n=== RESULT ===');
console.log(JSON.stringify(results, null, 2));
