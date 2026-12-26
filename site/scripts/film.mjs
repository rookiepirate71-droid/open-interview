// node site/scripts/film.mjs choir  (render crystals.py first, then use Chrome and FFmpeg)
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { artboard, assets, frame, imageData } from "./posters.mjs";

const dir = process.argv[2] || "choir";
const temp = mkdtempSync(join(tmpdir(), "oi-film-"));
const fps = 24, duration = 27;
const browser = await chromium.launch({ channel: "chrome" });
try {
  execFileSync("ffmpeg", ["-v", "error", "-i", join(assets, "signal.mp4"),
    "-vf", "fps=24,scale=1280:720", "-threads", "2", join(temp, "frame-%04d.png")]);
  const page = await artboard(browser, 1280, 720);
  await page.evaluate(async bytes => {
    const { instance } = await WebAssembly.instantiate(Uint8Array.from(bytes), { math: { sin: Math.sin } });
    const { memory, reset, step } = instance.exports;
    const count = reset();
    const points = new Float32Array(memory.buffer, step(0, 0, 5, 5), count * 5);
    const { ctx: c, paper, ink, blue, lime, fill, type, load, brand, jpeg } = window.art;
    const scenes = [
      [0, "PITCH ROOM", ["A lamp", "for rain."], 140],
      [60, "YOU", ["I built a lamp", "that turns blue", "before it rains."], 80],
      [156, "SIGNAL"],
      [216, "SOL   /   SKEPTIC", ["Why a lamp?", "My phone already", "tells me that."], 73],
      [300, "YOU", ["The moment I", "check my phone,", "I lose ten minutes."], 75],
      [408, "MIRA   /   COACH", ["There.", "That’s your", "opening line."], 87],
      [480, "YOU   /   SECOND TAKE", ["I lose ten minutes", "every time I check", "the weather.", "So I built a lamp."], 71],
      [588, "OPEN INTERVIEW", ["Talk it", "through."], 139],
    ];
    const ease = t => 1 - Math.pow(1 - Math.max(0, Math.min(t, 1)), 3);
    function circle(x, y, r) {
      c.beginPath();
      c.arc(x, y, r, 0, 2 * Math.PI);
    }
    function swarm(x, y, diameter, color) {
      c.fillStyle = color;
      for (let j = 0; j < points.length; j += 10) {
        circle(x + diameter * points[j] / 2, y - diameter * points[j + 1] / 2, points[j + 3] * .38);
        c.fill();
      }
    }
    function lamp(img, x, y, r, u) {
      const glow = c.createRadialGradient(x, y, r * .12, x, y, r * 1.42);
      glow.addColorStop(0, "#333bff");
      glow.addColorStop(.62, "#89c5ff");
      glow.addColorStop(1, "rgba(190,208,255,0)");
      c.fillStyle = glow;
      c.fillRect(x - r * 1.5, y - r * 1.5, r * 3, r * 3);
      c.fillStyle = ink;
      c.fillRect(x - 1.5, 0, 3, y - r);
      c.fillRect(x - 24, y - r - 16, 48, 24);
      c.save();
      circle(x, y, r);
      c.clip();
      fill("#dee5ff");
      c.drawImage(img, x - r * 1.9, y - r * 1.9, r * 3.8, r * 3.8);
      c.fillStyle = "rgba(27,52,247," + (.23 + .12 * Math.sin(5 * u)) + ")";
      c.fillRect(x - r, y - r, r * 2, r * 2);
      c.restore();
      circle(x, y, r);
      c.strokeStyle = ink;
      c.lineWidth = 2;
      c.stroke();
    }

    window.paint = async ({ n, src }) => {
      const i = scenes.findLastIndex(([start]) => n >= start);
      const [start, who, lines, size] = scenes[i];
      const f = n - start, end = scenes[i + 1]?.[0] || 648, t = f / (end - start);
      const img = await load(src);
      const pulse = .22 + Math.abs(Math.sin(n * .27)) * .55;
      step(1 / 24, pulse, 4, 4);
      if (i === 2) {
        c.drawImage(img, 0, 0);
        return jpeg();
      }
      const bg = [paper, "#e9efff", null, blue, ink, lime, paper, paper][i];
      const fg = i === 3 || i === 4 ? paper : ink;
      const accent = fg === ink ? blue : lime;
      const x = i === 3 ? 563 : 71;
      fill(bg);
      c.save();
      if (i === 1 || i === 6) {
        c.strokeStyle = "#93a8fa";
        c.lineWidth = 1.4;
        for (let k = 0; k < 60; k++) {
          const a = 788 + k * 83 % 490;
          const b = (n * (3 + k % 5) + k * 113) % 760 - 40;
          c.beginPath();
          c.moveTo(a, b);
          c.lineTo(a - 5, b + 20 + k % 12);
          c.stroke();
        }
        lamp(img, 1002, 335 + 17 * Math.cos(5 * t), 171 + 29 * ease(f / 20), t);
      } else if (i === 4) {
        const cx = 983, cy = 358;
        for (let k = 0; k < 120; k++) {
          const a = Math.PI * (k / 60 - .5);
          const outer = k % 10 ? 242 : 258;
          c.strokeStyle = k < 120 * t ? lime : "#8b8fbc";
          c.lineWidth = k % 10 ? 1.1 : 2.8;
          c.beginPath();
          c.moveTo(cx + Math.cos(a) * 227, cy + Math.sin(a) * 227);
          c.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
          c.stroke();
        }
        swarm(cx, cy, 460, "#8f95e4");
        const seconds = Math.round(600 * (1 - f / (end - start - 1)));
        type(String(Math.floor(seconds / 60)).padStart(2, "0") + ":" +
          String(seconds % 60).padStart(2, "0"), cx, cy + 38, 93, paper, "Plex", 400, "center");
      } else {
        const cx = i === 3 ? 146 : i === 5 ? 1080 : 944;
        const cy = 365, d = (i === 3 || i === 5 ? 1110 : 664) + 130 * (1 - ease(f / 28)) + 34 * t;
        if (i === 3 || i === 5) {
          circle(cx, cy, 326);
          c.clip();
          fill(paper);
        }
        swarm(cx, cy, d * 1.14, blue);
        c.drawImage(img, cx - d / 2, cy - d / 2, d, d);
      }
      c.restore();
      type(who, x, 84, 19, accent, "Plex", 400);
      const gap = size * 1.02;
      for (const [k, line] of lines.entries()) {
        const reveal = ease((f + 1 - k * 3) / 10);
        const last = k === lines.length - 1;
        const y = 374 + gap * (k - (lines.length - 1) / 2) + 26 * (1 - reveal);
        c.globalAlpha = reveal;
        type(line, x - 3, y, last ? size * 1.13 : size, last ? accent : fg, last ? "SerifOI" : "DM");
      }
      c.globalAlpha = 1;
      if (i === 7) type("voice-voice.online", x, 649, 31, ink);
      else if (i === 0) brand(x, 649, fg, accent);
      else {
        c.fillStyle = i === 3 ? "#777cf3" : i === 4 ? "#52536c" : "#b0b8d8";
        c.fillRect(x, 638, 270, 2);
        c.fillStyle = accent;
        c.fillRect(x, 637, 270 * t, 4);
      }
      return jpeg();
    };
  }, [...readFileSync(join(assets, "particles.wasm"))]);

  const out = join(assets, "pitch.mp4");
  const encoder = spawn("ffmpeg", ["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(fps),
    "-vcodec", "mjpeg", "-i", "pipe:0", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p",
    "-threads", "3", "-crf", "19", "-preset", "medium", "-movflags", "+faststart", out],
    { stdio: ["pipe", "ignore", "inherit"] });
  const done = once(encoder, "close");
  try {
    for (let n = 0; n < fps * duration; n++) {
      const signal = n >= 156 && n < 216;
      const source = signal ? frame(temp, n - 155) : frame(dir, n % 168 + 1);
      const data = await page.evaluate(args => window.paint(args), { n, src: imageData(source) });
      const jpg = Buffer.from(data, "base64");
      if (n === 41) writeFileSync(join(assets, "pitch.jpg"), jpg);
      if (!encoder.stdin.write(jpg)) await once(encoder.stdin, "drain");
    }
  } finally { encoder.stdin.end(); }
  assert.equal((await done)[0], 0);
  const frames = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries",
    "stream=nb_frames", "-of", "default=nw=1:nk=1", out], { encoding: "utf8" });
  assert.equal(Number(frames), fps * duration);
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
