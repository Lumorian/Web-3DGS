import pw from 'file:///C:/Users/boston/AppData/Local/Temp/pw/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = 'http://localhost:8137';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--enable-webgl','--window-size=440,880'],
});
const page = await browser.newPage({ viewport: { width: 440, height: 880 } });
const logs = [];
page.on('console', m => logs.push('[' + m.type() + '] ' + m.text()));
page.on('pageerror', e => logs.push('[PAGEERROR] ' + e.message));

async function diag(label, url) {
  console.log('\n===== ' + label + ' =====');
  console.log('URL:', url);
  logs.length = 0;
  await page.evaluate(() => { window.__msgs = []; });
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  } catch (e) { console.log('goto error:', e.message); }
  await new Promise(r => setTimeout(r, 18000));
  const m = await page.evaluate(() => window.__msgs);
  console.log('postMessages:', JSON.stringify(m.slice(0, 15)));
  console.log('--- console/page errors ---');
  logs.filter(l => l.toLowerCase().includes('error')).slice(0, 25).forEach(l => console.log('  ', l.slice(0, 300)));
  await page.screenshot({ path: '_diag_' + label + '.png' });
}

await diag('streaming', BASE + '/viewer.html?content=' + encodeURIComponent(BASE + '/static-models/converted/dfc40471-c716-43b2-a5a7-e0f65b2bc8b5/meta.json') + '&webgl=1&noui=1&noanim=1');
await diag('spz_penguin', BASE + '/viewer.html?content=' + encodeURIComponent(BASE + '/static-models/%E5%8F%AF%E7%88%B1%E7%8E%A9%E5%81%B6/penguin.spz') + '&webgl=1&noui=1&noanim=1');
await diag('spz_furry', BASE + '/viewer.html?content=' + encodeURIComponent(BASE + '/static-models/%E5%8F%AF%E7%88%B1%E7%8E%A9%E5%81%B6/furry-logo-pedestal.spz') + '&webgl=1&noui=1&noanim=1');

await browser.close();
console.log('\nDONE');
