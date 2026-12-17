"""
手机端渲染验证服务（同源于 http://localhost:8137）
- 提供 mobile-apps/capacitor-app/www 静态资源（index.html / spark-viewer.html / viewer.html / vendor ...）
- 提供真实模型库 API（直接查 backend/web3d_test.db，与线上 /api/v1/models/public 同形）
- 复刻后端挂载点：/static-models -> 项目根 models/ ，/static/previews -> 项目根 previews/
- 拦截 /app-config.json，把 API 指回本服务（同源，免 CORS）
"""
import json, os, sqlite3, mimetypes
from urllib.parse import urlparse, unquote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))          # web3D/
WWW  = os.path.join(ROOT, 'mobile-apps/capacitor-app', 'www')
MODELS_DIR = os.path.join(ROOT, 'models')
PREVIEWS_DIR = os.path.join(ROOT, 'previews')
DB = os.path.join(ROOT, 'backend', 'web3d_test.db')
PORT = 8137

def db_models():
    con = sqlite3.connect(DB); con.row_factory = sqlite3.Row
    cur = con.cursor()
    cur.execute("SELECT * FROM models_3d WHERE status='approved' ORDER BY format, name")
    rows = [dict(r) for r in cur.fetchall()]
    con.close()
    return rows

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def _send(self, code, body, ctype='application/json; charset=utf-8'):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode('utf-8')
        elif isinstance(body, str):
            body = body.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(body)

    def _serve_file(self, fs_path, ctype=None):
        if not os.path.isfile(fs_path):
            self._send(404, {'error': 'not found', 'path': fs_path})
            return
        ctype = ctype or mimetypes.guess_type(fs_path)[0] or 'application/octet-stream'
        # 3D 格式 MIME 修正
        ext = os.path.splitext(fs_path)[1].lower()
        MIME = {'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm',
                '.ply':'application/octet-stream','.spz':'application/octet-stream',
                '.splat':'application/octet-stream','.glb':'model/gltf-binary',
                '.gltf':'model/gltf+json','.webp':'image/webp','.json':'application/json'}
        if ext in MIME: ctype = MIME[ext]
        with open(fs_path, 'rb') as f:
            data = f.read()
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urlparse(self.path)
        p = u.path

        # 1) 拦截 app-config，API 指回本服务（同源免 CORS）
        if p == '/app-config.json':
            self._send(200, {'apiBase': f'http://localhost:{PORT}', 'useBackend': True})
            return

        # 2) 模型库 API（与线上 /api/v1/models/public 同形）
        if p == '/api/v1/models/public':
            rows = db_models()
            self._send(200, {'data': rows, 'total': len(rows), 'page': 1, 'page_size': 100, 'pages': 1})
            return

        # 3) 复刻后端挂载点（URL 解码中文路径）
        if p.startswith('/static-models/'):
            rel = unquote(p[len('/static-models/'):])
            self._serve_file(os.path.join(MODELS_DIR, rel))
            return
        if p.startswith('/static/previews/'):
            rel = unquote(p[len('/static/previews/'):])
            fp = os.path.join(PREVIEWS_DIR, rel)
            if os.path.isfile(fp):
                self._serve_file(fp); return
            self._send(404, {'error': 'preview not found', 'rel': rel}); return

        # 4) www 静态资源
        if p == '/' or p == '':
            self._serve_file(os.path.join(WWW, 'index.html'))
            return
        fs = os.path.join(WWW, p.lstrip('/'))
        fs = os.path.normpath(fs)
        if fs.startswith(WWW) and os.path.isfile(fs):
            self._serve_file(fs)
            return
        self._send(404, {'error': 'not found', 'path': p})

if __name__ == '__main__':
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), H)
    print(f'verify server on http://localhost:{PORT}  (Ctrl+C to stop)')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.shutdown()
