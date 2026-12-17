import os, sys, time, json
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8080"
# 找一个真实 SPZ 模型（毛绒标志，之前探查确认存在）
MODEL = "http://localhost:8000/static-models/%E6%AF%9B%E7%BB%92%E6%A0%87%E5%BF%97/furry-logo-pedestal.spz"
URL = BASE + "/viewer26/index.html?content=" + MODEL

OUT = os.path.join(os.path.dirname(__file__), "_viewer26_dom.json")

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        args=["--use-gl=swiftshader-webgl", "--enable-webgl", "--ignore-gpu-blocklist"]
    )
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    page.on("console", lambda msg: print("[console]", msg.type, msg.text[:200]))
    page.on("pageerror", lambda err: print("[pageerror]", str(err)[:200]))

    page.goto(URL, wait_until="domcontentloaded", timeout=30000)
    time.sleep(5)

    # 抓取关键元素的 class / role / text
    info = page.evaluate("""() => {
        const all = Array.from(document.querySelectorAll('*'));
        const interesting = all.filter(el => {
            const t = (el.textContent || '').trim();
            const cls = (el.className || '').toString();
            return ['中心模式','中心','FORMAT','时间线','高斯点数据','高斯点','已选择','已锁定','已删除','快照','帮助','设置','菜单','Scene','Toolbar','Panel','Menu','Editor','Gizmo'].some(k => t.includes(k) || cls.includes(k));
        }).slice(0, 80);
        return interesting.map(el => ({
            tag: el.tagName,
            class: (el.className || '').toString().slice(0, 200),
            id: el.id || '',
            text: (el.textContent || '').trim().slice(0, 60),
            role: el.getAttribute('role') || '',
            aria: el.getAttribute('aria-label') || '',
            rect: el.getBoundingClientRect ? {x:Math.round(el.getBoundingClientRect().x),y:Math.round(el.getBoundingClientRect().y),w:Math.round(el.getBoundingClientRect().width),h:Math.round(el.getBoundingClientRect().height)} : null
        }));
    }""")

    # 也抓 body 下前两层类名
    bodykids = page.evaluate("""() => {
        return Array.from(document.body.children).slice(0, 30).map(el => ({
            tag: el.tagName,
            class: (el.className || '').toString().slice(0, 120),
            id: el.id || ''
        }));
    }""")

    data = {"url": URL, "interesting": info, "body_children": bodykids}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print("DOM saved to", OUT)
    print(json.dumps(data, ensure_ascii=False, indent=2)[:4000])
    browser.close()
