/**
 * Click-triggered expanding Bayer/halftone dither wave canvas +
 * Seamless 10-second looping dreamy Dot Screen background engine
 * tuned strictly to DR 09-A (#F3EEE2 / #F3EFE8 / #EBE2D4) & DR 09-B (#3A3A3A / #252525 / #1A1A1A / #121212).
 */

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function c2Quintic(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * Full-viewport click-triggered monochrome dither wave engine.
 * Fires an ordered halftone dot shockwave outward from every button/control click.
 */
export function initClickDitherWaves() {
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion) return { trigger: () => {} };

  const canvas = document.createElement("canvas");
  canvas.id = "dither-wave-overlay";
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "fixed",
    inset: "0",
    width: "100vw",
    height: "100vh",
    pointerEvents: "none",
    zIndex: "80",
  });
  document.body.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  const waves = [];
  let running = false;

  function resize() {
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  function trigger(x, y, maxRadius = 210) {
    waves.push({
      x,
      y,
      t0: performance.now(),
      dur: 680,
      maxR: maxRadius,
    });
    if (!running) {
      running = true;
      requestAnimationFrame(step);
    }
  }

  function step(now) {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const cs = getComputedStyle(document.documentElement);
    const ink = (cs.getPropertyValue("--ink") || "#121212").trim();

    const cell = 6;
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      const p = (now - w.t0) / w.dur;
      if (p >= 1) {
        waves.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - p, 3);
      const radius = 14 + ease * w.maxR;
      const bandWidth = 34 * (1 - p * 0.45);
      const fade = 1 - c2Quintic(p);

      const x0 = Math.max(0, Math.floor((w.x - radius - bandWidth) / cell) * cell);
      const x1 = Math.min(window.innerWidth, Math.ceil((w.x + radius + bandWidth) / cell) * cell);
      const y0 = Math.max(0, Math.floor((w.y - radius - bandWidth) / cell) * cell);
      const y1 = Math.min(window.innerHeight, Math.ceil((w.y + radius + bandWidth) / cell) * cell);

      ctx.fillStyle = ink;
      for (let py = y0; py <= y1; py += cell) {
        const by = (py / cell) & 3;
        for (let px = x0; px <= x1; px += cell) {
          const dist = Math.hypot(px - w.x, py - w.y);
          const delta = Math.abs(dist - radius);
          if (delta > bandWidth) continue;
          const ringStrength = c2Quintic(1 - delta / bandWidth) * fade;
          const threshold = (BAYER_4X4[by][(px / cell) & 3] + 0.5) / 16;
          if (ringStrength > threshold * 0.92) {
            const dotSize = Math.max(1.4, Math.min(3.8, ringStrength * 4.2));
            ctx.globalAlpha = Math.min(0.68, ringStrength * 0.82);
            ctx.fillRect(px, py, dotSize, dotSize);
          }
        }
      }
    }
    ctx.globalAlpha = 1;

    if (waves.length > 0) {
      requestAnimationFrame(step);
    } else {
      running = false;
    }
  }

  document.addEventListener("pointerdown", (e) => {
    const target = e.target.closest("button, a.btn, .story-bar, .orb-single-stage, .fluid-card, .poster-card");
    if (!target) return;
    trigger(e.clientX, e.clientY, target.classList.contains("btn-primary") ? 260 : 190);
  });

  return { trigger };
}

/**
 * Seamless 10-second looping dreamy Dot Screen wave canvas (inspired by image (1).png).
 */
export class DotScreenLoop {
  constructor(canvas, { periodSec = 10.0, spacing = 9 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.periodSec = periodSec;
    this.spacing = spacing;
  }

  draw(tSec) {
    const ctx = this.ctx;
    if (!ctx) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth || 640;
    const h = this.canvas.clientHeight || 220;
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cs = getComputedStyle(document.documentElement);
    const ink = (cs.getPropertyValue("--dot-screen-ink") || "#252525").trim();
    ctx.fillStyle = ink;

    // Exact 2*pi periodicity over periodSec = 10s so the loop is seamless
    const phase = ((tSec % this.periodSec) / this.periodSec) * Math.PI * 2;
    const step = this.spacing;
    const cols = Math.ceil(w / step) + 1;
    const rows = Math.ceil(h / step) + 1;

    for (let r = 0; r < rows; r++) {
      const y = r * step;
      const yn = y / Math.max(1, h);
      const offsetX = (r & 1) * (step * 0.5);
      // Soft top & bottom fade into paper stock
      const edgeEnv = c2Quintic(Math.min(yn * 3.8, (1 - yn) * 3.8, 1));
      for (let c = 0; c < cols; c++) {
        const x = c * step + offsetX;
        const xn = x / Math.max(1, w);
        const f =
          0.45 * Math.sin(xn * 5.2 + yn * 2.8 + phase) +
          0.35 * Math.cos(yn * 4.4 - xn * 3.6 - phase) +
          0.20 * Math.sin((xn + yn) * 7.0 + phase * 2);
        const alpha = c2Quintic(Math.max(0, Math.min(1, (0.48 + 0.52 * f) * edgeEnv)));
        const dotR = alpha * (step * 0.44);
        if (dotR < 0.45) continue;
        ctx.beginPath();
        ctx.arc(x, y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
