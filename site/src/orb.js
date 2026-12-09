/**
 * Interactive 3D Fibonacci Geodesic Halftone Point-Cloud Orb ("Agent State of Mind").
 * Modeled after Moon / Ripple / Drape halftone dot spheres in DR 09-A Rice Paper (#F3EEE2)
 * and DR 09-B Sumi Ink (#121212). Zero external 3D runtime required.
 */

const AGENT_STATES = {
  idle: {
    label: "Idle",
    detail: "Loopback ready · 0 network egress · awaiting voice session",
    rotSpeed: 0.28,
    pulseAmp: 0.02,
    waveFreq: 3.0,
    waveSpeed: 1.2,
    dotScale: 1.0,
    lightAngle: 0.55,
  },
  listening: {
    label: "Listening",
    detail: "Capturing 24 kHz PCM frames · AEC gate verified · 80 ms cadence",
    rotSpeed: 0.52,
    pulseAmp: 0.065,
    waveFreq: 6.5,
    waveSpeed: 3.0,
    dotScale: 1.18,
    lightAngle: 0.25,
  },
  thinking: {
    label: "Thinking",
    detail: "NF4 transformer step · 59.38 ms p95 · 9.84 GiB NVML peak",
    rotSpeed: 0.95,
    pulseAmp: 0.045,
    waveFreq: 9.0,
    waveSpeed: 4.4,
    dotScale: 1.08,
    lightAngle: -0.35,
  },
  speaking: {
    label: "Speaking",
    detail: "Full-duplex output stream active · -30.47 dBFS post-injection",
    rotSpeed: 0.45,
    pulseAmp: 0.09,
    waveFreq: 5.0,
    waveSpeed: 3.6,
    dotScale: 1.24,
    lightAngle: 0.05,
  },
  barge_in: {
    label: "Barge-In",
    detail: "200 ms interruption pivot · 20-frame injection cooldown guarded",
    rotSpeed: 1.35,
    pulseAmp: 0.13,
    waveFreq: 11.0,
    waveSpeed: 6.2,
    dotScale: 1.28,
    lightAngle: -0.65,
  },
  citing: {
    label: "Citing",
    detail: "Binding competency score to verbatim quote · unsupported claims dropped",
    rotSpeed: 0.36,
    pulseAmp: 0.035,
    waveFreq: 7.5,
    waveSpeed: 2.0,
    dotScale: 1.12,
    lightAngle: 0.82,
  },
};

export const ORB_STATES = Object.keys(AGENT_STATES);
export function getOrbStateMeta(key) {
  return AGENT_STATES[key] || AGENT_STATES.idle;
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

export class AgentOrb {
  constructor(canvas, { morphology = "moon", pointCount = 1150, interactive = true } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.morphology = morphology;
    this.stateKey = "idle";
    this.pts = buildFibonacciSphere(pointCount);
    this.rotY = 0;
    this.tiltX = 0.22;
    this.targetTiltX = 0.22;
    this.burst = 0;
    if (interactive) {
      canvas.addEventListener("pointermove", (e) => {
        const rect = canvas.getBoundingClientRect();
        const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 0.9;
        this.targetTiltX = 0.22 + ny;
      });
      canvas.addEventListener("pointerleave", () => {
        this.targetTiltX = 0.22;
      });
    }
  }

  setState(stateKey) {
    if (AGENT_STATES[stateKey]) {
      this.stateKey = stateKey;
      this.burst = 1.0;
    }
  }

  setMorphology(morph) {
    this.morphology = morph;
    this.burst = 0.8;
  }

  draw(tSec, dtSec) {
    const ctx = this.ctx;
    if (!ctx) return;
    const st = AGENT_STATES[this.stateKey] || AGENT_STATES.idle;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = this.canvas.clientWidth || 240;
    const cssH = this.canvas.clientHeight || 240;
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    this.rotY += dtSec * st.rotSpeed;
    this.tiltX += (this.targetTiltX - this.tiltX) * Math.min(1, dtSec * 6);
    this.burst = Math.max(0, this.burst - dtSec * 2.2);

    const cs = getComputedStyle(document.documentElement);
    const dotColor = (cs.getPropertyValue("--orb-dot") || "#f3eee2").trim();
    const dimColor = (cs.getPropertyValue("--orb-dim") || "#3a3a3a").trim();
    const coreBg = (cs.getPropertyValue("--orb-core") || "#181818").trim();

    const cx = cssW * 0.5;
    const cy = cssH * 0.5;
    const R = Math.min(cssW, cssH) * 0.38;

    // Subtle matte sphere base silhouette (never harsh flat circle)
    if (this.morphology !== "drape") {
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.985, 0, Math.PI * 2);
      ctx.fillStyle = coreBg;
      ctx.fill();
    }

    const cyR = Math.cos(this.rotY);
    const syR = Math.sin(this.rotY);
    const cxT = Math.cos(this.tiltX);
    const sxT = Math.sin(this.tiltX);

    // Directional light for Moon terminator
    const la = st.lightAngle + Math.sin(tSec * 0.35) * 0.25;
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
      let px = p.x;
      let py = p.y;
      let pz = p.z;

      let intensity = 0.5;

      if (this.morphology === "moon") {
        const radial = 1 + st.pulseAmp * 0.5 * Math.sin(p.phi * st.waveFreq - tSec * st.waveSpeed) + this.burst * 0.05;
        px *= radial;
        py *= radial;
        pz *= radial;
      } else if (this.morphology === "ripple") {
        const wave = Math.sin(p.phi * (st.waveFreq + 2.5) - tSec * (st.waveSpeed + 1.2) + Math.cos(p.theta * 3) * 0.6);
        const radial = 1 + (st.pulseAmp + 0.045) * wave + this.burst * 0.06 * Math.sin(p.phi * 10);
        px *= radial;
        py *= radial;
        pz *= radial;
        intensity = 0.16 + 0.84 * Math.pow(Math.max(0, 0.5 + 0.5 * wave), 1.35);
      } else {
        // Drape: smooth hanging silk hemisphere cloth deformation
        const lower = Math.max(0, -py);
        const skirt = Math.pow(lower, 1.45);
        const fold =
          Math.sin(p.theta * 5.0 + tSec * (st.waveSpeed * 0.85)) * 0.17 +
          Math.cos(p.theta * 3.0 - tSec * (st.waveSpeed * 0.55)) * 0.11;
        const flare = 1.0 + skirt * (0.18 + fold) + this.burst * 0.06;
        px *= flare;
        pz *= flare;
        py = py * (1.0 - skirt * 0.24) + skirt * fold * 0.42;
        intensity = 0.24 + 0.76 * Math.max(0, 0.55 - py * 0.45 + fold * 1.4);
      }

      // Rotate Y then tilt X
      const rx = px * cyR + pz * syR;
      const rz0 = -px * syR + pz * cyR;
      const ry = py * cxT - rz0 * sxT;
      const rz = py * sxT + rz0 * cxT;

      if (rz < -0.18 && this.morphology !== "drape") continue;

      if (this.morphology === "moon") {
        const ndotl = rx * nlx + ry * nly + rz * nlz;
        const shimmer = 0.08 * Math.sin(p.phi * st.waveFreq - tSec * st.waveSpeed);
        intensity = Math.max(0.05, Math.min(1, ndotl * 1.12 + shimmer));
      } else {
        const frontBoost = 0.45 + 0.55 * Math.max(0, rz);
        intensity = Math.max(0.06, Math.min(1, intensity * frontBoost));
      }

      const persp = 2.8 / (2.8 - rz * 0.75);
      const sx = cx + rx * R * persp;
      const sy = cy - ry * R * persp;
      const dotR = Math.max(0.45, (0.55 + intensity * 1.65) * st.dotScale * (R / 92));
      projected.push({ sx, sy, rz, dotR, intensity });
    }

    projected.sort((a, b) => a.rz - b.rz);

    for (let i = 0; i < projected.length; i++) {
      const d = projected[i];
      ctx.beginPath();
      ctx.arc(d.sx, d.sy, d.dotR, 0, Math.PI * 2);
      if (d.intensity > 0.22) {
        ctx.fillStyle = dotColor;
        ctx.globalAlpha = Math.min(1, 0.28 + d.intensity * 0.78);
      } else {
        ctx.fillStyle = dimColor;
        ctx.globalAlpha = 0.42;
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
