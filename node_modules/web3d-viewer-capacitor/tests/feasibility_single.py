import sys, time
from playwright.sync_api import sync_playwright

# 单 viewer 无头渲染可行性：一次只开一个，确认 SPZ 能加载出点云并能截图
SPZ = "http://localhost:8080/viewer26/index.html?v=20260812e&content=" + "http%3A%2F%2Flocalhost%3A8000%2Fstatic-models%2F% E5%8F%AF%E7%88%B1%E7%8E%A9%E5%81%B6%2Fwoobles.spz".replace(" ", "%20") + "&webgl=1&noanim=1&modelId=a5ec78ef-6608-4c34-8c1f-2c69d33a72d8"

def probe(pg, url, name, wait=18):
    pg.goto(url, wait_until="domcontentloaded", timeout=30000)
    pts = 0
    loading = True
    for _ in range(wait):
        pg.wait_for_timeout(1000)
        txt = pg.inner_text("body") or ""
        # 找 "高斯点 N"
        import re
        m = re.search(r"高斯点\s*(\d+)", txt)
        if m: pts = max(pts, int(m.group(1)))
        if "加载模型中" not in txt:
            loading = False
        if pts > 0 and not loading:
            break
    # 截图 canvas
    try:
        cv = pg.query_selector("canvas")
        if cv:
            cv.screenshot(path="feas_%s.png" % name)
            print("  canvas screenshot saved feas_%s.png" % name)
    except Exception as e:
        print("  screenshot err", e)
    print("  %s: points=%d loading_done=%s" % (name, pts, not loading))

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--no-sandbox", "--ignore-gpu-blocklist", "--enable-webgl", "--use-angle=swiftshader"])
    pg = b.new_page(viewport={"width": 390, "height": 844})
    probe(pg, SPZ, "spz_woobles")
    b.close()
print("DONE")
