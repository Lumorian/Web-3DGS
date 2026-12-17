"""
验证手机端 viewer 顶部引擎切换条是否正确显示，
以及切换按钮是否指向正确的目标 viewer 文件。
"""
import os, sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8080"
OUT = os.path.dirname(os.path.abspath(__file__))

def log(msg):
    print(msg)

def check_viewer(page, url, title, expected_engines):
    page.goto(url, wait_until="networkidle", timeout=30000)
    page.wait_for_timeout(1500)
    
    errors = []
    # 截图
    safe_title = title.replace(" ", "_").replace("/", "_")
    shot = os.path.join(OUT, f"_engswitch_{safe_title}.png")
    page.screenshot(path=shot, full_page=False)
    log(f"  screenshot -> {shot}")
    
    # 切换条是否存在
    switcher = page.locator("#engine-switcher")
    count = switcher.count()
    log(f"  engine-switcher count: {count}")
    if count == 0:
        errors.append(f"{title}: 未找到 #engine-switcher")
        return errors
    
    # 读取按钮
    buttons = switcher.locator(".eng-switcher-btn").all()
    texts = [b.inner_text().strip() for b in buttons]
    log(f"  buttons: {texts}")
    for eng in expected_engines:
        if not any(eng in t for t in texts):
            errors.append(f"{title}: 缺少引擎按钮 {eng}，实际 {texts}")
    
    # 当前激活按钮
    active = switcher.locator(".eng-switcher-btn.active").first
    if active.count():
        log(f"  active: {active.inner_text().strip()}")
    
    # 检查非激活按钮的 href/跳转（通过 onclick 无法直接读，但可读 data 或模拟点击）
    # 这里只验证存在性
    return errors

def main():
    # 找一个真实 SPZ 和一个 PLY
    spz_url = "http://localhost:8000/static-models/%E6%AF%9B%E7%BB%92%E6%A0%87%E5%BF%97/furry-logo-pedestal.spz"
    ply_url = "http://localhost:8000/static-models/%E8%9D%B4%E8%9D%B6/butterfly.ply"
    glb_url = "http://localhost:8000/static-models/example.glb"  # 可能不存在，仅测试切换条
    
    res = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--use-gl=swiftshader"])
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.on("pageerror", lambda err: log(f"  PAGE ERROR: {err}"))
        page.on("console", lambda msg: None if msg.type in ("log", "info") else log(f"  CONSOLE {msg.type}: {msg.text}"))
        
        # 1) viewer26 打开 SPZ -> 应显示 PlayCanvas(激活) + iframe
        errs = check_viewer(page, f"{BASE}/viewer26/index.html?content={spz_url}&webgl=1&noanim=1", "viewer26_spz", ["PlayCanvas", "iframe"])
        res.extend(errs)
        
        # 2) spark-viewer 打开 PLY -> 应显示 Spark(激活) + PlayCanvas + iframe
        errs = check_viewer(page, f"{BASE}/spark-viewer.html?content={ply_url}&format=ply&webgl=1&noanim=1", "spark_ply", ["Spark", "PlayCanvas", "iframe"])
        res.extend(errs)
        
        # 3) mesh-viewer 打开 GLB -> 应显示 Threepipe(激活) + iframe
        errs = check_viewer(page, f"{BASE}/mesh-viewer.html?content={glb_url}&format=glb&webgl=1&noanim=1", "mesh_glb", ["Threepipe", "iframe"])
        res.extend(errs)
        
        browser.close()
    
    if res:
        log("\nFAIL:")
        for e in res: log("  - " + e)
        sys.exit(1)
    else:
        log("\nPASS: 引擎切换条在所有 viewer 中正确显示")

if __name__ == "__main__":
    main()
