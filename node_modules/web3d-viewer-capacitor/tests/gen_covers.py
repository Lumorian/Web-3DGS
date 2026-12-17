#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
批量补引擎封面图（手机端画廊）。

对每一个缺少 thumbnail_url 的模型，用其对应渲染引擎无头渲染一张图，
截图后调用后端 POST /api/v1/models/{id}/thumbnail 存为封面。

引擎路由（与前端 engine-core.js 完全一致）：
  - streaming                              -> viewer.html?content=<stream_url>
  - spz / splat / sog / ply>100MB          -> viewer26/index.html?content=<model_url>  (SuperSplat)
  - ply <=100MB                            -> spark-viewer.html?content=<model_url>      (Spark)
  - glb / gltf / obj / stl / fbx           -> mesh-viewer.html?content=<model_url>      (Three.js)

注意：SPZ/SPLAT 走 SuperSplat(viewer26)，需要真实 WebGL2/GPU。在纯软件渲染(swiftshader)
环境会卡在加载、点云为 0，此时脚本会跳过上传（保留占位），避免写入空白封面。
在带 GPU 的机器 / 真机 / CI 上运行本脚本即可补全所有封面。

用法：
  python gen_covers.py                 # 补所有缺图模型
  python gen_covers.py --only spz      # 只看 spz
  BASE=http://10.0.2.2:8000 VIEWER=http://10.0.2.2:8080 python gen_covers.py
"""
import os, sys, time, json, base64, argparse, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

BASE_API = os.environ.get("BASE_API", "http://localhost:8000").rstrip("/")
BASE_VIEWER = os.environ.get("BASE_VIEWER", "http://localhost:8080").rstrip("/")
BUILD_V = os.environ.get("BUILD_V", "20260812e")


def http_json(url, method="GET", data=None, headers=None, timeout=30):
    req = urllib.request.Request(url, data=data, method=method)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")


def abs_url(path):
    if not path:
        return ""
    if path.startswith("http://") or path.startswith("https://"):
        return path
    return BASE_API + path


def list_models():
    out = []
    page = 1
    while True:
        st, body = http_json(BASE_API + "/api/v1/models/public?data_source=all&page_size=100&page=%d" % page)
        if st != 200:
            print("list err", st, body[:200])
            break
        j = json.loads(body)
        items = j.get("data", [])
        if isinstance(items, dict):
            items = items.get("items", [])
        out.extend(items)
        total = j.get("total", len(out))
        if len(out) >= total or not items:
            break
        page += 1
    return out


def build_viewer_url(m):
    fmt = (m.get("format") or "").lower()
    streaming = m.get("is_streaming") or fmt == "streaming"
    model_url = abs_url(m.get("model_url"))
    stream_url = abs_url(m.get("stream_url"))
    if streaming and stream_url:
        return "viewer.html?content=" + urllib.parse.quote(stream_url, safe="")
    if fmt in ("spz", "splat", "sog") or (fmt == "ply" and (m.get("file_size") or 0) > 100 * 1024 * 1024):
        return "viewer26/index.html?content=" + urllib.parse.quote(model_url, safe="")
    if fmt == "ply":
        return "spark-viewer.html?content=" + urllib.parse.quote(model_url, safe="")
    if fmt in ("glb", "gltf", "obj", "stl", "fbx"):
        return "mesh-viewer.html?content=" + urllib.parse.quote(model_url, safe="")
    return "viewer.html?content=" + urllib.parse.quote(model_url or stream_url, safe="")


def upload_cover(model_id, png_bytes):
    data_url = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")
    body = json.dumps({"data_url": data_url}).encode("utf-8")
    st, resp = http_json(BASE_API + "/api/v1/models/%s/thumbnail" % model_id,
                         method="POST", data=body, headers={"Content-Type": "application/json"})
    return st, resp


def main():
    import urllib.parse
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="只处理某格式，如 spz")
    args = ap.parse_args()

    models = list_models()
    print("模型总数=%d" % len(models))
    missing = [m for m in models if not m.get("thumbnail_url")]
    if args.only:
        missing = [m for m in missing if (m.get("format") or "").lower() == args.only.lower()]
    print("缺封面图=%d" % len(missing))

    ok = skip = fail = 0
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader", "--no-sandbox",
                                    "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        for m in missing:
            mid = m.get("id")
            name = m.get("display_name") or m.get("name") or mid
            fmt = (m.get("format") or "").lower()
            rel = build_viewer_url(m)
            url = BASE_VIEWER + "/" + rel + ("&" if "?" in rel else "?") + "v=" + BUILD_V + "&webgl=1&noanim=1&modelId=" + urllib.parse.quote(str(mid), safe="")
            print("\n[%s] %s (%s)" % (mid, name, fmt))
            pg = b.new_page(viewport={"width": 480, "height": 480})
            try:
                pg.goto(url, wait_until="domcontentloaded", timeout=30000)
                pts = 0
                loaded = False
                for _ in range(20):
                    pg.wait_for_timeout(1000)
                    txt = pg.inner_text("body") or ""
                    import re
                    mm = re.search(r"高斯点\s*(\d+)", txt)
                    if mm:
                        pts = max(pts, int(mm.group(1)))
                    if "加载模型中" not in txt:
                        loaded = True
                    if pts > 0 and loaded:
                        break
                cv = pg.query_selector("canvas")
                if not cv or pts == 0:
                    print("  SKIP (引擎未渲染: points=%d loaded=%s) — 保留占位" % (pts, loaded))
                    skip += 1
                else:
                    png = cv.screenshot()
                    st, resp = upload_cover(mid, png)
                    if st == 200:
                        print("  OK 封面已存 (%d bytes)" % len(png))
                        ok += 1
                    else:
                        print("  上传失败 %s %s" % (st, resp[:150]))
                        fail += 1
            except Exception as e:
                print("  ERR", repr(e)[:200])
                fail += 1
            finally:
                pg.close()
        b.close()

    print("\n=== 结果: ok=%d skip=%d fail=%d ===" % (ok, skip, fail))


if __name__ == "__main__":
    main()
