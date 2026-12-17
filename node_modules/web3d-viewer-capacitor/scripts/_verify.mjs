const pw = await import('file:///C:/Users/boston/AppData/Local/Temp/pw/node_modules/playwright/index.js');
const chromium = pw.chromium || (pw.default && pw.default.chromium);

const URL = 'http://127.0.0.1:5055/';
const consoleErrors = [];
const pageErrors = [];

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: [
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-sandbox',
    '--disable-dev-shm-usage',
  ],
});
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

await page.addInitScript(() => {
  window.__msgs = [];
  window.addEventListener('message', (e) => {
    try {
      const d = e.data;
      window.__msgs.push(typeof d === 'string' ? d : JSON.stringify(d));
    } catch (_) {}
  });
});

page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(e.message));

await page.goto(URL, { waitUntil: 'load', timeout: 30000 }).catch(() => {});
await page.waitForSelector('.card', { timeout: 15000 });
const names = await page.$$eval('.card .card-name', (els) => els.map((e) => e.textContent));
const cardCount = names.length;

async function testModel(nameIncludes) {
  const curNames = await page.$$eval('.card .card-name', (els) => els.map((e) => e.textContent));
  const idx = curNames.findIndex((n) => n.includes(nameIncludes));
  if (idx < 0) return { name: nameIncludes, found: false };
  const cards = await page.$$('.card');
  await page.evaluate(() => { window.__msgs = []; });
  await cards[idx].click();
  await page.waitForSelector('.stage.show', { timeout: 5000 });
  const deadline = Date.now() + 25000;
  let firstFrame = false, errMsg = null, errShown = false, posterHidden = false, readyTick = false, lastProgress = 0;
  while (Date.now() < deadline) {
    const st = await page.evaluate(() => {
      const m = window.__msgs || [];
      const errEl = document.getElementById('stageError');
      const poster = document.getElementById('stagePoster');
      const tick = document.getElementById('stageReadyTick');
      let prog = 0;
      m.forEach((x) => { try { const o = JSON.parse(x); if (o && o.type === 'viewer:progress' && typeof o.progress === 'number') prog = Math.max(prog, o.progress); } catch (_) {} });
      return {
        msgs: m.slice(),
        errorShown: errEl ? errEl.classList.contains('show') : false,
        posterHidden: poster ? poster.classList.contains('hidden') : false,
        readyTick: tick ? tick.classList.contains('show') : false,
        progress: prog,
      };
    });
    if (st.msgs.includes('viewer:first-frame')) firstFrame = true;
    const em = st.msgs.find((x) => x.includes('viewer:error'));
    if (em) errMsg = em;
    if (st.errorShown) errShown = true;
    posterHidden = st.posterHidden;
    readyTick = st.readyTick;
    lastProgress = st.progress;
    if (firstFrame || errMsg || errShown) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await page.click('#stageBack').catch(() => {});
  await page.waitForSelector('.stage:not(.show)', { timeout: 4000 }).catch(() => {});
  return { name: nameIncludes, found: true, firstFrame, errMsg, errShown, posterHidden, readyTick, lastProgress };
}

const results = [];
for (const n of ['汉堡', 'AI 蝴蝶', '机器人头', '甜点', '企鹅', '彩色立方体']) {
  results.push(await testModel(n));
}

console.log(JSON.stringify({
  cardCount,
  names,
  consoleErrors: consoleErrors.slice(0, 15),
  pageErrors: pageErrors.slice(0, 15),
  results,
}, null, 2));

await browser.close();
