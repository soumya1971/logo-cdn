// Stage 0 — Inventory. Pull EVERY current toolkit + its company domain via the
// Composio SDK (the list response carries meta.app_url, so this is ~2 calls for
// the whole catalog — no per-slug fetch needed).
//
// Output: data/inventory.json — [{ slug, name, brandDomain, hasAsset }]
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node inventory.mjs

import { writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Composio } from "@composio/core";
import {
  COMPOSIO_API_KEY, DATA_DIR, lightAssetPath, hostFromUrl, brandDomain,
} from "./lib/config.mjs";

if (!COMPOSIO_API_KEY) {
  console.error("COMPOSIO_API_KEY is empty. Add it to the repo-root .env.");
  process.exit(1);
}

const composio = new Composio({ apiKey: COMPOSIO_API_KEY });

const items = [];
let cursor = null;
do {
  const page = await composio.client.toolkits.list({ limit: 1000, ...(cursor ? { cursor } : {}) });
  for (const t of page.items) {
    const appUrl = t?.meta?.app_url || null;
    items.push({
      slug: t.slug,
      name: t.name,
      brandDomain: brandDomain(hostFromUrl(appUrl)),
      hasAsset: existsSync(lightAssetPath(t.slug)),
    });
  }
  cursor = page.next_cursor;
} while (cursor);

const withDomain = items.filter((i) => i.brandDomain).length;
const withAsset = items.filter((i) => i.hasAsset).length;
writeFileSync(join(DATA_DIR, "inventory.json"), JSON.stringify({ items }, null, 2) + "\n");

console.log(`Inventory: ${items.length} toolkits -> data/inventory.json`);
console.log(`  with domain: ${withDomain}`);
console.log(`  with light asset: ${withAsset}`);
console.log(`  no asset (skip): ${items.length - withAsset}`);
