import { DitherRenderer, drawDuplexWaveStrip } from "./dither.js";

const FEATURE_CARDS = [
  {
    id: "01",
    chapter: "01 / RUNE DESKTOP",
    accent: "oxblood",
    stat: "34 / 34",
    statSub: "Rust tests · 0 unsafe · 0 Electron",
    title: "Native Rust Rune Desktop (Default App)",
    desc: "Replaces the legacy Electron shell with a six-crate native Vulkan/wgpu Rust workspace compiled under forbid(unsafe_code).",
    modelSrc: "./public/3d/card-01-rune-desktop.png",
    modelLabel: "BLENDER 3D · COMPILED RUNE UI",
    steps: [
      "Replaces Electron across dev, build, start, and package via scripts/run-rune-desktop.mjs.",
      "Renders 6 native screens in Editorial Parchment & Studio Obsidian with zero Chromium RAM overhead.",
      "Self-updates from signed SHA-256 .tar.gz + latest.json with tamper rejection and .bak rollback.",
    ],
    proofLeft: "34/34 Cargo · 0 clippy · 7/7 Vulkan",
    proofRight: "Commit fec3f21",
  },
  {
    id: "02",
    chapter: "02 / DUPLEX VOICE",
    accent: "emerald",
    stat: "9.84 GiB",
    statSub: "59.38 ms p95 on single L4 24 GB",
    title: "Continuous Full-Duplex NF4 Speech Core",
    desc: "CPU-first 4-bit NormalFloat quantization of DuetaSpan-7B streams 80 ms full-duplex frames under the 15 GiB VRAM budget.",
    modelSrc: "./public/3d/card-02-duplex-voice.png",
    modelLabel: "BLENDER 3D · 80MS ACOUSTIC CORE",
    steps: [
      "Quantizes main transformer layers to NF4 while keeping audio heads crisp for audible speech (-30.47 dBFS).",
      "Sustains B=2 synchronized shared-weight streams at 66.49 ms p95 / 11.37 GiB on one L4 GPU.",
      "Enforces a calibrated 20-frame injection spacing limiter so live context updates never spike deadlines.",
    ],
    proofLeft: "11/11 CUDA suite · 659.08 s",
    proofRight: "Offline Whisper ASR check",
  },
  {
    id: "03",
    chapter: "03 / EVIDENCE RUBRIC",
    accent: "bone",
    stat: "100% Cited",
    statSub: "Zero emotion, accent, or trait scoring",
    title: "Verbatim Evidence-Cited Rubric Scoring",
    desc: "Builds a structured rubric directly from your job description and discards any competency claim lacking exact candidate wording.",
    modelSrc: "./public/3d/card-03-evidence-rubric.png",
    modelLabel: "BLENDER 3D · CITATION RIG",
    steps: [
      "Parses your role description into reviewable competencies before the interview begins.",
      "Links every competency rating to exact candidate transcript quotes—unsupported claims are dropped.",
      "Keeps duplex final-answer scoring disabled until a verified heard-question ASR gate lands.",
    ],
    proofLeft: "Non-scoring acoustic boundary",
    proofRight: "59/59 Vitest verified",
  },
  {
    id: "04",
    chapter: "04 / AEAD VAULT",
    accent: "amber",
    stat: "0 Unsafe",
    statSub: "ChaCha20-Poly1305 + HKDF + zeroize",
    title: "Audited Vault & Local-First Privacy",
    desc: "Phase 1 hardening replaces legacy XOR with ChaCha20-Poly1305 AEAD, fail-closed SHA-256 HTTPS installs, and TTL context pruning.",
    modelSrc: "./public/3d/card-04-vault-privacy.png",
    modelLabel: "BLENDER 3D · AEAD VAULT SEAL",
    steps: [
      "Derives per-provider keys via HKDF-SHA256 with random 96-bit OS CSPRNG nonces and AAD provider binding.",
      "Wipes secret buffers with zeroize, writes atomically at 0600, and rejects tampered ciphertext or swapped AAD.",
      "Enforces mandatory 64-hex SHA-256 + HTTPS-only downloads in oi-installer and monotonic span TTLs.",
    ],
    proofLeft: "10/10 oi-vault adversarial tests",
    proofRight: "0 leaked secrets / 429 files",
  },
  {
    id: "05",
    chapter: "05 / SIX MODES",
    accent: "cobalt",
    stat: "6 Modes",
    statSub: "Loopback default · opt-in cloud consent",
    title: "Unified Local & Consent-Gated Cloud Router",
    desc: "Switches cleanly between local sequential, full-duplex NF4, hybrid fallback, and explicit opt-in cloud adapters with redaction.",
    modelSrc: "./public/3d/card-05-six-modes.png",
    modelLabel: "BLENDER 3D · 6-BLADE MODE SWITCH",
    steps: [
      "Preserves offline sequential Ollama + whisper.cpp + Piper intact for CPU-only laptops (695–735 MiB RSS).",
      "Requires explicit per-session cloud-audio consent before routing to OpenAI Realtime, Sarvam, or Gnani.",
      "Applies pattern redaction to external prompts and enforces fail-closed microphone echo-cancellation checks.",
    ],
    proofLeft: "124/124 pytest · 9/9 CPU runner",
    proofRight: "Sequential baseline intact",
  },
  {
    id: "06",
    chapter: "06 / IVY VISION",
    accent: "oxblood",
    stat: "$0.0025",
    statSub: "6/6 live clips in 79.7 s via Ivy MCP",
    title: "Interlatent Ivy Multimodal Visual Context",
    desc: "Connects live via OAuth 2.0 PKCE to Ivy v1.30.0 to extract visual screen-state spans and TypeSafe Jev QA for the voice engine.",
    modelSrc: "./public/3d/card-06-ivy-vision.png",
    modelLabel: "BLENDER 3D · VISUAL SPAN SLICER",
    steps: [
      "Computes observable brightness, motion energy, Canny edge density, and scene cuts across video clips.",
      "Runs TypeSafe Jev 1.14 QA (product visibility 0.88–0.93 on Open Interview demos vs 0.05 on benchmark).",
      "Exports non-scoring ContextUpdateContract JSON spans rate-limited to the 20-frame voice coordinator.",
    ],
    proofLeft: "Ivy job 867c03f48de1 · 0 fails",
    proofRight: "21/21 ivy_agent pytest",
  },
];

function renderWrappedCards(container, progressEl) {
  container.innerHTML = "";
  progressEl.innerHTML = "";

  FEATURE_CARDS.forEach((card, idx) => {
    const bar = document.createElement("button");
    bar.type = "button";
    bar.className = "story-bar" + (idx === 0 ? " active" : "");
    bar.setAttribute("aria-label", `Show card ${card.id}: ${card.title}`);
    bar.dataset.index = String(idx);
    progressEl.appendChild(bar);

    const art = document.createElement("article");
    art.className = "wrapped-card" + (idx === 0 ? " is-current" : "");
    art.dataset.accent = card.accent;
    art.dataset.index = String(idx);
    art.innerHTML = `
      <div class="card-ribbon mono">
        <span>${card.chapter}</span>
        <span>HOVER → 3D</span>
      </div>
      <div class="card-poster-head">
        <div class="card-big-stat">${card.stat}</div>
        <div class="mono" style="font-size:11px;color:var(--ink-muted);margin-bottom:10px;">${card.statSub}</div>
        <h3 class="card-title">${card.title}</h3>
        <p class="card-desc">${card.desc}</p>
      </div>
      <div class="card-3d-frame">
        <div class="dither-stage" data-dither-card>
          <canvas class="dither-layer" aria-hidden="true"></canvas>
          <img class="studio-layer" src="${card.modelSrc}" alt="Headless Blender 3D mockup: ${card.title}" loading="eager" />
        </div>
        <div class="card-3d-caption mono">
          <span>${card.modelLabel}</span>
          <span>BAYER 4×4</span>
        </div>
      </div>
      <ol class="how-steps">
        ${card.steps
          .map(
            (step, sIdx) =>
              `<li><span class="step-idx mono">0${sIdx + 1}</span><span>${step}</span></li>`
          )
          .join("")}
      </ol>
      <div class="card-proof mono">
        <span>${card.proofLeft}</span>
        <span>${card.proofRight}</span>
      </div>
    `;
    container.appendChild(art);
  });
}

function init() {
  const root = document.documentElement;
  const params = new URLSearchParams(window.location.search);
  const queryTheme = params.get("theme");
  const savedTheme =
    queryTheme === "obsidian" || queryTheme === "parchment"
      ? queryTheme
      : localStorage.getItem("oi-theme") || "obsidian";
  root.setAttribute("data-theme", savedTheme);

  const cardsContainer = document.getElementById("wrapped-cards");
  const progressContainer = document.getElementById("story-progress");
  if (cardsContainer && progressContainer) {
    renderWrappedCards(cardsContainer, progressContainer);
  }

  // Initialize Bayer 4x4 ordered-dither renderers for hero + all 6 Wrapped show-cards
  const ditherInstances = [];
  document.querySelectorAll("[data-dither-card]").forEach((stage) => {
    const canvas = stage.querySelector("canvas.dither-layer");
    const img = stage.querySelector("img.studio-layer");
    if (canvas && img) {
      ditherInstances.push(new DitherRenderer(canvas, img, { cellSize: 3 }));
    }
  });

  // Theme switcher synced with Rune UI screenshot & dither palettes
  const themeBtn = document.getElementById("theme-toggle");
  const runePreviewImg = document.getElementById("rune-preview-img");
  const runeThemeLabel = document.getElementById("rune-theme-label");

  function syncThemeUI() {
    const theme = root.getAttribute("data-theme") || "obsidian";
    if (themeBtn) {
      themeBtn.textContent = theme === "obsidian" ? "Theme: Studio Obsidian" : "Theme: Editorial Parchment";
    }
    if (runePreviewImg) {
      runePreviewImg.src =
        theme === "obsidian" ? "./public/rune-ui-obsidian.png" : "./public/rune-ui-parchment.png";
    }
    if (runeThemeLabel) {
      runeThemeLabel.textContent =
        theme === "obsidian" ? "STUDIO OBSIDIAN · VULKAN LAVAPIPE" : "EDITORIAL PARCHMENT · VULKAN LAVAPIPE";
    }
    ditherInstances.forEach((d) => d.refreshPalette());
  }
  syncThemeUI();

  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "obsidian" ? "parchment" : "obsidian";
      root.setAttribute("data-theme", next);
      localStorage.setItem("oi-theme", next);
      syncThemeUI();
    });
  }

  // Global Dither vs Full Cycles 3D toggle
  let forceStudio = params.get("view") === "studio";
  const ditherBtn = document.getElementById("dither-toggle");
  function syncStudioView() {
    document.querySelectorAll(".dither-stage").forEach((el) => {
      el.classList.toggle("reveal-studio", forceStudio);
    });
    if (ditherBtn) {
      ditherBtn.textContent = forceStudio ? "View: Blender 3D Studio" : "View: Bayer Dither";
    }
  }
  syncStudioView();
  if (ditherBtn) {
    ditherBtn.addEventListener("click", () => {
      forceStudio = !forceStudio;
      syncStudioView();
    });
  }

  // Wrapped Story Mode vs 6-Card Grid Mode
  let currentCard = 0;
  let storyMode = false;
  const modeGridBtn = document.getElementById("mode-grid");
  const modeStoryBtn = document.getElementById("mode-story");
  const storyNav = document.getElementById("story-nav");
  const prevBtn = document.getElementById("story-prev");
  const nextBtn = document.getElementById("story-next");

  function updateStoryIndex(nextIdx) {
    currentCard = (nextIdx + FEATURE_CARDS.length) % FEATURE_CARDS.length;
    document.querySelectorAll(".wrapped-card").forEach((el, i) => {
      el.classList.toggle("is-current", i === currentCard);
    });
    document.querySelectorAll(".story-bar").forEach((el, i) => {
      el.classList.toggle("active", i === currentCard);
      el.classList.toggle("seen", i < currentCard);
    });
  }

  function setMode(isStory) {
    storyMode = isStory;
    if (cardsContainer) cardsContainer.classList.toggle("story-mode", isStory);
    if (storyNav) storyNav.classList.toggle("visible", isStory);
    if (modeGridBtn) modeGridBtn.classList.toggle("btn-active", !isStory);
    if (modeStoryBtn) modeStoryBtn.classList.toggle("btn-active", isStory);
    updateStoryIndex(currentCard);
  }

  if (modeGridBtn) modeGridBtn.addEventListener("click", () => setMode(false));
  if (modeStoryBtn) modeStoryBtn.addEventListener("click", () => setMode(true));
  if (prevBtn) prevBtn.addEventListener("click", () => updateStoryIndex(currentCard - 1));
  if (nextBtn) nextBtn.addEventListener("click", () => updateStoryIndex(currentCard + 1));

  if (progressContainer) {
    progressContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".story-bar");
      if (!btn) return;
      if (!storyMode) setMode(true);
      updateStoryIndex(Number(btn.dataset.index || 0));
    });
  }

  window.addEventListener("keydown", (e) => {
    if (!storyMode) return;
    if (e.key === "ArrowRight") updateStoryIndex(currentCard + 1);
    if (e.key === "ArrowLeft") updateStoryIndex(currentCard - 1);
  });

  // Smooth reduced-motion-aware animation loop (~24 fps for crisp dither wave + duplex waveform)
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const waveCanvas = document.getElementById("duplex-wave-canvas");
  let lastTick = 0;

  function frame(now) {
    if (!reduceMotion && now - lastTick >= 42) {
      lastTick = now;
      const t = now * 0.001;
      if (!forceStudio) {
        for (const d of ditherInstances) d.draw(t);
      }
      if (waveCanvas) drawDuplexWaveStrip(waveCanvas, t);
    }
    requestAnimationFrame(frame);
  }

  if (waveCanvas) drawDuplexWaveStrip(waveCanvas, 0);
  if (!reduceMotion) requestAnimationFrame(frame);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
