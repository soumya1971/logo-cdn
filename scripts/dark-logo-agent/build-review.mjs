// Stage 5 — Human review gate.
//
// Builds a single contact sheet of every logo that has a dark candidate, showing
// CURRENT (on dark) vs each candidate, annotated with the ensemble verdict + tally.
// A human approves here before anything is written/shipped. We deliberately show
// ALL candidate-bearing logos (not just use_candidate) so a nicer variant the
// model chose to "keep past" (e.g. a borderline case) still gets a human glance.
//
// Output: out/review-sheet.png + out/review-sheet.html  and a printed action list.
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node build-review.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  DATA_DIR, OUT_DIR, DARK_BG,
  workList, lightAssetPath, findChrome,
} from "./lib/config.mjs";

const chrome = findChrome();
if (!chrome) { console.error("No Chrome found."); process.exit(1); }

const discovery = JSON.parse(readFileSync(join(DATA_DIR, "discovery.json"), "utf-8"));
const verdicts = JSON.parse(readFileSync(join(DATA_DIR, "verdicts.json"), "utf-8"));
const CANDIDATES_DIR = join(OUT_DIR, "candidates");

const cellTpl = (label, svg, cls = "") =>
  `<div class="cell ${cls}"><div class="cap">${label}</div><div class="l"><template>${svg}</template></div></div>`;

const rows = [];
const apply = [], reviewKept = [], manual = [];

for (const slug of workList().map((w) => w.slug)) {
  const v = verdicts[slug] || {};
  const cands = (discovery[slug]?.candidates || []).filter((c) => c.file);

  if (v.verdict === "needs_manual") { manual.push(slug); }
  if (cands.length === 0) continue; // nothing to review against

  if (v.verdict === "use_candidate") apply.push({ slug, file: v.chosen_candidate_file });
  else if (v.verdict === "keep_light") reviewKept.push(slug);

  const chosen = v.chosen_candidate_file || "";
  const tally = JSON.stringify(v.vote_tally || {});
  const verdictTag =
    v.verdict === "use_candidate" ? `REPLACE → ${chosen}` :
    v.verdict === "keep_light" ? "keep current" : (v.verdict || "?");

  const cells = [cellTpl("CURRENT (dark mode)", readFileSync(lightAssetPath(slug), "utf-8"), "current")];
  for (const c of cands) {
    const isChosen = c.file === chosen;
    cells.push(cellTpl(c.file + (isChosen ? "  ✓CHOSEN" : ""), readFileSync(join(CANDIDATES_DIR, c.file), "utf-8"), isChosen ? "chosen" : ""));
  }

  rows.push(`<div class="row">
    <div class="meta"><div class="slug">${slug}</div><div class="vd ${v.verdict}">${verdictTag}</div><div class="ty">${tally}</div></div>
    <div class="cells">${cells.join("")}</div>
  </div>`);
}

const SHADOW = `for(const host of document.querySelectorAll('.l')){const t=host.querySelector('template');const sr=host.attachShadow({mode:'open'});const st=document.createElement('style');st.textContent='svg{max-height:60px;max-width:170px;width:auto;height:auto}';sr.appendChild(st);sr.appendChild(t.content.cloneNode(true));}`;

const html = `<!doctype html><meta charset="utf-8"><style>
 html,body{margin:0;background:${DARK_BG};font-family:ui-monospace,monospace;}
 .row{display:flex;gap:16px;align-items:center;padding:14px 18px;border-bottom:1px solid #1a1a1e;}
 .meta{width:230px;flex:none;}
 .slug{color:#e6e6ea;font-size:14px;margin-bottom:6px;}
 .vd{font-size:11px;padding:3px 8px;border-radius:5px;display:inline-block;}
 .vd.use_candidate{background:#0d3b1e;color:#5fe39b;}
 .vd.keep_light{background:#2a2a30;color:#9aa0aa;}
 .ty{color:#6b7280;font-size:9px;margin-top:6px;}
 .cells{display:flex;gap:8px;flex-wrap:wrap;}
 .cell{background:${DARK_BG};border:1px solid #26262b;border-radius:10px;padding:10px 14px;text-align:center;min-width:150px;}
 .cell.chosen{border-color:#2f9e5e;}
 .cell.current{border-color:#3a3a42;}
 .cap{color:#8a8a92;font-size:9px;margin-bottom:8px;}
 .l{height:64px;width:170px;display:flex;align-items:center;justify-content:center;}
</style>${rows.join("")}<script>${SHADOW}</script>`;

const htmlPath = join(OUT_DIR, "review-sheet.html");
const pngPath = join(OUT_DIR, "review-sheet.png");
writeFileSync(htmlPath, html);
const height = 60 + rows.length * 130;
execFileSync(chrome, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars",
  "--force-device-scale-factor=2", "--virtual-time-budget=3000",
  `--window-size=1200,${height}`, `--screenshot=${pngPath}`, `file://${htmlPath}`,
], { stdio: "ignore" });

console.log(`Review sheet: ${pngPath}\n`);
console.log(`PROPOSED — apply ${apply.length} dark variant(s):`);
for (const a of apply) console.log(`   ${a.slug.padEnd(18)} <- ${a.file}`);
console.log(`\nDOUBLE-CHECK — model kept current but a candidate exists (${reviewKept.length}):`);
console.log(`   ${reviewKept.join(", ") || "(none)"}`);
console.log(`\nMANUAL — broken on dark, no usable candidate (${manual.length}):`);
console.log(`   ${manual.join(", ") || "(none)"}`);
console.log(`\nApprove in the sheet, then stage 6 writes {slug}-dark.svg for the approved set.`);
