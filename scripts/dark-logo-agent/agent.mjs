// The autonomous per-logo agent (incremental runtime).
//
// Given ONE toolkit slug, it runs the full decision funnel and produces an action:
//   NO_ACTION  — logo is fine on dark (or already handled by the live auto-invert)
//   WRITE      — confident dark win: write src/assets/{slug}-dark.svg + (CI) open a PR
//   ESCALATE   — broken on dark but no usable candidate / borderline: ping designer + TODO
//
// SAFE BY DEFAULT: dry-run unless --apply is passed. Dry-run touches nothing — it only
// prints what it WOULD do. This is the file the GitHub Action calls per new logo.
//
//   node agent.mjs <slug>            # dry-run (default) — safe, no writes
//   node agent.mjs <slug> --apply    # write the dark variant if it's a confident win
//
// The batch scripts (inventory/prefilter/discover/verdict/build-review/normalize) were
// the bulk-backfill that validated these decisions; this is the single-logo version that
// runs unattended when a new logo appears.

import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Composio } from "@composio/core";
import Anthropic from "@anthropic-ai/sdk";
import { optimize } from "svgo";
import {
  COMPOSIO_API_KEY, ANTHROPIC_API_KEY, BRANDFETCH_API_KEY,
  OUT_DIR, DATA_DIR, DARK_BG,
  lightAssetPath, darkAssetPath, hostFromUrl, brandDomain, findChrome,
} from "./lib/config.mjs";
// Transform-aware triage: a logo is "broken" only if the live API's auto-flip can't
// already make it legible (see lib/triage.mjs). This is what avoids re-fixing logos
// the existing system already handles (the rev_ai case).
import { isBrokenOnDark } from "./lib/triage.mjs";

// ---------- 2. discover light-ink (theme:light) candidates from Brandfetch ----------
const TYPE_RANK = { logo: 0, symbol: 1, icon: 2, other: 3 };
async function discoverCandidates(slug, domain, dir) {
  const res = await fetch(`https://api.brandfetch.io/v2/brands/${domain}`, {
    headers: { Authorization: `Bearer ${BRANDFETCH_API_KEY}`, Accept: "application/json" },
  });
  if (!res.ok) return [];
  const brand = await res.json();
  const cands = (brand.logos || [])
    .filter((lg) => lg.theme === "light" && lg.type !== "icon")
    .map((lg) => ({ type: lg.type || "other", src: (lg.formats || []).find((f) => f.format === "svg")?.src }))
    .filter((c) => c.src)
    .sort((a, b) => (TYPE_RANK[a.type] ?? 9) - (TYPE_RANK[b.type] ?? 9));
  const saved = [];
  for (const c of cands) {
    const r = await fetch(c.src, { headers: { Accept: "image/svg+xml,*/*" } });
    if (!r.ok) continue;
    const svg = await r.text();
    if (!svg.includes("<svg")) continue;
    const file = `${slug}__${c.type}.svg`;
    writeFileSync(join(dir, file), svg);
    saved.push({ type: c.type, file });
  }
  return saved;
}

// ---------- 3. vision verdict (3-vote ensemble, brand-fidelity aware) ----------
const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    light_legible_on_dark: { type: "boolean" },
    verdict: { type: "string", enum: ["keep_light", "use_candidate", "needs_manual"] },
    chosen_candidate_file: { type: "string" },
    reason: { type: "string" },
  },
  required: ["light_legible_on_dark", "verdict", "chosen_candidate_file", "reason"],
  additionalProperties: false,
};
const SHADOW = `for(const h of document.querySelectorAll('.l')){const t=h.querySelector('template');const s=h.attachShadow({mode:'open'});const st=document.createElement('style');st.textContent='svg{max-height:74px;max-width:200px}';s.appendChild(st);s.appendChild(t.content.cloneNode(true));}`;

function renderPanel(slug, dir, files, chrome) {
  const cell = (label, svg) => `<div class="c"><div class="t">${label}</div><div class="l"><template>${svg}</template></div></div>`;
  const cells = [cell("CURRENT (dark mode)", readFileSync(lightAssetPath(slug), "utf-8"))];
  for (const f of files) cells.push(cell(f, readFileSync(join(dir, f), "utf-8")));
  const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${DARK_BG}}.row{display:flex;gap:6px;padding:18px}.c{border:1px solid #26262b;border-radius:12px;padding:16px 20px;text-align:center}.t{color:#9aa0aa;font:10px ui-monospace,monospace;margin-bottom:10px}.l{height:80px;width:210px;display:flex;align-items:center;justify-content:center}</style><div class="row">${cells.join("")}</div><script>${SHADOW}</script>`;
  const htmlPath = join(dir, `${slug}.panel.html`);
  const pngPath = join(dir, `${slug}.panel.png`);
  writeFileSync(htmlPath, html);
  execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2", "--virtual-time-budget=2500", `--window-size=${80 + cells.length * 260},150`, `--screenshot=${pngPath}`, `file://${htmlPath}`], { stdio: "ignore" });
  return pngPath;
}

const PROMPT = (slug, files) => `You are auditing dark-mode logos for Composio's website.

The image shows, left-to-right on the real dark background (${DARK_BG}):
1. CURRENT (dark mode) — the logo served today for "${slug}".
${files.map((f, i) => `${i + 2}. ${f} — a candidate dark logo from Brandfetch.`).join("\n")}

Decide conservatively. A colorful icon/mark usually looks FINE on dark — choose keep_light.
Only use_candidate when the current asset is genuinely broken on dark (dark/near-black,
illegible) AND a candidate is the correct brand, legible, and the SAME composition (icon vs
wordmark). BRAND FIDELITY: recognizability beats contrast — never replace a legible gradient/
3D/multi-tone mark with a flat solid-white candidate. If broken and no candidate qualifies,
needs_manual. Set chosen_candidate_file only for use_candidate (exact filename), else "".`;

async function ensembleVerdict(anthropic, slug, dir, files, chrome, votes = 3) {
  const data = readFileSync(renderPanel(slug, dir, files, chrome)).toString("base64");
  const callOne = async () => {
    const res = await anthropic.messages.create({
      model: "claude-opus-4-8",
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { format: { type: "json_schema", schema: VERDICT_SCHEMA } },
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: "image/png", data } },
        { type: "text", text: PROMPT(slug, files) },
      ] }],
    });
    return JSON.parse(res.content.find((b) => b.type === "text")?.text || "{}");
  };
  const ballots = await Promise.all(Array.from({ length: votes }, callOne));
  const key = (v) => (v.verdict === "use_candidate" ? `use_candidate:${v.chosen_candidate_file}` : v.verdict);
  const tally = {};
  for (const v of ballots) tally[key(v)] = (tally[key(v)] || 0) + 1;
  const [topKey, topCount] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  const winner = ballots.find((v) => key(v) === topKey);
  return { verdict: winner.verdict, chosen_candidate_file: winner.chosen_candidate_file || "", unanimous: topCount === votes, tally, reason: winner.reason };
}

// ---------- 4. normalize + write (only on --apply) ----------
function writeDarkVariant(slug, candidateSvg) {
  const { data } = optimize(candidateSvg, {
    multipass: true,
    plugins: ["preset-default", { name: "prefixIds", params: { prefix: `${slug}-dark`, prefixClassNames: true, prefixIds: true } }],
  });
  writeFileSync(darkAssetPath(slug), data);
}

function escalate(slug, domain, reason, apply) {
  const line = `| \`${slug}\` | ${domain || "?"} | ${reason} |`;
  if (apply) {
    const todo = join(DATA_DIR, "manual-todo.md");
    appendFileSync(todo, `\n${line}`);
  }
  // In CI this is also where a Slack/GitHub-issue ping would fire.
  return line;
}

// ---------- orchestrator ----------
async function resolveDomain(slug) {
  // Prefer cached inventory; fall back to a live Composio SDK lookup.
  const invPath = join(DATA_DIR, "inventory.json");
  if (existsSync(invPath)) {
    const hit = JSON.parse(readFileSync(invPath, "utf-8")).items.find((i) => i.slug === slug);
    if (hit?.brandDomain) return hit.brandDomain;
  }
  const composio = new Composio({ apiKey: COMPOSIO_API_KEY });
  const tk = await composio.client.toolkits.retrieve(slug);
  return brandDomain(hostFromUrl(tk?.meta?.app_url));
}

async function run() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--"));
  if (!slug) { console.error("usage: node agent.mjs <slug> [--apply]"); process.exit(1); }
  const mode = apply ? "APPLY" : "DRY-RUN";
  const tag = (s) => (apply ? s : `[DRY-RUN] WOULD ${s}`);

  console.log(`\n● agent: ${slug}  (${mode})`);

  if (!existsSync(lightAssetPath(slug))) { console.log(`  ✗ no light asset for ${slug} — skipping`); return; }
  const lightSvg = readFileSync(lightAssetPath(slug), "utf-8");

  // 1. triage
  if (!isBrokenOnDark(lightSvg)) {
    console.log("  → NO_ACTION — logo is fine on dark (colorful, or live API auto-inverts it).");
    return;
  }
  console.log("  • flagged: likely illegible on dark → investigating");

  // 2. discover
  const domain = await resolveDomain(slug);
  const dir = join(OUT_DIR, "agent", slug);
  mkdirSync(dir, { recursive: true });
  const cands = domain ? await discoverCandidates(slug, domain, dir) : [];
  console.log(`  • brand: ${domain || "(unknown)"} — ${cands.length} dark candidate(s)`);

  if (!cands.length) {
    const line = escalate(slug, domain, "broken on dark, no usable Brandfetch candidate", apply);
    console.log(`  → ${tag("ESCALATE to designer + add to manual-todo")}\n    ${line}`);
    return;
  }

  // 3. verdict
  const chrome = findChrome();
  const anthropic = new Anthropic();
  const v = await ensembleVerdict(anthropic, slug, dir, cands.map((c) => c.file), chrome);
  console.log(`  • verdict: ${v.verdict}${v.chosen_candidate_file ? ` (${v.chosen_candidate_file})` : ""}  ${v.unanimous ? "unanimous" : "SPLIT " + JSON.stringify(v.tally)}`);
  console.log(`    reason: ${v.reason}`);

  // 4. act
  if (v.verdict === "keep_light") {
    console.log("  → NO_ACTION — current asset judged legible on dark.");
  } else if (v.verdict === "use_candidate" && v.unanimous) {
    if (apply) { writeDarkVariant(slug, readFileSync(join(dir, v.chosen_candidate_file), "utf-8")); }
    console.log(`  → ${tag(`WRITE src/assets/${slug}-dark.svg and open a PR`)}`);
  } else {
    // needs_manual, or non-unanimous use_candidate → human decides
    const reason = v.verdict === "needs_manual" ? "broken on dark, no usable candidate" : `borderline (${JSON.stringify(v.tally)})`;
    const line = escalate(slug, domain, reason, apply);
    console.log(`  → ${tag("ESCALATE to designer (borderline / manual) + add to manual-todo")}\n    ${line}`);
  }
}

run().catch((e) => { console.error("fatal:", e); process.exit(1); });
