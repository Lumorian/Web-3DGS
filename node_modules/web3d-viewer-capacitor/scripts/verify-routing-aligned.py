import asyncio, json
from playwright.async_api import async_playwright

BASE = "http://localhost:8080"

# (name, model_path, format, expected_viewer)
# ★ 2026-08-12 全新路由（对齐官网 selectBestEngine + 手机端实际部署）：
#   spz/splat → playcanvas(viewer26)
#   ply        → spark-viewer（≤100MB）/ viewer26（>100MB）/ viewer.html（>500MB）
#   ksplat/rad → spark-viewer（mkkellogg 等价）
#   glb/gltf/obj/stl → mesh-viewer（threepipe 等价）
#   streaming  → viewer.html
# 验证时不传 fileSize / deviceTier，selectBestEngine 用 medium 默认 → SPZ/PLY 默认走 spark/playcanvas
CASES = [
    ("PLY(点云)",   "models/butterfly.ply",                "ply",    "spark-viewer.html"),
    ("SPZ(点云)",  "models/furry-logo-pedestal.spz",      "spz",    "viewer26/index.html"),
    ("GLB(网格)",  "models/demo.glb",                     "glb",    "mesh-viewer.html"),
    ("OBJ(网格)",  "models/cube.obj",                     "obj",    "mesh-viewer.html"),
    ("STL(网格)",  "models/cube.stl",                     "stl",    "mesh-viewer.html"),
    ("流式(点云)", "models/streaming/butterfly-gs/meta.json", "streaming", "viewer.html"),
]

async def wait_render(page, viewer, timeout=60000):
    """等待渲染完成信号，返回 (ok, detail)"""
    if viewer == "spark-viewer.html" or viewer == "mesh-viewer.html":
        try:
            await page.wait_for_selector("#loader.hidden", timeout=timeout)
            return True, "loader hidden"
        except Exception as e:
            # 兜底：检查 canvas + 无错误
            info = await page.evaluate("""() => {
                const l = document.getElementById('loader');
                const c = document.querySelector('canvas');
                const ov = document.querySelector('.format-overlay,.error-overlay');
                return {loaderHidden: !!(l&&l.classList.contains('hidden')), canvas: c?c.width+'x'+c.height:'none', err: !!(ov&&!ov.classList.contains('hidden'))};
            }""")
            return (info.get('canvas')!='none' and not info.get('err')), json.dumps(info)
    elif viewer == "viewer26/index.html":
        # ★ 新版 viewer26 手机端外壳：监听 .m-progress.hide 或 #mError.show
        try:
            await page.wait_for_selector(".m-progress.hide, #mError.show", timeout=timeout)
            ok = await page.evaluate("!!document.querySelector('.m-progress.hide') && !document.querySelector('#mError.show')")
            return ok, "viewer26 progress hidden & no error" if ok else "viewer26 error overlay shown"
        except Exception:
            info = await page.evaluate("""() => {
                const c = document.querySelector('canvas');
                const errShown = !!document.querySelector('#mError.show');
                return { canvas: c ? c.width+'x'+c.height : 'none', errShown };
            }""")
            return (info.get('canvas')!='none' and not info.get('errShown')), json.dumps(info)
    else:  # viewer.html (SuperSplat v2.20.6 自研外壳)
        first = {"ok": False}
        async def on_msg(msg):
            d = msg
            if isinstance(d, str) and 'first-frame' in d: first["ok"] = True
            elif isinstance(d, dict) and d.get('type')=='viewer:first-frame': first["ok"] = True
        page.on("message", on_msg)
        try:
            await page.wait_for_selector("#loader.hidden", timeout=timeout)
            return True, "loader hidden"
        except Exception:
            info = await page.evaluate("""() => {
                const l = document.getElementById('loader');
                const c = document.querySelector('canvas');
                const ov = document.querySelector('.format-overlay,.error-overlay');
                return {loaderHidden: !!(l&&l.classList.contains('hidden')), canvas: c?c.width+'x'+c.height:'none', err: !!(ov&&!ov.classList.contains('hidden'))};
            }""")
            ok = (info.get('canvas')!='none' and not info.get('err')) or first["ok"]
            return ok, json.dumps(info)+f" first-frame={first['ok']}"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"])
        pg = await b.new_page(viewport={"width":390,"height":844})
        logs = []
        pg.on("pageerror", lambda e: logs.append(f"[PAGEERR] {e}"))

        # ★ 先加载 index.html 把 EngineCore 注入到 window
        await pg.goto(f"{BASE}/index.html?v=verify", wait_until="domcontentloaded", timeout=30000)
        await pg.wait_for_function("window.EngineCore && window.EngineCore.pickViewerForModel", timeout=15000)

        # 1) 断言路由
        print("=== 路由断言 (EngineCore.pickViewerForModel) ===")
        for name, path, fmt, exp in CASES:
            got = await pg.evaluate("""(args) => {
                const m = { path: args.path, format: args.fmt, streaming: args.fmt==='streaming' };
                return window.EngineCore ? window.EngineCore.pickViewerForModel(m) : 'NO_ENGINECORE';
            }""", {"path": path, "fmt": fmt})
            mark = "✅" if got == exp else "❌"
            print(f"  {mark} {name:<10} {fmt:<9} → {got}  (期望 {exp})")

        # 2) 实际渲染
        print("\n=== 渲染验证 ===")
        for name, path, fmt, exp in CASES:
            url = f"{BASE}/{exp}?content={path}"
            if exp == "viewer.html":
                url += "&webgl=1&noanim=1&locklod=1"
            elif exp == "spark-viewer.html":
                url += "&webgl=1"
            elif exp == "viewer26/index.html":
                url += "&webgl=1&noanim=1&noui=1"
            logs.clear()
            await pg.goto(url, wait_until="domcontentloaded")
            ok, detail = await wait_render(pg, exp)
            print(f"  {'✅' if ok else '❌'} {name:<10} {fmt:<9} {detail}")
            if not ok:
                print("     logs:", logs[-3:])
        await b.close()

asyncio.run(main())
