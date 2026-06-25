// Stage 2 — Resolve slug -> company domain via the Composio SDK.
//
// The high-level `composio.toolkits.get()` strips `app_url`, so we use the
// SDK's underlying typed client (`composio.client.toolkits.retrieve`) which
// returns the full payload including `meta.app_url` and `base_url`.
//
// Output: data/domains.json  (slug -> { appUrl, brandDomain, source })
//
// Run:  cd scripts/dark-logo-agent && ~/.local/node22/bin/node resolve-domains.mjs

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Composio } from "@composio/core";
import { COMPOSIO_API_KEY, DATA_DIR, pilotSlugs } from "./lib/config.mjs";

if (!COMPOSIO_API_KEY) {
  console.error("COMPOSIO_API_KEY is empty. Add it to the repo-root .env.");
  process.exit(1);
}

// Subdomain labels that are not the brand — strip to reach the apex Brandfetch wants.
const NON_BRAND_PREFIXES = new Set(["mcp", "api", "app", "www"]);

function hostFromUrl(url) {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    try {
      return new URL("https://" + url).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
}

// Reduce a host to the brand apex, conservatively: only strip a known
// non-brand first label, and only when 3+ labels remain (so we never touch
// `mydatascope.com` or multi-part TLDs like `addressfinder.com.au`).
function brandDomain(host) {
  if (!host) return null;
  let labels = host.split(".");
  while (labels.length >= 3 && NON_BRAND_PREFIXES.has(labels[0])) {
    labels = labels.slice(1);
  }
  return labels.join(".");
}

const composio = new Composio({ apiKey: COMPOSIO_API_KEY });
const slugs = pilotSlugs();

async function resolveOne(slug) {
  try {
    const tk = await composio.client.toolkits.retrieve(slug);
    const appUrl = tk?.meta?.app_url || null;
    const baseUrl = tk?.base_url || null;
    const host = hostFromUrl(appUrl) || hostFromUrl(baseUrl);
    return {
      slug,
      appUrl,
      brandDomain: brandDomain(host),
      source: appUrl ? "meta.app_url" : baseUrl ? "base_url" : "none",
    };
  } catch (e) {
    return { slug, appUrl: null, brandDomain: null, source: "error", error: e.message };
  }
}

// Light concurrency — 30 items, batches of 6.
async function run() {
  const out = {};
  for (let i = 0; i < slugs.length; i += 6) {
    const batch = await Promise.all(slugs.slice(i, i + 6).map(resolveOne));
    for (const r of batch) out[r.slug] = r;
  }

  const resolved = Object.values(out).filter((r) => r.brandDomain).length;
  const path = join(DATA_DIR, "domains.json");
  writeFileSync(path, JSON.stringify(out, null, 2) + "\n");

  console.log(`Resolved ${resolved}/${slugs.length} brand domains -> ${path}\n`);
  for (const r of Object.values(out)) {
    const flag = r.brandDomain ? " " : "✗";
    console.log(`  ${flag} ${r.slug.padEnd(18)} ${(r.brandDomain || "NONE").padEnd(24)} ${r.source}`);
  }
}

run().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
