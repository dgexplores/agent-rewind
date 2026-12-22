import sys

from playwright.sync_api import expect, sync_playwright

with sync_playwright() as pw:
    b = pw.chromium.launch(channel="chrome")
    for w in (1320, 390):
        p = b.new_page(viewport={"width": w, "height": 950})
        p.on("pageerror", lambda e: print(e))
        p.goto(sys.argv[1])

        def check(id, t):
            expect(p.locator("#" + id)).to_contain_text(t, timeout=9000)

        check("total", "2,638")
        check("count", "3")
        p.screenshot(path="/tmp/agent" + str(w) + ".png", full_page=True)
        p.reload()
        check("primary", "Finish report")
        p.click("#primary")
        check("ready", "1")
        p.click("#primary")
        check("preview", "Skip repeat")
        p.click("[value=reject]")
        check("count", "3")
        p.click("#primary")
        p.click("#approve")
        check("count", "4")
        check("total", "2,888")
        check("skipped", "1")
        with p.expect_download() as dl:
            p.click("#primary")
        assert len(dl.value.path().read_text().splitlines()) == 5
        with p.expect_download() as dl:
            p.locator("#history a").first.click()
        assert "already_present" in dl.value.path().read_text()
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
        p.select_option("#store", "local")
        check("count", "0")
        p.set_input_files("#file", "examples/orders.csv")
        p.check("#interrupt")
        p.click("#primary")
        p.click("#approve")
        check("phase", "ACTION")
        p.reload()
        check("primary", "Finish")
        p.click("#primary")
        check("ready", "1")
        p.set_input_files("#file", "examples/orders.csv")
        p.click("#primary")
        check("impact", "0 new")
        p.click("#approve")
        check("message", "already imported")
        p.set_input_files(
            "#file",
            {
                "name": "conflict.csv",
                "mimeType": "text/csv",
                "buffer": b"order_id,amount_paise\nNEW,500\nWEB-1801,85000\n",
            },
        )
        p.click("#primary")
        check("warning", "WEB-1801")
        assert p.locator("#approve").is_hidden()
        p.click("[value=reject]")
        check("count", "3")
        p.select_option("#store", "training")
        check("count", "4")
        print(w, "PASS")
        p.close()
    b.close()
