import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * A bundle-size budget, enforced in CI. The renderer is one screen tree and a
 * handful of local helpers; a budget keeps a dependency from quietly doubling
 * the download. The numbers are raw bytes, not gzip, because the installer
 * ships the raw files inside the ASAR.
 */
const budgets = {
  rendererJs: 1_500_000,
  rendererCss: 300_000,
  total: 2_000_000,
};

const rendererDir = join(process.cwd(), "out", "renderer", "assets");

let files;
try {
  files = await readdir(rendererDir);
} catch {
  console.error(`Bundle budget: ${rendererDir} does not exist. Run pnpm build first.`);
  process.exit(1);
}

let js = 0;
let css = 0;
for (const file of files) {
  const info = await stat(join(rendererDir, file));
  if (file.endsWith(".js")) js += info.size;
  if (file.endsWith(".css")) css += info.size;
}

const total = js + css;
const failures = [];
if (js > budgets.rendererJs) {
  failures.push(`renderer JS ${js} > ${budgets.rendererJs}`);
}
if (css > budgets.rendererCss) {
  failures.push(`renderer CSS ${css} > ${budgets.rendererCss}`);
}
if (total > budgets.total) {
  failures.push(`renderer total ${total} > ${budgets.total}`);
}

if (failures.length > 0) {
  console.error(`FAIL  bundle budget: ${failures.join("; ")}`);
  process.exit(1);
}

console.log(
  `PASS  bundle budget: JS ${js} B, CSS ${css} B, total ${total} B`,
);
