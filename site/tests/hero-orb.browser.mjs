import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium } from "@playwright/test";

const site = fileURLToPath(new URL("../", import.meta.url));
const evidence = path.resolve(site, "../test-results/hero-orb");
const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };

test("hero renders on paper, cycles independently and respects reduced motion", async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--disable-webgl"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    await page.addInitScript(() => {
      window.orbInk = { alphas: [], colors: [] };
      const stroke = CanvasRenderingContext2D.prototype.stroke;
      CanvasRenderingContext2D.prototype.stroke = function (...args) {
        if (this.canvas.id === "agent-orb") {
          if (!window.orbInk.alphas.includes(this.globalAlpha)) window.orbInk.alphas.push(this.globalAlpha);
          if (!window.orbInk.colors.includes(this.strokeStyle)) window.orbInk.colors.push(this.strokeStyle);
        }
        return stroke.apply(this, args);
      };
    });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== "hero.test") return route.abort();
      const file = path.resolve(site, "." + (url.pathname === "/" ? "/desktop.html" : url.pathname));
      if (!file.startsWith(site)) return route.abort();
      try {
        await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || "application/octet-stream" });
      } catch { await route.fulfill({ status: 404 }); }
    });
    await page.clock.install();
    await page.goto("http://hero.test/");
    const orb = page.locator("#agent-orb");
    const label = page.locator("#orb-state-title");
    const figure = page.locator(".orb-figure");
    assert.equal(await label.textContent(), "Listening");
    assert.equal(await figure.locator("button").count(), 0);
    assert.equal(await figure.evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
    const pixelStats = await orb.evaluate(canvas => {
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      let ink = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]) ink++;
      return { ink, corner: data[3] };
    });
    assert.ok(pixelStats.ink > 7000);
    assert.equal(pixelStats.corner, 0);
    await mkdir(evidence, { recursive: true });
    await page.locator(".hero").screenshot({ path: path.join(evidence, "desktop.png") });
    for (const expected of ["Thinking", "Speaking", "Barge-In", "Citing", "Idle", "Listening"]) {
      await page.clock.fastForward(4600);
      assert.equal(await label.textContent(), expected);
    }
    assert.deepEqual(await page.evaluate(() => window.orbInk), { alphas: [1], colors: ["#121212"] });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const image = () => orb.evaluate(canvas => canvas.toDataURL());
    const before = await image();
    await page.clock.fastForward(10000);
    assert.equal(await image(), before);
    assert.equal(await label.textContent(), "Listening");
    assert.ok(await figure.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    await figure.screenshot({ path: path.join(evidence, "mobile.png") });
    await page.locator("#theme-toggle").click();
    assert.notEqual(await image(), before);
    assert.deepEqual(await page.evaluate(() => window.orbInk), { alphas: [1], colors: ["#121212", "#f3eee2"] });
  } finally {
    await browser.close();
  }
});
