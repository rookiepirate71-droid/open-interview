"""Run against a staged Pages checkout with Chrome installed."""
import sys
import json
import hashlib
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

root = Path(sys.argv[1])
assets = json.loads((root / "build-manifest.json").read_bytes())["assets"]
assert {"desktop.html", "index.html"} <= assets.keys()
for name, entry in assets.items():
    blob = (root / name).read_bytes()
    assert entry == {"bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest()}, name
print(f"Verified {len(assets)} manifest entries")

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(
    SimpleHTTPRequestHandler, directory=sys.argv[1]))
Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(reduced_motion="reduce")
    base = f"http://127.0.0.1:{server.server_port}/"
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    for path in ("docs/", "docs/install/", "dashboard/", "demo.html"):
        assert page.goto(base + path, wait_until="commit").ok
    page.wait_for_url(base + "desktop.html#demo")
    assert page.locator("#demo").count() == 1
    for key in ("metrics", "progress", "answer", "motion", "desktop", "footer", "theme", "print-ink"):
        page.goto(base + "#" + key, wait_until="commit")
        page.wait_for_url(base + "desktop.html#" + key, timeout=6000)
        assert page.locator("#" + key).count() == 1
        if key == "metrics":
            assert page.locator("#metrics[open]").count()
    fallback = browser.new_page(java_script_enabled=False)
    fallback.goto(base + "#metrics")
    assert fallback.locator("#old-links a:visible").count() == 1
    assert fallback.locator("#metrics").get_attribute("href") == "./desktop.html#metrics"
    fallback.close()
    page.goto(base + "#install")
    assert page.url == base + "#install"
    assert page.locator('#install a[href$="desktop.html#install"]').count() == 1
    page.goto(base + "desktop.html#install")
    assert page.locator("#chooser").count() == 1
    assert "Windows results · 04608a78" in page.locator("#chooser").inner_text()
    assert page.locator("#chooser article a").count() == 0
    page.evaluate("document.fonts.ready")
    cards = page.locator("#chooser article")
    assert cards.count() == 2
    assert not page.locator('a[href*="rookiepirate71-droid/open-interview"]').count()
    assert page.locator("#chooser figure img").count() == 4
    warning = page.locator("#chooser .warning").inner_text()
    assert "Both apps failed" in warning and "second matched exactly" in warning
    assert page.locator("#chooser .speech tbody td").all_text_contents() == ["0/5"] * 4 + ["5/5"] * 2
    assert page.locator("#chooser .speech tbody th").all_text_contents() == [
        "System default", "Microsoft David Desktop", "Microsoft Zira Desktop"]
    assert page.locator('#chooser a[href$="/actions/runs/52261838782"]').count() == 1
    data = json.loads(Path(__file__).with_name("data.json").read_text())
    assert page.locator("#chooser details code").all_text_contents() == list(data["archives"].values())
    for caption, row in zip(page.locator("#chooser figcaption").all_text_contents(),
                            data["measurements"], strict=True):
        assert caption == f'Rune {row["Rune"]} {row["unit"]} · Blood {row["Blood"]} {row["unit"]}'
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
            page.locator("#chooser").screenshot(path=Path(gettempdir()) / f"pair-{width}.png")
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
