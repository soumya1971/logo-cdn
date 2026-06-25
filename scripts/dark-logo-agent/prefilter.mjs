// Stage 1b — Pre-filter (the funnel). Decide which logos are likely STILL DARK /
// illegible on a dark background, accounting for the live API's auto-invert
// (single-color, all-dark, inline -> recolored to white). Only these need the
// expensive Brandfetch + vision stages — typically ~3% of the catalog.
//
// Output: data/worklist.json   — [{ slug, brandDomain }] broken candidates w/ asset
//         data/manual-needed.json — broken but no domain/asset (can't auto-source)
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node prefilter.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, lightAssetPath } from "./lib/config.mjs";
import { isBrokenOnDark } from "./lib/triage.mjs";

const inventory = JSON.parse(readFileSync(join(DATA_DIR, "inventory.json"), "utf-8")).items;

const work = [];
const manual = [];
for (const t of inventory) {
  if (!t.hasAsset) continue;
  const svg = readFileSync(lightAssetPath(t.slug), "utf-8");
  if (!isBrokenOnDark(svg)) continue;
  if (t.brandDomain) work.push({ slug: t.slug, brandDomain: t.brandDomain });
  else manual.push(t.slug);
}

writeFileSync(join(DATA_DIR, "worklist.json"), JSON.stringify({ items: work }, null, 2) + "\n");
writeFileSync(join(DATA_DIR, "manual-needed.json"), JSON.stringify({ slugs: manual }, null, 2) + "\n");

console.log(`Pre-filter over ${inventory.length} toolkits:`);
console.log(`  broken-on-dark candidates (w/ domain): ${work.length} -> data/worklist.json`);
console.log(`  broken but no domain (manual):         ${manual.length} -> data/manual-needed.json`);
console.log(`\nVision cost estimate: ${work.length} x 3 votes = ~${work.length * 3} Opus calls.`);
