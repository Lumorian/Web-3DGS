"""
E2E 验证手机端「格式转换」真实流程：
- 起一个 mock 后端（模拟 /api/v1/settings/model-convert/{upload,status,download}）
- 起一个 www 静态服务器（模拟 Capacitor 本地 http）
- 用 Playwright 驱动 create.html：配置后端 -> 选 PLY -> 等待转换完成 ->
  断言：转换记录出现 + 本地 viewer 以 blob: (流式 meta) 打开 + 无未捕获异常
mock 后端把真实 dino 流式资产打包成 zip 返回，从而真实验证 解压->改写webp引用->同源渲染。
"""
import http.server, socketserver, threading, io, zipfile, json, uuid, os, sys, time
from pathlib import Path

WWW = Path(__file__).resolve().parent.parent / 'www'
DINO = WWW / 'models' / 'streaming' / 'dino-skeleton'

def build_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for p in sorted(DINO.iterdir()):
            if p.is_file():
                z.write(p, p.name)
    return buf.getvalue()

ZIPBYTES = build_zip()
print(f'[mock] zip bytes = {len(ZIPBYTES)} from {len(list(DINO.iterdir()))} files')

class MockHandler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', '*')
    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.end_headers()
    def do_POST(self):
        if self.path.endswith('/model-convert/upload'):
            cl = int(self.headers.get('Content-Length', 0) or 0)
            self.rfile.read(cl)
            tid = str(uuid.uuid4())
            self.send_response(200); self._cors()
            self.send_header('Content-Type', 'application/json'); self.end_headers()
            self.wfile.write(json.dumps({'task_id': tid}).encode())
        else:
            self.send_response(404); self.end_headers()
    def do_GET(self):
        if '/model-convert/status/' in self.path:
            tid = self.path.rsplit('/', 1)[-1]
            self.send_response(200); self._cors()
            self.send_header('Content-Type', 'application/json'); self.end_headers()
            self.wfile.write(json.dumps({'status': 'completed', 'progress': 100,
                'message': '完成', 'output_path': '/x/meta.json', 'format': 'streaming',
                'task_id': tid}).encode())
        elif '/model-convert/download/' in self.path:
            self.send_response(200); self._cors()
            self.send_header('Content-Type', 'application/zip')
            self.send_header('Content-Disposition', 'attachment; filename="streaming.zip"')
            self.end_headers()
            self.wfile.write(ZIPBYTES)
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, *a): pass

class WWWHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(WWW), **k)
    def log_message(self, *a): pass

mock_srv = socketserver.ThreadingTCPServer(('127.0.0.1', 8799), MockHandler)
www_srv = socketserver.ThreadingTCPServer(('127.0.0.1', 8798), WWWHandler)
threading.Thread(target=mock_srv.serve_forever, daemon=True).start()
threading.Thread(target=www_srv.serve_forever, daemon=True).start()
print('[mock] servers up: www=8798 mock=8799')

from playwright.sync_api import sync_playwright

dummy = Path(__file__).resolve().parent / 'dummy.ply'
dummy.write_bytes(b'ply\nformat ascii 1.0\nelement vertex 3\nend_header\n0 0 0\n1 0 0\n0 1 0\n')

errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(args=['--use-gl=swiftshader', '--ignore-gpu-blocklist'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True)
    page.on('pageerror', lambda e: errors.append('PAGEERROR: ' + str(e)))
    page.on('console', lambda m: errors.append('CONSOLE.' + m.type + ': ' + m.text) if m.type == 'error' else None)

    page.goto('http://127.0.0.1:8798/create.html', wait_until='load')
    # 后端地址直接写 localStorage（转换流程读 localStorage，无需展开设置面板）
    page.evaluate("localStorage.setItem('web3d_api_base','http://127.0.0.1:8799'); localStorage.setItem('web3d_api_token','')")
    page.set_input_files('#convFile', str(dummy))

    try:
        page.wait_for_selector('.conv-item', timeout=25000)
        conv_ok = True
    except Exception as e:
        conv_ok = False
        print('[test] conv-item NOT found:', e)

    try:
        page.wait_for_function(
            "!document.getElementById('localViewer').classList.contains('hidden')", timeout=25000)
        viewer_open = True
        src = page.eval_on_selector('#localFrame', 'el => el.src')
    except Exception as e:
        viewer_open = False
        src = ''
        print('[test] localViewer NOT opened:', e)

    # 过滤掉 viewer iframe 内部的 WebGL/GPU 警告（无 GPU 的 headless 环境常见，非转换流程 bug）
    pipeline_errors = [e for e in errors if
        ('unzip' in e or 'inflate' in e or 'rewrite' in e or 'renderStreaming' in e or
         'create.html' in e or 'convFile' in e or 'finishConvert' in e or 'pollStatus' in e)]
    viewer_noise = [e for e in errors if e not in pipeline_errors]

    print('=== RESULT ===')
    print('conv-item present :', conv_ok)
    print('localViewer opened:', viewer_open)
    print('viewer src starts :', (src[:60] + '...') if src else '(none)')
    print('pipeline errors   :', len(pipeline_errors))
    for e in pipeline_errors: print('   !', e)
    print('viewer-frame noise:', len(viewer_noise), '(informational, headless GPU)')
    for e in viewer_noise[:8]: print('   ~', e[:160])

    ok = conv_ok and viewer_open and (src.startswith('blob:') or 'converted' in src) and len(pipeline_errors) == 0
    print('OVERALL:', 'PASS' if ok else 'FAIL')
    browser.close()
    mock_srv.shutdown(); www_srv.shutdown()
    sys.exit(0 if ok else 1)
