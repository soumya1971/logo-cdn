// Stage 3 — Discover dark-logo candidates via the Brandfetch Brand API.
//
// IMPORTANT Brandfetch theme semantics (verified): a logo's `theme` describes
// the INK color of the artwork, not the target background:
//   theme: "light" -> light/white ink  -> for use ON DARK backgrounds  <-- we want this
//   theme: "dark"  -> dark/black ink   -> for use on light backgrounds
// So for Composio's dark mode we collect the `theme: "light"` (white-ink) SVGs.
//
// For each resolved domain, fetch the brand and collect every light-ink SVG
// candidate (both `logo` wordmarks and `symbol` icon-marks). We don't pick the
// winner here — the existing asset might be a wordmark or a symbol, so the
// vision stage (4) chooses the candidate that matches the existing composition.
//
// Output:
//   data/discovery.json            — per-slug candidate metadata
//   out/candidates/{slug}__{type}.svg  — downloaded raw dark SVGs
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node discover.mjs

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { BRANDFETCH_API_KEY, DATA_DIR, OUT_DIR, workList } from "./lib/config.mjs";

if (!BRANDFETCH_API_KEY) {
  console.error("BRANDFETCH_API_KEY is empty. Add it to the repo-root .env.");
  process.exit(1);
}

const CANDIDATES_DIR = join(OUT_DIR, "candidates");
mkdirSync(CANDIDATES_DIR, { recursive: true });

const entries = workList().filter((d) => d.brandDomain);

const TYPE_RANK = { logo: 0, symbol: 1, icon: 2, other: 3 };

async function brandfetch(domain) {
  const res = await fetch(`https://api.brandfetch.io/v2/brands/${domain}`, {
    headers: { Authorization: `Bearer ${BRANDFETCH_API_KEY}`, Accept: "application/json" },
  });
  if (res.status === 404) return { notFound: true };
  if (res.status === 429) return { rateLimited: true };
  if (!res.ok) return { error: `HTTP ${res.status}` };
  return { brand: await res.json() };
}

// Pull light-ink SVG candidates (logo + symbol; skip raster-only and icons).
// These are the white-on-transparent logos meant for dark backgrounds.
function darkSvgCandidates(brand) {
  const out = [];
  for (const lg of brand?.logos || []) {
    if (lg.theme !== "light") continue;
    if (lg.type === "icon") continue; // square favicon-style, not what we display
    const svg = (lg.formats || []).find((f) => f.format === "svg");
    if (!svg?.src) continue;
    out.push({ type: lg.type || "other", src: svg.src });
  }
  return out.sort((a, b) => (TYPE_RANK[a.type] ?? 9) - (TYPE_RANK[b.type] ?? 9));
}

async function download(url) {
  const res = await fetch(url, { headers: { Accept: "image/svg+xml,*/*" } });
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const text = await res.text();
  if (!text.includes("<svg")) throw new Error("not an SVG");
  return text;
}

async function discoverOne(entry) {
  const { slug, brandDomain } = entry;
  const r = await brandfetch(brandDomain);
  if (r.rateLimited) return { slug, brandDomain, status: "rate_limited", candidates: [] };
  if (r.notFound) return { slug, brandDomain, status: "brand_not_found", candidates: [] };
  if (r.error) return { slug, brandDomain, status: r.error, candidates: [] };

  const cands = darkSvgCandidates(r.brand);
  const saved = [];
  for (const c of cands) {
    try {
      const svg = await download(c.src);
      const file = `${slug}__${c.type}.svg`;
      writeFileSync(join(CANDIDATES_DIR, file), svg);
      saved.push({ type: c.type, file, bytes: svg.length, src: c.src });
    } catch (e) {
      saved.push({ type: c.type, src: c.src, error: e.message });
    }
  }
  const ok = saved.filter((s) => s.file);
  return {
    slug,
    brandDomain,
    status: ok.length ? "dark_found" : "no_dark_svg",
    candidates: saved,
  };
}

async function run() {
  const out = {};
  for (let i = 0; i < entries.length; i += 4) {
    const batch = await Promise.all(entries.slice(i, i + 4).map(discoverOne));
    for (const r of batch) out[r.slug] = r;
  }
  writeFileSync(join(DATA_DIR, "discovery.json"), JSON.stringify(out, null, 2) + "\n");

  const counts = {};
  for (const r of Object.values(out)) counts[r.status] = (counts[r.status] || 0) + 1;
  console.log("Discovery summary:");
  for (const [k, v] of Object.entries(counts)) console.log(`  ${k.padEnd(16)} ${v}`);
  console.log("");
  for (const r of Object.values(out)) {
    const types = r.candidates.filter((c) => c.file).map((c) => c.type).join(",") || "-";
    const mark = r.status === "dark_found" ? "✓" : " ";
    console.log(`  ${mark} ${r.slug.padEnd(18)} ${r.status.padEnd(16)} ${types}`);
  }
  console.log(`\nCandidates saved to ${CANDIDATES_DIR}`);
}

run().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
