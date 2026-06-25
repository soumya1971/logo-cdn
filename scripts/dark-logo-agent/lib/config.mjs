// Shared config for the dark-logo agent.
// Zero external deps so the triage stage runs with no `npm install`.

import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// scripts/dark-logo-agent/lib -> repo root is three levels up.
export const REPO_ROOT = join(__dirname, "..", "..", "..");
export const AGENT_DIR = join(__dirname, "..");
export const ASSETS_DIR = join(REPO_ROOT, "src", "assets");
export const OUT_DIR = join(AGENT_DIR, "out");
export const DATA_DIR = join(AGENT_DIR, "data");

// Minimal .env loader (avoids a dotenv dependency).
function loadEnv() {
  const envPath = join(REPO_ROOT, ".env");
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, "utf-8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const idx = line.indexOf("=");
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadEnv();

export const COMPOSIO_API_KEY = process.env.COMPOSIO_API_KEY || "";
export const BRANDFETCH_API_KEY = process.env.BRANDFETCH_API_KEY || "";
export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || "";

// The dark background the logos are judged against. Matches the CDN preview bg.
export const DARK_BG = "#0a0a0b";

export function pilotSlugs() {
  const { slugs } = JSON.parse(
    readFileSync(join(DATA_DIR, "pilot-slugs.json"), "utf-8")
  );
  return slugs;
}

// The active work set: [{ slug, brandDomain }]. Produced by prefilter.mjs for
// full runs; discover/verdict/review all read this so pilot and full share code.
export function workList() {
  return JSON.parse(readFileSync(join(DATA_DIR, "worklist.json"), "utf-8")).items;
}

// --- Domain normalization (shared by inventory.mjs / resolve-domains.mjs) ---
const NON_BRAND_PREFIXES = new Set(["mcp", "api", "app", "www"]);

export function hostFromUrl(url) {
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

// Reduce a host to the brand apex conservatively: strip a known non-brand first
// label only when 3+ labels remain (never touches mydatascope.com or *.com.au).
export function brandDomain(host) {
  if (!host) return null;
  let labels = host.split(".");
  while (labels.length >= 3 && NON_BRAND_PREFIXES.has(labels[0])) {
    labels = labels.slice(1);
  }
  return labels.join(".");
}

export function lightAssetPath(slug) {
  return join(ASSETS_DIR, `${slug}.svg`);
}

export function darkAssetPath(slug) {
  return join(ASSETS_DIR, `${slug}-dark.svg`);
}

// Locate a Chrome/Chromium binary for headless rendering.
export function findChrome() {
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    process.env.CHROME_PATH,
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}
