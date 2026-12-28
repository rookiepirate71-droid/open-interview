// 24 kHz, mono PCM16. A frame is 20 ms in the worklet and the agent.
export const RATE = 24000;
export const FRAME = 480;
export const initial = () => ({ noise: -64, speech: -23, gap: 300, turns: 0, interruptions: 0 });

export function restore(data) {
  const bounds = { noise: [-94, -32], speech: [-54, 0], gap: [100, 1000], turns: [0, 1e9], interruptions: [0, 1e9] };
  const model = initial();
  for (const [k, [lo, hi]] of Object.entries(bounds)) {
    if (!Number.isFinite(data?.[k]) || data[k] < lo || data[k] > hi) throw Error("Invalid timing profile");
    model[k] = data[k];
  }
  if (!Number.isInteger(model.turns) || !Number.isInteger(model.interruptions)) throw Error("Invalid counters");
  return model;
}

export function measure(block) {
  let sum = 0, rails = 0, flat = true;
  for (const sample of block) {
    sum += sample * sample;
    if (sample===32767 || sample===-32768) rails++;
    if (sample!==block[0]) flat=false;
  }
  const db = 10 * Math.log10(Math.max(1e-10, sum / (block.length * 32768 ** 2)));
  return {db,clipped:rails*100>=block.length,flat};
}
export const energy = block => measure(block).db;

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

// Online two-centroid log-energy classifier and a streaming 90th-percentile pause estimate.
// Only numeric statistics may leave this module. Never retain old utterances.
export class Timing {
  constructor({ learning, silenceMs, threshold }, saved) {
    this.learn = learning === "device" || learning === "session";
    this.adaptive = learning !== "off";
    this.model = saved && ["device", "paused"].includes(learning) ? restore(saved) : initial();
    this.silenceMs = silenceMs;
    this.threshold = threshold;
    this.clear();
  }
  get cutoff() {
    const { noise, speech } = this.model;
    return this.adaptive ? clamp(noise * .56 + speech * .44, this.threshold - 7, this.threshold + 8) : this.threshold;
  }
  get pause() {
    return this.adaptive ? clamp(Math.round(this.silenceMs + this.model.gap - 300), 300, 1800) : this.silenceMs;
  }
  clear() {
    this.lead = [];
    this.quiet = this.loud = this.frames = 0;
  }
  push(block, room) {
    const m = this.model;
    const signal = measure(block);
    const {db,clipped} = signal;
    const voiced = db > this.cutoff + (this.frames ? -4 : 0);
    if (this.learn && !clipped && !signal.flat && db > -94) {
      if (!voiced && !this.frames) m.noise = clamp(m.noise + .025 * (db - m.noise), -94, -32);
      if (voiced && this.loud >= 3) m.speech = clamp(m.speech + .016 * (db - m.speech), -54, 0);
    }
    this.loud = voiced ? this.loud + 1 : 0;
    if (!this.frames) {
      this.lead.push({block,signal});
      if (this.lead.length > 10) this.lead.shift();
      if (this.loud < 3) return;
      room.begin();
      for (const part of this.lead) room.append(part.block,part.signal);
      this.frames = this.lead.length;
      this.lead = [];
    } else {
      room.append(block,signal);
      this.frames++;
      if (this.learn && !clipped && voiced && this.quiet >= 4) {
        m.gap = clamp(m.gap + 35 * (.9 - Number(this.quiet * 20 <= m.gap)), 100, 1000);
      }
      this.quiet = voiced ? 0 : this.quiet + 1;
    }
    if (this.quiet * 20 >= this.pause || this.frames >= 1490) {
      this.clear();
      room.commit();
    }
  }
  finished() {
    if (this.learn) this.model.turns = Math.min(this.model.turns + 1, 1e9);
  }
  interrupted() {
    if (!this.learn) return;
    this.model.interruptions = Math.min(this.model.interruptions + 1, 1e9);
    this.model.gap = Math.min(this.model.gap + 55, 1000);
  }
}
