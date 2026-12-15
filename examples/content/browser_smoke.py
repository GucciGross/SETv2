"""Exercise the independent host through real scoped requests on two browser engines."""
import os
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from demo import demo_server

with demo_server() as host, sync_playwright() as pw:
    thread = Thread(target=host.serve_forever, daemon=True)
    thread.start()
    try:
        for engine, width in [(pw.chromium, 1280), (pw.webkit, 768), (pw.chromium, 320)]:
            browser = engine.launch()
            page = browser.new_page(viewport={"width": width, "height": 820}, reduced_motion="reduce")
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto("http://127.0.0.1:18286")
            text = page.get_by_role("textbox", name="Lesson Markdown")
            expect(text).to_be_visible()
            lesson = page.locator("set-lesson")
            expect(lesson.get_by_text("First impressions")).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert not page.evaluate("localStorage.length || sessionStorage.length")
            if os.getenv("SET_DESIGN_SCREENSHOTS"):
                out = Path(os.environ["SET_DESIGN_SCREENSHOTS"])
                out.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=out / f"embedded-{width}.png", full_page=True)
            if width == 1280:
                other = browser.new_page()
                other.goto(page.url)
                expect(other.locator("textarea")).to_be_visible()
                text.fill("Use a light touch on the first pass.")
                page.get_by_role("button", name="Save text").click()
                expect(page.locator("#status")).to_contain_text("Working copy updated")
                expect(lesson.get_by_text("Roll out a thin", exact=False)).to_be_visible()
                other.locator("textarea").fill("My own edit")
                other.get_by_role("button", name="Save text").click()
                expect(other.get_by_text("Latest saved text")).to_be_visible()
                expect(other.locator("textarea")).to_have_value("My own edit")
                other.close()
                lesson.locator("summary").click()
                expect(lesson.get_by_text("A faint hiss.", exact=True)).to_be_visible()
                lesson.get_by_role("button", name="Acknowledge lesson").click()
                expect(page.locator("#status")).to_have_text("Receipt saved for lesson 1.")
                lesson.get_by_role("button", name="Next").click()
                expect(lesson.get_by_text("Lift the paper", exact=True)).to_be_visible()
                page.reload()
                expect(text).to_have_value("Use a light touch on the first pass.")
                expect(lesson.get_by_text("Lift the paper", exact=True)).to_be_visible()
                lesson.get_by_role("button", name="Previous").click()
                expect(lesson.get_by_role("button", name="Acknowledged")).to_be_disabled()
            assert not errors, errors
            browser.close()
            print(f"PASS {engine.name} at {width}px")
    finally:
        host.shutdown()
        thread.join(timeout=5)
