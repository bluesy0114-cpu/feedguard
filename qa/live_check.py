"""Live QA for FeedGuard: mobile 390px and desktop, real scan end to end."""
import asyncio, json, sys, os
from playwright.async_api import async_playwright

BASE = os.environ.get("FG_BASE", "https://feedguard.pages.dev")
OUT = os.path.join(os.path.dirname(__file__))


async def run():
    report = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch()

        # ---------- mobile 390 ----------
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
        page = await ctx.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE, wait_until="networkidle")
        await page.screenshot(path=f"{OUT}/live-390-hero.png", full_page=False)
        report["mobile_overflow_hero"] = await page.evaluate(
            "() => ({scroll: document.documentElement.scrollWidth, inner: window.innerWidth})")

        await page.fill("#store-input", "kyliecosmetics.com")
        await page.click("#scan-btn")
        await page.wait_for_selector("#result-card table, #result-card .error-box", timeout=60000)
        await page.wait_for_timeout(600)
        await page.screenshot(path=f"{OUT}/live-390-results.png", full_page=True)
        report["mobile_overflow_results"] = await page.evaluate(
            "() => ({scroll: document.documentElement.scrollWidth, inner: window.innerWidth})")
        report["mobile_score"] = await page.inner_text(".score-num") if await page.query_selector(".score-num") else None
        report["mobile_rows"] = await page.eval_on_selector_all("tbody tr", "els => els.length")
        report["mobile_first_row"] = await page.inner_text("tbody tr") if await page.query_selector("tbody tr") else None

        # lead form
        await page.fill("#lead-email", "qa-mobile@feedguard-test.dev")
        await page.click("#lead-btn")
        await page.wait_for_timeout(2500)
        report["mobile_lead"] = await page.inner_text("#lead-msg")

        await page.goto(f"{BASE}/pricing", wait_until="networkidle")
        await page.screenshot(path=f"{OUT}/live-390-pricing.png", full_page=True)
        report["mobile_overflow_pricing"] = await page.evaluate(
            "() => ({scroll: document.documentElement.scrollWidth, inner: window.innerWidth})")

        await page.goto(f"{BASE}/terms", wait_until="networkidle")
        await page.screenshot(path=f"{OUT}/live-390-terms.png", full_page=False)
        report["mobile_overflow_terms"] = await page.evaluate(
            "() => ({scroll: document.documentElement.scrollWidth, inner: window.innerWidth})")
        report["console_errors_mobile"] = errors
        await ctx.close()

        # ---------- desktop 1280 ----------
        ctx2 = await browser.new_context(viewport={"width": 1280, "height": 900})
        page2 = await ctx2.new_page()
        await page2.goto(BASE, wait_until="networkidle")
        await page2.screenshot(path=f"{OUT}/live-1280-hero.png", full_page=False)
        await page2.fill("#store-input", "allbirds.com")
        await page2.click("#scan-btn")
        await page2.wait_for_selector("#result-card table, #result-card .error-box", timeout=60000)
        await page2.wait_for_timeout(500)
        await page2.screenshot(path=f"{OUT}/live-1280-results.png", full_page=True)
        report["desktop_score"] = await page2.inner_text(".score-num")
        await ctx2.close()
        await browser.close()

    print(json.dumps(report, indent=2, ensure_ascii=False))


asyncio.run(run())
