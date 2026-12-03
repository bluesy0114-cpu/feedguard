"""Final live verification: mobile 390, desktop 1280, XML fixture with all three findings."""
import asyncio, json, os
from playwright.async_api import async_playwright

BASE = os.environ.get("FG_BASE", "https://feedguard.pages.dev")
FEED = "https://raw.githubusercontent.com/bluesy0114-cpu/feedguard/main/tests/fixtures/store-feed.xml"
OUT = os.path.dirname(__file__)


async def measure(page):
    return await page.evaluate(
        "() => ({scroll: document.documentElement.scrollWidth, inner: window.innerWidth})")


async def run():
    report = {"base": BASE, "pages": {}, "checks": {}}
    async with async_playwright() as p:
        browser = await p.chromium.launch()

        # ---------- mobile ----------
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = await ctx.new_page()
        errs = []
        page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errs.append(str(e)))

        for path in ["/", "/pricing", "/terms", "/privacy", "/refund"]:
            r = await page.goto(BASE + path, wait_until="networkidle")
            report["pages"][path] = {"status": r.status, "width": await measure(page)}

        await page.goto(BASE, wait_until="networkidle")
        await page.screenshot(path=f"{OUT}/final-390-hero.png")

        await page.fill("#store-input", FEED)
        await page.click("#scan-btn")
        await page.wait_for_selector("#result-card table", timeout=60000)
        await page.wait_for_timeout(2200)
        await page.screenshot(path=f"{OUT}/final-390-results.png")
        report["mobile_width_results"] = await measure(page)
        card = await page.query_selector("#result-card")
        await card.screenshot(path=f"{OUT}/final-390-card.png")

        await page.fill("#lead-email", "qa-final@feedguard-test.dev")
        await page.click("#lead-btn")
        await page.wait_for_timeout(2500)
        report["lead_message"] = await page.inner_text("#lead-msg")

        await page.goto(BASE + "/pricing", wait_until="networkidle")
        await page.screenshot(path=f"{OUT}/final-390-pricing.png", full_page=True)

        await page.goto(BASE + "/terms", wait_until="networkidle")
        await page.screenshot(path=f"{OUT}/final-390-terms.png")
        report["console_errors"] = errs
        await ctx.close()

        # ---------- desktop ----------
        ctx2 = await browser.new_context(viewport={"width": 1280, "height": 900})
        page2 = await ctx2.new_page()
        await page2.goto(BASE, wait_until="networkidle")
        await page2.fill("#store-input", FEED)
        await page2.click("#scan-btn")
        await page2.wait_for_selector("#result-card table", timeout=60000)
        await page2.wait_for_timeout(1200)
        card2 = await page2.query_selector("#result-card")
        await card2.screenshot(path=f"{OUT}/final-1280-card.png")
        report["desktop_width"] = await measure(page2)
        await ctx2.close()
        await browser.close()

    print(json.dumps(report, indent=2, ensure_ascii=False))


asyncio.run(run())
