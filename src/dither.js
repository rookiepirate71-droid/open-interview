/**
 * Real-time monochrome Bayer 4x4 ordered-dither renderer tuned to DR 09-A Rice Paper (#F3EEE2)
 * and DR 09-B Sumi Ink (#121212) + Dot Screen 5-tone scale (#F3EFE8, #EBE2D4, #3A3A3A, #252525, #1A1A1A).
 */

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function parseHexRgb(hex) {
  const clean = hex.trim().replace("#", "");
  if (clean.length !== 6) return [18, 18, 18];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function readThemePalette() {
  const cs = getComputedStyle(document.documentElement);
  return [
    parseHexRgb(cs.getPropertyValue("--dither-0") || "#121212"),
    parseHexRgb(cs.getPropertyValue("--dither-1") || "#252525"),
    parseHexRgb(cs.getPropertyValue("--dither-2") || "#3a3a3a"),
    parseHexRgb(cs.getPropertyValue("--dither-3") || "#ebe2d4"),
    parseHexRgb(cs.getPropertyValue("--dither-4") || "#f3eee2"),
  ];
}

export class DitherRenderer {
  constructor(canvas, imgEl, { cellSize = 3 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { willReadFrequently: true });
    this.imgEl = imgEl;
    this.cellSize = cellSize;
    this.ready = false;
    this.gridW = 0;
    this.gridH = 0;
    this.luma = null;
    this.alpha = null;
    this.palette = readThemePalette();
    this._prepare();
  }

  _prepare() {
    const load = () => {
      const w = Math.max(120, Math.min(240, Math.floor((this.canvas.clientWidth || 340) / this.cellSize)));
      const h = Math.max(90, Math.round((w * 3) / 4));
      this.gridW = w;
      this.gridH = h;
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.imageRendering = "pixelated";

      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      const octx = off.getContext("2d");
      octx.clearRect(0, 0, w, h);
      const scale = Math.min(w / this.imgEl.naturalWidth, h / this.imgEl.naturalHeight);
      const dw = this.imgEl.naturalWidth * scale;
      const dh = this.imgEl.naturalHeight * scale;
      octx.drawImage(this.imgEl, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
      const pixels = octx.getImageData(0, 0, w, h).data;

      const total = w * h;
      this.luma = new Float32Array(total);
      this.alpha = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        this.alpha[i] = pixels[i * 4 + 3];
        this.luma[i] =
          (0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2]) / 255;
      }
      this.ready = true;
      this.draw(0);
    };

    if (this.imgEl.complete && this.imgEl.naturalWidth > 0) {
      load();
    } else {
      this.imgEl.addEventListener("load", load, { once: true });
    }
  }

  refreshPalette() {
    this.palette = readThemePalette();
    if (this.ready) this.draw(performance.now() * 0.001);
  }

  draw(tSec) {
    if (!this.ready) return;
    const { gridW: w, gridH: h, luma, alpha, palette } = this;
    const imgData = this.ctx.createImageData(w, h);
    const out = imgData.data;

    for (let y = 0; y < h; y++) {
      const by = y & 3;
      const wave = 0.048 * Math.sin(y * 0.065 - tSec * 1.45);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const a = alpha[i];
        if (a < 28) {
          out[i * 4 + 3] = 0;
          continue;
        }
        const bayer = (BAYER_4X4[by][x & 3] + 0.5) / 16 - 0.5;
        const v = Math.min(1, Math.max(0, luma[i] + wave + bayer * 0.38));
        const idx = Math.min(4, Math.floor(v * 4.99));
        const rgb = palette[idx];
        out[i * 4] = rgb[0];
        out[i * 4 + 1] = rgb[1];
        out[i * 4 + 2] = rgb[2];
        out[i * 4 + 3] = a;
      }
    }
    this.ctx.putImageData(imgData, 0, 0);
  }
}
