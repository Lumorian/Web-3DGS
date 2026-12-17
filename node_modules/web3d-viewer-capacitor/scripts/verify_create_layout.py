import asyncio, json
from playwright.async_api import async_playwright

BASE = "http://localhost:8080"
OUT = "mobile-apps/capacitor-app/scripts"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"])
        pg = await b.new_page(viewport={"width": 390, "height": 844})
        errors = []
        pg.on("pageerror", lambda e: errors.append(f"[PAGEERR] {e}"))
        pg.on("console", lambda m: errors.append(f"[{m.type}] {m.text}") if m.type in ("error",) else None)

        await pg.goto(f"{BASE}/create.html?v=verify", wait_until="domcontentloaded", timeout=30000)
        await pg.wait_for_load_state("networkidle")
        await pg.wait_for_timeout(800)

        checks = {}

        # ---- 视频抽帧面板 ----
        await pg.click('.create-tab[data-panel="frame"]')
        await pg.wait_for_timeout(300)
        checks["frame_dock_tabs"] = await pg.eval_on_selector_all("#frameDock .ff-tab", "els => els.length")
        checks["frame_sub_freq_initial_active"] = await pg.eval_on_selector("#frameSubFreq", "el => el.classList.contains('active')")
        # 切换 命名 页签
        await pg.click('#frameDock .ff-tab[data-sub="frameSubName"]')
        await pg.wait_for_timeout(200)
        checks["frame_sub_name_active_after_click"] = await pg.eval_on_selector("#frameSubName", "el => el.classList.contains('active')")
        checks["frame_sub_freq_inactive_after_click"] = await pg.eval_on_selector("#frameSubFreq", "el => !el.classList.contains('active')")
        # 切换 质量 页签，确认质量 seg 存在
        await pg.click('#frameDock .ff-tab[data-sub="frameSubQuality"]')
        await pg.wait_for_timeout(200)
        checks["frame_quality_seg_present"] = await pg.eval_on_selector_all("#frameQualitySeg button", "els => els.length")
        # 回频率，确认开始按钮与视频预览存在
        await pg.click('#frameDock .ff-tab[data-sub="frameSubFreq"]')
        await pg.wait_for_timeout(150)
        checks["frame_start_btn"] = await pg.eval_on_selector_all("#startFrameBtn", "els => els.length")
        checks["frame_preview"] = await pg.eval_on_selector_all("#framePreview", "els => els.length")
        checks["frame_grid"] = await pg.eval_on_selector_all("#frameGrid", "els => els.length")
        checks["frame_download_zip"] = await pg.eval_on_selector_all("#frameDownloadZip", "els => els.length")
        await pg.screenshot(path=f"{OUT}/_verify_frame.png")

        # ---- 格式转换面板 ----
        await pg.click('.create-tab[data-panel="convert"]')
        await pg.wait_for_timeout(300)
        checks["conv_dock_tabs"] = await pg.eval_on_selector_all("#convDock .ff-tab", "els => els.length")
        checks["conv_backend_box_removed"] = await pg.eval_on_selector_all("#backendBox", "els => els.length")  # 期望 0
        checks["conv_start_btn"] = await pg.eval_on_selector_all("#startConvertBtn", "els => els.length")
        checks["conv_preview"] = await pg.eval_on_selector_all("#convPreview", "els => els.length")
        checks["conv_grid"] = await pg.eval_on_selector_all("#convGrid", "els => els.length")
        checks["conv_quality_seg"] = await pg.eval_on_selector_all("#convQualitySeg button", "els => els.length")
        # 切到质量页签
        await pg.click('#convDock .ff-tab[data-sub="convSubQuality"]')
        await pg.wait_for_timeout(200)
        checks["conv_sub_quality_active"] = await pg.eval_on_selector("#convSubQuality", "el => el.classList.contains('active')")
        await pg.screenshot(path=f"{OUT}/_verify_convert.png")

        # i18n 已应用？（取一个动态键，text 应 != key）
        await pg.click('.create-tab[data-panel="frame"]')
        await pg.wait_for_timeout(150)
        checks["i18n_frame_tab_text"] = (await pg.eval_on_selector('.create-tab[data-panel="frame"] .ct-txt', "el => el.textContent")).strip()

        await b.close()

        # 断言
        ok = (
            checks["frame_dock_tabs"] == 4 and
            checks["conv_dock_tabs"] == 2 and
            checks["conv_backend_box_removed"] == 0 and
            checks["frame_sub_name_active_after_click"] and
            checks["frame_sub_freq_inactive_after_click"] and
            checks["frame_quality_seg_present"] == 3 and
            checks["conv_quality_seg"] == 3 and
            checks["frame_start_btn"] == 1 and checks["frame_preview"] == 1 and
            checks["frame_grid"] == 1 and checks["frame_download_zip"] == 1 and
            checks["conv_start_btn"] == 1 and checks["conv_preview"] == 1 and checks["conv_grid"] == 1 and
            checks["conv_sub_quality_active"] and
            len(errors) == 0
        )
        print(json.dumps(checks, ensure_ascii=False, indent=2))
        print("\nCONSOLE/PAGE ERRORS:", errors if errors else "none")
        print("\nRESULT:", "PASS ✅" if ok else "FAIL ❌")

asyncio.run(main())
