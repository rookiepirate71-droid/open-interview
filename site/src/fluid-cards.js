/**
 * Rune Dither Fluid Cards engine integrated with Open Interview's 6 real headless Blender
 * Cycles 360-degree 3D turntable models (zero placeholder wireframe cubes).
 *
 * Adapted directly from Rune · Dither Fluid Cards:
 * - 8x8 Bayer ordered-dither signed-distance-field sculpture at rest
 * - Cursor-origin monochrome liquid dither shockwave on hover/focus/tap
 * - Hard ink lift shadow + inverted card header + real 3D model mounted via RuneCards.mount()
 * - Synchronized with DR 09-A Rice Paper / DR 09-B Sumi Ink theme toggles and Story Deck mode
 */

export const FLUID_CARD_DATA = [
  {
    slug: "rune-desktop",
    shortTitle: "Rune Desktop",
    stat: "34 / 34",
    sub: "Rust tests, 0 unsafe, 0 Electron",
    title: "Native Rust Rune Desktop",
    desc: "Replaces the Electron shell with six memory-safe Rust crates rendered directly over Vulkan/wgpu.",
    steps: [
      "Routes default dev, build, start, and package scripts through run-rune-desktop.mjs.",
      "Draws six native screens in Rice Paper and Sumi Ink without Chromium memory overhead.",
      "Verifies signed SHA-256 .tar.gz updates over HTTP with tamper rejection and .bak rollback.",
    ],
    proofLeft: "35/35 Cargo, 0 clippy",
    proofRight: "Release v0.2.0-rune",
    turntableSrc: "./public/3d/turntable-01-rune-desktop.webp",
    stillSrc: "./public/3d/card-01-rune-desktop.png",
  },
  {
    slug: "duplex-voice",
    shortTitle: "Duplex Voice",
    stat: "9.84 GiB",
    sub: "59.38 ms p95 on single NVIDIA L4",
    title: "Continuous NF4 Full-Duplex Core",
    desc: "CPU-first 4-bit NormalFloat quantization streams 80 ms full-duplex frames inside a 15 GiB cap.",
    steps: [
      "Quantizes main transformer layers to NF4 while keeping audio output heads full precision.",
      "Sustains B=2 synchronized shared-weight streams at 66.49 ms p95 and 11.37 GiB.",
      "Guards frame pacing with a 20-frame injection spacing limiter so live context never stalls audio.",
    ],
    proofLeft: "11/11 CUDA suite, 659 s",
    proofRight: "Offline Whisper verified",
    turntableSrc: "./public/3d/turntable-02-duplex-voice.webp",
    stillSrc: "./public/3d/card-02-duplex-voice.png",
  },
  {
    slug: "evidence-rubric",
    shortTitle: "Evidence Rubric",
    stat: "100% Cited",
    sub: "Zero emotion, accent, or trait scoring",
    title: "Verbatim Evidence-Cited Scoring",
    desc: "Builds structured competencies from your job posting and drops any claim lacking a verbatim quote.",
    steps: [
      "Converts role requirements into an editable, transparent rubric before recording starts.",
      "Binds every competency mark directly to exact candidate words in the transcript.",
      "Keeps duplex final-answer scoring fail-closed until a verified heard-question ASR gate lands.",
    ],
    proofLeft: "Non-scoring acoustic boundary",
    proofRight: "59/59 Vitest verified",
    turntableSrc: "./public/3d/turntable-03-evidence-rubric.webp",
    stillSrc: "./public/3d/card-03-evidence-rubric.png",
  },
  {
    slug: "aead-vault",
    shortTitle: "AEAD Vault",
    stat: "0 Unsafe",
    sub: "ChaCha20-Poly1305, HKDF-SHA256, zeroize",
    title: "Audited Vault & Local Loopback",
    desc: "Phase 1 hardening replaces legacy XOR with audited AEAD encryption, mandatory SHA-256, and span TTLs.",
    steps: [
      "Derives per-provider keys with HKDF-SHA256, random 96-bit OS nonces, and AAD provider binding.",
      "Wipes plaintext buffers with zeroize, writes atomically at 0600, and rejects swapped AAD.",
      "Enforces 64-hex SHA-256 and HTTPS-only DirectFile downloads in oi-installer.",
    ],
    proofLeft: "10/10 adversarial tests",
    proofRight: "0 leaks in 429 files",
    turntableSrc: "./public/3d/turntable-04-vault-privacy.webp",
    stillSrc: "./public/3d/card-04-vault-privacy.png",
  },
  {
    slug: "six-modes",
    shortTitle: "Six Modes",
    stat: "6 Modes",
    sub: "Loopback default, opt-in cloud consent",
    title: "Unified Local & Opt-In Cloud Router",
    desc: "Preserves offline Ollama, whisper.cpp, and Piper alongside full-duplex NF4 and consent-gated cloud APIs.",
    steps: [
      "Runs offline sequential speech on CPU laptops near 695-735 MiB RSS with zero egress.",
      "Requires explicit per-session cloud consent before calling OpenAI Realtime, Sarvam, or Gnani.",
      "Redacts external system prompts and fails closed when browser echo cancellation drops.",
    ],
    proofLeft: "124/124 pytest, 9/9 CPU",
    proofRight: "Sequential baseline intact",
    turntableSrc: "./public/3d/turntable-05-six-modes.webp",
    stillSrc: "./public/3d/card-05-six-modes.png",
  },
  {
    slug: "ivy-vision",
    shortTitle: "Ivy Vision",
    stat: "$0.0025",
    sub: "6/6 live clips in 79.7 s via Ivy MCP",
    title: "Interlatent Ivy Visual Context",
    desc: "Extracts observable screen-state spans and TypeSafe Jev QA for the duplex runtime without scoring traits.",
    steps: [
      "Measures brightness, motion energy, Canny edge density, and scene cuts across clips.",
      "Scores UI readability and product visibility via TypeSafe Jev 1.14 (0.88-0.93 vs 0.05 control).",
      "Exports non-scoring ContextUpdateContract JSON spans rate-limited to 20-frame cadence.",
    ],
    proofLeft: "Ivy job 867c03f48de1",
    proofRight: "21/21 ivy_agent tests",
    turntableSrc: "./public/3d/turntable-06-ivy-vision.webp",
    stillSrc: "./public/3d/card-06-ivy-vision.png",
  },
];

// Recursive 8x8 Bayer ordered-dither threshold matrix
const BAYER_8X8 = (() => {
  let m = [
    [0, 2],
    [3, 1],
  ];
  for (let k = 0; k < 2; k++) {
    const n = m.length;
    const o = [];
    for (let y = 0; y < 2 * n; y++) {
      o.push([]);
      for (let x = 0; x < 2 * n; x++) {
        o[y].push(4 * m[y % n][x % n] + [[0, 2], [3, 1]][(y / n) | 0][(x / n) | 0]);
      }
    }
    m = o;
  }
  return m.flat().map((v) => (v + 0.5) / 64);
})();

const CELL = 3;
const TURNTABLE_FRAMES = 12;

function hexToRgb(h) {
  const clean = h.trim().replace("#", "");
  if (clean.length !== 6) return [18, 18, 18];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function px32(c) {
  return ((255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0;
}

function sat(x, a, b) {
  const clamped = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return clamped * clamped * (3 - 2 * clamped);
}

function sdf(k, x, y) {
  switch (k) {
    case 0: {
      const a = Math.abs(x) - 0.4;
      const b = Math.abs(y) - 0.22;
      return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - 0.15;
    }
    case 1:
      return Math.abs(Math.hypot(x, y) - 0.46) - 0.13;
    case 2:
      return Math.hypot(x, y) - 0.56;
    case 3:
      return Math.min(Math.hypot(x + 0.28, y + 0.1) - 0.3, Math.hypot(x - 0.26, y - 0.1) - 0.36);
    case 4: {
      const q = x - Math.max(-0.38, Math.min(0.38, x));
      return Math.hypot(q, y) - 0.2;
    }
    default: {
      let d = 9;
      for (let i = -1; i < 2; i++) {
        const a = Math.abs(x - i * 0.38 + y * 0.25) - 0.1;
        const b = Math.abs(y) - 0.5;
        d = Math.min(d, Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0));
      }
      return d;
    }
  }
}

function baseField(k, px, py, t) {
  const th = t * 0.22 + k * 1.3;
  const co = Math.cos(th);
  const si = Math.sin(th);
  const x = px * co - py * si;
  const y = px * si + py * co;
  const e = 0.012;
  const d = sdf(k, x, y);
  const gx = (sdf(k, x + e, y) - sdf(k, x - e, y)) / (2 * e);
  const gy = (sdf(k, x, y + e) - sdf(k, x, y - e)) / (2 * e);
  let v;
  if (d < 0) {
    const h = Math.min(1, -d / 0.24);
    const nx = (gx * co + gy * si) * (1 - h);
    const ny = (-gx * si + gy * co) * (1 - h);
    const nz = 0.15 + h;
    const l = Math.hypot(nx, ny, nz);
    const lam = Math.max(0, (-nx * 0.5 - ny * 0.6 + nz * 0.62) / l);
    v = 0.1 + 0.82 * lam;
    if (-d < 0.025) v -= 0.3;
  } else {
    v = 0.93 - 0.5 * Math.exp(-d * 7) * 0.8;
  }
  return v - 0.1 * sat(py, -0.2, 1);
}

function fluidField(px, py, t, cx, cy, amp) {
  const r = Math.hypot(px - cx, py - cy);
  const rip = Math.sin(r * 20 - t * 7) * Math.exp(-r * 1.8) * amp;
  let a = px * 2.6 + Math.sin(py * 2.8 + t * 0.9) * 0.9;
  let b = py * 2.6 + Math.cos(px * 2.8 - t * 0.7) * 0.9;
  a += Math.sin(b * 1.7 + t * 0.6) * 0.9;
  b += Math.cos(a * 1.3 - t * 0.5) * 0.9;
  const v = 0.5 + 0.5 * Math.sin((a + b) * 1.25 + rip * 5);
  return 0.06 + 0.88 * sat(v, 0.12, 0.88);
}

/**
 * Builds a real headless-Blender 360-degree turntable 3D viewer element for a fluid card slot.
 * Smoothly blends adjacent rendered azimuth angles + subtle 3D perspective tilt on hover.
 */
function createBlenderTurntableMount(cardSpec, reducedMotion) {
  const wrap = document.createElement("div");
  wrap.className = "fluid-model-wrap";

  const canvas = document.createElement("canvas");
  canvas.className = "fluid-model-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `3D Blender Cycles model: ${cardSpec.title}`);
  wrap.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  const sheetImg = new Image();
  sheetImg.decoding = "async";
  sheetImg.src = cardSpec.turntableSrc;

  const stillImg = new Image();
  stillImg.decoding = "async";
  stillImg.src = cardSpec.stillSrc;

  let sheetReady = false;
  let stillReady = false;
  let frameW = 480;
  let frameH = 300;
  let angle = 0;

  function drawModel(phaseRad, cursorX) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = wrap.clientWidth || 320;
    const cssH = wrap.clientHeight || 200;
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    if (sheetReady) {
      const norm = ((((phaseRad / (Math.PI * 2)) + (cursorX - 0.5) * 0.35) % 1) + 1) % 1;
      const fFloat = norm * TURNTABLE_FRAMES;
      const i0 = Math.floor(fFloat) % TURNTABLE_FRAMES;
      const i1 = (i0 + 1) % TURNTABLE_FRAMES;
      const alpha = fFloat - Math.floor(fFloat);

      const scale = Math.min((cssW * 0.94) / frameW, (cssH * 0.94) / frameH);
      const dw = frameW * scale;
      const dh = frameH * scale;
      const dx = (cssW - dw) * 0.5;
      const dy = (cssH - dh) * 0.5 - 4;

      ctx.globalAlpha = 1;
      ctx.drawImage(sheetImg, i0 * frameW, 0, frameW, frameH, dx, dy, dw, dh);
      if (!reducedMotion && alpha > 0.04) {
        ctx.globalAlpha = alpha;
        ctx.drawImage(sheetImg, i1 * frameW, 0, frameW, frameH, dx, dy, dw, dh);
      }
      ctx.globalAlpha = 1;
    } else if (stillReady) {
      const scale = Math.min((cssW * 0.88) / stillImg.naturalWidth, (cssH * 0.88) / stillImg.naturalHeight);
      const dw = stillImg.naturalWidth * scale;
      const dh = stillImg.naturalHeight * scale;
      ctx.drawImage(stillImg, (cssW - dw) * 0.5, (cssH - dh) * 0.5 - 4, dw, dh);
    }
  }

  sheetImg.addEventListener("load", () => {
    sheetReady = true;
    frameW = Math.floor(sheetImg.naturalWidth / TURNTABLE_FRAMES);
    frameH = sheetImg.naturalHeight;
    drawModel(angle, 0.5);
  });
  stillImg.addEventListener("load", () => {
    stillReady = true;
    if (!sheetReady) drawModel(angle, 0.5);
  });

  return {
    el: wrap,
    step(dt, cursorX, active) {
      if (active && !reducedMotion) {
        angle = (angle + dt * 0.55) % (Math.PI * 2);
      }
      drawModel(angle, cursorX);
    },
  };
}

export function initFluidCards(container, progressEl) {
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const root = document.documentElement;

  container.innerHTML = "";
  if (progressEl) progressEl.innerHTML = "";

  FLUID_CARD_DATA.forEach((d, i) => {
    if (progressEl) {
      const bar = document.createElement("button");
      bar.type = "button";
      bar.className = "story-bar" + (i === 0 ? " active" : "");
      bar.setAttribute("aria-label", `Show card 0${i + 1}: ${d.title}`);
      bar.dataset.index = String(i);
      progressEl.appendChild(bar);
    }

    const art = document.createElement("article");
    art.className = "fluid-card" + (i === 0 ? " is-current" : "");
    art.tabIndex = 0;
    art.dataset.index = String(i);
    art.dataset.slug = d.slug;
    art.innerHTML = `
      <div class="fluid-card-head mono">
        <span>0${i + 1} ${d.shortTitle}</span>
        <span>Hover for 3D</span>
      </div>
      <div class="fluid-card-body">
        <div class="fluid-stat">${d.stat}</div>
        <p class="fluid-sub mono">${d.sub}</p>
        <h3 class="fluid-title">${d.title}</h3>
        <p class="fluid-desc">${d.desc}</p>
        <div class="fluid-stage">
          <canvas class="fluid-dither-canvas" aria-hidden="true"></canvas>
          <div class="fluid-slot" data-slot="${d.slug}">
            <div class="fluid-shadow" aria-hidden="true"></div>
          </div>
        </div>
        <ol class="fluid-steps">
          ${d.steps.map((step, j) => `<li><b class="mono">0${j + 1}</b><span>${step}</span></li>`).join("")}
        </ol>
      </div>
      <div class="fluid-card-foot mono">
        <span>${d.proofLeft}</span>
        <span>${d.proofRight}</span>
      </div>
    `;
    container.appendChild(art);
  });

  // Expose exact RuneCards.mount() API and mount our 6 real headless Blender Cycles 3D models
  window.RuneCards = {
    mount(id, el) {
      const slot = container.querySelector(`.fluid-slot[data-slot="${id}"]`);
      if (!slot) return;
      slot.querySelector(".fluid-model-wrap")?.remove();
      slot.appendChild(el);
    },
  };

  let C0 = 0;
  let C1 = 0;
  let flip = false;

  function readTheme() {
    const cs = getComputedStyle(root);
    const ink = hexToRgb(cs.getPropertyValue("--ink") || "#121212");
    const st = hexToRgb(cs.getPropertyValue("--fluid-stage") || "#ebe2d4");
    C0 = px32(ink);
    C1 = px32(st);
    flip = st[0] + st[1] + st[2] < 380;
  }
  readTheme();

  let forceShow3D = false;

  const cards = [...container.querySelectorAll(".fluid-card")].map((el, i) => {
    const spec = FLUID_CARD_DATA[i];
    const slot = el.querySelector(".fluid-slot");
    const stage = el.querySelector(".fluid-stage");
    const cv = el.querySelector("canvas.fluid-dither-canvas");
    const model = createBlenderTurntableMount(spec, reducedMotion);
    window.RuneCards.mount(spec.slug, model.el);

    const c = {
      el,
      i,
      cv,
      ctx: cv.getContext("2d"),
      slot,
      stage,
      model,
      t: 0,
      tg: 0,
      mx: 0.5,
      my: 0.5,
      sx: 0.5,
      sy: 0.5,
      vis: true,
      m: false,
      touch: false,
      w: 16,
      h: 10,
      img: null,
      u: null,
    };

    const resize = () => {
      const r = stage.getBoundingClientRect();
      const rw = r.width || 320;
      const rh = r.height || 200;
      c.w = Math.max(8, Math.round(rw / CELL));
      c.h = Math.max(8, Math.round(rh / CELL));
      cv.width = c.w;
      cv.height = c.h;
      c.img = c.ctx.createImageData(c.w, c.h);
      c.u = new Uint32Array(c.img.data.buffer);
    };
    resize();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(stage);
    if (typeof IntersectionObserver !== "undefined") {
      new IntersectionObserver(
        (entries) => {
          c.vis = entries[0].isIntersecting;
        },
        { rootMargin: "320px 0px" }
      ).observe(el);
    }

    const setTarget = (v) => {
      c.tg = v;
      if (reducedMotion) c.t = v;
    };
    el.addEventListener("pointerdown", (e) => {
      c.touch = e.pointerType === "touch";
    });
    el.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "touch") setTarget(1);
    });
    el.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch") setTarget(0);
    });
    el.addEventListener("pointermove", (e) => {
      const r = stage.getBoundingClientRect();
      c.mx = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
      c.my = Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height)));
    });
    el.addEventListener("click", () => {
      if (c.touch) {
        el.classList.toggle("on");
        setTarget(el.classList.contains("on") ? 1 : 0);
      }
    });
    el.addEventListener("focus", () => setTarget(1));
    el.addEventListener("blur", () => {
      el.classList.remove("on");
      setTarget(0);
    });
    return c;
  });

  function drawDither(c, time) {
    const { w, h, u } = c;
    if (!u) return;
    const asp = w / h;
    const cx = (c.sx - 0.5) * 2 * asp;
    const cy = (c.sy - 0.5) * 2;
    const t = c.t;
    const R = t * 2.5;
    const amp = Math.min(1, t * 2.2) * 0.5;
    const calm = sat(t, 0.55, 0.9);

    for (let y = 0; y < h; y++) {
      const py = (y / h - 0.5) * 2;
      const by = (y & 7) * 8;
      for (let x = 0; x < w; x++) {
        const px = (x / w - 0.5) * 2 * asp;
        let v = baseField(c.i, px, py, time);
        if (t > 0.002) {
          const dx = px - cx;
          const dy = py - cy;
          const r = Math.hypot(dx, dy);
          const d = r + 0.1 * Math.sin(Math.atan2(dy, dx) * 5 + time * 2.4) + 0.05 * Math.sin(r * 9 - time * 3);
          const m = sat(R - d, -0.02, 0.3);
          const band = Math.exp(-Math.pow((d - R) / 0.05, 2)) * (1 - calm);
          v = v * (1 - m) + fluidField(px, py, time, cx, cy, amp) * m - 0.55 * band;
          v = v + (0.5 + (v - 0.5) * 0.5 + 0.14 - v) * calm * m;
        }
        v = Math.min(1, Math.max(0, v));
        if (flip) v = 1 - v;
        u[y * w + x] = v > BAYER_8X8[by + (x & 7)] ? C1 : C0;
      }
    }
    c.ctx.putImageData(c.img, 0, 0);
  }

  function stepAll(dt, time) {
    for (const c of cards) {
      const effTarget = forceShow3D ? 1 : c.tg;
      if (!reducedMotion) {
        c.t += (effTarget - c.t) * (1 - Math.exp(-dt * (effTarget ? 4.2 : 5.5)));
      } else {
        c.t = effTarget;
      }
      if (Math.abs(effTarget - c.t) < 0.001) c.t = effTarget;
      const k = 1 - Math.exp(-dt * 9);
      c.sx += (c.mx - c.sx) * k;
      c.sy += (c.my - c.sy) * k;

      const modelActive = forceShow3D || (c.t > 0.55 && effTarget > 0);
      if (modelActive !== c.m) {
        c.m = modelActive;
        c.el.classList.toggle("m", modelActive);
        c.slot.dispatchEvent(new CustomEvent("slot:active", { detail: { active: modelActive } }));
      }
      c.slot.style.setProperty("--ry", (c.sx - 0.5) * 28 + "deg");
      c.slot.style.setProperty("--rx", (0.5 - c.sy) * 18 + "deg");

      if (c.vis) {
        drawDither(c, time);
        if (modelActive) {
          c.model.step(dt, c.sx, modelActive);
        }
      }
    }
  }

  // Paint initial static frame unconditionally on ALL 6 cards so below-fold cards are never blank
  for (const c of cards) {
    drawDither(c, 0.8);
    if (forceShow3D) c.model.step(0.016, 0.5, true);
  }
  stepAll(0.016, 0.8);

  return {
    count: cards.length,
    step: stepAll,
    refreshTheme() {
      readTheme();
      stepAll(0.016, performance.now() * 0.001);
    },
    setForceStudio(on) {
      forceShow3D = Boolean(on);
      for (const c of cards) {
        if (forceShow3D) c.t = 1;
      }
      stepAll(0.016, performance.now() * 0.001);
    },
  };
}
