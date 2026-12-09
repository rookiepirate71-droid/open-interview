/**
 * Real-time Bayer 4x4 ordered-dither animation engine for headless Blender 3D renders
 * and duplex acoustic waveforms. Maps luminance onto the active Open Interview palette
 * (Studio Obsidian or Editorial Parchment) without WebGL overhead.
 */

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function parseHexRgb(hex) {
  const clean = hex.trim().replace("#", "");
  if (clean.length !== 6) return [24, 22, 20];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function readThemePalette() {
  const cs = getComputedStyle(document.documentElement);
  return [
    parseHexRgb(cs.getPropertyValue("--dither-0") || "#131210"),
    parseHexRgb(cs.getPropertyValue("--dither-1") || "#3b352f"),
    parseHexRgb(cs.getPropertyValue("--dither-2") || "#d9534f"),
    parseHexRgb(cs.getPropertyValue("--dither-3") || "#f0eae0"),
  ];
}

export class DitherRenderer {
  constructor(canvas, imgEl, { cellSize = 3 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { willReadFrequently: true });
    this.imgEl = imgEl;
    this.cellSize = cellSize;
    this.ready = false;
    this.source = null;
    this.gridW = 0;
    this.gridH = 0;
    this.luma = null;
    this.alpha = null;
    this.accentMask = null;
    this.palette = readThemePalette();
    this._prepare();
  }

  _prepare() {
    const load = () => {
      const w = Math.max(120, Math.min(260, Math.floor((this.canvas.clientWidth || 360) / this.cellSize)));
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
      // Fit image preserving aspect ratio inside canvas
      const scale = Math.min(w / this.imgEl.naturalWidth, h / this.imgEl.naturalHeight);
      const dw = this.imgEl.naturalWidth * scale;
      const dh = this.imgEl.naturalHeight * scale;
      octx.drawImage(this.imgEl, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
      const pixels = octx.getImageData(0, 0, w, h).data;

      const total = w * h;
      this.luma = new Float32Array(total);
      this.alpha = new Uint8Array(total);
      this.accentMask = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        const r = pixels[i * 4];
        const g = pixels[i * 4 + 1];
        const b = pixels[i * 4 + 2];
        const a = pixels[i * 4 + 3];
        this.alpha[i] = a;
        this.luma[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        // Detect strong oxblood/vermilion or emerald signal regions from Blender emission
        const chromaRed = r - Math.max(g, b);
        const chromaGreen = g - Math.max(r, b);
        this.accentMask[i] = chromaRed > 44 || chromaGreen > 36 ? 1 : 0;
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
    const { gridW: w, gridH: h, luma, alpha, accentMask, palette } = this;
    const imgData = this.ctx.createImageData(w, h);
    const out = imgData.data;

    for (let y = 0; y < h; y++) {
      const by = y & 3;
      const wave = 0.055 * Math.sin(y * 0.08 - tSec * 2.1);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const a = alpha[i];
        if (a < 28) {
          out[i * 4 + 3] = 0;
          continue;
        }
        const bayer = (BAYER_4X4[by][x & 3] + 0.5) / 16 - 0.5;
        const v = Math.min(1, Math.max(0, luma[i] + wave + bayer * 0.42));

        let rgb;
        if (accentMask[i] && v > 0.24) {
          rgb = palette[2];
        } else if (v > 0.68) {
          rgb = palette[3];
        } else if (v > 0.34) {
          rgb = palette[1];
        } else {
          rgb = palette[0];
        }
        out[i * 4] = rgb[0];
        out[i * 4 + 1] = rgb[1];
        out[i * 4 + 2] = rgb[2];
        out[i * 4 + 3] = a;
      }
    }
    this.ctx.putImageData(imgData, 0, 0);
  }
}

export function drawDuplexWaveStrip(canvas, tSec) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(240, canvas.clientWidth || 420);
  const h = 36;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const cs = getComputedStyle(document.documentElement);
  const accent = (cs.getPropertyValue("--accent") || "#d9534f").trim();
  const ok = (cs.getPropertyValue("--ok") || "#52b788").trim();
  const muted = (cs.getPropertyValue("--ink-faint") || "#756e65").trim();

  const cols = Math.floor(w / 6);
  for (let i = 0; i < cols; i++) {
    const x = i * 6;
    const p = i / cols;
    const inAmp = 0.25 + 0.75 * Math.abs(Math.sin(p * 11.0 - tSec * 3.1) * Math.cos(p * 4.5 + tSec * 1.4));
    const outAmp = 0.2 + 0.7 * Math.abs(Math.sin(p * 8.5 + tSec * 2.4));
    const hIn = Math.max(3, Math.round(inAmp * (h * 0.44)));
    const hOut = Math.max(3, Math.round(outAmp * (h * 0.44)));

    // Bayer-stepped top bar (candidate stream) + bottom bar (interviewer duplex stream)
    ctx.fillStyle = i % 6 === 0 ? ok : muted;
    ctx.fillRect(x, Math.round(h * 0.5) - hIn - 1, 3, hIn);

    ctx.fillStyle = i % 4 === 0 ? accent : muted;
    ctx.fillRect(x, Math.round(h * 0.5) + 1, 3, hOut);
  }
}
