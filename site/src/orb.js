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

// Directional stroke glyphs follow the local flow, inspired by yusen-dev/living-ascii.
export class AgentOrb {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.stateKey = "listening";
    this.phase = 0;
    this.turn = 0;
    this.motion = { ...AGENT_STATES.listening.weights };
    this.speed = AGENT_STATES.listening.waveSpeed;
    this.rotation = AGENT_STATES.listening.rotSpeed;
    this.points = [];
    // Stagger each latitude by half a cell so the poles stay as light as the equator.
    for (let row = 0; row < 72; row++) {
      const latitude = Math.PI * ((row + 0.5) / 72 - 0.5);
      const radius = Math.cos(latitude);
      const count = Math.round(184 * radius);
      for (let i = 0; i < count; i++) {
        this.points.push([latitude, radius, Math.sin(latitude), (i + (row % 2) / 2) * Math.PI * 2 / count]);
      }
    }
  }

  setState(state) {
    if (AGENT_STATES[state]) this.stateKey = state;
  }

  draw(time, dt) {
    const ctx = this.ctx;
    if (!ctx) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const bw = Math.round(width * dpr), bh = Math.round(height * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = getComputedStyle(this.canvas).color;

    const target = AGENT_STATES[this.stateKey];
    const blend = 1 - Math.exp(-dt * 2);
    for (const key of Object.keys(this.motion)) {
      this.motion[key] += (target.weights[key] - this.motion[key]) * blend;
    }
    this.speed += (target.waveSpeed - this.speed) * blend;
    this.rotation += (target.rotSpeed - this.rotation) * blend;
    this.phase += dt * this.speed * 0.55;
    this.turn += dt * this.rotation * 0.35;
    const { ripple, drape, moon } = this.motion;
    const radius = Math.min(width, height) * 0.416;
    const bands = Array.from({ length: 6 }, () => new Path2D());

    for (const [lat, ring, y, lon] of this.points) {
      const angle = lon + this.turn;
      const z = ring * Math.cos(angle);
      if (z < 0) continue;
      const x = ring * Math.sin(angle);
      const curl = lon * 2 + lat * 2.1 - this.phase * 0.45;
      const wave = lat * (8 + 5 * ripple) + 1.8 * Math.sin(curl) + this.phase;
      const crest = Math.cos(wave);
      const swell = 1 + ripple * .085 * crest + drape * .15 * Math.sin(curl + lat);
      const foldedY = y + ring * (.13 + drape * .21) * Math.sin(curl);
      const lean = -.26;
      const sx = width / 2 + radius * swell * (x - lean * foldedY);
      const sy = height / 2 - radius * swell * (foldedY + lean * x);
      // Break the surface into bright crests and quiet troughs, with raking side light.
      const light = .40 + .26 * x + .17 * y + .17 * z;
      const tone = Math.max(0, Math.min(.999, .10 + light * (.42 + moon * .35) + crest * (.32 + ripple * .12)));
      if (tone < .09) continue;
      const band = Math.floor(tone * bands.length);
      const slope = (.38 + drape * .38) * Math.cos(curl) + .48 * Math.sin(wave) - .19;
      const span = radius * (.003 + tone * .009);
      const dx = span * (.25 + .75 * z);
      const dy = span * (slope - x * y * .9);
      bands[band].moveTo(sx - dx, sy - dy);
      bands[band].lineTo(sx + dx, sy + dy);
    }

    ctx.lineCap = "round";
    // Shade with stroke weight and spacing, keeping the hero's ink colour uniform.
    ctx.globalAlpha = 1;
    for (let i = 0; i < bands.length; i++) {
      ctx.lineWidth = radius * (.0032 + i * .0014);
      ctx.stroke(bands[i]);
    }
    ctx.globalAlpha = 1;
  }
}
