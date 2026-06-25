// Stage 1 — Triage.
// Renders each light logo on the dark background so we can SEE which ones
// are illegible/broken on dark (the real "needs a dark variant" set).
// Output: out/triage-sheet.png  +  out/triage-cells/<slug>.png (per-logo crops)
//
// Run:  ~/.local/node22/bin/node scripts/dark-logo-agent/triage.mjs
// No npm install required.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  pilotSlugs,
  lightAssetPath,
  darkAssetPath,
  OUT_DIR,
  DARK_BG,
  findChrome,
} from "./lib/config.mjs";

const chrome = findChrome();
if (!chrome) {
  console.error("No Chrome/Chromium found. Set CHROME_PATH or install Chrome.");
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });

const slugs = pilotSlugs();
const cells = slugs
  .map((slug) => {
    const p = lightAssetPath(slug);
    const svg = existsSync(p) ? readFileSync(p, "utf-8") : "";
    const hasDark = existsSync(darkAssetPath(slug));
    const badge = hasDark ? '<span class="b">has -dark</span>' : "";
    const body = svg || '<span class="missing">missing asset</span>';
    return `<div class="c"><div class="logo">${body}</div><div class="lbl">${slug}${badge}</div></div>`;
  })
  .join("");

const html = `<!doctype html><meta charset="utf-8"><style>
 html,body{margin:0;background:${DARK_BG};}
 .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:2px;padding:16px;}
 .c{background:${DARK_BG};border:1px solid #1b1b1e;border-radius:10px;padding:18px 10px 10px;text-align:center;}
 .logo{height:56px;display:flex;align-items:center;justify-content:center;}
 .logo svg{max-height:52px;max-width:160px;width:auto;height:auto;}
 .lbl{margin-top:12px;color:#8a8a92;font:11px ui-monospace,monospace;}
 .b{display:block;color:#4ade80;font-size:9px;margin-top:3px;}
 .missing{color:#f87171;font:10px ui-monospace,monospace;}
</style><div class="grid">${cells}</div>`;

const htmlPath = join(OUT_DIR, "triage-sheet.html");
const pngPath = join(OUT_DIR, "triage-sheet.png");
writeFileSync(htmlPath, html);

// Window height scales with row count (5 cols).
const rows = Math.ceil(slugs.length / 5);
const height = 40 + rows * 130;

execFileSync(
  chrome,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=2",
    `--window-size=1100,${height}`,
    `--screenshot=${pngPath}`,
    `file://${htmlPath}`,
  ],
  { stdio: "ignore" }
);

console.log(`Rendered ${slugs.length} logos on ${DARK_BG}`);
console.log(`  sheet: ${pngPath}`);
console.log(`  html:  ${htmlPath}`);
console.log("\nNext: eyeball the sheet (or run the vision verdict stage) to");
console.log("pick the logos that are illegible on dark and need a -dark.svg.");
