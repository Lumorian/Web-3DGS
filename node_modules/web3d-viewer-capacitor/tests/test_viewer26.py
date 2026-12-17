import sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8080"
# 取画廊里两个 SPZ 卡片的 viewer26 链接（毛绒标志 有 poster；可爱玩偶 无 poster 但应仍能渲染）
SPZ1 = BASE + "/viewer26/index.html?v=20260812e&content=" + "http%3A%2F%2Flocalhost%3A8000%2Fstatic-models%2F% E5%8F%AF%E7%88%B1%E7%8E%A9%E5%81%B6%2Ffurry-logo-pedestal.spz".replace(" ", "%20") + "&webgl=1&noanim=1&modelId=77966a94-f8fe-4256-bd27-c50c69ae9e24"
SPZ2 = BASE + "/viewer26/index.html?v=20260812e&content=" + "http%3A%2F%2Flocalhost%3A8000%2Fstatic-models%2F% E5%8F%AF%E7%88%B1%E7%8E%A9%E5%81%B6%2Fwoobles.spz".replace(" ", "%20") + "&webgl=1&noanim=1&modelId=a5ec78ef-6608-4c34-8c1f-2c69d33a72d8"

def check(pg, url, name):
    errs = []
    pg.on("console", lambda m: errs.append("C[%s] %s" % (m.type, m.text[:200])) if m.type in ("error","warning") else None)
    pg.on("pageerror", lambda e: errs.append("PE %s" % str(e)[:200]))
    pg.goto(url, wait_until="domcontentloaded", timeout=30000)
    pg.wait_for_timeout(7000)  # 给 viewer26 加载 SPZ 时间
    has_canvas = bool(pg.query_selector("canvas"))
    # 抓取可见文字（看是否卡在 loading / 报错）
    body_txt = (pg.inner_text("body") or "")[:300].replace("\n", " ")
    title = pg.title()
    # 看是否有 loading/error 覆盖层文本
    print("=== %s ===" % name)
    print("  title=%r" % title)
    print("  canvas=%s" % has_canvas)
    print("  body_text=%r" % body_txt)
    print("  errors=%d" % len(errs))
    for e in errs[:8]:
        print("    " + e)
    print()

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--no-sandbox", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": 390, "height": 844})
    check(pg, SPZ1, "SPZ-毛绒标志(有poster)")
    check(pg, SPZ2, "SPZ-可爱玩偶(无poster)")
    b.close()
