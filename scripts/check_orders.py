"""Smoke test the hosted CSV worker with a clean Chrome profile."""

import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(page, url):
    page.goto(url)
    page.locator(".csv-link").click()
    file = page.locator("#file")
    first = page.locator("#primary")

    def upload(data):
        file.set_input_files({"name": "orders.csv", "mimeType": "text/csv", "buffer": data})

    def download(selector):
        with page.expect_download() as event:
            page.locator(selector).click()
        return Path(event.value.path()).read_bytes()

    sample = download('a[href="orders.csv"]')
    upload(sample)
    first.click()
    expect(page.locator("#phase")).to_have_text("Interrupted")
    batch = page.locator("#batch").text_content()
    page.reload()
    expect(first).to_have_text("Resume & build report")
    first.click()
    expect(page.locator("#phase")).to_have_text("Complete")
    expect(page.locator("#batch")).to_have_text(batch)
    report = download("#download")
    assert report.count(b",inserted") == 3
    upload(sample)
    page.click("#normal")
    expect(page.locator("#phase")).to_have_text("Replay")
    assert report == download("#download")
    upload(b"order_id,amount_paise\nAA,500\nWEB-1802,2\n")
    page.click("#normal")
    expect(page.locator("#message")).to_contain_text("rolled back")
    upload(download('a[href="overlap.csv"]'))
    page.click("#normal")
    expect(page.locator("#phase")).to_have_text("Complete")
    expect(page.locator("#summary dd").last).to_have_text("4")
    report = download("#download")
    assert b"WEB-1802,129900,already_present" in report and b"WEB-1804,25000,inserted" in report
    upload(b"order_id,amount_paise\nZ,200\nZ,200\n")
    page.click("#normal")
    expect(page.locator("#message")).to_contain_text("Repeated")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    print(page.viewport_size, "CSV recovery, replay, conflict rollback, overlap, downloads OK")


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome")
        for width in [1280, 390]:
            exercise(browser.new_page(viewport={"width": width, "height": 850}), sys.argv[1])
        browser.close()
