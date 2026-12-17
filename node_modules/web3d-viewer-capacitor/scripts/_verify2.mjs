const pw = await import('file:///C:/Users/boston/AppData/Local/Temp/pw/node_modules/playwright/index.js');
const chromium = pw.chromium || (pw.default && pw.default.chromium);

const PORT = 5077;
const URL = `http://127.0.0.1:${PORT}/`;
const consoleErrors = [];

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--no-sandbox','--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERR ' + e.message));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('.grid .card', { timeout: 15000 });
await page.waitForTimeout(2500); // 等海报图加载

const info = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.grid .card')];
  const rows = cards.map((c) => {
    const name = c.querySelector('.card-name')?.textContent || '';
    const img = c.querySelector('.poster-img');
    const cap = c.querySelector('.poster-caption');
    const poster = c.querySelector('.poster');
    return {
      name,
      hasPosterImg: !!img,
      imgSrc: img ? img.getAttribute('src') : null,
      imgLoaded: img ? img.classList.contains('show') : false,
      // 标题是否在海报内部（poster-caption 是 poster 的后代）
      titleInsidePoster: !!(cap && poster && poster.contains(cap)),
      cat: c.querySelector('.cat')?.textContent || '',
      fmt: c.querySelector('.fmt')?.textContent || '',
      uns: !!c.querySelector('.uns'),
    };
  });
  // 一致性：不同模型的预览 URL 应不同（不是统一 generic cover）
  const srcs = rows.map(r => r.imgSrc).filter(Boolean);
  const distinct = new Set(srcs).size;
  return { count: rows.length, rows, distinctPreviewUrls: distinct, totalPreviewUrls: srcs.length };
});

console.log('=== 网格/海报一致性 ===');
console.log('卡片数:', info.count, '| 有预览图的卡片:', info.totalPreviewUrls, '| 不同预览 URL 数:', info.distinctPreviewUrls);
console.log('标题内置海报:', info.rows.every(r => r.titleInsidePoster));
console.log('--- 前 12 张卡片 ---');
for (const r of info.rows.slice(0, 12)) {
  console.log(`  ${r.name} [${r.fmt}] cat=${r.cat} | imgLoaded=${r.imgLoaded} uns=${r.uns} | ${r.imgSrc || '(生成式海报)'}`);
}
const plyRows = info.rows.filter(r => r.fmt === 'PLY' && !r.uns);
const plyLoaded = plyRows.filter(r => r.imgLoaded).length;
console.log(`\n--- PLY 卡片: ${plyRows.length} 个，真实预览加载成功: ${plyLoaded} 个 ---`);
for (const r of plyRows.slice(0, 6)) {
  console.log(`  ${r.name} | imgLoaded=${r.imgLoaded} | ${r.imgSrc || '(生成式海报)'}`);
}

await page.screenshot({ path: 'shot-grid2.png', fullPage: false });
console.log('\n[截图] shot-grid2.png (画廊)');

// 滚动到 PLY 区域，触发 lazy 预览加载，再截图
await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.grid .card')];
  const firstPly = cards.find(c => c.querySelector('.fmt')?.textContent === 'PLY');
  firstPly?.scrollIntoView({ block: 'center' });
});
await page.waitForTimeout(2500);
const info2 = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.grid .card')];
  return cards.map((c) => ({
    name: c.querySelector('.card-name')?.textContent || '',
    fmt: c.querySelector('.fmt')?.textContent || '',
    imgLoaded: c.querySelector('.poster-img')?.classList.contains('show') || false,
    imgSrc: c.querySelector('.poster-img')?.getAttribute('src') || null,
    uns: !!c.querySelector('.uns'),
  })).filter(r => r.fmt === 'PLY');
});
console.log(`\n--- 滚动后 PLY 预览加载: ${info2.filter(r => r.imgLoaded).length}/${info2.length} ---`);
for (const r of info2.slice(0, 8)) console.log(`  ${r.name} | loaded=${r.imgLoaded} | ${r.imgSrc || '生成式'}`);
await page.screenshot({ path: 'shot-grid2-scrolled.png', fullPage: false });
console.log('[截图] shot-grid2-scrolled.png');

// 找第一个“预览已加载”的 PLY 卡片点击 -> 验证舞台海报也使用同一真实预览
const infoAll = await page.evaluate(() => {
  return [...document.querySelectorAll('.grid .card')].map((c, i) => ({
    i, fmt: c.querySelector('.fmt')?.textContent || '',
    imgLoaded: c.querySelector('.poster-img')?.classList.contains('show') || false,
    uns: !!c.querySelector('.uns'),
  }));
});
const plyIdx = infoAll.findIndex(r => r.fmt === 'PLY' && !r.uns && r.imgLoaded);
if (plyIdx >= 0) {
  await page.evaluate((i) => document.querySelectorAll('.grid .card')[i].click(), plyIdx);
  await page.waitForSelector('.stage.show', { timeout: 5000 });
  await page.waitForTimeout(2500);
  const stage = await page.evaluate(() => {
    const p = document.querySelector('#stagePosterImg');
    return { src: p?.getAttribute('src'), shown: p && p.style.display !== 'none',
             hasLoader: !!document.querySelector('.stage-poster-loading') };
  });
  console.log('\n=== 打开 PLY 舞台 ===');
  console.log('舞台海报 src:', stage.src, '| 显示:', stage.shown);
      await page.screenshot({ path: 'shot-stage-ply2.png' });
      console.log('[截图] shot-stage-ply2.png');
      // 大模型可能让 stage iframe 占用主线程，点击返回可能超时；直接用 navigate 回列表
      await page.goto(URL, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
    }

    // 找第一个 SPZ 卡片 -> 验证“手机端暂不支持”占位
    const spzIdx = info.rows.findIndex(r => r.uns);
if (spzIdx >= 0) {
  await page.evaluate((i) => document.querySelectorAll('.grid .card')[i].click(), spzIdx);
  await page.waitForSelector('.stage.show', { timeout: 5000 });
  await page.waitForTimeout(800);
  const errShown = await page.evaluate(() => document.querySelector('#stageError')?.classList.contains('show'));
  console.log('\n=== 打开 SPZ 舞台（应显示暂不支持）===');
  console.log('错误占位显示:', errShown);
  await page.screenshot({ path: 'shot-stage-spz2.png' });
  console.log('[截图] shot-stage-spz2.png');
}

console.log('\n=== console errors ===');
console.log(consoleErrors.slice(0, 10).join('\n') || '(none)');
await browser.close();
