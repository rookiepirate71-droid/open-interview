import { DotScreenLoop, initClickDitherWaves } from "./dither-wave.js";
import { FLUID_CARD_DATA, initFluidCards } from "./fluid-cards.js";
import { AgentOrb, AgentOrbController, ORB_STATES, getOrbStateMeta } from "./orb.js";

function init() {
  const root = document.documentElement;
  root.classList.add("js");
  const params = new URLSearchParams(window.location.search);
  const qTheme = params.get("theme");
  const initialTheme =
    qTheme === "rice" || qTheme === "sumi" ? qTheme : localStorage.getItem("oi-dr09-theme") || "rice";
  root.setAttribute("data-theme", initialTheme);

  // Global click-triggered Bayer dither waves on buttons, cards, and state pills
  initClickDitherWaves();

  // Build Rune Dither Fluid Cards with real headless Blender Cycles 360-degree 3D turntable models
  const cardsContainer = document.getElementById("wrapped-cards");
  const progressContainer = document.getElementById("story-progress");
  const fluidCards =
    cardsContainer && progressContainer ? initFluidCards(cardsContainer, progressContainer) : null;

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
    if (fluidCards) fluidCards.refreshTheme();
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

  // Bayer Dither vs Reveal All 3D Models toggle
  let forceStudio = params.get("view") === "studio";
  const ditherBtn = document.getElementById("dither-toggle");
  function syncStudioView() {
    if (fluidCards) fluidCards.setForceStudio(forceStudio);
    if (ditherBtn) {
      ditherBtn.textContent = forceStudio ? "3D Models" : "Fluid Dither";
    }
  }
  syncStudioView();
  if (ditherBtn) {
    ditherBtn.addEventListener("click", () => {
      forceStudio = !forceStudio;
      syncStudioView();
    });
  }

  // Story Deck vs 6-Card Grid toggle
  let currentCard = 0;
  let storyMode = false;
  const modeGridBtn = document.getElementById("mode-grid");
  const modeStoryBtn = document.getElementById("mode-story");
  const storyNav = document.getElementById("story-nav");
  const prevBtn = document.getElementById("story-prev");
  const nextBtn = document.getElementById("story-next");

  function updateStoryIndex(nextIdx) {
    currentCard = (nextIdx + FLUID_CARD_DATA.length) % FLUID_CARD_DATA.length;
    document.querySelectorAll(".fluid-card").forEach((el, i) => {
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

  // Unified reduced-motion-safe animation loop
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let prevTime = performance.now();
  let lastSlowTick = 0;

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
    if (fluidCards) fluidCards.step(dt, t);

    if (now - lastSlowTick >= 48) {
      lastSlowTick = now;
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
