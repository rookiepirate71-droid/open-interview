/**
 * Single living 3D Fibonacci geodesic halftone point-cloud Agent Orb.
 * Smoothly blends Moon (directional lunar crescent), Ripple (acoustic wave bands),
 * and Drape (fluid hanging silk cloth) physics in real time as Open Interview
 * cycles through its live model states of mind and action.
 */

const AGENT_STATES = {
  idle: {
    label: "Idle",
    detail: "Loopback ready, zero network egress, awaiting voice session",
    weights: { moon: 0.86, ripple: 0.04, drape: 0.10 },
    rotSpeed: 0.26,
    pulseAmp: 0.025,
    waveFreq: 3.2,
    waveSpeed: 1.3,
    dotScale: 1.02,
    lightAngle: 0.58,
  },
  listening: {
    label: "Listening",
    detail: "Capturing 24 kHz PCM frames, AEC gate verified, 80 ms cadence",
    weights: { moon: 0.22, ripple: 0.72, drape: 0.06 },
    rotSpeed: 0.48,
    pulseAmp: 0.072,
    waveFreq: 6.8,
    waveSpeed: 3.1,
    dotScale: 1.15,
    lightAngle: 0.24,
  },
  thinking: {
    label: "Thinking",
    detail: "NF4 transformer step, 59.38 ms p95, 9.84 GiB NVML peak",
    weights: { moon: 0.18, ripple: 0.22, drape: 0.60 },
    rotSpeed: 0.72,
    pulseAmp: 0.055,
    waveFreq: 8.4,
    waveSpeed: 3.8,
    dotScale: 1.08,
    lightAngle: -0.32,
  },
  speaking: {
    label: "Speaking",
    detail: "Full-duplex speech stream active, -30.47 dBFS post-injection",
    weights: { moon: 0.10, ripple: 0.52, drape: 0.38 },
    rotSpeed: 0.42,
    pulseAmp: 0.092,
    waveFreq: 5.4,
    waveSpeed: 3.5,
    dotScale: 1.22,
    lightAngle: 0.08,
  },
  barge_in: {
    label: "Barge-In",
    detail: "200 ms interruption pivot, 20-frame injection cooldown active",
    weights: { moon: 0.05, ripple: 0.88, drape: 0.07 },
    rotSpeed: 1.25,
    pulseAmp: 0.125,
    waveFreq: 10.6,
    waveSpeed: 5.8,
    dotScale: 1.25,
    lightAngle: -0.62,
  },
  citing: {
    label: "Citing",
    detail: "Binding competency score to exact candidate quote, unsupported claims dropped",
    weights: { moon: 0.62, ripple: 0.12, drape: 0.26 },
    rotSpeed: 0.34,
    pulseAmp: 0.036,
    waveFreq: 7.0,
    waveSpeed: 1.9,
    dotScale: 1.12,
    lightAngle: 0.84,
  },
};

export const ORB_STATES = Object.keys(AGENT_STATES);
export function getOrbStateMeta(key) {
  return AGENT_STATES[key] || AGENT_STATES.listening;
}

/**
 * Normalizes a runtime state event from oi-voice-core or authenticated voice_app/server.py
 * (e.g., { state: "barge_in", reason: "explicit_interruption", source: "session" }).
 * Returns null if the event does not specify a valid runtime state.
 */
export function normalizeRuntimeStateEvent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rawState = String(raw.state || raw.model_state || "").trim().toLowerCase();
  const alias = rawState === "bargein" || rawState === "barge-in" ? "barge_in" : rawState;
  if (!AGENT_STATES[alias]) return null;
  return {
    state: alias,
    reason: typeof raw.reason === "string" && raw.reason.trim() ? raw.reason.trim() : null,
    source: raw.source === "session" ? "session" : "preview",
    frameIndex: typeof raw.frame_index === "number" ? raw.frame_index : null,
    version: typeof raw.version === "number" ? raw.version : null,
  };
}

/**
 * Event-driven controller binding the single AgentOrb to real authenticated session transitions.
 * - On static GitHub Pages, runs explicitly in `static_preview` mode (never claims live model activity).
 * - As soon as any real session event (`source: "session"`) arrives via `applyRuntimeEvent()`
 *   or an authenticated loopback poller (`connectAuthenticatedSession()`), preview cycling stops
 *   permanently for that session and the orb responds exclusively to live model transitions.
 */
export class AgentOrbController {
  constructor(orb, { onChange } = {}) {
    this.orb = orb;
    this.onChange = typeof onChange === "function" ? onChange : () => {};
    this.mode = "static_preview"; // "static_preview" | "preview_manual" | "live_session"
    this.stateKey = orb ? orb.stateKey : "listening";
    this.lastEvent = null;
    this._pollHandle = null;
  }

  getBadgeLabel() {
    if (this.mode === "live_session") return "Live session";
    if (this.mode === "preview_manual") return "Preview state";
    return "Static preview";
  }

  selectPreviewState(stateKey, { manual = false } = {}) {
    if (!AGENT_STATES[stateKey]) return false;
    // Never let a static timer overwrite an active live session!
    if (this.mode === "live_session" && !manual) return false;
    if (this.mode !== "live_session") {
      this.mode = manual ? "preview_manual" : "static_preview";
    }
    this.stateKey = stateKey;
    if (this.orb) this.orb.setState(stateKey);
    const meta = getOrbStateMeta(stateKey);
    this.onChange({
      state: stateKey,
      label: meta.label,
      detail: this.mode === "live_session" ? meta.detail : `Preview: ${meta.detail}`,
      badge: this.getBadgeLabel(),
      mode: this.mode,
    });
    return true;
  }

  /**
   * Drives the orb directly from a real runtime model-state event (oi-voice-core / voice_app).
   * Disables static timer cycling and switches the controller to `live_session` mode.
   */
  applyRuntimeEvent(rawEvent) {
    const ev = normalizeRuntimeStateEvent(rawEvent);
    if (!ev) return false;
    this.mode = "live_session";
    this.stateKey = ev.state;
    this.lastEvent = ev;
    if (this.orb) this.orb.setState(ev.state);
    const meta = getOrbStateMeta(ev.state);
    const detail = ev.reason ? `${meta.detail} (${ev.reason.replaceAll("_", " ")})` : meta.detail;
    this.onChange({
      state: ev.state,
      label: meta.label,
      detail,
      badge: this.getBadgeLabel(),
      mode: this.mode,
      event: ev,
    });
    return true;
  }

  /**
   * Connects to an authenticated local loopback voice_app session (`GET /api/sessions/<id>/state`)
   * using caller-supplied credentials (sessionId, readToken, userId). Never calls unauthenticated endpoints.
   */
  connectAuthenticatedSession({ baseUrl, sessionId, readToken, userId, pollMs = 250, fetchImpl = globalThis.fetch }) {
    this.disconnectSession();
    if (!baseUrl || !sessionId || !readToken || !userId || typeof fetchImpl !== "function") {
      return false;
    }
    const cleanBase = String(baseUrl).replace(/\/+$/, "");
    const url = `${cleanBase}/api/sessions/${encodeURIComponent(sessionId)}/state`;
    const poll = async () => {
      try {
        const resp = await fetchImpl(url, {
          method: "GET",
          headers: {
            "X-Session-Read-Token": readToken,
            "X-User-Id": userId,
          },
        });
        if (!resp.ok) return;
        const data = await resp.json();
        if (data && data.latest_event) {
          this.applyRuntimeEvent({ ...data.latest_event, source: "session" });
        } else if (data && data.model_state) {
          this.applyRuntimeEvent({
            state: data.model_state,
            reason: data.reason,
            frame_index: data.frame_index,
            version: data.version,
            source: "session",
          });
        }
      } catch {
        // Keep last verified session state if loopback poll transiently drops.
      }
    };
    void poll();
    this._pollHandle = setInterval(poll, Math.max(100, pollMs));
    return true;
  }

  disconnectSession() {
    if (this._pollHandle) {
      clearInterval(this._pollHandle);
      this._pollHandle = null;
    }
  }
}

function buildFibonacciSphere(count) {
  const pts = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    pts.push({
      x: Math.cos(theta) * radius,
      y,
      z: Math.sin(theta) * radius,
      phi: Math.acos(Math.max(-1, Math.min(1, y))),
      theta: theta % (Math.PI * 2),
    });
  }
  return pts;
}

function lerp(a, b, k) {
  return a + (b - a) * k;
}

export class AgentOrb {
  constructor(canvas, { pointCount = 1500, interactive = true } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.stateKey = "listening";
    this.pts = buildFibonacciSphere(pointCount);

    const init = AGENT_STATES.listening;
    // Live smoothly blended physics parameters
    this.wMoon = init.weights.moon;
    this.wRipple = init.weights.ripple;
    this.wDrape = init.weights.drape;
    this.rotSpeed = init.rotSpeed;
    this.pulseAmp = init.pulseAmp;
    this.waveFreq = init.waveFreq;
    this.waveSpeed = init.waveSpeed;
    this.dotScale = init.dotScale;
    this.lightAngle = init.lightAngle;

    this.rotY = 0;
    this.wavePhase = 0;
    this.tiltX = 0.20;
    this.targetTiltX = 0.20;
    this.burst = 0;

    if (interactive) {
      canvas.addEventListener("pointermove", (e) => {
        const rect = canvas.getBoundingClientRect();
        const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 0.85;
        this.targetTiltX = 0.20 + ny;
      });
      canvas.addEventListener("pointerleave", () => {
        this.targetTiltX = 0.20;
      });
    }
  }

  setState(stateKey) {
    if (AGENT_STATES[stateKey]) {
      this.stateKey = stateKey;
      this.burst = 1.0;
    }
  }

  draw(tSec, dtSec) {
    const ctx = this.ctx;
    if (!ctx) return;
    const target = AGENT_STATES[this.stateKey] || AGENT_STATES.listening;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = this.canvas.clientWidth || 320;
    const cssH = this.canvas.clientHeight || 320;
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Smooth exponential blending across Moon / Ripple / Drape weights + motion params
    const blend = 1 - Math.exp(-dtSec * 2.6);
    // Gentle autonomous organic micro-drift across morphologies even inside a steady state
    const driftMoon = 0.08 * Math.sin(tSec * 0.37);
    const driftRipple = 0.08 * Math.sin(tSec * 0.43 + 2.1);
    const driftDrape = 0.08 * Math.sin(tSec * 0.31 + 4.2);

    const tm = Math.max(0, target.weights.moon + driftMoon);
    const tr = Math.max(0, target.weights.ripple + driftRipple);
    const td = Math.max(0, target.weights.drape + driftDrape);
    const tSum = Math.max(0.001, tm + tr + td);

    this.wMoon = lerp(this.wMoon, tm / tSum, blend);
    this.wRipple = lerp(this.wRipple, tr / tSum, blend);
    this.wDrape = lerp(this.wDrape, td / tSum, blend);

    this.rotSpeed = lerp(this.rotSpeed, target.rotSpeed, blend);
    this.pulseAmp = lerp(this.pulseAmp, target.pulseAmp, blend);
    this.waveFreq = lerp(this.waveFreq, target.waveFreq, blend);
    this.waveSpeed = lerp(this.waveSpeed, target.waveSpeed, blend);
    this.dotScale = lerp(this.dotScale, target.dotScale, blend);
    this.lightAngle = lerp(this.lightAngle, target.lightAngle, blend);

    this.rotY += dtSec * this.rotSpeed;
    this.wavePhase += dtSec * this.waveSpeed;
    this.tiltX += (this.targetTiltX - this.tiltX) * Math.min(1, dtSec * 5);
    this.burst = Math.max(0, this.burst - dtSec * 1.9);

    const cs = getComputedStyle(document.documentElement);
    const dotColor = (cs.getPropertyValue("--orb-dot") || "#f3eee2").trim();
    const dimColor = (cs.getPropertyValue("--orb-dim") || "#3a3a3a").trim();
    const coreBg = (cs.getPropertyValue("--orb-core") || "#181818").trim();

    const cx = cssW * 0.5;
    const cy = cssH * 0.5;
    const R = Math.min(cssW, cssH) * 0.39;

    // Subtle matte sphere silhouette (fades out gently as drape increases)
    const coreAlpha = Math.max(0, 1 - this.wDrape * 0.85);
    if (coreAlpha > 0.05) {
      ctx.save();
      ctx.globalAlpha = coreAlpha;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.96, 0, Math.PI * 2);
      ctx.fillStyle = coreBg;
      ctx.fill();
      ctx.restore();
    }

    const cyR = Math.cos(this.rotY);
    const syR = Math.sin(this.rotY);
    const cxT = Math.cos(this.tiltX);
    const sxT = Math.sin(this.tiltX);

    const la = this.lightAngle + Math.sin(tSec * 0.32) * 0.28;
    const lx = Math.cos(la);
    const ly = -0.22;
    const lz = Math.sin(la) + 0.55;
    const lLen = Math.hypot(lx, ly, lz);
    const nlx = lx / lLen;
    const nly = ly / lLen;
    const nlz = lz / lLen;

    const projected = [];
    for (let i = 0; i < this.pts.length; i++) {
      const p = this.pts[i];

      // 1. Moon geometry (subtle radial breathing)
      const moonRadial = 1 + this.pulseAmp * 0.35 * Math.sin(p.phi * 3.0 - this.wavePhase * 0.45);
      const mx = p.x * moonRadial;
      const my = p.y * moonRadial;
      const mz = p.z * moonRadial;

      // 2. Ripple geometry (travelling acoustic spherical rings)
      const wave = Math.sin(p.phi * (this.waveFreq + 1.8) - this.wavePhase + Math.cos(p.theta * 3) * 0.55);
      const rippleRadial = 1 + (this.pulseAmp + 0.055) * wave;
      const rpx = p.x * rippleRadial;
      const rpy = p.y * rippleRadial;
      const rpz = p.z * rippleRadial;
      const rippleInt = 0.14 + 0.86 * Math.pow(Math.max(0, 0.5 + 0.5 * wave), 1.35);

      // 3. Drape geometry (hanging undulating cloth skirt)
      const lower = Math.max(0, -p.y);
      const skirt = Math.pow(lower, 1.42);
      const fold =
        Math.sin(p.theta * 5.0 + this.wavePhase * 0.65) * 0.18 +
        Math.cos(p.theta * 3.0 - this.wavePhase * 0.42) * 0.12;
      const flare = 1.0 + skirt * (0.20 + fold);
      const dx = p.x * flare;
      const dy = p.y * (1.0 - skirt * 0.25) + skirt * fold * 0.44;
      const dz = p.z * flare;
      const drapeInt = 0.22 + 0.78 * Math.max(0, 0.54 - dy * 0.45 + fold * 1.45);

      // Continuous 3-way blended coordinates + state-change burst ripple
      const burstScale = 1 + this.burst * 0.055 * Math.sin(p.phi * 8 - this.burst * 6);
      const px = (mx * this.wMoon + rpx * this.wRipple + dx * this.wDrape) * burstScale;
      const py = (my * this.wMoon + rpy * this.wRipple + dy * this.wDrape) * burstScale;
      const pz = (mz * this.wMoon + rpz * this.wRipple + dz * this.wDrape) * burstScale;

      // Rotate Y then tilt X
      const rx = px * cyR + pz * syR;
      const rz0 = -px * syR + pz * cyR;
      const ry = py * cxT - rz0 * sxT;
      const rz = py * sxT + rz0 * cxT;

      if (rz < -0.22 && this.wDrape < 0.35) continue;

      const ndotl = rx * nlx + ry * nly + rz * nlz;
      const moonInt = Math.max(0.05, Math.min(1, ndotl * 1.15 + 0.07 * wave));
      const frontBoost = 0.44 + 0.56 * Math.max(0, rz);

      const intensity = Math.max(
        0.05,
        Math.min(
          1,
          moonInt * this.wMoon +
            rippleInt * frontBoost * this.wRipple +
            drapeInt * frontBoost * this.wDrape
        )
      );

      const persp = 2.85 / (2.85 - rz * 0.75);
      const sx = cx + rx * R * persp;
      const sy = cy - ry * R * persp;
      const dotR = Math.max(0.55, (0.62 + intensity * 1.75) * this.dotScale * (R / 118));
      projected.push({ sx, sy, rz, dotR, intensity });
    }

    projected.sort((a, b) => a.rz - b.rz);

    for (let i = 0; i < projected.length; i++) {
      const d = projected[i];
      ctx.beginPath();
      ctx.arc(d.sx, d.sy, d.dotR, 0, Math.PI * 2);
      if (d.intensity > 0.20) {
        ctx.fillStyle = dotColor;
        ctx.globalAlpha = Math.min(1, 0.26 + d.intensity * 0.80);
      } else {
        ctx.fillStyle = dimColor;
        ctx.globalAlpha = 0.38;
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
