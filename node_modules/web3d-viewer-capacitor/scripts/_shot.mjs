const pw = await import('file:///C:/Users/boston/AppData/Local/Temp/pw/node_modules/playwright/index.js');
const chromium = pw.chromium || (pw.default && pw.default.chromium);

const URL = 'http://127.0.0.1:5055/';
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
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERR: ' + e.message));

await page.goto(URL, { waitUntil: 'load', timeout: 30000 }).catch(() => {});
await page.waitForSelector('.card', { timeout: 15000 });
await page.waitForTimeout(800);
await page.screenshot({ path: 'shot-gallery.png' });
console.log('[shot] gallery captured');

async function shootModel(nameIncludes, file) {
  const names = await page.$$eval('.card .card-name', (els) => els.map((e) => e.textContent));
  const idx = names.findIndex((n) => n.includes(nameIncludes));
  if (idx < 0) { console.log('[shot] NOT FOUND', nameIncludes); return; }
  const cards = await page.$$('.card');
  await cards[idx].click();
  await page.waitForSelector('.stage.show', { timeout: 5000 });
  // wait for reveal (3s after first-frame) + a bit more for 3D to paint
  await page.waitForTimeout(9000);
  await page.screenshot({ path: file });
  console.log('[shot]', nameIncludes, '->', file);
  await page.click('#stageBack').catch(() => {});
  await page.waitForSelector('.stage:not(.show)', { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(600);
}

await shootModel('汉堡', 'shot-burger.png');
await shootModel('企鹅', 'shot-penguin.png');
await shootModel('彩色立方体', 'shot-glb.png');

console.log('[shot] console errors:', errors.length ? errors.slice(0, 10) : 'NONE');
await browser.close();
