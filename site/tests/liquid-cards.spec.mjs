import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp' };

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'cards.test') return route.abort();
    const file = path.resolve(site, '.' + (url.pathname === '/' ? '/desktop.html' : url.pathname));
    if (!file.startsWith(site + path.sep)) return route.abort();
    try {
      await route.fulfill({ body: await readFile(file), contentType: types[path.extname(file)] || 'application/octet-stream' });
    } catch {
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });
});

test('liquid cards render, reveal, switch themes and retain story navigation', async ({ page }) => {
  // Two WebGL screenshots plus theme and layout changes can exceed 30s on SwiftShader.
  test.slow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://cards.test/');
  const cards = page.locator('.fluid-card');
  await expect(cards).toHaveCount(6);
  await expect(page.locator('.fluid-card > canvas')).toHaveCount(6);
  const first = cards.first();
  await expect.poll(() => first.evaluate(el => el.clientHeight)).toBeGreaterThan(500);
  await page.locator('#wrapped-cards').screenshot({ path: test.info().outputPath('liquid-grid.png'), style: 'header.nav { visibility: hidden; }' });
  const grain = await first.locator(':scope > canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    return Array.from(gl.getUniform(program, gl.getUniformLocation(program, 'uC')), cell => cell / (canvas.width / canvas.clientWidth));
  });
  for (const spacing of grain) expect(spacing).toBeLessThan(6);
  await first.hover();
  await expect(first).toHaveClass(/\bm\b/, { timeout: 12000 });
  await expect(first.locator('.fluid-model-canvas')).toBeVisible();
  await first.screenshot({ path: test.info().outputPath('liquid-reveal.png'), style: 'header.nav { visibility: hidden; }' });
  await page.locator('#theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'sumi');
  await page.locator('#mode-story').click();
  await page.locator('#story-next').click();
  await expect(cards.nth(1)).toHaveClass(/is-current/);
  await expect(cards.first()).toBeHidden();
  await page.locator('#mode-grid').click();
  await expect(cards.first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => first.evaluate(el => el.clientWidth)).toBeGreaterThan(290);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('reduced motion still reveals on focus', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://cards.test/');
  const first = page.locator('.fluid-card').first();
  await expect(page.locator('.fluid-card > canvas')).toHaveCount(6);
  await first.focus();
  await expect(first).toHaveClass(/\bm\b/);
});

test('unavailable WebGL leaves every feature readable', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind === 'webgl2' ? null : getContext.call(this, kind, ...args);
    };
  });
  await page.goto('http://cards.test/');
  await expect(page.locator('.fluid-fallback')).toHaveCount(6);
  await expect(page.getByText('Native Rust Rune Desktop', { exact: false }).first()).toBeVisible();
  await expect(page.locator('.fluid-card > canvas')).toHaveCount(0);
});

test.describe('touch cards', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('tap opens and closes the model reveal', async ({ page }) => {
    await page.goto('http://cards.test/');
    await expect(page.locator('.fluid-card > canvas')).toHaveCount(6);
    const first = page.locator('.fluid-card').first();
    await first.tap();
    await expect(first).toHaveClass(/\bm\b/, { timeout: 12000 });
    await first.tap();
    await expect(first).not.toHaveClass(/\bm\b/);
  });
});


test.describe('halftone pixels', () => {
  test.use({ deviceScaleFactor: 2 });
  test('paints round halftone dots on first load without resize callbacks', async ({ page }) => {
  await page.addInitScript(() => { window.ResizeObserver = class { observe() {} }; });
  await page.goto('http://cards.test/');
  const first = page.locator('.fluid-card').first();
  await expect(page.locator('.fluid-card > canvas')).toHaveCount(6);
  await expect.poll(() => first.evaluate(el => el.clientHeight)).toBeGreaterThan(500);
  const stage = await first.evaluate(el => {
    const card = el.getBoundingClientRect(), slot = el.querySelector('.fluid-slot').getBoundingClientRect();
    return { x: slot.x - card.x, y: slot.y - card.y, width: slot.width, height: slot.height, cardWidth: card.width };
  });
  const screenshot = await first.screenshot({ path: test.info().outputPath('halftone-initial.png'), style: 'header.nav { visibility: hidden; }' });
  const roundedDots = await page.evaluate(async ({ png, stage }) => {
    const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const scale = image.width / stage.cardWidth;
    const width = Math.floor((stage.width - 8) * scale), height = Math.floor((stage.height - 8) * scale);
    const pixels = ctx.getImageData(Math.ceil((stage.x + 4) * scale), Math.ceil((stage.y + 4) * scale), width, height).data;
    const dark = new Uint8Array(width * height);
    for (let i = 0; i < dark.length; i++) dark[i] = pixels[i * 4] < 140 ? 1 : 0;
    let rounded = 0;
    for (let seed = 0; seed < dark.length; seed++) {
      if (!dark[seed]) continue;
      const queue = [seed]; dark[seed] = 0;
      let minX = width, minY = height, maxX = 0, maxY = 0;
      for (let at = 0; at < queue.length; at++) {
        const index = queue[at], x = index % width, y = Math.floor(index / width);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        for (const next of [x ? index - 1 : -1, x + 1 < width ? index + 1 : -1, index - width, index + width]) {
          if (next >= 0 && next < dark.length && dark[next]) { dark[next] = 0; queue.push(next); }
        }
      }
      const w = maxX - minX + 1, h = maxY - minY + 1;
      if (w >= 3 && h >= 3 && w <= 6 && h <= 6 && queue.length < w * h - 2) rounded++;
    }
    return rounded;
  }, { png: screenshot.toString('base64'), stage });
  expect(roundedDots).toBeGreaterThan(10);
});

});
