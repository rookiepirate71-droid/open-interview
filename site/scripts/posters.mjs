// node site/scripts/posters.mjs choir
// The argument is the frame directory from crystals.py. No network or provider keys.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

export const assets = fileURLToPath(new URL("../public/voice/", import.meta.url));
export const frame = (dir, n) => join(dir, "frame-" + String(n).padStart(4, "0") + ".png");
export const imageData = file => "data:image/png;base64," + readFileSync(file).toString("base64");

export async function artboard(browser, width, height, scale = 1) {
  const page = await browser.newPage({ offline: true });
  const fonts = ["sans", "serif", "mono"].map(name =>
    readFileSync(join(assets, name + ".woff2")).toString("base64"));
  await page.evaluate(async ({ width, height, scale, fonts }) => {
    for (const [i, family] of ["DM", "SerifOI", "Plex"].entries()) {
      const font = new FontFace(family, "url(data:font/woff2;base64," + fonts[i] + ")",
        i === 0 ? { weight: "100 1000" } : {});
      document.fonts.add(await font.load());
    }
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.scale(scale, scale);
    ctx.imageSmoothingQuality = "high";
    const paper = "#f4f5fc", ink = "#131528", blue = "#2939ed", lime = "#deff72";
    function fill(color) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
    }
    function type(text, x, y, size, color, font = "DM", weight = 520, align = "left") {
      ctx.font = weight + " " + size + "px " + font;
      ctx.letterSpacing = (font === "Plex" ? .014 : font === "DM" ? -.044 : -.024) * size + "px";
      ctx.wordSpacing = (size >= 60 ? .055 : 0) * size + "px";
      ctx.textAlign = align;
      ctx.fillStyle = color;
      const bounds = ctx.measureText(text);
      if (x - bounds.actualBoundingBoxLeft < -1 || x + bounds.actualBoundingBoxRight > width + 1 ||
          y - bounds.actualBoundingBoxAscent < -1 || y + bounds.actualBoundingBoxDescent > height + 1)
        throw Error("Text outside canvas: " + text);
      ctx.fillText(text, x, y);
    }
    function brand(x, y, color, accent) {
      ctx.save();
      ctx.translate(x + 18, y - 11);
      ctx.rotate(-.2443);
      ctx.lineCap = "round";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4.6;
      [6, 19, 32, 18, 5].forEach((h, i) => {
        ctx.beginPath();
        ctx.moveTo(i * 7 - 14, -h / 2);
        ctx.lineTo(i * 7 - 14, h / 2);
        ctx.stroke();
      });
      ctx.restore();
      type("Open Interview", x + 48, y, 29, color, "DM", 650);
    }
    async function load(src) {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    }
    window.art = { ctx, paper, ink, blue, lime, fill, type, brand, load,
      jpeg: (quality = .96) => canvas.toDataURL("image/jpeg", quality).split(",")[1] };
  }, { width, height, scale, fonts });
  return page;
}

async function posters(dir) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await artboard(browser, 900, 1200, 2);
    for (const [i, n] of [1, 97, 44].entries()) {
      const jpeg = await page.evaluate(async ({ i, input }) => {
        const { ctx, paper, ink, blue, lime, fill, type, brand, load, jpeg } = window.art;
        const molecule = await load(input);
        const fg = i === 1 ? paper : ink;
        fill([paper, blue, lime][i]);
        if (i === 0) {
          ctx.drawImage(molecule, 87, 345, 786, 786);
          type("Talk it", 40, 243, 186, ink);
          type("through.", 46, 410, 213, blue, "SerifOI");
        } else if (i === 1) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 116, 900, 562);
          ctx.clip();
          fill(paper);
          ctx.drawImage(molecule, -492, -850, 1890, 1890);
          ctx.restore();
          type("A second", 38, 850, 171, paper);
          type("take.", 47, 1040, 221, lime, "SerifOI");
        } else {
          type("One idea.", 43, 249, 166, ink);
          type("Three voices.", 44, 412, 177, blue, "SerifOI");
          const circles = [[290, 684, 211], [603, 710, 204], [451, 861, 187]];
          ctx.lineWidth = 1.6;
          for (const [x, y, r] of circles) {
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.strokeStyle = ink;
            ctx.stroke();
          }
          ctx.drawImage(molecule, 132, 419, 634, 634);
          for (const [x, y, label] of [[103, 521, "YOU"], [740, 538, "SOL"], [675, 999, "MIRA"]]) {
            ctx.fillStyle = ink;
            ctx.beginPath();
            ctx.arc(x, y - 7, 6, 0, Math.PI * 2);
            ctx.fill();
            type(label, x + 16, y, 17, ink, "Plex");
          }
        }
        brand(49, 67, fg, i === 1 ? lime : blue);
        type("VOICE ROOMS     0" + (i + 1) + " / 03", 851, 64, 16, fg, "Plex", 400, "right");
        ctx.fillStyle = fg;
        ctx.fillRect(49, 1101, 802, 1.5);
        type(["Rehearse out loud with Mira.", "Let Sol question your pitch.", "Invite two partners into one room."][i],
          49, 1159, 29, fg);
        type("VOICE-VOICE.ONLINE", 851, 1155, 16, fg, "Plex", 400, "right");
        return jpeg();
      }, { i, input: imageData(frame(dir, n)) });
      const out = Buffer.from(jpeg, "base64");
      assert.ok(out.length > 100_000);
      writeFileSync(join(assets, "room-0" + (i + 1) + ".jpg"), out);
    }
  } finally { await browser.close(); }
}

if (import.meta.main) await posters(process.argv[2] || "choir");
