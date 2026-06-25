// Scheduled-trigger helper: find toolkits the agent hasn't seen yet.
//
// Pulls the current toolkit list from Composio and diffs it against
// data/seen-toolkits.json. Prints new slugs (one per line). With --commit it
// updates the seen-list (the CI job does this only after a successful apply run).
//
//   node scan-new.mjs            # print new slugs, don't update state
//   node scan-new.mjs --commit   # print + record them as seen
//
// This is what the daily scheduled GitHub Action calls so logos added through
// ANY path (not just a repo commit) still get picked up.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Composio } from "@composio/core";
import { COMPOSIO_API_KEY, DATA_DIR } from "./lib/config.mjs";

const SEEN = join(DATA_DIR, "seen-toolkits.json");
const composio = new Composio({ apiKey: COMPOSIO_API_KEY });

const slugs = [];
let cursor = null;
do {
  const page = await composio.client.toolkits.list({ limit: 1000, ...(cursor ? { cursor } : {}) });
  for (const t of page.items) slugs.push(t.slug);
  cursor = page.next_cursor;
} while (cursor);

const seen = existsSync(SEEN) ? new Set(JSON.parse(readFileSync(SEEN, "utf-8")).slugs) : new Set();
const fresh = slugs.filter((s) => !seen.has(s));

for (const s of fresh) console.log(s); // stdout = the work list for the CI loop

if (process.argv.includes("--commit")) {
  writeFileSync(SEEN, JSON.stringify({ slugs, updated: "ci" }, null, 2) + "\n");
  console.error(`[scan] recorded ${slugs.length} seen; ${fresh.length} new this run`);
} else {
  console.error(`[scan] ${fresh.length} new of ${slugs.length} toolkits (state not updated)`);
}
