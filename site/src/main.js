import { DitherRenderer } from "./dither.js";
import { DotScreenLoop, initClickDitherWaves } from "./dither-wave.js";
import { AgentOrb, AgentOrbController, ORB_STATES, getOrbStateMeta } from "./orb.js";

const FEATURE_CARDS = [
  {
    id: "01",
    chapter: "01 · Rune Desktop",
    tone: "sumi",
    stat: "34 / 34",
    statSub: "Rust tests · 0 unsafe · 0 Electron",
    title: "Native Rust Rune Desktop",
    desc: "Replaces the Electron shell with six memory-safe Rust crates rendered directly over Vulkan/wgpu.",
    modelSrc: "./public/3d/card-01-rune-desktop.png",
    steps: [
      "Routes default dev, build, start, and package scripts through run-rune-desktop.mjs.",
      "Draws six native screens in Rice Paper and Sumi Ink without Chromium memory overhead.",
      "Verifies signed SHA-256 .tar.gz updates over HTTP with tamper rejection and .bak rollback.",
    ],
    proofLeft: "34/34 Cargo · 0 clippy",
    proofRight: "Release v0.2.0-rune",
  },
  {
    id: "02",
    chapter: "02 · Duplex Voice",
    tone: "cotton",
    stat: "9.84 GiB",
    statSub: "59.38 ms p95 on single NVIDIA L4",
    title: "Continuous NF4 Full-Duplex Core",
    desc: "CPU-first 4-bit NormalFloat quantization streams 80 ms full-duplex frames inside a 15 GiB cap.",
    modelSrc: "./public/3d/card-02-duplex-voice.png",
    steps: [
      "Quantizes main transformer layers to NF4 while keeping audio output heads full precision.",
      "Sustains B=2 synchronized shared-weight streams at 66.49 ms p95 and 11.37 GiB.",
      "Guards frame pacing with a 20-frame injection spacing limiter so live context never stalls audio.",
    ],
    proofLeft: "11/11 CUDA suite · 659 s",
    proofRight: "Offline Whisper verified",
  },
  {
    id: "03",
    chapter: "03 · Evidence Rubric",
    tone: "graphite",
    stat: "100% Cited",
    statSub: "Zero emotion, accent, or trait scoring",
    title: "Verbatim Evidence-Cited Scoring",
    desc: "Builds structured competencies from your job posting and drops any claim lacking a verbatim quote.",
    modelSrc: "./public/3d/card-03-evidence-rubric.png",
    steps: [
      "Converts role requirements into an editable, transparent rubric before recording starts.",
      "Binds every competency mark directly to exact candidate words in the transcript.",
      "Keeps duplex final-answer scoring fail-closed until a verified heard-question ASR gate lands.",
    ],
    proofLeft: "Non-scoring acoustic boundary",
    proofRight: "59/59 Vitest verified",
  },
  {
    id: "04",
    chapter: "04 · AEAD Vault",
    tone: "cotton",
    stat: "0 Unsafe",
    statSub: "ChaCha20-Poly1305 · HKDF-SHA256 · zeroize",
    title: "Audited Vault & Local Loopback",
    desc: "Phase 1 hardening replaces legacy XOR with audited AEAD encryption, mandatory SHA-256, and span TTLs.",
    modelSrc: "./public/3d/card-04-vault-privacy.png",
    steps: [
      "Derives per-provider keys with HKDF-SHA256, random 96-bit OS nonces, and AAD provider binding.",
      "Wipes plaintext buffers with zeroize, writes atomically at 0600, and rejects swapped AAD.",
      "Enforces 64-hex SHA-256 and HTTPS-only DirectFile downloads in oi-installer.",
    ],
    proofLeft: "10/10 adversarial tests",
    proofRight: "0 leaks / 429 files",
  },
  {
    id: "05",
    chapter: "05 · Six Modes",
    tone: "sumi",
    stat: "6 Modes",
    statSub: "Loopback default · opt-in cloud consent",
    title: "Unified Local & Opt-In Cloud Router",
    desc: "Preserves offline Ollama + whisper.cpp + Piper alongside full-duplex NF4 and consent-gated cloud APIs.",
    modelSrc: "./public/3d/card-05-six-modes.png",
    steps: [
      "Runs offline sequential speech on CPU laptops near 695–735 MiB RSS with zero egress.",
      "Requires explicit per-session cloud consent before calling OpenAI Realtime, Sarvam, or Gnani.",
      "Redacts external system prompts and fails closed when browser echo cancellation drops.",
    ],
    proofLeft: "124/124 pytest · 9/9 CPU",
    proofRight: "Sequential baseline intact",
  },
  {
    id: "06",
    chapter: "06 · Ivy Vision",
    tone: "graphite",
    stat: "$0.0025",
    statSub: "6/6 live clips in 79.7 s via Ivy MCP",
    title: "Interlatent Ivy Visual Context",
    desc: "Extracts observable screen-state spans and TypeSafe Jev QA for the duplex runtime without scoring traits.",
    modelSrc: "./public/3d/card-06-ivy-vision.png",
    steps: [
      "Measures brightness, motion energy, Canny edge density, and scene cuts across clips.",
      "Scores UI readability and product visibility via TypeSafe Jev 1.14 (0.88–0.93 vs 0.05 control).",
      "Exports non-scoring ContextUpdateContract JSON spans rate-limited to 20-frame cadence.",
    ],
    proofLeft: "Ivy job 867c03f48de1",
    proofRight: "21/21 ivy_agent tests",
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
    art.dataset.tone = card.tone;
    art.dataset.index = String(idx);
    art.innerHTML = `
      <div class="card-ribbon mono">
        <span>${card.chapter}</span>
        <span>Hover for 3D</span>
      </div>
      <div class="card-poster-head">
        <div class="card-big-stat">${card.stat}</div>
        <div class="card-stat-sub mono">${card.statSub}</div>
        <h3 class="card-title">${card.title}</h3>
        <p class="card-desc">${card.desc}</p>
      </div>
      <div class="card-3d-frame">
        <div class="dither-stage" data-dither-card>
          <canvas class="dither-layer" aria-hidden="true"></canvas>
          <img class="studio-layer" src="${card.modelSrc}" alt="Headless Blender 3D render: ${card.title}" loading="eager" />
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
  const qTheme = params.get("theme");
  const initialTheme =
    qTheme === "rice" || qTheme === "sumi" ? qTheme : localStorage.getItem("oi-dr09-theme") || "rice";
  root.setAttribute("data-theme", initialTheme);

  // Global click-triggered Bayer dither waves on all buttons, cards, and state pills
  initClickDitherWaves();

  // Build Wrapped feature show-cards
  const cardsContainer = document.getElementById("wrapped-cards");
  const progressContainer = document.getElementById("story-progress");
  if (cardsContainer && progressContainer) {
    renderWrappedCards(cardsContainer, progressContainer);
  }

  // Bayer 4x4 ordered-dither renderers over the 6 DR 09-A/B Blender 3D sculptures
  const ditherInstances = [];
  document.querySelectorAll("[data-dither-card]").forEach((stage) => {
    const canvas = stage.querySelector("canvas.dither-layer");
    const img = stage.querySelector("img.studio-layer");
    if (canvas && img) {
      ditherInstances.push(new DitherRenderer(canvas, img, { cellSize: 3 }));
    }
  });

  // Single morphing Agent Orb: driven by real session events (`oi:model-state` or authenticated
  // loopback session) when connected, and clearly labeled `Static preview` on static GitHub Pages.
  const orbCanvas = document.getElementById("agent-orb");
  const orb = orbCanvas ? new AgentOrb(orbCanvas, { pointCount: 1500, interactive: true }) : null;

  const orbTitle = document.getElementById("orb-state-title");
  const orbDetail = document.getElementById("orb-state-detail");
  const orbBadge = document.getElementById("orb-live-badge");
  const pillContainer = document.getElementById("orb-state-pills");
  const orbStageBtn = document.getElementById("orb-stage-btn");
  let lastManualPickAt = 0;

  const orbController = new AgentOrbController(orb, {
    onChange: ({ state, label, detail, badge }) => {
      if (orbTitle) orbTitle.textContent = label;
      if (orbDetail) orbDetail.textContent = detail;
      if (orbBadge) orbBadge.textContent = badge;
      if (pillContainer) {
        pillContainer.querySelectorAll(".state-pill").forEach((b) => {
          const on = b.dataset.state === state;
          b.classList.toggle("active", on);
          b.setAttribute("aria-pressed", String(on));
        });
      }
    },
  });

  // Expose runtime hook for authenticated desktop/gateway embeds to push real model-state events
  window.__openInterviewOrb = orbController;
  window.addEventListener("oi:model-state", (e) => {
    if (e && e.detail) orbController.applyRuntimeEvent({ ...e.detail, source: "session" });
  });

  if (pillContainer) {
    ORB_STATES.forEach((key) => {
      const meta = getOrbStateMeta(key);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "state-pill" + (key === orbController.stateKey ? " active" : "");
      btn.dataset.state = key;
      btn.textContent = meta.label;
      btn.setAttribute("aria-pressed", String(key === orbController.stateKey));
      btn.addEventListener("click", () => {
        lastManualPickAt = performance.now();
        orbController.selectPreviewState(key, { manual: true });
      });
      pillContainer.appendChild(btn);
    });
  }

  if (orbStageBtn) {
    orbStageBtn.addEventListener("click", () => {
      lastManualPickAt = performance.now();
      const nextIdx = (ORB_STATES.indexOf(orbController.stateKey) + 1) % ORB_STATES.length;
      orbController.selectPreviewState(ORB_STATES[nextIdx], { manual: true });
    });
  }

  // Static preview sequence (runs ONLY while no live session is attached)
  const PREVIEW_SEQUENCE = ["listening", "thinking", "speaking", "barge_in", "citing", "idle"];
  let seqIdx = 0;
  let lastAutoStepAt = performance.now();

  // Seamless 10s dreamy Dot Screen canvas behind the fofr archival poster footer
  const footerDotCanvas = document.getElementById("footer-dot-screen");
  const dotScreen = footerDotCanvas ? new DotScreenLoop(footerDotCanvas, { periodSec: 10.0, spacing: 11 }) : null;

  // Theme toggle (DR 09-A Rice Paper <-> DR 09-B Sumi Ink)
  const themeBtn = document.getElementById("theme-toggle");
  const runePreviewImg = document.getElementById("rune-preview-img");
  const runeThemeLabel = document.getElementById("rune-theme-label");

  function syncThemeUI() {
    const theme = root.getAttribute("data-theme") || "rice";
    if (themeBtn) {
      themeBtn.textContent = theme === "rice" ? "Rice Paper" : "Sumi Ink";
    }
    if (runePreviewImg) {
      runePreviewImg.src =
        theme === "rice" ? "./public/rune-ui-parchment.png" : "./public/rune-ui-obsidian.png";
    }
    if (runeThemeLabel) {
      runeThemeLabel.textContent =
        theme === "rice" ? "Rice Paper, Vulkan Lavapipe" : "Sumi Ink, Vulkan Lavapipe";
    }
    ditherInstances.forEach((d) => d.refreshPalette());
  }
  syncThemeUI();

  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "rice" ? "sumi" : "rice";
      root.setAttribute("data-theme", next);
      localStorage.setItem("oi-dr09-theme", next);
      syncThemeUI();
    });
  }

  // Bayer Dither vs Full Cycles 3D Studio toggle
  let forceStudio = params.get("view") === "studio";
  const ditherBtn = document.getElementById("dither-toggle");
  function syncStudioView() {
    document.querySelectorAll(".dither-stage").forEach((el) => {
      el.classList.toggle("reveal-studio", forceStudio);
    });
    if (ditherBtn) {
      ditherBtn.textContent = forceStudio ? "3D Studio" : "Bayer Dither";
    }
  }
  syncStudioView();
  if (ditherBtn) {
    ditherBtn.addEventListener("click", () => {
      forceStudio = !forceStudio;
      syncStudioView();
    });
  }

  // Wrapped Story Deck vs 6-Card Grid toggle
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

  // Poster Lightbox modal
  const lightbox = document.getElementById("poster-lightbox");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxTitle = document.getElementById("lightbox-title");
  const lightboxClose = document.getElementById("lightbox-close");

  document.querySelectorAll(".poster-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!lightbox || !lightboxImg) return;
      lightboxImg.src = btn.dataset.posterSrc || "";
      if (lightboxTitle) lightboxTitle.textContent = btn.dataset.posterTitle || "";
      lightbox.classList.add("open");
    });
  });

  function closeLightbox() {
    if (lightbox) lightbox.classList.remove("open");
  }
  if (lightboxClose) lightboxClose.addEventListener("click", closeLightbox);
  if (lightbox) {
    lightbox.addEventListener("click", (e) => {
      if (e.target === lightbox) closeLightbox();
    });
  }

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeLightbox();
    if (!storyMode) return;
    if (e.key === "ArrowRight") updateStoryIndex(currentCard + 1);
    if (e.key === "ArrowLeft") updateStoryIndex(currentCard - 1);
  });

  // Unified reduced-motion-safe render loop
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let prevTime = performance.now();
  let lastSlowTick = 0;

  // Initial static paint so screenshots & reduced-motion users see crisp graphics immediately
  if (orb) orb.draw(1.2, 0.016);
  if (dotScreen) dotScreen.draw(1.2);

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.004, (now - prevTime) * 0.001));
    prevTime = now;
    const t = now * 0.001;

    if (
      orbController.mode !== "live_session" &&
      now - lastManualPickAt > 10000 &&
      now - lastAutoStepAt > 4500
    ) {
      lastAutoStepAt = now;
      seqIdx = (seqIdx + 1) % PREVIEW_SEQUENCE.length;
      orbController.selectPreviewState(PREVIEW_SEQUENCE[seqIdx], { manual: false });
    }

    if (orb) orb.draw(t, dt);

    if (now - lastSlowTick >= 48) {
      lastSlowTick = now;
      if (!forceStudio) {
        for (const d of ditherInstances) d.draw(t);
      }
      if (dotScreen) dotScreen.draw(t);
    }
    requestAnimationFrame(frame);
  }

  if (!reduceMotion) requestAnimationFrame(frame);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
