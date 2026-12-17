import os
from playwright.sync_api import sync_playwright

TESTS = os.path.dirname(os.path.abspath(__file__))
VID = os.path.join(TESTS, "tiny.mp4")

res = []
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--no-sandbox"])
    pg = b.new_page(viewport={"width": 390, "height": 844})
    errs = []
    pg.on("pageerror", lambda e: errs.append("PE %s" % e))
    pg.goto("http://localhost:8080/create.html", wait_until="networkidle", timeout=30000)
    pg.wait_for_timeout(800)
    # 切到 视频抽帧 tab
    pg.click('[data-panel="frame"]')
    pg.wait_for_timeout(400)
    # 选视频
    pg.set_input_files("#frameFile", VID)
    pg.wait_for_timeout(900)

    row = pg.query_selector("#frameFileRow")
    pick = pg.query_selector("#framePickCard")
    thumb = pg.query_selector("#framePreview")
    name = pg.query_selector("#frameFileName")
    start = pg.query_selector("#startFrameBtn")
    row_hidden = row and "hidden" in (row.get_attribute("class") or "")
    pick_hidden = pick and "hidden" in (pick.get_attribute("class") or "")
    rb = row.bounding_box() if row else None
    tb = thumb.bounding_box() if thumb else None
    sb = start.bounding_box() if start else None
    res.append("frameFileRow_hidden=%s (应为 False)" % row_hidden)
    res.append("framePickCard_hidden=%s (应为 True)" % pick_hidden)
    res.append("frameFileName=%r" % (name.inner_text() if name else "?"))
    res.append("fileRow_box=%s" % ({"h": round(rb["height"]) if rb else None} if rb else None))
    res.append("thumb_box=%s" % ({"h": round(tb["height"]) if tb else None} if tb else None))
    res.append("startBtn_in_viewport(bottom<=844)=%s" % (bool(sb and sb["y"] + sb["height"] <= 848)))
    res.append("startBtn_box=%s" % ({"y": round(sb["y"]) if sb else None} if sb else None))
    # 清除后再选
    pg.click("#frameFileClear")
    pg.wait_for_timeout(300)
    row2 = pg.query_selector("#frameFileRow")
    pick2 = pg.query_selector("#framePickCard")
    res.append("after_clear: row_hidden=%s pick_hidden=%s" % (
        "hidden" in (row2.get_attribute("class") or ""), "hidden" not in (pick2.get_attribute("class") or "")))
    res.append("PAGE_ERRORS=%d" % len(errs))
    for e in errs[:5]:
        res.append("  " + e)
    b.close()

print("\n".join(res))
