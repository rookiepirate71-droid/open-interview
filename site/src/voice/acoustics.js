import { FRAME, RATE } from "./timing.js";

const frameMs = FRAME * 1000 / RATE;
export const moods = ["calm","focused","energized","tense","tired"];

// Welford's running variance. Keep no waveform, words, pitch track or per-frame history.
export class TurnSignal {
  frames = 0;
  clipped = 0;
  voiced = 0;
  quiet = 0;
  pauses = 0;
  longest = 0;
  mean = 0;
  m2 = 0;

  add({db,clipped,flat},cutoff) {
    this.frames++;
    if (clipped) this.clipped++;
    if (flat || clipped || db <= cutoff) {
      if (this.voiced) this.quiet++;
      return;
    }
    this.pauses += this.quiet;
    this.longest = Math.max(this.longest,this.quiet);
    this.quiet = 0;
    const delta = db - this.mean;
    this.mean += delta / ++this.voiced;
    this.m2 += delta * (db - this.mean);
  }

  summary() {
    return {frames:this.frames,clippedFrames:this.clipped,voicedMs:this.voiced*frameMs,
      longestPauseMs:this.longest*frameMs,levelDb:this.voiced?Math.round(this.mean):null};
  }

  features() {
    if (this.clipped || this.voiced*frameMs < 600) return null;
    // Scale level, level variation and internal pause share to [0,1].
    return [Math.max(0,1+this.mean/80),Math.min(1,Math.sqrt(this.m2/this.voiced)/24),
      this.pauses/(this.voiced+this.pauses)];
  }
}

export function readLabels(data) {
  if (!data || typeof data!=="object" || Array.isArray(data)) throw Error("Invalid mood model");
  const clean={};
  for (const [label,value] of Object.entries(data)) {
    const {count,center}=value??{};
    if (!moods.includes(label) || !Number.isInteger(count) || count<1 || count>1e6 ||
        !Array.isArray(center) || center.length!==3 ||
        !center.every(n=>Number.isFinite(n) && n>=0 && n<=1)) throw Error("Invalid mood example");
    clean[label]={count,center:[...center]};
  }
  return clean;
}

// One incremental centroid per self-reported label. No population model or inferred training labels.
export function teach(labels,label,features) {
  if (!moods.includes(label) || !features) throw Error("Choose a label for a clean turn");
  const group=labels[label] ??= {count:0,center:[0,0,0]};
  if (group.count>=1e6) throw Error("Example limit reached");
  group.count++;
  for (let i=0;i<3;i++) group.center[i]+=(features[i]-group.center[i])/group.count;
}

export function closest(labels,features) {
  if (!features) return null;
  const candidates=[];
  for (const [label,{count,center}] of Object.entries(labels)) {
    if (count<3) continue;
    const distance=Math.hypot(...center.map((x,i)=>x-features[i]));
    candidates.push({label,distance});
  }
  candidates.sort((a,b)=>a.distance-b.distance);
  // Conservative abstention rules, not a calibrated probability of an emotion.
  const [first,second]=candidates;
  return second && first.distance<=.25 && second.distance-first.distance>=.08 ? first.label : null;
}
