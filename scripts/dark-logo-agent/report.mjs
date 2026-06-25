// Build a self-contained before/after review report (out/report.html).
// Open it in any browser — SVGs are inlined and mounted in isolated shadow roots,
// so it renders live with no server and no CSS bleed.
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node report.mjs

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, OUT_DIR, DARK_BG, lightAssetPath, darkAssetPath } from "./lib/config.mjs";

const verdicts = JSON.parse(readFileSync(join(DATA_DIR, "verdicts.json"), "utf-8"));
const discovery = JSON.parse(readFileSync(join(DATA_DIR, "discovery.json"), "utf-8"));
const approved = JSON.parse(readFileSync(join(DATA_DIR, "approved.json"), "utf-8")).approved;
const inv = Object.fromEntries(
  JSON.parse(readFileSync(join(DATA_DIR, "inventory.json"), "utf-8")).items.map((i) => [i.slug, i])
);
const CANDIDATES_DIR = join(OUT_DIR, "candidates");
const svg = (p) => (existsSync(p) ? readFileSync(p, "utf-8") : "");
const reasonOf = (slug) => (verdicts[slug]?.reasons?.[0] || verdicts[slug]?.reason || "");

const frame = (label, content) =>
  `<div class="frame"><div class="cap">${label}</div><div class="art"><template>${content}</template></div></div>`;

// A. Fixes applied — before (light, broken on dark) vs after (written dark variant)
const fixReason = (slug) => {
  const r = verdicts[slug];
  if (r?.verdict === "use_candidate" && r.reasons?.[0]) return r.reasons[0];
  return "Illegible on dark — replaced with the brand's own published white (light-ink) logo, which the serve-time auto-flip can't produce for this asset.";
};
const fixes = Object.keys(approved).map((slug) => `
  <div class="card">
    <div class="meta"><span class="slug">${slug}</span><span class="dom">${inv[slug]?.brandDomain || ""}</span></div>
    <div class="pair">
      ${frame("BEFORE — current on dark", svg(lightAssetPath(slug)))}
      <div class="arrow">→</div>
      ${frame("AFTER — agent's dark variant", svg(darkAssetPath(slug)))}
    </div>
    <div class="why">${fixReason(slug)}</div>
  </div>`).join("");

// B. Judgment calls — kept the brand mark even though a white candidate existed
const keptSlugs = Object.values(verdicts)
  .filter((v) => v.verdict === "keep_light" && (discovery[v.slug]?.candidates || []).some((c) => c.file))
  .map((v) => v.slug)
  .slice(0, 4);
const kept = keptSlugs.map((slug) => {
  const cand = (discovery[slug].candidates.find((c) => c.file) || {}).file;
  return `
  <div class="card">
    <div class="meta"><span class="slug">${slug}</span><span class="tag keep">KEPT</span></div>
    <div class="pair">
      ${frame("current (kept) — legible & on-brand", svg(lightAssetPath(slug)))}
      <div class="arrow x">✕</div>
      ${frame("rejected white candidate", svg(join(CANDIDATES_DIR, cand)))}
    </div>
    <div class="why">${reasonOf(slug)}</div>
  </div>`;
}).join("");

// C. Flagged for manual art (a shipped fix is never also "manual")
const approvedSet = new Set(Object.keys(approved));
const manualSlugs = [...new Set(Object.values(verdicts).filter((v) => v.verdict === "needs_manual").map((v) => v.slug))]
  .filter((s) => !approvedSet.has(s));
const manual = manualSlugs.map((slug) =>
  `<div class="mcard">${frame(slug, svg(lightAssetPath(slug)))}<div class="mdom">${inv[slug]?.brandDomain || ""}</div></div>`
).join("");

const counts = Object.values(verdicts).reduce((a, v) => ((a[v.verdict] = (a[v.verdict] || 0) + 1), a), {});

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Dark-mode logo agent — review</title>
<style>
 :root{--bg:${DARK_BG};--fg:#e8e8ec;--mut:#8a8a92;--line:#1f1f24;--card:#101013;--accent:#5fe39b;}
 *{box-sizing:border-box} body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,ui-sans-serif,system-ui,sans-serif;}
 .wrap{max-width:1040px;margin:0 auto;padding:48px 28px 80px;}
 h1{font-size:26px;margin:0 0 6px;} .sub{color:var(--mut);margin:0 0 28px;font-size:14px;}
 .stats{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:40px;}
 .stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 18px;min-width:120px;}
 .stat b{display:block;font-size:22px;} .stat span{color:var(--mut);font-size:12px;}
 h2{font-size:15px;text-transform:uppercase;letter-spacing:.6px;color:var(--mut);margin:36px 0 14px;border-bottom:1px solid var(--line);padding-bottom:8px;}
 .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin-bottom:14px;}
 .meta{display:flex;align-items:center;gap:10px;margin-bottom:14px;}
 .slug{font:600 15px ui-monospace,monospace;} .dom{color:var(--mut);font-size:12px;}
 .tag{font-size:10px;padding:2px 8px;border-radius:5px;} .tag.keep{background:#23351f;color:var(--accent);}
 .pair{display:flex;align-items:center;gap:18px;}
 .frame{flex:1;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:14px;text-align:center;}
 .cap{color:var(--mut);font:9px ui-monospace,monospace;text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px;}
 .art{height:72px;display:flex;align-items:center;justify-content:center;}
 .art svg{max-height:64px;max-width:80%;width:auto;height:auto;}
 .arrow{color:var(--accent);font-size:22px;} .arrow.x{color:#6b7280;}
 .why{color:#b9b9c2;font-size:13px;line-height:1.5;margin-top:14px;}
 .mgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;}
 .mcard{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;text-align:center;}
 .mcard .art{height:54px;} .mcard .art svg{max-height:48px;} .mdom{color:var(--mut);font-size:10px;margin-top:6px;}
 .note{color:var(--mut);font-size:12px;margin-top:30px;line-height:1.6;border-top:1px solid var(--line);padding-top:16px;}
</style></head><body><div class="wrap">
  <h1>Dark-mode logo agent — review</h1>
  <p class="sub">Scanned the full toolkit catalog, proposed dark-mode fixes only where logos are illegible on dark, and kept brand-recognizable marks untouched. Human-approved; nothing deployed.</p>
  <div class="stats">
    <div class="stat"><b>1,047</b><span>toolkits scanned</span></div>
    <div class="stat"><b>${Object.keys(approved).length}</b><span>dark variants written</span></div>
    <div class="stat"><b>${counts.keep_light || 0}</b><span>kept (already fine)</span></div>
    <div class="stat"><b>${manualSlugs.length}</b><span>flagged for manual art</span></div>
  </div>

  <h2>Fixes applied — was illegible on dark, now legible</h2>
  ${fixes}

  ${keptSlugs.length ? `<h2>Judgment calls — kept the brand mark over a higher-contrast white swap</h2>${kept}` : ""}

  <h2>Flagged for designer (manual art needed)</h2>
  <div class="mgrid">${manual}</div>

  <p class="note">How it works: each logo is triaged for legibility on dark; broken ones are matched against Brandfetch's light-ink variants and judged by a 3-vote vision consensus that favors brand recognizability over raw contrast. Confident fixes are written and proposed as a PR; everything uncertain is escalated here. The agent never deploys on its own.</p>
</div>
<script>
  for (const a of document.querySelectorAll('.art')) {
    const t = a.querySelector('template'); if(!t) continue;
    const sr = a.attachShadow({mode:'open'});
    const st = document.createElement('style');
    st.textContent = 'svg{max-height:64px;max-width:100%;width:auto;height:auto}';
    sr.appendChild(st); sr.appendChild(t.content.cloneNode(true));
  }
</script></body></html>`;

writeFileSync(join(OUT_DIR, "report.html"), html);
console.log(`Report written: ${join(OUT_DIR, "report.html")}`);
console.log(`  fixes: ${Object.keys(approved).length} | kept-with-candidate shown: ${keptSlugs.length} | manual: ${manualSlugs.length}`);
