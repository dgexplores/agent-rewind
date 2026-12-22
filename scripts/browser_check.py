"""Optional end-to-end UI checks. Run against a Python server or the Pages site."""

import json
import sys

from playwright.sync_api import expect, sync_playwright


def exercise(page, url, width):
    page.set_viewport_size({"width": width, "height": 880})
    page.goto(url, wait_until="networkidle")
    expect(page.locator("#cases button")).to_have_count(5)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    for scenario in ("refund", "stock", "support", "notice", "review"):
        if width < 941:
            page.select_option("#switcher", scenario)
        else:
            page.locator(f'[data-key="{scenario}"]').click()
        page.locator("#primary").click()
        if scenario == "review":
            expect(page.locator("#state")).to_have_text("Review needed")
            assert not json.loads(page.locator("#raw").text_content())["effects"]
        else:
            expect(page.locator("#state")).to_have_text("Interrupted")
            receipt = page.locator("#code").inner_text()
            if scenario == "refund" and page.locator("#mode").inner_text() == "Live browser lab":
                key = json.loads(page.locator("#raw").text_content())["id"]
                page.reload(wait_until="networkidle")
                page.select_option("#history", key)
                expect(page.locator("#code")).to_have_text(receipt)
            page.locator("#primary").click()
            expect(page.locator("#state")).to_have_text("Complete")
            expect(page.locator("#code")).to_have_text(receipt)
            run = json.loads(page.locator("#raw").text_content())
            assert len(run["effects"]) == len(run["spec"]["steps"])
            assert run["effects"][0]["attempts"] == 2
        page.locator("#primary").click()
        expect(page.locator("#comparison")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert not page.locator("#error").inner_text()
        print(width, scenario, "OK")
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        for width in [1280, 390]:
            exercise(browser.new_page(reduced_motion="reduce"), sys.argv[1], width)
        browser.close()
