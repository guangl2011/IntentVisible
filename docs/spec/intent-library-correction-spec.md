# Intent Library — Correction Spec (v3)

**Status:** Approved by product owner — implement as written.
**Date:** 2026-11-30
**Scope:** The Intent Library module only (Brand Knowledge → Marketing Map → Buyer Intent Report → Product Landing Pages). Site Audit, Attribution, Intent Audit and Intent Match are out of scope except where they *consume* the library.
**Audience:** Obvious Autobuild. Read §0 and §1 before writing any code. Implement §4 as **one PR per task, in order**. Do not merge tasks.

Normative references (already in the repo — read them, do not paraphrase them away):

- `docs/skills/references/psi-framework.md` — PSI methodology (persona six fields, three scenario types, double taxonomy, S/A/B priority, YAML export).
- `docs/plan/buyer-intent-lib-product-plan.md` §2.1, §3 M2/M3, §4.1 — the intent record fields and the measured/not-measured boundary.
- `docs/plan/intentvisible-plugin-design-v1.4.md` §2.3 — what the Buyer Intents page must show.
- `docs/skills/site-research/SKILL.md` — keyword enrichment (DataForSEO via treg.to) and PSI steps 1–5.

---

## 0. Why this spec exists

The Library pages look complete, but the intent library underneath them is not real. The product owner's instructions (PSI framework, evidence-first intents, measured demand, S/A/B priority) were implemented as a **template/string-splitting imitation** in the plugin, while the proper engine that already exists in `packages/intent-engine` + `packages/core-schema` v2 is not used by any Library page. This spec corrects that.

## 1. Findings (what is wrong today, with file references on `main` @ 752188b)

### F1 — Buyer Intent Report shows demo data only (critical)
`/plugin/intents` → `GET /v1/plugin/shops/:shop_id/intents` → `PluginReadStore.listIntentUnits()` (`apps/api/src/plugin/store.ts:122`). The only writer of the `intent_units` / `intent_prompts` tables is `seedPluginDb()` (`packages/plugin-schema/src/seed.ts:460`). Nothing in the Brand Knowledge → Marketing Map → site-visibility flow ever writes an intent there. **A merchant who runs the whole Library flow still sees the fixture intents.** The page that is supposed to *be* the intent library is disconnected from it.

### F2 — Marketing Map is not PSI modeling; it is a Markdown bullet splitter (critical)
`apps/api/src/plugin/marketing-map/generate.ts` `deriveMarketingMapGraph()`:
- Personas = one per `## Audiences` bullet, fields filled by splitting the bullet on dashes/semicolons in order (`core_role`, then `anxiety`, then `primary_focus`…). Field meaning depends on punctuation, not content.
- **Scenarios = one per `## Products & Offerings` bullet.** A product is not a usage scenario. The PSI three scenario types (Daily Routine Pain / Acute Trigger / Final Shelf-Cart Comparison) are not modeled at all.
- Scenarios are bound to personas **round-robin** (`generate.ts:218`, `personas[index % n]`) — an arbitrary, meaningless edge.
- **Exactly one intent per scenario**, whose name *is* the scenario (= product) name (`generate.ts:233`). `intent_type` is hard-coded `"scenario-based recommendation"` and `purchase_intent` hard-coded `"medium"` (`generate.ts:238–239`) for every intent.
- Caps: 5 personas, 6 scenarios ⇒ **at most 6 intents per shop**. The Solix reference library has dozens.
- Persona fields required by PSI (cognitive bias/objections, decision triggers, AI-search language fingerprint) do not exist in the plugin graph schema (`marketing-map/graph.ts`).
- No `buyer_stage`, no `intent_category` (from the canonical taxonomy), no `pain_point`, no `evidence_urls` (the generator parses cited URLs in `citedUrls()` and then **throws them away**), no `confidence`, no priority.
- Everything is stamped `data_mode: "llm_simulated"` although no LLM runs in this step — a provenance label that is simply false.

### F3 — A correct engine exists but is bypassed (root cause)
`packages/core-schema` v2 already defines what the product owner asked for: `PersonaRecordSchema` (six PSI fields, each an evidence-cited `Trait` or flagged `assumption: true`), `ScenarioRecordSchema` (`scenario_type` ∈ `daily_pain | acute_trigger | final_shelf_comparison`), `BUYER_STAGES_V2`, `INTENT_CATEGORIES_V2`, `PRIORITY_TIERS`, `IntentRecordV2Schema`, `DemandEstimateSchema`. `packages/intent-engine/src/stage-a/` implements A.1 entity resolution, A.2 persona/scenario/intent-topic modeling with evidence validation, and A.4 deterministic S/A/B scoring (`scoring.ts`). The plugin graph file says so explicitly: *"This is the plugin's own presentational graph, not the pipeline v2 MarketingGraph"* (`marketing-map/graph.ts` header). Result: two parallel intent models, and the Library uses the weak one.

### F4 — Search demand is measured but never reaches an intent (high)
`POST /v1/plugin/research/keywords/enrich` persists DataForSEO volume/CPC/SERP runs (`apps/api/src/plugin/keyword-enrichment/`). No Marketing Map node, intent, priority or page reads them. The PSI rule "Volume must be measured" is therefore impossible to satisfy, and no intent has an S/A/B tier.

### F5 — Prompts are string templates in the wrong taxonomy (high)
`apps/api/src/plugin/site-visibility/generate.ts`:
- Prompts are fill-in templates (`"I'm trying to figure out ${need}${suffix}. What are the best options…"`), not buyer voice. They ignore the persona's language fingerprint because the graph has none.
- Comparison prompt is `"${brand} vs its main competitors…"` (`:127`) — the competitor list is an input but no competitor is ever named. The AEO reference requires named head-to-head prompts (e.g. "Anker SOLIX F2000 vs EcoFlow Delta 2 Max…").
- `buyer_stage` holds the *funnel stage* (`category_discovery…`) instead of the canonical PSI buyer stage (`Awareness…Expansion`); `intent_category` is set to the hard-coded `intent_type` string (`:145`) — not one of the taxonomy values.
- `recommended_proof` is one boilerplate sentence for every intent (`:96`).
- Prompts live only inside the visibility prompt set; the library itself (`IntentRecordV2.prompts`) never receives them.

### F6 — Demand and visibility are wrongly coupled in the schema (medium)
`IntentRecordV2Schema` forces `monthly_search_volume = null` whenever `measurement_status = "not_measured"` (`intent-record-v2.ts:79,89`). `measurement_status` describes **AI visibility** measurement. DataForSEO search volume is a separate, independent measurement. With the current rule an intent cannot carry a measured volume until it also has a visibility run — which blocks PSI priority scoring (Volume is input #1).

### F7 — Product Landing Pages still renders fixture SKU mappings (medium)
`apps/web/src/app/(plugin)/plugin/products/page.tsx:11,145` imports `SKU_MAPPINGS` from `lib/plugin/demo-fixtures` and renders it next to the real inventory.

### F8 — Onboarding/README are stale, which degrades agent instruction-following (medium)
`README.md` still says *"core intent engine — implementation starting"*; it does not describe the plugin, the Library, or which intent model is canonical. `.obvious/obvious.md` documents pipeline v2 but not that the plugin Library must use it. Future runs therefore keep extending the plugin-local graph.

---

## 2. Target design (what "correct" means)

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

Principles (non-negotiable):

1. **One intent model.** The canonical record is core-schema (`IntentRecordV2` → `IntentLibraryRecordV3`, §3). The plugin-local `SearchIntentNode` becomes a *view* derived from it, or is deleted. No third model.
2. **Evidence or assumption, never silent.** Every persona trait, scenario description and intent cites evidence URLs from the KB/crawl registry, or is flagged `assumption: true` and rendered as such in the UI.
3. **Measured or absent.** Volume comes only from a keyword-enrichment run (`dataforseo_measured`, with `run_id`). No data ⇒ `null` + `no_data`, rendered "not measured", never 0 and never an LLM number. LLM demand guesses are allowed only as `tier` with `data_mode: "llm_estimated"` (existing `DemandEstimateSchema` rule).
4. **Provenance labels tell the truth.** Deterministic code ⇒ `deterministic`; LLM output ⇒ `llm_generated` (with model id); measured ⇒ `dataforseo_measured` / `treg_measured`. Never stamp `llm_simulated` on data no LLM produced.
5. **Live mode never shows fixtures.** Fixture/seed data is served only by `dev:fixtures` and must render a visible "Demo data" banner.

## 3. Schema: `IntentLibraryRecordV3` (core-schema, dedicated PR)

Add `packages/core-schema/src/intent-library-record-v3.ts` (+ JSON Schema + generated types, per repo convention). It extends `IntentRecordV2` as follows (fields not listed keep v2 semantics):

| Field | Type | Rule |
|---|---|---|
| `schema_version` | `"3.0.0"` | |
| `persona_id`, `scenario_id` | string | Must resolve in the pinned Marketing Graph version |
| `scenario_type` | `daily_pain \| acute_trigger \| final_shelf_comparison` | Copied from the scenario |
| `buyer_stage` | `BUYER_STAGES_V2` | Required (v2 had it; keep) |
| `intent_category` | `INTENT_CATEGORIES_V2` | Required; never free text |
| `pain_point`, `persona` | string | **Required** in v3 (optional in v2) |
| `prompts` | `PromptEntry[]` (1–10) | `{prompt_id, text, funnel_stage, branded: boolean, language}`; `funnel_stage` ∈ `category_discovery \| use_case_scenario \| head_to_head_comparison \| trust_support_purchase_validation` — **a separate field from `buyer_stage`** |
| `demand` | object | `{keywords: string[], monthly_search_volume: int\|null, cpc: number\|null, competition: number\|null, status: "measured"\|"no_data"\|"not_requested", source: "dataforseo_measured"\|null, enrichment_run_id: string\|null, enrichment_version: int\|null}` — `measured` ⇒ volume non-null and run id present; otherwise volume null |
| `priority` | object | `{tier: "S"\|"A"\|"B"\|null, volume_tier, fit_score (0–1, llm_estimated), void_rate_pct: number\|null, status: "scored"\|"unscored", unscored_reason?: string}` — tier is **derived only** by `derivePriorityTier`; null + `unscored` when any input is missing |
| `recommended_content` | `{angle, required_proof, recommended_cta}` | Per PSI YAML §3; `required_proof` must reference the intent's own evidence, not boilerplate |
| `landing_urls` | url[] | From the site-intent match run (may be empty = coverage gap) |
| `review_status` | `draft \| approved \| rejected \| retired` | Merchant review state (design §2.3 Gate 2/3) |
| `merchant_edited` | boolean | True once a merchant edits text; regeneration must not overwrite edited fields |
| `generation_method`, `generation_model`, `generated_at` | | As v2; required for `llm_with_page_evidence` |

**Remove the coupling from F6:** `monthly_search_volume` moves into `demand`. The v2 `not_measured ⇒ volume null` rule is kept only for the v2 record (back-compat); v3's `measurement_status`/`visibility_pct` describe AI visibility only.

Add a legacy reader that maps v2 records (and the plugin seed's `intent_units`) to v3 with `priority.status = "unscored"`, `demand.status = "not_requested"`.

Tests: valid/invalid fixtures for every rule above; round-trip JSON Schema ↔ Zod parity (existing contract-test pattern).

## 4. Tasks for Obvious (one PR each, in this order)

Every task: lint, typecheck, `generate:check`, unit + e2e green; all LLM calls in tests use recorded fixtures (no network); PR description lists which acceptance criteria are met with evidence.

### T1 — Schema v3 (core-schema only)
Implement §3. No other package changes. **Acceptance:** schema + JSON Schema + generated types + legacy mapper + tests; `pnpm generate:check` passes.

### T2 — Replace Marketing Map generation with real PSI modeling
- Delete the bullet-splitting derivation in `apps/api/src/plugin/marketing-map/generate.ts` (`parseKbSections` may stay as a KB reader).
- New pipeline: inputs = latest KB (markdown + its evidence URLs) + latest product inventory (page titles/URLs/evidence) + snapshots already stored by brand-knowledge. Call **intent-engine Stage A.2 modeling** (`stage-a/modeling.ts`), adapted to accept the KB as context, through the existing LLM adapter. If Stage A.2's input contract does not fit, add an adapter in `intent-engine` — do **not** write a new modeling prompt in `apps/api`.
- Output: a core-schema `MarketingGraph` (personas = `PersonaRecordSchema`, scenarios = `ScenarioRecordSchema`, exactly 3 scenario types per persona, 3–4 personas). Store it versioned per shop with `kb_id/kb_version` and `inventory_run_id/version` pinned.
- Replace the plugin graph schema (`marketing-map/graph.ts`) with the core-schema graph; keep a read-time migrator for stored v1/v2 plugin maps that marks them `legacy: true` and prompts the merchant to regenerate (do not fake the missing fields).
- Board UI (`marketing-map-board.tsx`): persona cards show all six fields; uncited traits show an "Assumption" chip; evidence URLs open in a drawer.
- Typed errors: `kb_missing` (409), `inventory_missing` (409, warn-only — modeling may proceed without it but records `inventory_run_id: null`), `llm_unavailable` (502), `llm_invalid_output` (502), `evidence_insufficient` (422 when < 3 personas survive validation — return what survived, never pad).
- **Acceptance:** for the recorded Solix KB fixture: 3–4 personas, each with 6 fields; 3 scenarios per persona with distinct `scenario_type`; every non-assumption trait cites a URL present in the KB/crawl registry; no product name used as a scenario name; same fixture ⇒ identical graph (idempotent); provenance `llm_generated` + model id.

### T3 — Intent expansion + canonical Intent Library store + API
- For each scenario, generate **2–5 intents** via intent-engine (reuse `generate.ts` evidence-first generation + `dedup.ts` semantic dedup). Each intent: `buyer_stage`, `intent_category` from the canonical enums, `pain_point`, `persona`, `evidence_urls`, 1–3 demand keywords, `fit_score`, `confidence`. Target 15–60 intents per shop after dedup; never pad to reach a count.
- New table `intent_library_records` (Drizzle, plugin DB) storing `IntentLibraryRecordV3` JSON + indexed columns (`shop_id, intent_id, intent_version, review_status, priority_tier`). Highest version wins; re-generation creates new versions, preserves `merchant_edited` fields and `review_status` of unchanged intents.
- API (replace the seed-backed routes for live mode):
  - `POST /v1/plugin/intent-library/generate {shop_id}` → async job (202) running T2 → T3 → T4 → T5 chain; `GET /v1/plugin/intent-library/jobs/:id`.
  - `GET /v1/plugin/intent-library?shop_id&stage&category&persona_id&priority&review_status` → records + facet counts + pinned versions (map, KB, inventory, enrichment run).
  - `GET /v1/plugin/intent-library/:intent_id?shop_id` → record + full evidence chain (persona → scenario → intent → prompts → landing URLs).
  - `PATCH /v1/plugin/intent-library/:intent_id` → edit `intent_name/pain_point/prompts/recommended_content`, set `review_status`; writes a new version + audit row.
- `GET /v1/plugin/shops/:shop_id/intents` keeps working: in live mode it reads `intent_library_records`; it reads the seed **only** when the server runs in fixtures mode.
- **Acceptance:** after `generate` on the Solix fixture, `GET /intent-library` returns ≥ 15 intents spanning ≥ 4 buyer stages and ≥ 4 intent categories; zero intents whose name equals a product title; every record validates against v3; the seed is unreachable from the live server (test asserts it).

### T4 — Demand enrichment + S/A/B priority
- After T3, collect each intent's demand keywords + persona language-fingerprint phrases, call the existing keyword-enrichment service (`source: "brand_knowledge"`), and write results into each record's `demand` block with `enrichment_run_id/version`.
- `volume_tier` from measured volume: thresholds in one config constant (`high ≥ 1000`, `medium ≥ 100`, else `low` — product owner may tune); `no_data` ⇒ `priority.status = "unscored"`, `unscored_reason: "volume_not_measured"`.
- `void_rate_pct`: from the latest site-visibility run's per-intent opportunity void if present; otherwise use Stage A spot-check void rate if run; otherwise `null` ⇒ unscored with `gap_not_measured`. **Never substitute a default.**
- Tier via `intent-engine/src/stage-a/scoring.ts::derivePriorityTier` — no new scoring code.
- treg.to failures: keep the run's typed errors; intents remain `demand.status = "not_requested"`; generation job completes with a warning, not a failure.
- **Acceptance:** with the recorded DataForSEO fixture, measured intents carry volume + run id; `no_data` keywords render "not measured"; priority tiers match a hand-computed table in the test; no tier exists on an intent missing any input.

### T5 — Buyer-voice prompts written into the library
- Replace the template generator in `apps/api/src/plugin/site-visibility/generate.ts` with an LLM pass (intent-engine adapter) that writes 5 prompts per intent into the library record: 1 category discovery, 2 use-case/scenario, 1 head-to-head, 1 trust/validation. Inputs: persona (incl. `ai_language_fingerprint`), scenario, intent, brand, **named competitors**, product names from the intent's landing pages.
- Keep gotcha #1 as a validator (discovery/use-case unbranded); add: head-to-head prompts must name the brand **and at least one competitor or competing model by name** when the competitor list is non-empty; first-person; no duplicated prompt text within a shop (dedup by normalized text).
- `recommended_content.required_proof` must cite the intent's evidence (spec table, review count, certification found on the page) or say "no on-page proof found — create: …".
- site-visibility **reads prompts from the library** (approved intents only, or all if none approved yet, flagged in the run's provenance) — it no longer generates prompts itself. Prompt-set versioning keys off the library version.
- **Acceptance:** fixture run produces 5 prompts/intent, 0 branded discovery prompts, 100% of head-to-head prompts name a competitor when competitors exist, 0 template-identical prompts across intents (string-similarity test < 0.9 between any two prompts of the same funnel stage).

### T6 — Library UI on real data
- **Buyer Intent Report** (`/plugin/intents`, `buyer-intents-panels.tsx`): table grouped by persona × buyer stage with filters (stage, category, persona, priority, review status); columns: intent, stage, category, priority tier (or "Unscored — reason"), monthly volume (or "Not measured"), visibility (or "Not measured"), landing page coverage (✓ / gap), review status. Bulk approve/reject. Detail page (`/plugin/intents/[intentId]`) shows the full evidence chain, prompts grouped by funnel stage, edit form (PATCH), version history.
- Empty state when no library exists: "Generate your intent library" CTA → `POST /intent-library/generate` with job progress; never fixture rows.
- **Product Landing Pages**: remove `SKU_MAPPINGS` fixture usage in live mode; the intent column comes from the site-intent run joined to library records (approved first). Unmatched intents are listed as "coverage gaps".
- Marketing Map intent cards link to the library detail page (one record, one URL).
- Fixtures mode shows a persistent "Demo data" banner on every Library page.
- en/zh dictionary for all new strings (no mixed locale).
- **Acceptance:** Playwright journey on the live-mode test server with recorded LLM/treg fixtures: upload KB → generate library → see ≥ 15 intents → approve 3 → edit one prompt → regenerate → edited prompt preserved → Products page shows mapped intents with no fixture rows.

### T7 — Export + golden tests
- `intent-lib-export`: add v3 renderers — YAML per `psi-framework.md` §3 (one record per prompt, `Visibility`/`Monthly Volume` printed with provenance or "not measured") and JSON per plan §4.1. `GET /v1/plugin/intent-library/export?shop_id&format=yaml|json|csv`.
- Golden test: Solix golden dataset (intent-importer) → v3 → export → byte-stable golden files.
- **Acceptance:** golden tests pass; no export contains a number without its provenance label.

### T8 — Docs and onboarding
- `README.md`: current status, the Library pipeline diagram from §2, and "the canonical intent model is core-schema `IntentLibraryRecordV3`".
- `.obvious/obvious.md`: add a "Canonical intent model" section and the five principles in §2; mark `apps/api/src/plugin/marketing-map/graph.ts` (old) as removed.
- `docs/skills/site-research/SKILL.md` + `site-intent/SKILL.md`: update endpoints and field names to the library API.

## 5. Explicitly out of scope / do not do

- Do not build a new scoring formula, a new prompt taxonomy, or a new persona schema — reuse core-schema v2 + intent-engine.
- Do not add AI-traffic attribution (founder decision 2026-10-31; see the DeepLumen optimization report v2). The library's downstream is the **affiliate / entertainment traffic match**; keep `landing_urls` and `review_status` because Intent Match will consume approved intents later.
- Do not change Attribution, Commission, Intent Audit or Site Audit pages beyond reading prompts/intents from the library.
- Do not invent volumes, visibility, competitors or proof. Missing ⇒ `null` + reason, rendered as such.
- Do not stamp `llm_simulated` on non-LLM output.
- Do not merge two tasks into one PR. If a task reveals that this spec is wrong, stop and open a question in the PR description instead of improvising.

## 6. Definition of done (whole spec)

1. A merchant with no prior data can go Brand Knowledge → Generate Intent Library and see their own (not fixture) intents, personas and scenarios.
2. Every intent carries canonical `buyer_stage` + `intent_category`, cited evidence (or an assumption flag), 5 buyer-voice prompts, a measured volume or "not measured", and an S/A/B tier or an explicit unscored reason.
3. Buyer Intent Report, Marketing Map, Product Landing Pages and Site Audit all read the same intent records (same `intent_id` + version everywhere).
4. Fixtures are reachable only in fixtures mode and are labeled.
5. All checks green; golden exports stable.

## 7. Spec amendments

### 2026-12-23 — FIX-8: export field fidelity — human labels and the Branded flag

Amends §4 T7's export shape:

- **Human labels over raw ids.** The v3 export input takes `brandName`
  (the map's FIX-7 `brand_name`) and a `scenarioDescriptions` lookup
  (scenario_id → text, from the pinned graph's scenario nodes). `Brand`
  prints the display name, falling back to the record's `brand_id` only
  when no name was supplied; `Scenario Context` prints
  `"<type>: <description>"` for a resolved scenario, and a legacy
  record's minted id — which resolves to no graph scenario — prints its
  id labeled `(legacy — no scenario description)` instead of an
  invented sentence. The caller supplies the lookup (the API route
  derives it from the pinned map); no export invents a label.
- **Branded flag per prompt row.** Every YAML/CSV prompt row carries
  `Branded: true|false` from `PromptEntry.branded`, so a reader sees
  the gotcha #1 branded-detection status without re-deriving it.
- **Golden dataset.** The golden test passes competitors, the brand
  name, and the (empty) scenario lookup to all three renderers — the
  CSV Competitor Benchmarks column is populated and asserted, and the
  legacy fallback path stays exercised.

### 2026-12-23 — FIX-5: the T5 similarity bar is enforced at generation time

Amends §4 T5's acceptance paragraph:

- **Generation-time check.** The T5 validator
  (`intent-engine/src/library/prompt-generation.ts::validateGeneratedPromptSet`)
  enforces the same-stage near-duplicate bar, not just exact-text dedup: a
  generated prompt whose token-Jaccard similarity to any already-written shop
  prompt of the SAME funnel stage (other intents) is ≥ 0.9 is a validation
  failure fed back into the existing retry — a violating prompt is never
  dropped or rewritten, the same contract as gotcha #1. The bar also applies
  between prompts inside one intent's set.
- **One shared implementation.** The token-Jaccard helper moved into
  `intent-engine/src/library/prompt-similarity.ts` (`tokenJaccardSimilarity`,
  `promptTokens`, `PROMPT_SIMILARITY_THRESHOLD = 0.9`); the site-visibility
  library-projection acceptance test uses it and stays as the regression
  guard over the projected set.

### 2026-12-23 — FIX-7: real brand name, aliases, and the shop-configured market

Amends §4 T2 (map generation inputs) and the T5 branded-detection rule:

- **Brand name resolution.** `readKbBrandName` reads the full first line under
  the `# Brand Profile` heading **specifically** (never any H1), trimmed at the
  first ` — ` / ` - ` / `.` separator and never cut to one word; the final
  fallback is the site host. The resolved name is stored as `brand_name` on the
  core-schema `MarketingGraph` (optional — legacy graphs read back without it)
  and on the map row, and T5's "head-to-head names the brand" rule plus gotcha
  #1 branded detection accept a brand **alias list** (every token sequence of
  the full name, longest first — e.g. `["Anker SOLIX", "Anker", "SOLIX"]`), so
  a prompt naming only "SOLIX" counts as branded.
- **Shop-configured market.** Country/language are read from the plugin shops
  table (Settings field, `PUT/PATCH /v1/plugin/shops/:shop_id/market`), stored
  on the map entry, and copied onto every library record. The KB is
  market-free by the build owner's locked decision. An unconfigured shop falls
  back to US/en with a **logged** warning — the fallback is never silent, and
  a half-configured row (one half set, one null) resolves to the fallback as a
  pair. The KB's `site_research` market hint is not consulted.
- **Settings surface.** The plugin Settings page gains a Target Market section
  (country/language inputs, client-validated ISO 3166-1 alpha-2 / ISO 639-1,
  save and clear) rendered from the shop row in both locales.

### 2026-12-23 — FIX-4: visibility runs write back into the library; deterministic re-score

Amends §4 T4 and the library API surface in §4 T3 (new endpoint — see "Spec
amendments" note in the PR body):

- **Write-back.** `IntentLibraryPipeline.applyVisibilityRun(shopId, run, promptSet)`
  is called from the site-visibility runner's completion (the same `afterRun`
  seam pattern the site-intent match uses) in `server.ts` and
  `dev-live-server.ts`. For each current, non-retired record the run measured
  (its prompts bind the run's samples to the intent — the same grouping
  `visibility-void.ts` already used for the T4 void ladder), it writes
  `visibility_pct` (Brand Visibility %, fl_RYLeL8Lm, over the intent's own
  samples), `measurement_status: "measured"`, `measurement_source` (the engines
  that produced the answers) and a `MeasurementProvenance` (source: run id,
  model_id: engines, date_range: run window), and recomputes the priority via
  `derivePriorityTier` over stored demand + fit + the run's void rate. Records
  the run did not measure keep their previous visibility — never reset to 0.
  Unchanged records write nothing; the audit `change_source` is
  `visibility_run`.
- **Grouping bug fixed.** The pre-FIX-4 `latestIntentVoidRates` grouping built
  each intent's sample group with a `map.get(...) ?? {...}` default and never
  stored it back — the map stayed empty and every intent read "gap not
  measured". The shared `groupRunSamplesByIntent` fixes the get-or-create.
- **Re-score.** `POST /v1/plugin/intent-library/rescore {shop_id}` →
  `{ shop_id, versions_written, scored }`: re-derives every record's priority
  from stored demand/fit/visibility — deterministic code, no LLM and no treg
  call. The Buyer Intent Report exposes it as "Recalculate priority".
- **Spot-check rung removed.** The KB-modeled graphs (§4 T2) have no intent
  topics and no Stage A spot-check probe, so `spotCheckVoidRateOfGraph` was
  dead code; `resolveVoidRate` now goes from the visibility run's per-intent
  void straight to `gap_not_measured`. No default void rate is ever
  substituted.
- **Prompt-set traceability.** The projected prompt set's version IS the
  library version it read (existing behavior, now load-bearing): a run pins
  the set by id + version, so a written `visibility_pct` is traceable to the
  prompts that measured it.

### 2026-12-23 — FIX-3: T5 respects approval, fails per intent, runs after landing URLs exist

Amends §4 T5 and the generate-route chain order in §4 T3:

- **Chain order.** The generation chain is T2 → T3 → **site-intent match** → T4 → T5: the
  site-intent match runs over the freshly merged library records and `syncLandingUrls`
  writes the matched URLs back **before** T4/T5, so the T5 pass sees the intent's real
  landing pages (product-name grounding for gotcha #1 and `required_proof`). A typed match
  failure — no map, no inventory, an `llm_assisted` outage — skips the step with a warning
  and keeps `landing_urls` as stored (empty for fresh drafts); it never fails the chain.
  The job's steps list gains `site_intent_match` between `intent_expansion` and
  `demand_enrichment`.
- **Prompt skip policy.** `runLibraryPromptGeneration` skips a record when it is
  merchant-edited, when `review_status === "approved"` (approved text never changes behind
  the merchant's back), or when it already carries a valid 5-prompt set whose inputs are
  unchanged since generation — decided by the new optional v3 field
  `prompts_input_digest` (a digest of intent name, pain point, scenario anchors, competitor
  names and landing URLs, stored when prompts are written). `POST
  /v1/plugin/intent-library/generate` accepts
  `{regenerate_prompts: "missing" | "unapproved" | "all"}` (default `"missing"`):
  `"missing"` regenerates only missing/invalid/stale sets; `"unapproved"` regenerates every
  non-approved record; `"all"` also regenerates approved records and resets their
  `review_status` to `"draft"`.
- **Per-intent failure.** An intent whose prompt set exhausts its retries keeps its
  previous prompts; a `prompt_generation_error: {intent_id, reason, detail}` rides the job
  step detail and the job's warnings (step status `warning`, job `complete`). Successful
  records are persisted as they complete. Only a run where ZERO attempted intents succeed
  fails the step and the job (FIX-1 semantics unchanged).

### 2026-12-23 — FIX-2: regeneration preserves non-draft surface; dropped intents retire

Amends §4 T3 (and the field table's `review_status` row in §3):

- **Ownership boundary.** A regeneration merge writes the T3-owned surface
  (`intent_name`, `pain_point`, buyer stage, category, persona/scenario anchors,
  `evidence_urls`, `demand.keywords`, fit score, confidence, `angle`,
  `recommended_cta`) and carries forward everything the T3 draft does not own:
  `landing_urls` (site-intent match), `prompts` + `recommended_content.required_proof`
  (T5-owned), and `demand`, `priority` and the visibility measurement fields. A changed
  `demand.keywords` set orphans the old measurement — `demand` and `priority` reset to
  the unmeasured state and T4 re-measures them in the same job.
- **Retirement.** A stored current record whose intent a regeneration neither produced
  nor re-associated stops being current: a plain record gets a new version with
  `review_status: "retired"` (audit `change_source: "regeneration_retired"`); a
  merchant-edited record is never retired automatically — it gets the new optional v3
  field `stale: true` and the merchant decides. Already-retired/stale records are left
  untouched by later replays.
- **Reads.** `GET /v1/plugin/intent-library` excludes retired records by default;
  `?review_status=retired` lists them. Facet counts keep covering the whole library,
  retired records included. The landing-urls write-back skips retired records.
