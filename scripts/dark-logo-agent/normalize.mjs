// Stage 6 — Normalize & write the approved dark variants.
//
// Reads data/approved.json (the human-approved slug -> candidate map), optimizes
// each candidate SVG with svgo, and writes it to src/assets/{slug}-dark.svg — the
// exact path the live API serves for `/api/{slug}?theme=dark`.
//
// svgo is configured to (a) keep viewBox for responsive scaling and (b) PREFIX
// ids/class names per slug, so generic `.cls-1` selectors can never collide with
// the light asset or another logo if the site ever inlines these SVGs.
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node normalize.mjs

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { optimize } from "svgo";
import { DATA_DIR, OUT_DIR, ASSETS_DIR, darkAssetPath } from "./lib/config.mjs";

const { approved } = JSON.parse(readFileSync(join(DATA_DIR, "approved.json"), "utf-8"));
const CANDIDATES_DIR = join(OUT_DIR, "candidates");

function normalize(svg, slug) {
  const { data } = optimize(svg, {
    multipass: true,
    // preset-default keeps viewBox (removeViewBox is not in the default set in
    // this svgo version), so no override is needed.
    plugins: [
      "preset-default",
      { name: "prefixIds", params: { prefix: `${slug}-dark`, prefixClassNames: true, prefixIds: true } },
    ],
  });
  return data;
}

const written = [];
for (const [slug, file] of Object.entries(approved)) {
  const src = join(CANDIDATES_DIR, file);
  if (!existsSync(src)) {
    console.error(`  ! missing candidate for ${slug}: ${file}`);
    continue;
  }
  const raw = readFileSync(src, "utf-8");
  const out = normalize(raw, slug);
  const dest = darkAssetPath(slug);
  writeFileSync(dest, out);
  written.push({ slug, from: file, dest: dest.replace(ASSETS_DIR + "/", "src/assets/"), bytes: out.length });
}

console.log(`Wrote ${written.length} dark variant(s):\n`);
for (const w of written) {
  console.log(`  ${w.slug.padEnd(16)} ${w.dest}  (${w.bytes} bytes, from ${w.from})`);
}
console.log("\nThe live API now serves these at /api/{slug}?theme=dark.");
