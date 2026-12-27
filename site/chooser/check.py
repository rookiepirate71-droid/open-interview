"""Run against a staged Pages checkout with Chrome installed."""
import sys
from pathlib import Path
from tempfile import gettempdir
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import sync_playwright

from stage import REPO, download, measurement

assert "<a" not in download("Rune", None)
asset = dict(verified=True, url=f"{REPO}/releases/download/v1.0.0/rune-x64.zip", sha256="a" * 64)
assert asset["url"] in download("Rune", asset)
for invalid in (dict(verified=False), dict(url="https://invalid.example/file.zip"),
                dict(url=asset["url"] + ".exe"), dict(sha256="invalid")):
    try:
        download("Rune", asset | invalid)
    except ValueError:
        continue
    raise AssertionError("Invalid download accepted")
for invalid in (None, -1, float("nan")):
    try:
        measurement({"Rune": invalid, "Blood": 1, "verified": True})
    except ValueError:
        continue
    raise AssertionError("Invalid chart input accepted")

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(
    SimpleHTTPRequestHandler, directory=sys.argv[1]))
Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(reduced_motion="reduce")
    page.goto(f"http://127.0.0.1:{server.server_port}/#install")
    page.evaluate("document.fonts.ready")
    cards = page.locator("#chooser article")
    assert cards.count() == 2
    assert not page.locator('a[href*="rookiepirate71-droid/open-interview"]').count()
    assert page.locator("#chooser figure img").count() == 4
    assert "Both apps failed" in page.locator("#chooser .warning").inner_text()
    assert page.locator("#chooser figure img").evaluate_all("imgs => imgs.every(i => i.naturalWidth > 0)")
    page.locator("#chooser summary").focus()
    page.keyboard.press("Enter")
    assert page.locator("#chooser details[open] code").count() == 2
    page.keyboard.press("Enter")
    assert page.locator('#install a[href*="/releases/download/"]').count() >= 4
    for width in (320, 390, 768, 1280):
        page.set_viewport_size({"width": width, "height": 1000})
        assert page.locator("#chooser").evaluate("e => e.scrollWidth <= e.clientWidth")
        aligned = cards.first.bounding_box()["y"] == cards.last.bounding_box()["y"]
        assert aligned == (width >= 768)
        if width in (390, 1280):
            page.evaluate("document.activeElement.blur()")
            page.set_viewport_size({"width": width, "height": 3000})
            page.locator("#chooser").evaluate("e => e.scrollIntoView({behavior: 'instant'})")
            page.locator("#chooser").screenshot(path=Path(gettempdir()) / f"measured-{width}.png")
    page.locator('a[href="#legacy"]').focus()
    page.keyboard.press("Enter")
    assert page.locator("#legacy:focus").count()
    # Synthetic rendering fixture only, never written to the Pages tree.
    chart = measurement(dict(verified=True, Rune=0, Blood=1, metric="Fixture",
                             unit="units", method="test", source="test"))
    page.set_content(chart)
    assert page.locator("img").evaluate("e => e.naturalWidth > 0")
    assert page.locator("figcaption").inner_text() == "Rune 0 units · Blood 1 units"
    browser.close()
server.shutdown()
