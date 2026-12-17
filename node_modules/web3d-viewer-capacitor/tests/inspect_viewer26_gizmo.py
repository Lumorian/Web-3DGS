import os, json, time
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8080"
MODEL = "http://localhost:8000/static-models/%E6%AF%9B%E7%BB%92%E6%A0%87%E5%BF%97/furry-logo-pedestal.spz"
URL = BASE + "/viewer26/index.html?content=" + MODEL

OUT = os.path.join(os.path.dirname(__file__), "_viewer26_gizmo.json")

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=["--use-gl=swiftshader-webgl"])
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    page.goto(URL, wait_until="domcontentloaded", timeout=30000)
    time.sleep(5)

    # 专门找 gizmo / axis / orientation 类元素
    info = page.evaluate("""() => {
        const all = Array.from(document.querySelectorAll('*'));
        const gizmo = all.filter(el => {
            const cls = (el.className || '').toString().toLowerCase();
            const id = (el.id || '').toLowerCase();
            return cls.includes('gizmo') || cls.includes('axis') || cls.includes('orientation')
                || cls.includes('transform') || cls.includes('handle') || cls.includes('tool')
                || id.includes('gizmo') || id.includes('axis');
        }).map(el => ({
            tag: el.tagName,
            id: el.id || '',
            class: (el.className || '').toString().slice(0, 160),
            text: (el.textContent || '').trim().slice(0, 40),
            rect: {x:Math.round(el.getBoundingClientRect().x),y:Math.round(el.getBoundingClientRect().y),w:Math.round(el.getBoundingClientRect().width),h:Math.round(el.getBoundingClientRect().height)}
        }));
        // 也看 canvas-container 直接子元素
        const cc = document.getElementById('canvas-container');
        const ccChildren = cc ? Array.from(cc.children).map(el => ({
            tag: el.tagName,
            id: el.id || '',
            class: (el.className || '').toString().slice(0, 160),
            text: (el.textContent || '').trim().slice(0, 40),
            rect: {x:Math.round(el.getBoundingClientRect().x),y:Math.round(el.getBoundingClientRect().y),w:Math.round(el.getBoundingClientRect().width),h:Math.round(el.getBoundingClientRect().height)}
        })) : [];
        return {gizmo, ccChildren};
    }""")
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(info, f, ensure_ascii=False, indent=2)
    print(json.dumps(info, ensure_ascii=False, indent=2))
    browser.close()
