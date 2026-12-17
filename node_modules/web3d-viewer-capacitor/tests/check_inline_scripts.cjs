/**
 * check_inline_scripts.cjs —— 手机端 HTML 内联脚本语法自检
 *
 * 规范依据：docs/04-开发文档/OK-资源路径规范-v1.0.md 坑5(9.5)：测试/校验脚本统一放 tests/。
 * 用途：HTML 里的内联 <script> 不会被任何构建工具检查，改动后极易出现"页面白屏但无报错提示"。
 *       本脚本把内联块抽出来交给 V8 解析，纯语法级校验，秒级完成。
 *
 * 运行：node tests/check_inline_scripts.cjs
 *      （必须是 .cjs 扩展名：mobile-apps/capacitor-app/package.json 声明了 "type": "module"）
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WWW = path.join(__dirname, '..', 'www');
const FILES = ['index.html', 'create.html', 'me.html', 'mesh-viewer.html', 'spark-viewer.html', 'viewer.html'];

let bad = 0;
let total = 0;

for (const f of FILES) {
  const full = path.join(WWW, f);
  if (!fs.existsSync(full)) { console.log(`SKIP  ${f} (不存在)`); continue; }
  const html = fs.readFileSync(full, 'utf8');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, i = 0;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    const code = m[2];
    if (/\bsrc\s*=/.test(attrs)) continue;                                   // 外链脚本单独检查
    if (/type\s*=\s*["'](importmap|application\/json)["']/i.test(attrs)) {   // importmap 是 JSON
      try { JSON.parse(code); } catch (e) { bad++; console.log(`FAIL  ${f} importmap: ${e.message}`); }
      continue;
    }
    i++; total++;
    const isModule = /type\s*=\s*["']module["']/i.test(attrs);
    try {
      if (isModule) new vm.SourceTextModule(code, { identifier: `${f}#m${i}` });
      else new vm.Script(code, { filename: `${f}#${i}` });
    } catch (e) {
      // 未开 --experimental-vm-modules 时 SourceTextModule 不可用，降级为"去掉 import/export 行"再校验
      if (isModule && /SourceTextModule is not a constructor|not available/i.test(String(e.message))) {
        const stripped = code
          .replace(/^\s*import[\s\S]*?;\s*$/gm, '')
          .replace(/^\s*export\s+/gm, '');
        try { new vm.Script(`(async()=>{${stripped}})`, { filename: `${f}#m${i}` }); }
        catch (e2) { bad++; console.log(`FAIL  ${f}#module${i}: ${String(e2.message).split('\n')[0]}`); }
        continue;
      }
      bad++;
      console.log(`FAIL  ${f}#${i}: ${String(e.message).split('\n')[0]}`);
    }
  }
  console.log(`OK    ${f}  (${i} 个内联块)`);
}

console.log(bad ? `\n❌ 共 ${bad} 处语法错误 / 检查 ${total} 块` : `\n✅ 内联脚本语法全部通过（共 ${total} 块）`);
process.exit(bad ? 1 : 0);
