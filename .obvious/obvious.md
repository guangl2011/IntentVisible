# IntentVisible — Agent Onboarding Notes

Buyer Intent Library (BIL), externally branded IntentVisible. Pipeline v2 adds
the three-stage PSI pipeline (Marketing Graph → Prompt Engine & Monitoring →
Buyer Intent Lib) on top of the v1 core engine. The Intent Library correction
spec (`docs/spec/intent-library-correction-spec.md`) is authoritative for the
Library module — the canonical record is `IntentLibraryRecordV3` and the
plugin Library reads it (see "Canonical intent model" below). Source of
truth: blueprint "IntentVisible Pipeline v2" (art_9zAvKcEq); see
`docs/verification-report.md` for how each of the 13 spec criteria is
verified.

## Canonical intent model

The canonical intent model is core-schema `IntentLibraryRecordV3`
(`packages/core-schema/src/intent-library-record-v3.ts`, correction spec
`docs/spec/intent-library-correction-spec.md` §3). Every Library surface —
Buyer Intent Report, Marketing Map view, Product Landing Pages,
site-visibility prompt reads, exports — reads that one record; the
plugin-local graph is a view over the core-schema MarketingGraph, never a
second model. `apps/api/src/plugin/marketing-map/graph.ts` (the old
plugin-local node shapes — bullet-split personas, round-robin scenario
bindings, hard-coded intents) is **removed**: the file survives only as a
read-time migrator that marks stored pre-T2 maps `legacy: true` and prompts
regeneration. Do not extend a plugin-local intent shape; extend the
core-schema record in a dedicated schema PR.

The five principles of the correction spec §2 are non-negotiable:

1. **One intent model.** The canonical record is core-schema
   (`IntentRecordV2` → `IntentLibraryRecordV3`). The plugin-local
   `SearchIntentNode` is a view derived from it, or deleted. No third model.
2. **Evidence or assumption, never silent.** Every persona trait, scenario
   description and intent cites evidence URLs from the KB/crawl registry, or
   is flagged `assumption: true` and rendered as such in the UI.
3. **Measured or absent.** Volume comes only from a keyword-enrichment run
   (`dataforseo_measured`, with `run_id`). No data ⇒ `null` + `no_data`,
   rendered "not measured", never 0 and never an LLM number. LLM demand
   guesses are allowed only as `tier` with `data_mode: "llm_estimated"`.
4. **Provenance labels tell the truth.** Deterministic code ⇒
   `deterministic`; LLM output ⇒ `llm_generated` (with model id); measured ⇒
   `dataforseo_measured` / `treg_measured`. Never stamp `llm_simulated` on
   data no LLM produced.
5. **Live mode never shows fixtures.** Fixture/seed data is served only by
   `dev:fixtures` and must render a visible "Demo data" banner.

## Stack and runtime matrix

- TypeScript ESM, pnpm monorepo (pnpm 12.x, Node >= 20; CI uses Node 22)
- Packages: `packages/*` + `apps/*`; all tests via Vitest
- Schema contract: Draft 2020-12 JSON Schemas + generated TS types
  (`scripts/generate-types.mjs`, checked by `pnpm generate:check`) + Zod
  runtime validation. v3 (correction spec §3) adds the canonical
  `IntentLibraryRecordV3` (`intent-library-record-v3.ts`): the `demand`
  block (measured-or-absent volume, decoupled from visibility — the F6
  fix), the derived-only `priority` block (`derivePriorityTier` or
  `unscored` + reason), `PromptEntry[]` with the four funnel stages,
  `recommended_content`, `landing_urls`, and the merchant review lifecycle
  (`review_status`, `merchant_edited`); plus the legacy readers that map v2
  records and the plugin seed's intent units to v3.
- LLM: provider-agnostic adapter; live provider is Google Gemini via
  OpenAI-compatible endpoint. ALL fixture-based tests never call the network —
  every v2 stage runs on recorded fixtures in CI.
- DB (apps/web only): Prisma against PostgreSQL (CI provisions Postgres 16);
  DB-backed test suites skip without `DATABASE_URL`
- Object storage for snapshots: local filesystem driver (`SNAPSHOT_DIR`)
- API: Fastify + in-process queue with test fallback (`apps/api`)
- Lint: eslint (flat config, typescript-eslint); formatting: prettier

## Local dev commands

```sh
pnpm install
pnpm --filter @intentvisible/web generate   # prisma client — required before typecheck/test
pnpm -r build                               # build all workspaces
pnpm test                                   # all suites (DB-backed web suites skip without DATABASE_URL)
pnpm lint && pnpm typecheck && pnpm generate:check
pnpm --filter @intentvisible/api dev:fixtures      # API on fixtures (port 4310) — deterministic demo seed, no keys
pnpm --filter @intentvisible/api dev:pipeline      # API with real orchestration
pnpm --filter @intentvisible/web dev               # web app (proxies /plugin-api/* etc. to 4310 in dev)
pnpm --filter @intentvisible/web e2e               # Playwright — boots BOTH servers itself (web + API fixtures)
```

If you run a `next build` locally, note it rewrites the tracked
`apps/web/next-env.d.ts`; `git checkout -- apps/web/next-env.d.ts` restores it.

## Env vars and secrets

- `SECRET_LLM_API_KEY` — LLM API key, injected as a runtime secret only
  (name only; never commit or log a value). Required only for live LLM
  generation, not for tests.
- `LLM_MODEL` — model id for the API server (e.g. a Gemini model name).
- `DATABASE_URL` — Postgres connection string; enables the DB-backed web suites
  and Prisma migrations.
- `SNAPSHOT_DIR` — snapshot storage root (default `/tmp/intentvisible-snapshots`).
- `PORT` — API port (default 3000).

## Codebase map

### Schema and shared contract

- `packages/core-schema` — JSON Schemas, generated TS types, Zod validation.
  v1: Intent Schema + the standalone measurement invariant
  (`measurement_status: "not_measured"` ⇒ `visibility_pct`/`monthly_search_volume`
  must be null). v2 adds: `BUYER_STAGES_V2` (six stages) and
  `INTENT_CATEGORIES_V2` (ten categories) as canonical taxonomies with the v1
  legacy alias mapping table (read-time mapping — no data rewrite);
  Persona / Scenario / PromptRecord / MonitoringRun / MetricsSnapshot /
  MarketingGraph schemas; `DataMode` (`llm_estimated` / `llm_simulated` /
  `provider_measured`) and `MeasurementStatusV2` (adds `simulated`).

### Pipeline v2 packages

- `packages/data-providers` — the two reserved provider interfaces and their
  LLM defaults: `KeywordDataProvider` (demand-tier estimation, temperature 0,
  cached per keyword/country/language/quarter) and `MonitoringRunner`
  (LLM-simulated platform-persona answers for ChatGPT Search, Perplexity,
  Google AI Overviews, Gemini). Advanced impls (DataForSEO, Visible, native
  APIs) implement the same interfaces later; fixture providers pass the same
  conformance suite as the defaults (`tests/conformance-suite.ts`), so callers
  cannot branch on implementation identity.
- `packages/metrics` — pure-function calculators over stored monitoring runs:
  Visibility %, Leader Gap, Void Rate (≥25% ⇒ opportunity tag), Citation
  Share, Sentiment Index, baseline consensus (`stable`/`noisy` at ±10 points),
  plus the deterministic answer parser. Every computed snapshot carries a full
  provenance block (run count, platforms, date range, model, data_mode);
  mixed-mode baselines are a typed rejection.
- `packages/intent-lib-export` — deterministic Export Spec v2 renderer:
  YAML records + grouped human document + Data Mode header, ≥30% visibility
  floor, Revenue (≥50%) / Market (30–49%) split, single metadata block.
  Golden-file and round-trip tested; nothing recomputes stored metrics.

### Engine and ingestion

- `packages/intent-engine` — evidence-first LLM generation, validation +
  typed drop log, market-scoped semantic dedup to stable `intent_id`s with
  version bumps. v2 generation modes: Stage A (crawl-plan pass + persona/
  scenario/competitor modeling → validated Marketing Graph; every claim cites
  a snapshot or is flagged `assumption`; thin crawls fail loudly) and Stage B
  (deterministic intent selection — volume tier desc, gap desc, `intent_id`
  tie-break; 5–7 persona-voiced prompts per selected intent; near-duplicate
  collapse; monitoring-plan assembly with blueprint defaults).
- `packages/url-extractor` — robots-aware fetcher, snapshot storage with
  `content_hash`, JSON-LD / meta-tag / HTML profile extraction with per-field
  evidence URLs. Stage A's crawl input.
- `packages/intent-importer` — Solix golden dataset (CSV/JSON) importer into
  Intent Schema v1; maps measurement-derived fields to standalone nulls.
- `packages/shopify-connector` — OAuth, Admin GraphQL catalog sync, webhook
  verification. The Shopify app install is one of the v2 install triggers.

### Applications

- `packages/client` — typed client for the API.
- `apps/api` — Fastify REST API. v1 analyze endpoints + job state machine
  (queued → fetching → extracting → generating → validating → complete|failed,
  typed failure reasons). v2 pipeline orchestration in
  `src/orchestration/`: install-triggered lifecycle (`site_url` fallback or
  Shopify install), gate endpoints (list/approve/edit/reject/timeout),
  recurring monitoring scheduler with usage guard, lib publish with
  provenance-complete version bumps, provider-configuration surface
  (default `llm`). The plugin Library surface (correction spec T2–T7,
  `src/plugin/`): Brand Knowledge; Marketing Map generation via
  intent-engine Stage A.2 over the core-schema MarketingGraph — the old
  plugin-local graph shapes in `marketing-map/graph.ts` are REMOVED, the
  file is now only the legacy-map read-time migrator (legacy maps are
  marked `legacy: true` and prompt regeneration, never faked); the Intent
  Library (`intent-library/`: generate job, list/detail/patch, export) with
  demand enrichment + derived S/A/B priority and buyer-voice prompts
  written into the records; and site-intent matching that feeds
  `landing_urls` from library records. Live mode never serves the fixture
  seed.
- `apps/web` — Next.js app: two-step post-install onboarding (install status,
  country/language selectors defaulting USA/English), Gate 1–3 review screens,
  metrics dashboard, published-lib browser, human decision / agent outcome
  APIs, Prisma schema and migrations.

### Pipeline job states

The v2 pipeline reuses the v1 job queue's state machine with this status
vocabulary (`apps/api/src/orchestration/types.ts`, in run order — every
transition guarded by `canTransition`):

```
installed → crawling → research → modeling → estimating
  → [pending_gate_1] → selecting → expanding
  → [pending_gate_2] → monitoring → computing
  → [pending_gate_3] → complete            (any state → failed)
```

- Gate statuses are skipped entirely when the gate is off; a gate left
  unanswered past its timeout (default 72h) records `auto_approved` and
  auto-proceeds — the pipeline never blocks by default.
- Rejection re-enters the corresponding stage: `pending_gate_1` → crawling
  (Stage A re-models with feedback), `pending_gate_2` → selecting,
  `pending_gate_3` → complete unpublished.
- Iteration (monthly default / weekly opt-in) is a recurring job in this same
  state machine, not a second system; hitting the usage cap pauses the
  schedule with a notification, never a silent coverage drop.
- A monitoring plan belongs to exactly one market (country + language); a
  market change re-baselines, never mixes.

### Intent Library (correction spec, v3)

- `apps/api/src/plugin/intent-library/` — the canonical store and its API:
  `POST /v1/plugin/intent-library/generate` (async job running the T2 → T3
  → T4 → T5 chain), `GET /v1/plugin/intent-library/jobs/:job_id`,
  `GET /v1/plugin/intent-library` (filters `stage`/`category`/`persona_id`/
  `priority`/`review_status`, facet counts, pinned map/KB/inventory/
  enrichment versions), `GET /v1/plugin/intent-library/:intent_id`
  (record + full evidence chain), `PATCH /v1/plugin/intent-library/:intent_id`
  (edit + review status, new version + audit row),
  `GET /v1/plugin/intent-library/export?shop_id&format=yaml|json|csv`, and
  the compat read `GET /v1/plugin/shops/:shop_id/intents` (library-backed
  in live mode, seed only in fixtures mode). Every response carries a
  `data_mode` header; the Demo banner on the Library pages derives from it.

### Docs

- `docs/verification-report.md` — spec acceptance verification with evidence
  (13 v2 criteria + pointers to the v1 report in git history).
- `docs/plan/`, `docs/spec/` — product plan and v1 spec;
  `docs/spec/intent-library-correction-spec.md` — the Library correction
  spec (v3, T1–T8).
- `docs/skills/` — the portable agent skills (Anthropic convention):
  `site-research/` (Brand Knowledge + demand enrichment + PSI procedure),
  `site-intent/` (intent↔page matching), `site-audit/`,
  `geo-audit-report-format/`, and the normative PSI reference
  `references/psi-framework.md`. The skill contract tests in `apps/api`
  assert the documented endpoints exist on the live app — update the
  SKILL.md files whenever a route changes.

## Local verification steps (evidence)

1. `pnpm lint`, `pnpm typecheck`, `pnpm generate:check` — all exit 0.
2. `pnpm test` — 816 tests passing, 33 skipped (the DB-backed web block;
   core-schema 128, intent-engine 130, plugin-logic 62, data-providers 56,
   api 80, shopify-connector 52, metrics 40, intent-lib-export 32,
   url-extractor 29, importer 16, plugin-schema 21, client 23, web 147).
3. With `DATABASE_URL` + `prisma migrate deploy`: web suites run 180/180.
4. `pnpm --filter @intentvisible/web e2e` — 15 Playwright tests, including
   the 8-test plugin-flow spec asserting the seed rules and red lines;
   Playwright boots the web server and the API fixture server itself.
5. Full breakdown of spec criterion → test file is in
   `docs/verification-report.md` (Pipeline v2 13 criteria + plugin Phase I
   acceptance evidence); CI on `main` green across all merged PRs.
