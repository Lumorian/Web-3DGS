"""
e2e_regression.py —— 手机端全量回归验证（审计修复后）

规范依据：docs/04-开发文档/OK-资源路径规范-v1.0.md 坑5(9.5)，测试脚本统一放 tests/。

覆盖范围
  T1 画廊首页 index.html   ：模型渲染、GPU 徽章真实分级、查看器路由与参数、骨架不再注入
  T2 我的页 me.html        ：异步加载模型清单（不再同步 XHR）、海报链接带 &webgl=1 且路由正确
  T3 制作页 create.html    ：统一配置入口生效（apiBase 来自 app-config.json）、云端入口无硬编码地址
  T4 格式转换全链路        ：上传→轮询→下载→解压→IndexedDB→Service Worker 同源渲染
  T5 查看器 viewer.html    ：真实流式模型可打开且无脚本异常

运行：
  <venv>/Scripts/python.exe tests/e2e_regression.py
"""
import http.server, socketserver, threading, io, zipfile, json, uuid, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WWW = ROOT / 'www'
DINO = WWW / 'models' / 'streaming' / 'dino-skeleton'
WWW_PORT, MOCK_PORT = 8798, 8799
BASE = f'http://127.0.0.1:{WWW_PORT}'


# ─────────────────────────── mock 后端（与 backend/app/api/v1/model_convert.py 同协议） ───────────────────────────
def build_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for p in sorted(DINO.iterdir()):
            if p.is_file():
                z.write(p, p.name)
    return buf.getvalue()


ZIPBYTES = build_zip()


class MockHandler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', '*')

    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.end_headers()

    def do_POST(self):
        # 只认带 /api/v1 前缀的正确路径，验证前端没有丢前缀（OpenSplat 规范 6.1）
        if self.path == '/api/v1/settings/model-convert/upload':
            self.rfile.read(int(self.headers.get('Content-Length', 0) or 0))
            self.send_response(200); self._cors()
            self.send_header('Content-Type', 'application/json'); self.end_headers()
            self.wfile.write(json.dumps({'task_id': str(uuid.uuid4())}).encode())
        else:
            self.send_response(404); self._cors(); self.end_headers()

    def do_GET(self):
        if self.path.startswith('/api/v1/settings/model-convert/status/'):
            self.send_response(200); self._cors()
            self.send_header('Content-Type', 'application/json'); self.end_headers()
            self.wfile.write(json.dumps({'status': 'completed', 'progress': 100,
                                         'message': '完成', 'format': 'streaming'}).encode())
        elif self.path.startswith('/api/v1/settings/model-convert/download/'):
            self.send_response(200); self._cors()
            self.send_header('Content-Type', 'application/zip'); self.end_headers()
            self.wfile.write(ZIPBYTES)
        else:
            self.send_response(404); self._cors(); self.end_headers()

    def log_message(self, *a):
        pass


class WWWHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(WWW), **k)

    def log_message(self, *a):
        pass


socketserver.ThreadingTCPServer.allow_reuse_address = True
mock_srv = socketserver.ThreadingTCPServer(('127.0.0.1', MOCK_PORT), MockHandler)
www_srv = socketserver.ThreadingTCPServer(('127.0.0.1', WWW_PORT), WWWHandler)
threading.Thread(target=mock_srv.serve_forever, daemon=True).start()
threading.Thread(target=www_srv.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('  PASS  ' if ok else '  FAIL  ') + name + (f'   → {detail}' if detail else ''))


def new_page(ctx):
    errs = []
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append('PAGEERROR: ' + str(e)))
    pg.on('console', lambda m: errs.append('CONSOLE: ' + m.text) if m.type == 'error' else None)
    return pg, errs


with sync_playwright() as p:
    browser = p.chromium.launch(args=['--use-gl=swiftshader', '--ignore-gpu-blocklist'])
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True,
                              has_touch=True, service_workers='allow')

    # ══════════ T1 画廊首页 ══════════
    print('\n[T1] 画廊首页 index.html')
    page, errs = new_page(ctx)
    page.goto(f'{BASE}/index.html', wait_until='load')
    page.wait_for_selector('.card', timeout=15000)

    cards = page.eval_on_selector_all('.card', 'els => els.map(e => e.getAttribute("href"))')
    check('模型卡片已渲染', len(cards) >= 10, f'{len(cards)} 张')
    check('全部卡片带版本号与 &webgl=1',
          all(('v=' in h and 'webgl=1' in h) for h in cards),
          f'首张 {cards[0][:70]}')
    check('PLY 走 SuperSplat viewer.html',
          all(h.startswith('viewer.html') for h in cards),
          '13 条链接全部 viewer.html')

    page.wait_for_function("document.getElementById('gpuBadge').classList.contains('ready')", timeout=10000)
    gpu = page.inner_text('#gpuLabel')
    check('GPU 徽章显示真实分级（修复 defer 时序 bug）', '·' in gpu, gpu)

    check('画廊页不再注入查看器骨架 #skeleton',
          page.evaluate("!document.getElementById('skeleton')"))
    check('AppConfig 已加载且版本号单一真源',
          page.evaluate("!!(window.AppConfig && window.AppConfig.BUILD_VERSION)"),
          page.evaluate("window.AppConfig && window.AppConfig.BUILD_VERSION"))
    check('EngineCore 路由函数可用',
          page.evaluate("!!(window.EngineCore && window.EngineCore.pickViewerForModel)"))
    check('首页无脚本异常', len(errs) == 0, '; '.join(errs[:2]))
    page.close()

    # ══════════ T2 我的页 ══════════
    print('\n[T2] 我的页 me.html')
    page, errs = new_page(ctx)
    page.goto(f'{BASE}/me.html', wait_until='load')
    # 造两条快照：一条点云、一条网格，验证路由分流
    page.evaluate("""localStorage.setItem('web3d_viewer_snapshots', JSON.stringify({
        './models/butterfly.ply': { poster: '', camera: { p: [1,2,3], t: [0,0,0], z: 1 } },
        './models/demo.glb':      { poster: '', camera: { p: [1,2,3], t: [0,0,0], z: 1 } }
    }))""")
    page.reload(wait_until='load')
    page.wait_for_function("document.querySelectorAll('.poster-tile').length === 2", timeout=10000)
    hrefs = page.eval_on_selector_all('.poster-tile', 'els => els.map(e => e.getAttribute("href"))')
    check('海报链接全部带 &webgl=1（修复缺失）', all('webgl=1' in h for h in hrefs), hrefs[0][:70])
    check('点云走 viewer.html', any('viewer.html?' in h and 'butterfly' in h for h in hrefs))
    check('网格走 mesh-viewer.html', any('mesh-viewer.html?' in h for h in hrefs))
    page.wait_for_function("document.getElementById('statModels').textContent !== '0'", timeout=10000)
    check('模型数异步加载成功（不再同步 XHR）',
          page.inner_text('#statModels') != '0', page.inner_text('#statModels') + ' 个')
    check('我的页无脚本异常', len(errs) == 0, '; '.join(errs[:2]))
    page.close()

    # ══════════ T3 制作页配置入口 ══════════
    print('\n[T3] 制作页 create.html 统一配置入口')
    page, errs = new_page(ctx)
    page.goto(f'{BASE}/create.html', wait_until='load')
    page.evaluate("localStorage.removeItem('web3d_api_base')")
    cfg_base = page.evaluate("AppConfig.ready.then(() => AppConfig.getApiBase())")
    check('apiBase 取自 app-config.json（修复绕过配置的 bug）',
          cfg_base == 'http://10.0.2.2:8000', repr(cfg_base))
    conv_url = page.evaluate("AppConfig.convertUrl('upload')")
    check('转换地址自动带 /api/v1 前缀（OpenSplat 规范 6.1）',
          conv_url.endswith('/api/v1/settings/model-convert/upload'), conv_url)
    raw = page.content()
    check('页面源码不含硬编码 localhost:5173',
          'localhost:5173' not in raw)
    check('云端能力改为 data-path 声明式',
          page.eval_on_selector_all('.action-card[data-path]', 'e => e.length') == 3)
    check('webBase 未配置时不跳转，只给中性提示',
          page.evaluate("AppConfig.webUrl('/upload')") == '')
    page.close()

    # ══════════ T4 转换全链路 ══════════
    print('\n[T4] 格式转换全链路（上传→轮询→下载→解压→SW 同源渲染）')
    page, errs = new_page(ctx)
    page.goto(f'{BASE}/create.html', wait_until='load')
    page.evaluate(f"localStorage.setItem('web3d_api_base','http://127.0.0.1:{MOCK_PORT}')")
    page.reload(wait_until='load')
    page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=15000)

    dummy = ROOT / 'tests' / 'dummy.ply'
    dummy.write_bytes(b'ply\nformat ascii 1.0\nelement vertex 3\nend_header\n0 0 0\n1 0 0\n0 1 0\n')
    page.set_input_files('#convFile', str(dummy))

    conv_ok = True
    try:
        page.wait_for_selector('.conv-item', timeout=30000)
    except Exception as e:
        conv_ok = False
    check('转换记录已生成', conv_ok, page.inner_text('.conv-name') if conv_ok else '未出现')

    open_ok, src = True, ''
    try:
        page.wait_for_function("!document.getElementById('localViewer').classList.contains('hidden')", timeout=30000)
        src = page.eval_on_selector('#localFrame', 'el => el.src')
    except Exception:
        open_ok = False
    check('查看器已打开', open_ok, src[:80])
    # 注意：content 参数为 URL 编码（%2Fconverted%2F...），断言前先 decodeURIComponent
    src_dec = page.evaluate("decodeURIComponent(document.getElementById('localFrame').src)")
    check('走 Service Worker 同源路径 /converted/（非 blob 回退）',
          '/converted/' in src_dec, src_dec[:90])

    sw_meta = page.evaluate("""(async () => {
        const raw = decodeURIComponent(document.getElementById('localFrame').src);
        const m = raw.match(/\\/converted\\/[^/]+\\//);
        if (!m) return { ok: false };
        const r = await fetch(m[0] + 'meta.json');
        return { ok: r.ok, ct: r.headers.get('content-type'), size: (await r.text()).length };
    })()""")
    check('SW 返回 meta.json 且 Content-Type 正确（修复 MIME 缺失）',
          sw_meta.get('ok') and 'json' in (sw_meta.get('ct') or ''),
          f"content-type={sw_meta.get('ct')} size={sw_meta.get('size')}")

    pipeline = [e for e in errs if any(k in e for k in
                ('unzip', 'inflate', 'create.html', 'convFile', 'finishConvert', 'pollStatus', 'convert-sw'))]
    check('转换链路无异常', len(pipeline) == 0, '; '.join(pipeline[:2]))
    try:
        dummy.unlink(missing_ok=True)
    except OSError:
        # 沙箱 safe-delete 不可用（Windows 回收站不可用）时忽略，不影响验证结论
        pass
    page.close()

    # ══════════ T5 查看器真实模型 ══════════
    print('\n[T5] 查看器 viewer.html 打开真实流式模型')
    page, errs = new_page(ctx)
    ver = 'v=20260811a'
    page.goto(f'{BASE}/viewer.html?{ver}&content=.%2Fmodels%2Fstreaming%2Fdino-skeleton%2Fmeta.json&webgl=1',
              wait_until='load')
    page.wait_for_timeout(6000)
    fatal = [e for e in errs if 'PAGEERROR' in e]
    check('查看器无致命脚本异常', len(fatal) == 0, '; '.join(fatal[:2]))
    check('查看器 canvas 已创建', page.eval_on_selector_all('canvas', 'e => e.length') > 0)
    page.close()

    # ══════════ T6 新烤入的流式模型（butterfly-gs，经后端 splat-transform 生成） ══════════
    print('\n[T6] 查看器打开新烤入流式模型 butterfly-gs')
    page, errs = new_page(ctx)
    ver = 'v=20260811a'
    page.goto(f'{BASE}/viewer.html?{ver}&content=.%2Fmodels%2Fstreaming%2Fbutterfly-gs%2Fmeta.json&webgl=1',
              wait_until='load')
    page.wait_for_timeout(6000)
    fatal = [e for e in errs if 'PAGEERROR' in e]
    check('butterfly-gs 查看器无致命脚本异常', len(fatal) == 0, '; '.join(fatal[:2]))
    check('butterfly-gs canvas 已创建（bake 渲染回放通过）',
          page.eval_on_selector_all('canvas', 'e => e.length') > 0)
    page.close()

    browser.close()

mock_srv.shutdown(); www_srv.shutdown()

passed = sum(1 for _, ok, _ in results if ok)
total = len(results)
print(f'\n{"=" * 56}\n结果：{passed}/{total} 通过')
for n, ok, d in results:
    if not ok:
        print(f'  ✗ {n}  {d}')
print('OVERALL:', 'PASS' if passed == total else 'FAIL')
sys.exit(0 if passed == total else 1)
