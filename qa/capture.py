"""Close-up captures of the result card at 390px and 1280px."""
import asyncio, json, os
from playwright.async_api import async_playwright

BASE = os.environ.get("FG_BASE", "https://feedguard.pages.dev")
OUT = os.path.dirname(__file__)


async def run():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = await ctx.new_page()
        await page.goto(BASE, wait_until="networkidle")
        await page.screenshot(path=f"{OUT}/390-hero.png")
        await page.fill("#store-input", "kyliecosmetics.com")
        await page.click("#scan-btn")
        await page.wait_for_selector("#result-card table", timeout=60000)
        await page.wait_for_timeout(400)
        card = await page.query_selector("#result-card")
        await card.screenshot(path=f"{OUT}/390-result-card.png")
        # what the visitor sees right after the scan (the page scrolls itself)
        await page.wait_for_timeout(900)
        await page.screenshot(path=f"{OUT}/390-result-viewport.png")
        head = await page.query_selector(".result-head")
        await head.screenshot(path=f"{OUT}/390-result-head.png")
        await ctx.close()

        ctx2 = await browser.new_context(viewport={"width": 1280, "height": 900})
        page2 = await ctx2.new_page()
        await page2.goto(BASE, wait_until="networkidle")
        await page2.screenshot(path=f"{OUT}/1280-hero.png")
        await page2.fill("#store-input", "kyliecosmetics.com")
        await page2.click("#scan-btn")
        await page2.wait_for_selector("#result-card table", timeout=60000)
        await page2.wait_for_timeout(400)
        card2 = await page2.query_selector("#result-card")
        await card2.screenshot(path=f"{OUT}/1280-result-card.png")
        await ctx2.close()
        await browser.close()
    print(json.dumps({"ok": True}))


asyncio.run(run())
