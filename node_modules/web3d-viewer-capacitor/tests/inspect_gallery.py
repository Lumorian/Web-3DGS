import sys, json
from playwright.sync_api import sync_playwright

URL = "http://localhost:8080/index.html"
out = []

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--no-sandbox"])
    pg = b.new_page(viewport={"width": 390, "height": 844})
    errs = []
    pg.on("console", lambda m: errs.append("CONSOLE[%s] %s" % (m.type, m.text)) if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: errs.append("PAGEERR %s" % e))
    pg.goto(URL, wait_until="networkidle", timeout=30000)
    pg.wait_for_timeout(2500)
    # 等卡片
    try:
        pg.wait_for_selector(".card", timeout=8000)
    except Exception as e:
        out.append("NO .card within 8s: %s" % e)
    cards = pg.query_selector_all(".card")
    out.append("CARD_COUNT=%d" % len(cards))
    for i, c in enumerate(cards[:10]):
        try:
            title = (c.query_selector(".card-title") or {}).inner_text() if c.query_selector(".card-title") else "?"
        except Exception:
            title = "?"
        try:
            fmt = (c.query_selector(".card-fmt") or {}).inner_text() if c.query_selector(".card-fmt") else "?"
        except Exception:
            fmt = "?"
        try:
            chip = (c.query_selector(".card-engine") or {}).inner_text() if c.query_selector(".card-engine") else ""
        except Exception:
            chip = ""
        href = c.get_attribute("href") or ""
        thumb = c.query_selector(".card-thumb")
        no_img = thumb and "no-img" in (thumb.get_attribute("class") or "")
        img = thumb.query_selector("img.thumb-img") if thumb else None
        img_src = img.get_attribute("src") if img else None
        if img_src and len(img_src) > 80:
            img_src = img_src[:80] + "..."
        out.append("  #%d title=%r fmt=%r chip=%r href=%s no_img=%s img=%s"
                   % (i, title, fmt, chip, href, no_img, (img_src or "NONE")))
    # 分类 chip
    cats = [c.inner_text() for c in pg.query_selector_all(".cat-chip, .mcat-chip, [data-cat]")]
    out.append("CATS=%s" % cats[:12])
    out.append("ERRORS=%d" % len(errs))
    for e in errs[:15]:
        out.append("  " + e)
    b.close()

print("\n".join(out))
