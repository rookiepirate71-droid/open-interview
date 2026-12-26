import { DotScreenLoop, initClickDitherWaves } from "./dither-wave.js";
import { FLUID_CARD_DATA, initFluidCards } from "./fluid-cards.js";
import { AgentOrb, AgentOrbController } from "./orb.js";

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

  // Build liquid cards with the existing Blender model slots
  const cardsContainer = document.getElementById("wrapped-cards");
  const progressContainer = document.getElementById("story-progress");
  const fluidCards =
    cardsContainer && progressContainer ? initFluidCards(cardsContainer, progressContainer) : null;

  const orbCanvas = document.getElementById("agent-orb");
  const orb = orbCanvas ? new AgentOrb(orbCanvas) : null;
  const orbTitle = document.getElementById("orb-state-title");
  const orbController = new AgentOrbController(orb, {
    onChange: ({ label }) => { if (orbTitle) orbTitle.textContent = label; },
  });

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
    if (orb) orb.draw(0, 0);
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

  // Living halftone vs Reveal All 3D Models toggle
  let forceStudio = params.get("view") === "studio";
  const ditherBtn = document.getElementById("dither-toggle");
  function syncStudioView() {
    if (fluidCards) fluidCards.setForceStudio(forceStudio);
    if (ditherBtn) {
      ditherBtn.textContent = forceStudio ? "3D Models" : "Living ASCII";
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

  if (orb?.ctx) orbCanvas.parentElement.classList.add("has-ink");
  if (dotScreen) dotScreen.draw(1.2);

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.004, (now - prevTime) * 0.001));
    prevTime = now;
    const t = now * 0.001;

    if (now - lastAutoStepAt > 4500) {
      lastAutoStepAt = now;
      seqIdx = (seqIdx + 1) % PREVIEW_SEQUENCE.length;
      orbController.selectPreviewState(PREVIEW_SEQUENCE[seqIdx], { manual: false });
    }

    if (orb) orb.draw(t, dt);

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
