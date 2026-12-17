import os, time, json
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8080"
MODEL = "http://localhost:8000/static-models/%E6%AF%9B%E7%BB%92%E6%A0%87%E5%BF%97/furry-logo-pedestal.spz"
URL = BASE + "/viewer26/index.html?content=" + MODEL

OUT_DIR = os.path.dirname(__file__)
SHOT = os.path.join(OUT_DIR, "_verify_viewer26_clean.png")

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=["--use-gl=swiftshader-webgl"])
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    errs = []
    page.on("console", lambda msg: (errs.append(("console", msg.type, msg.text)) if msg.type == "error" else None))
    page.on("pageerror", lambda err: errs.append(("pageerror", str(err))))

    page.goto(URL, wait_until="domcontentloaded", timeout=30000)
    time.sleep(5)
    page.screenshot(path=SHOT, full_page=False)

    # 断言：官方编辑器 UI 隐藏
    checks = {
        "menu_bar_hidden": page.locator("#menu-bar").is_hidden(),
        "mode_toggle_hidden": page.locator("#mode-toggle").is_hidden(),
        "status_bar_hidden": page.locator("#status-bar").is_hidden(),
        "bottom_toolbar_hidden": page.locator("#bottom-toolbar").is_hidden(),
        "right_toolbar_hidden": page.locator("#right-toolbar").is_hidden(),
        "view_cube_hidden": page.locator("#view-cube-container").is_hidden(),
        "app_label_hidden": page.locator("#app-label").is_hidden(),
        "scene_panel_hidden": page.locator("#scene-panel").is_hidden(),
        # 我们的外壳应可见
        "back_visible": page.locator("#mBack").is_visible(),
        "badges_visible": page.locator("#mBadges").is_visible(),
        "progress_visible": page.locator("#mProgress").is_visible(),
        "snap_visible": page.locator("#mSnap").is_visible(),
        # canvas 存在
        "canvas_present": page.locator("#canvas").count() == 1,
    }
    print(json.dumps({k: ("PASS" if v else "FAIL") for k, v in checks.items()}, ensure_ascii=False, indent=2))
    print("ERRORS:", errs if errs else "none")
    print("SHOT:", SHOT)
    browser.close()
