# dark-logo-agent

Backfills **dark-mode logo variants** for Composio toolkits. Output is one file
per logo at `src/assets/{slug}-dark.svg` in this repo (`logo-cdn`). The live API
(`/api/{slug}?theme=dark`) already serves a `-dark.svg` when present, so shipping
is just committing those files — no plumbing change.

## Why this exists

In dark mode, the API auto-inverts a logo to white **only** if it's a single,
all-dark color with no gradients (`src/lib/logo-render.ts`). Multicolor, gradient,
and light-colored logos are served **unchanged** — and a meaningful minority of
those are illegible on a dark background (dark text, near-black marks). This agent
finds that minority and gives them a real dark variant.

Color heuristics alone can't decide this — most "multicolor" logos look fine on
dark. The deciding step is **visual** (render on dark + judge), which is why this
is an agent with vision, not a pure script.

## Runtime

No `bun` needed — runs on Node (the repo's local `~/.local/node22`):

```bash
NODE=~/.local/node22/bin/node
```

Stage 1 (triage) needs **no install**. Later stages need:

```bash
cd scripts/dark-logo-agent
~/.local/node22/bin/npm install
```

## Keys

Set in the repo-root `.env` (gitignored):

- `COMPOSIO_API_KEY` — toolkit metadata (company domain per slug)
- `BRANDFETCH_API_KEY` — primary source for dedicated dark logos

## Pipeline

| Stage | Script | Needs | Status |
|-------|--------|-------|--------|
| 1. Triage — render on dark | `triage.mjs` | Chrome | ✅ |
| 2. Resolve slug → domain | `resolve-domains.mjs` | Composio key | ✅ |
| 3. Discover dark logo (Brandfetch) | `discover.mjs` | Brandfetch key | ✅ |
| 4. Vision verdict — 3-vote ensemble | `verdict.mjs` | Anthropic key | ✅ |
| 5. Review contact sheet (light vs dark) | `build-review.mjs` | Chrome | ✅ |
| 6. Normalize → write `{slug}-dark.svg` | `normalize.mjs` | — | ✅ |
| 7. Ship — branch + PR | git | push access | todo |

Run order: triage → resolve-domains → discover → verdict → build-review →
(human approves into `data/approved.json`) → normalize.

## Pilot

`data/pilot-slugs.json` = the 30 toolkits on page 1 of composio.dev/toolkits.
Prove the full pipeline here before scaling to all ~1,480.
