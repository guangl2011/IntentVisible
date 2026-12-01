# IntentVisible — Buyer Intent Library (BIL)

Buyer Intent Lib turns a brand's public website and product-page content into a
versioned, machine-callable library of buyer intents — category questions,
comparison moments, scenario needs, risk objections — with every record traced
to page evidence. No user-behavior tracking, no pixels, no personal profiles.

**Status:** the v3 Intent Library stack is live (correction spec T1–T7 merged):
PSI Marketing Map modeling, canonical `IntentLibraryRecordV3` records with
buyer-voice prompts, measured demand enrichment and derived S/A/B priority,
the Buyer Intent Report on library data, and deterministic YAML/JSON/CSV
exports. The canonical intent model is core-schema `IntentLibraryRecordV3`
(`packages/core-schema/src/intent-library-record-v3.ts`) — every Library
surface reads that one record.

## The Library pipeline

From the correction spec (`docs/spec/intent-library-correction-spec.md` §2):

```text
Brand Knowledge (KB, evidence-cited)  +  Product inventory (crawl evidence)
                 │
                 ▼
   PSI Modeling  — intent-engine Stage A.2 over KB + snapshots      (LLM, validated)
     3–4 MECE personas (6 fields, each Trait cited or assumption:true)
     × 3 scenario types per persona (daily_pain / acute_trigger / final_shelf_comparison)
                 │
                 ▼
   Intent Expansion — 2–5 intents per scenario                     (LLM, validated)
     buyer_stage ∈ BUYER_STAGES_V2, intent_category ∈ INTENT_CATEGORIES_V2,
     pain_point, evidence_urls, demand keywords, fit_score, confidence
                 │
                 ▼
   Demand enrichment — keyword-enrichment run (DataForSEO via treg.to) → measured volume per intent
                 │
                 ▼
   Priority — intent-engine Stage A.4 derivePriorityTier(volume, fit, gap)  (pure code)
                 │
                 ▼
   Prompt Set — 5 buyer-voice prompts per intent, 4 funnel stages   (LLM, validated, gotcha #1)
                 │
                 ▼
   INTENT LIBRARY (one canonical store, versioned, reviewed)  ◄── single source of truth
        │            │                 │                   │
        ▼            ▼                 ▼                   ▼
  Buyer Intent   Product Landing   Site Audit /        Export (YAML per PSI §3,
  Report (UI)    Pages (site-intent  site-visibility    JSON per plan §4.1)
                 mapping)            (reads prompts)
```

`POST /v1/plugin/intent-library/generate` runs the chain as one async job;
`GET /v1/plugin/intent-library` reads the store.

## Documents

| Document | Path | Notes |
|---|---|---|
| Product plan (v1.0, 2026-10-30) | [`docs/plan/buyer-intent-lib-product-plan.md`](docs/plan/buyer-intent-lib-product-plan.md) | Source plan (in Chinese): scope, milestones M1–M5, API design, working principles |
| Core Intent Engine spec | [`docs/spec/core-intent-engine-spec.html`](docs/spec/core-intent-engine-spec.html) | Approved Blueprint for the first build package: Intent Schema v1, Solix golden dataset + importer, URL-to-profile extractor, evidence-first LLM intent generator, minimal async API |
| Intent Library correction spec | [`docs/spec/intent-library-correction-spec.md`](docs/spec/intent-library-correction-spec.md) | Authoritative for the Library module: why the plugin-local graph was replaced, `IntentLibraryRecordV3`, the five non-negotiable principles, tasks T1–T8 |
| PSI framework reference | [`docs/skills/references/psi-framework.md`](docs/skills/references/psi-framework.md) | Normative PSI methodology: persona six fields, three scenario types, double taxonomy, S/A/B priority, YAML export |

## Non-negotiables (from the specs)

- One intent model: the canonical record is core-schema
  `IntentLibraryRecordV3`; the plugin-local graph is a view over the
  core-schema MarketingGraph, never a second model.
- Evidence or assumption, never silent: every persona trait, scenario and
  intent cites evidence URLs from the KB/crawl registry or is flagged
  `assumption: true` and rendered as such.
- Measured or absent: demand numbers come only from a keyword-enrichment run
  (`dataforseo_measured`, with `run_id`); no data ⇒ `null` + a status,
  rendered "not measured" — never 0 and never an LLM number.
- Provenance labels tell the truth: deterministic ⇒ `deterministic`, LLM ⇒
  `llm_generated` (with model id), measured ⇒ `dataforseo_measured` /
  `treg_measured`. Never stamp `llm_simulated` on data no LLM produced.
- Live mode never shows fixtures: fixture/seed data is served only by
  `dev:fixtures` behind a visible "Demo data" banner.
- Every generated intent cites evidence URLs resolvable to stored page
  snapshots (v1 engine invariant, unchanged).
- Schema files change only in dedicated PRs.

## Secret scanning (pre-commit)

Commits are scanned for hardcoded secrets — API keys, tokens, private keys —
by [gitleaks](https://github.com/gitleaks/gitleaks), wired through
[pre-commit](https://pre-commit.com) via `.pre-commit-config.yaml`. The hook
runs in git guard mode: it scans only staged changes and fails the commit,
naming the offending file, line, and rule.

One-time setup:

1. Install the gitleaks binary (v8 or newer) and put it on your `PATH`:
   `brew install gitleaks` — or download a release asset from
   <https://github.com/gitleaks/gitleaks/releases>.
2. Install the hook into this clone:

   ```sh
   pre-commit install
   ```

After that, every `git commit` runs the scanner automatically. To scan the
whole working tree on demand: `gitleaks detect --no-git`. If a commit is
rejected, replace the secret with a placeholder or load it from the
environment — never bypass the hook with `--no-verify`.

## Repository

TypeScript ESM monorepo (pnpm): `packages/core-schema`, `packages/url-extractor`,
`packages/intent-engine`, `packages/intent-importer`, `packages/intent-lib-export`,
`packages/data-providers`, `packages/metrics`, `packages/plugin-schema`,
`packages/plugin-logic`, `packages/shopify-connector`, `packages/client`,
`apps/api`, `apps/web`.
Stack, commands, and verification criteria: see `.obvious/obvious.md` and the
spec documents above.
