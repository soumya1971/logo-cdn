// Stage 4 — Vision verdict (the safety gate).
//
// For each pilot slug, render a panel showing the CURRENT light asset on the
// dark background plus any Brandfetch dark candidates, then ask Claude (vision)
// to decide — conservatively — whether the light asset is fine on dark, whether
// a candidate should replace it, or whether it needs manual work.
//
// Output: data/verdicts.json  +  out/verdict-cells/{slug}.png
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node verdict.mjs

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import {
  ANTHROPIC_API_KEY,
  DATA_DIR,
  OUT_DIR,
  DARK_BG,
  workList,
  lightAssetPath,
  findChrome,
} from "./lib/config.mjs";

if (!ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is empty. Add it to the repo-root .env.");
  process.exit(1);
}

const chrome = findChrome();
if (!chrome) {
  console.error("No Chrome/Chromium found for rendering.");
  process.exit(1);
}

const CANDIDATES_DIR = join(OUT_DIR, "candidates");
const CELLS_DIR = join(OUT_DIR, "verdict-cells");
mkdirSync(CELLS_DIR, { recursive: true });

const discovery = JSON.parse(readFileSync(join(DATA_DIR, "discovery.json"), "utf-8"));
const slugs = workList().map((w) => w.slug);
const anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY from env (loaded by config)

// Each SVG is mounted in its own Shadow DOM so per-SVG <style> blocks (which
// commonly reuse generic class names like .cls-1) stay scoped and can't leak
// across logos and silently recolor a neighbor. Without this isolation a white
// candidate's `.cls-1{fill:#fff}` bleeds onto a black asset's `.cls-1` and the
// model judges a logo that doesn't actually exist. (Shadow DOM keeps the page's
// dark background showing through, unlike an opaque iframe canvas.)
const SHADOW_SCRIPT = `
  for (const host of document.querySelectorAll('.l')) {
    const tpl = host.querySelector('template');
    const sr = host.attachShadow({ mode: 'open' });
    const st = document.createElement('style');
    st.textContent = 'svg{max-height:74px;max-width:200px;width:auto;height:auto}';
    sr.appendChild(st);
    sr.appendChild(tpl.content.cloneNode(true));
  }`;

// Render a labeled panel: [CURRENT asset] + [each dark candidate], all on dark bg.
function renderPanel(slug, candidateFiles) {
  const panel = (label, svg) =>
    `<div class="c"><div class="t">${label}</div><div class="l"><template>${svg}</template></div></div>`;

  const lp = lightAssetPath(slug);
  const lightSvg = existsSync(lp) ? readFileSync(lp, "utf-8") : "(missing)";
  const cells = [panel("CURRENT (dark mode)", lightSvg)];
  for (const f of candidateFiles) {
    const svg = readFileSync(join(CANDIDATES_DIR, f), "utf-8");
    cells.push(panel(f, svg));
  }

  const html = `<!doctype html><meta charset="utf-8"><style>
   html,body{margin:0;background:${DARK_BG};}
   .row{display:flex;gap:6px;padding:18px;align-items:center;}
   .c{background:${DARK_BG};border:1px solid #26262b;border-radius:12px;padding:16px 20px;text-align:center;}
   .t{color:#9aa0aa;font:10px ui-monospace,monospace;margin-bottom:10px;}
   .l{height:80px;width:210px;display:flex;align-items:center;justify-content:center;}
  </style><div class="row">${cells.join("")}</div><script>${SHADOW_SCRIPT}</script>`;

  const htmlPath = join(CELLS_DIR, `${slug}.html`);
  const pngPath = join(CELLS_DIR, `${slug}.png`);
  writeFileSync(htmlPath, html);
  const width = 80 + (cells.length) * 260;
  execFileSync(
    chrome,
    [
      "--headless=new", "--disable-gpu", "--hide-scrollbars",
      "--force-device-scale-factor=2", "--virtual-time-budget=2000",
      `--window-size=${width},150`,
      `--screenshot=${pngPath}`, `file://${htmlPath}`,
    ],
    { stdio: "ignore" }
  );
  return pngPath;
}

const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    light_legible_on_dark: {
      type: "boolean",
      description: "Is the CURRENT light asset legible and visually correct on the dark background?",
    },
    verdict: {
      type: "string",
      enum: ["keep_light", "use_candidate", "needs_manual"],
      description:
        "keep_light = light asset is fine on dark; use_candidate = a candidate is clearly better AND matches brand+composition; needs_manual = light asset is broken but no good candidate exists.",
    },
    chosen_candidate_file: {
      type: "string",
      description: "Filename of the chosen candidate when verdict is use_candidate; otherwise an empty string.",
    },
    reason: { type: "string", description: "One or two sentences explaining the verdict." },
  },
  required: ["light_legible_on_dark", "verdict", "chosen_candidate_file", "reason"],
  additionalProperties: false,
};

const PROMPT = (slug, files) => `You are auditing dark-mode logos for Composio's website.

The image shows, left-to-right on the real dark background (${DARK_BG}):
1. CURRENT (light asset) — the logo we serve today for "${slug}".
${files.map((f, i) => `${i + 2}. ${f} — a candidate dark logo from Brandfetch.`).join("\n")}

Decide conservatively. The current light asset usually looks FINE on dark when it's a
colorful icon/mark — in that case choose keep_light. Only choose use_candidate when the
current asset is genuinely broken on dark (dark/near-black mark, dark text, illegible) AND
a candidate is (a) the correct brand, (b) legible on dark, and (c) the same composition
(icon vs. wordmark) as the current asset. Reject candidates that are the wrong brand, a
wordmark when the current asset is an icon, blank, or low quality. If the asset is broken
and no candidate qualifies, choose needs_manual. Set chosen_candidate_file only for
use_candidate (exact filename), else "".

BRAND FIDELITY (important): recognizability beats raw contrast. If the current asset is a
recognizable gradient, 3D, or multi-tone mark that is ALREADY LEGIBLE on dark, keep it —
do NOT replace it with a flat solid-white candidate just because the candidate has higher
contrast. Only replace when the current asset is actually hard to see on dark.`;

const VOTES = 3; // odd number so a majority always exists

// One vision call -> one structured verdict.
async function callModel(data, slug, files) {
  const res = await anthropic.messages.create({
    model: "claude-opus-4-8",
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { format: { type: "json_schema", schema: VERDICT_SCHEMA } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data } },
          { type: "text", text: PROMPT(slug, files) },
        ],
      },
    ],
  });
  const text = res.content.find((b) => b.type === "text")?.text || "{}";
  return JSON.parse(text);
}

// A verdict's identity for tallying (use_candidate is keyed by chosen file).
const voteKey = (v) =>
  v.verdict === "use_candidate" ? `use_candidate:${v.chosen_candidate_file}` : v.verdict;

// Ensemble: render once, vote VOTES times, aggregate. Disagreement -> needs_review.
async function judge(slug) {
  const entry = discovery[slug] || { candidates: [] };
  const files = (entry.candidates || []).filter((c) => c.file).map((c) => c.file);

  // No candidate to choose from -> it's broken with nothing to swap in. That's a
  // manual-art case by definition; skip the (wasted) vision calls.
  if (!files.length) {
    return {
      slug, candidates: [], verdict: "needs_manual", chosen_candidate_file: "",
      unanimous: true, needs_review: false, vote_tally: { needs_manual: VOTES },
      reasons: ["broken on dark; no Brandfetch candidate to evaluate"],
    };
  }

  const pngPath = renderPanel(slug, files);
  const data = readFileSync(pngPath).toString("base64");

  const votes = await Promise.all(
    Array.from({ length: VOTES }, () => callModel(data, slug, files))
  );

  const tally = {};
  for (const v of votes) tally[voteKey(v)] = (tally[voteKey(v)] || 0) + 1;
  const [topKey, topCount] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  const unanimous = topCount === VOTES;
  const winner = votes.find((v) => voteKey(v) === topKey);

  // A replacement always gets a human glance; so does any non-unanimous call.
  const needsReview = !unanimous || winner.verdict === "use_candidate";

  return {
    slug,
    candidates: files,
    verdict: winner.verdict,
    chosen_candidate_file: winner.chosen_candidate_file || "",
    unanimous,
    needs_review: needsReview,
    vote_tally: tally,
    reasons: votes.map((v) => v.reason),
  };
}

async function run() {
  const out = {};
  for (const slug of slugs) {
    try {
      out[slug] = await judge(slug);
      const v = out[slug];
      const tag = v.verdict === "use_candidate" ? `use_candidate(${v.chosen_candidate_file})` : v.verdict;
      const flags = `${v.unanimous ? "unanimous" : "SPLIT " + JSON.stringify(v.vote_tally)}${v.needs_review ? " [review]" : ""}`;
      console.log(`  ${slug.padEnd(18)} ${tag.padEnd(40)} ${flags}`);
    } catch (e) {
      out[slug] = { slug, verdict: "error", error: e.message };
      console.log(`  ${slug.padEnd(18)} ERROR ${e.message}`);
    }
  }
  writeFileSync(join(DATA_DIR, "verdicts.json"), JSON.stringify(out, null, 2) + "\n");

  const counts = {};
  let review = 0;
  for (const v of Object.values(out)) {
    counts[v.verdict] = (counts[v.verdict] || 0) + 1;
    if (v.needs_review) review++;
  }
  console.log("\nVerdict summary:");
  for (const [k, n] of Object.entries(counts)) console.log(`  ${k.padEnd(16)} ${n}`);
  console.log(`  ${"needs_review".padEnd(16)} ${review}`);
  console.log(`\nWrote ${join(DATA_DIR, "verdicts.json")}`);
}

run().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
