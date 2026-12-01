---
name: site-research
description: >
  Researches a merchant's public storefront and produces a single Brand
  Knowledge Base Markdown file (or accepts a merchant-uploaded one) through
  permission-gated crawl, evidence-cited extraction, search-demand
  enrichment, competitor analysis, and PSI (Persona, Scenario, Intent)
  modeling. Use when an agent needs a versioned, evidence-backed knowledge
  base and intent research for an e-commerce site.
---

# Site Research — Brand Knowledge Base

A portable, agent-agnostic procedure for site research. This skill follows
the Anthropic Agent Skills convention (this file is `SKILL.md` with YAML
frontmatter `name` + `description`, followed by the markdown body) and is
usable by any agent, including Claude: copy or mount the folder
(`docs/skills/site-research/`) as-is. Nothing is repo-bound — the only
dependencies are the HTTP endpoints below and the treg.to relay they call.
No other HTTP services are required.

The methodology is distilled from a robots-aware fetcher (snapshots,
evidence-cited profile extraction) and a staged research pipeline (crawl
plan → profiles → modeling). This skill is the procedure an agent follows;
the API endpoints are the tool surface. Never call the crawl or LLM
yourself — the API owns them.

## Using this skill from any agent (incl. Claude)

- **Portable as a folder.** `SKILL.md` at `docs/skills/site-research/` is
  the whole skill; the referenced framework file travels with it under
  `docs/skills/references/`. No build step, no repo tooling required.
- **HTTP dependencies (all called over plain HTTP, no SDKs):**
  1. The plugin API base `/v1/plugin/brand-knowledge` (+
     `/v1/plugin/research/keywords/enrich`, `/v1/plugin/products/inventory`,
     and the Intent Library surface `/v1/plugin/intent-library*`) — listed
     in the Tool surface section below.
  2. `https://treg.to/call/dataforseo.*` — only ever called by the
     enrichment route on your behalf, never by you directly.
- **Nothing is repo-bound.** The skill assumes only that the endpoints are
  reachable and authenticated as their own docs describe; it never assumes
  the reader is a particular orchestrator, runtime, or codebase.

## Platform scope

Current coverage: **Shopify storefronts (DTC and B2B)**. The method is
being extended to **BigCommerce, WooCommerce, WordPress, and Shopline**;
until that lands, everything below works on Shopify sites and the
crawl/classification heuristics are platform-sensitive.

**Platform detection (evidence, never assumption).** Before running
URL-pattern-based steps, detect the platform from fetched HTML and record
the result as evidence (with the marker you observed):

| Platform | Detection evidence |
|---|---|
| Shopify | `X-ShopId` / Shopify theme markers, `/products/` + `/collections/` paths, `cdn.shopify.com` assets |
| BigCommerce | Stencil/BigCommerce markers, `/products/` paths |
| WooCommerce / WordPress | `wp-content`/`woocommerce` markers, `/product/` paths |
| Shopline | its own platform markers |

**Rule: URL-pattern heuristics are platform-specific evidence, not
universal truths.** An agent must confirm the platform from the evidence
table above before trusting `/products/`-style paths to mean a product
catalog. On an unknown platform, fall back to schema.org markup
(`Product`, `Organization`) and crawl evidence instead of URL patterns.

**What is platform-agnostic already:** the enrichment step (DataForSEO
via treg.to) and the knowledge-base generation steps operate on keyword
lists and extracted content, not on platform URL conventions — they need
no change per platform. Only the crawl and classification heuristics
(URL patterns, catalog path assumptions) are platform-sensitive.

V2 normative methodology reference:
[docs/skills/references/psi-framework.md](../references/psi-framework.md)
— the PSI Framework (Standardized Persona, Scenario & Intent Research &
Audit Skill for GEO/AEO & Market Intelligence), copied verbatim. Where
this document and the reference disagree on methodology detail, the
reference is normative for PSI modeling and scoring.

## Tool surface (IntentVisible plugin API)

All routes are relative to the API base (`/v1/plugin/brand-knowledge` and
the other plugin surfaces below). Every response labels provenance:
`generated_from_site` (researched from the store's public site) or
`user_uploaded` (merchant-authored, replaces the researched KB for all
downstream reads).

### POST /v1/plugin/brand-knowledge/generate

Request: `{"shop_id": "..."}` → `202 {"job_id","shop_id","status":"queued"}`

Starts an async job: robots-gated bounded crawl of `https://<shop_domain>`,
evidence-cited profile extraction, then one LLM pass that writes the KB as
a single Markdown file (sections below). Returns immediately; poll GET.

Optional `competitors` block adds competitor analysis (see procedure step 8):

```json
{
  "shop_id": "...",
  "competitors": {
    "merchant_provided": ["Rival Name (rival-domain.example)", "other.example"],
    "serp_keywords": ["portable power station"],
    "infer_candidates": true
  }
}
```

- `merchant_provided` — competitor names/domains the merchant listed in
  their KB upload or edit. Rendered `merchant_provided`.
- `serp_keywords` — the store's core keywords; who ranks for them
  (treg.to organic SERP, the store's own domain excluded) becomes
  `research_derived` candidates. Omit or pass `[]` to skip.
- `infer_candidates` — one extra LLM pass proposes same-category
  candidates from the researched KB. Rendered `llm_simulated` —
  explicitly labeled simulated, never crawled as if confirmed.

### GET /v1/plugin/brand-knowledge?shop_id=...

Returns:
```json
{
  "shop_id": "...",
  "status": "generating | ready | missing",
  "provenance": "generated_from_site | user_uploaded | null",
  "kb": {"id","version","provenance","source","char_count","created_at"} | null,
  "markdown": "…the KB markdown…" ,
  "job": {"job_id","status","error":{"reason","detail"}} | null
}
```
`status` is `generating` while a job runs, `ready` once a KB exists,
`missing` before the first one. On a failed job, `job.error` carries the
typed reason (see failure table).

### POST /v1/plugin/brand-knowledge/upload

Request: `{"shop_id","filename","content"}` → `201` with the same KB body.
Rules: `filename` must end in `.md`, `.markdown`, or `.txt`; `content` is
UTF-8 text, non-empty, capped at 262144 bytes. The uploaded KB REPLACES
the site-researched one (version advances, provenance flips to
`user_uploaded`) and is used for all downstream research until reset.

### DELETE /v1/plugin/brand-knowledge?shop_id=...

Reset: removes every KB version and job history so the next `generate`
starts from version 1. Returns `{"shop_id","deleted":true,"versions_removed":N}`.

### POST /v1/plugin/research/keywords/enrich

Request: `{"shop_id", "keywords": ["...", ...], "source": "direct | brand_knowledge", "location_code"?, "language_code"?}` →
`201`:

```json
{
  "run_id": "kenr_...",
  "shop_id": "...",
  "version": 1,
  "source": "direct",
  "keyword_count": 2,
  "provenance": "dataforseo_measured",
  "created_at": "...",
  "keywords": [
    {
      "keyword": "portable power station",
      "status": "measured",
      "volume": {"search_volume": 74000, "cpc": 0.42, "competition": 0.31,
                 "monthly_history": [{"year": 2026, "month": 10, "volume": 74000}]},
      "serp": [{"position": 1, "title": "...", "url": "...", "snippet": "..."}]
    },
    {"keyword": "esoteric long tail", "status": "no_data", "volume": null, "serp": []}
  ]
}
```

The search-demand layer on top of the crawl/KB method — it makes results
more precise, it never replaces them. `keywords` come from KB
products/intents (read the KB first through the GET route below) or
directly from the caller; `source` records which. Each run is persisted
via Drizzle and versioned per shop (highest version wins).

Underlying measurements (DataForSEO relayed through treg.to, part of this
skill's tool surface — the route calls them, you never call treg.to
yourself):

- `POST https://treg.to/call/dataforseo.google.keywords.volume` — batch up
  to 1000 keywords per call; returns search volume, CPC, competition
  (0–1 index), and monthly history. The route batches lists >1000 into
  consecutive relay calls.
- `POST https://treg.to/call/dataforseo.google.serp.organic` — live
  organic SERP per keyword (position, title, URL, snippet): who ranks
  today, the competitor-gap signal. Batched at 100 keywords per call.
- Auth is the runtime token sent as `X-Treg-Token: $TREG_TOKEN`. Do NOT use
  `Authorization: Bearer` — against the live relay every Bearer call returns
  HTTP 402 (payment_required) demanding MPP on-chain payment, while the same
  token under `X-Treg-Token` returns 200 and bills the prepaid balance
  (verified live 2026-11-29). The token lives in the hosted
  runtime as `SECRET_TREG_TOKEN` — never hardcode one, never ask the
  merchant for it. Requests are public-intel: no merchant-private data
  may ride the treg.to path.

Provenance discipline: every volume/CPC/competition number and every SERP
row is `dataforseo_measured` — measured by DataForSEO on this run, never
estimated. A keyword with no DataForSEO row (or a null volume) comes back
`status: "no_data"` with `volume: null` — an absent measurement is never
written as a zero. A failed run persists nothing and returns a typed
error: `treg_unavailable` (relay unreachable, auth rejected, or 5xx),
`treg_invalid_response` (relay answered but the body broke the contract),
`treg_rate_limited` (HTTP 429 — wait, then retry).

### Product landing-page inventory

The discovery step that feeds Product & SKU management: it enumerates the
merchant's product landing pages through the same robots-aware bounded
crawl as the KB generation — sitemap files first (robots.txt `Sitemap:`
declarations, one index-expansion level), then same-host internal links
from every fetched page. Never a hardcoded `/products/` glob.

**Platform-aware classification.** The run detects the storefront platform
from evidence — response headers (`x-shopid`), CDN/script markers
(`cdn.shopify.com`, BigCommerce Stencil, `wp-content`/`woocommerce`,
Shopline bundles) — and records it as the run's platform. Platform-specific
URL patterns (`/products/` on Shopify, `/product/` on
WooCommerce/WordPress) are trusted only after the platform is confirmed
from markers; on an unknown platform the classification falls back to
schema.org `Product` markup and add-to-cart affordances. Every page
carries its classification evidence with a per-evidence provenance label:
`crawl_measured` (markers, structured data, cart affordances — read off
the fetched page) or `heuristic` (path patterns, sitemap section
membership — inferred).

### POST /v1/plugin/products/inventory

Request: `{"shop_id": "..."}` → `201`:

```json
{
  "run_id": "pinv_...",
  "shop_id": "...",
  "version": 1,
  "site_url": "https://...",
  "page_count": 3,
  "provenance": "site_crawl",
  "platform": "shopify | bigcommerce | woocommerce | wordpress | shopline | unknown",
  "robots": {"rootAllowed": true, "sitemaps": ["https://.../sitemap_index.xml"]},
  "created_at": "...",
  "pages": [
    {
      "url": "https://.../products/s2000",
      "title": "S2000 Portable Power Station — ...",
      "platform": "shopify",
      "classification": "product_landing_page | likely_product | collection_or_other | uncertain",
      "provenance": "crawl_measured | heuristic",
      "evidence": [
        {"kind": "schema_org_product", "detail": "...", "provenance": "crawl_measured"}
      ]
    }
  ]
}
```

Classification discipline — never guess:

- `product_landing_page` — corroborated: two independent content signals
  (schema.org Product, add-to-cart), or one content signal plus a
  platform-confirmed product path pattern or a products-sitemap listing.
- `likely_product` — exactly one signal class; recorded with its evidence.
- `collection_or_other` — a collection/category path pattern on a
  confirmed platform.
- `uncertain` — the evidence supports nothing more; the page is listed
  with whatever evidence was found (often just the platform marker), never
  dropped and never guessed into a product bucket.

Each run is persisted via Drizzle and versioned per shop (highest version
wins, like the keyword enrichment runs) so downstream consumers read
stable, versioned data.

### GET /v1/plugin/products/inventory?shop_id=...

Returns the latest persisted run (same body shape as the POST response);
`404 not_found` with a "no product inventory" detail before the first
run — the conservative empty state, never a fabricated inventory.

Inventory-specific typed errors:

| Reason | Meaning |
|---|---|
| `crawl_robots_disallowed` (HTTP 403) | The site's robots.txt denied the seed crawl — do NOT work around it |
| `crawl_unreachable` (HTTP 502) | The crawl could not complete |

### The Intent Library (canonical intent store)

The Intent Library is the single canonical store the whole Library module
reads: one versioned record per intent, core-schema
`IntentLibraryRecordV3` (`packages/core-schema/src/intent-library-record-v3.ts`).
Every record carries: `intent_id` + `intent_version`, `persona_id` /
`scenario_id` / `scenario_type` (resolving into the pinned Marketing Map
graph), `buyer_stage` (canonical v2 stages: `Awareness`, `Problem
Discovery`, `Solution Research`, `Vendor Evaluation`, `Purchase`,
`Expansion`), `intent_category` (canonical v2 categories: `Educational`,
`Pain Point`, `Solution Research`, `Vendor Comparison`, `Pricing`, `ROI`,
`Implementation`, `Technical`, `Compliance`, `Future Trends`), `persona`,
`pain_point`, `evidence_urls`, `prompts` (`PromptEntry[]`: `prompt_id`,
`text`, `funnel_stage` ∈ `category_discovery | use_case_scenario |
head_to_head_comparison | trust_support_purchase_validation`, `branded`,
`language`), `recommended_content` (`angle`, `required_proof`,
`recommended_cta`), `landing_urls` (from the site-intent match run; empty
= coverage gap), a `demand` block and a `priority` block, and the review
lifecycle (`review_status`: `draft | approved | rejected | retired`,
`merchant_edited`).

Provenance discipline on the two measurement blocks — the same
measured-or-absent rule the enrichment route follows:

- `demand`: `{keywords, monthly_search_volume, cpc, competition, status:
  "measured" | "no_data" | "not_requested", source: "dataforseo_measured"
  | null, enrichment_run_id, enrichment_version}`. `measured` requires a
  non-null volume plus the run id/version; any other status requires a
  null volume. Absence renders "not measured" — never 0, never an LLM
  number.
- `priority`: `{tier: "S" | "A" | "B" | null, volume_tier, fit_score,
  void_rate_pct, status: "scored" | "unscored", unscored_reason?}`. The
  tier is derived only by intent-engine's `derivePriorityTier` (Stage
  A.4); a record missing any input is `unscored` with tier `null` and a
  machine-readable reason. Producers never author a tier.

#### POST /v1/plugin/intent-library/generate

Request: `{"shop_id": "..."}` → `202 {"job": {...}}`. One async job runs
the whole chain: Marketing Map modeling (PSI, Stage A.2) → intent
expansion → demand enrichment → S/A/B priority → buyer-voice prompts.
Poll `GET /v1/plugin/intent-library/jobs/:job_id`. A second generate
while one runs is `409 generation_in_progress`.

#### GET /v1/plugin/intent-library?shop_id=...&stage=&category=&persona_id=&priority=&review_status=

Returns `{shop_id, schema_version, count, records, facet_counts, pinned}`.
Filters (all optional): `stage` (buyer stage), `category` (intent
category), `persona_id`, `priority` (`S`/`A`/`B` or `unscored`),
`review_status`. `facet_counts` count the shop's whole library, not the
filtered slice; `pinned` carries the map/KB/inventory/enrichment ids and
versions the library was generated from. Every response carries a
`data_mode` header — the Demo banner on the Library pages derives from
it.

#### GET /v1/plugin/intent-library/:intent_id?shop_id=...

Returns `{record, chain}` — the record plus the full evidence chain:
pinned map, persona and scenario as modeled in the graph, the record's
prompts, its `landing_urls`, and the audit rows of merchant edits.

#### PATCH /v1/plugin/intent-library/:intent_id?shop_id=...

Editable fields: `intent_name`, `pain_point`, `prompts`,
`recommended_content`, `review_status`. A patch writes a new record
version plus an audit row; `merchant_edited` fields survive
regeneration.

#### GET /v1/plugin/intent-library/export?shop_id=...&format=yaml|json|csv

Deterministic v3 renderers (no LLM, no network): YAML per the PSI
framework reference §3, JSON per the product plan §4.1, CSV. Every
measured number carries its provenance label; absence renders "not
measured". Competitors come from the pinned map's graph — never invented.

#### GET /v1/plugin/shops/:shop_id/intents (compat read)

Keeps its URL but reads the intent library in live mode (`{shop_id,
data_mode: "live", schema_version, count, intents}` — the v1 payload
shape is not reproduced). The fixture seed is served only in fixtures
mode, behind the Demo banner.

Intent-library typed errors (same `{"error":{"reason","detail"}}`
envelope): `generation_in_progress` (409), `kb_missing` (409 — generate
the Brand Knowledge Base first), `map_llm_unavailable` /
`map_llm_invalid_output` (502), `map_evidence_insufficient` (422 —
fewer than 3 personas survived validation; what survived is returned,
never padded), `llm_unavailable` / `llm_invalid_output` (502),
`expansion_empty` (422), plus the shared `invalid_request` / `not_found`.

### Typed errors

Every error is `{"error":{"reason","detail"}}` — never a bare 500.

| Reason | Meaning |
|---|---|
| `invalid_request` | Body/query failed validation (bad shop_id, wrong extension, oversize content) |
| `not_found` | Unknown shop id |
| `generation_in_progress` | A job holds the shop's KB write path (HTTP 409) — wait, then retry |
| `fetch_robots_disallowed` | The site's robots.txt denied the crawl — do NOT work around it |
| `fetch_unreachable` | The site could not be fetched |
| `extraction_empty` | The crawl yielded no brand/product profile to ground the KB |
| `llm_unavailable` | The generation LLM was unreachable, rate-limited, or rejected credentials |
| `llm_invalid_output` | The LLM produced no usable Markdown |
| `treg_unavailable` | The treg.to relay was unreachable, rejected the token, or returned a 5xx (HTTP 502) |
| `treg_invalid_response` | treg.to answered 2xx but the body broke the relay contract (HTTP 502) |
| `treg_rate_limited` | treg.to returned 429 — wait, then retry (HTTP 429) |
| `crawl_robots_disallowed` | The product-inventory crawl was denied by robots.txt (HTTP 403) — do NOT work around it |
| `crawl_unreachable` | The product-inventory crawl could not complete (HTTP 502) |
| `internal_error` | Bug — report it with the detail |

## Procedure

1. **Read current state.** `GET /v1/plugin/brand-knowledge?shop_id=...`.
   - `status: ready` → note `provenance`. Do not regenerate or overwrite
     without the merchant asking; an `user_uploaded` KB is authoritative
     merchant content.
   - `status: generating` → poll GET (a few seconds apart) until `ready`
     or the job fails with a typed reason.
2. **Generate the initial KB.** If `missing` and the merchant wants
   site-researched knowledge: `POST /generate`, then poll GET until
   `ready`. The KB document has exactly these sections:
   `# Brand Profile`, `## Products & Offerings`, `## Positioning`,
   `## Audiences`, `## Competitors` (pipeline-rendered, see step 8 —
   the generation model does not write it), and `## Key Constraints`.
3. **Merchant has their own KB?** Prefer upload: `POST /upload` with the
   file's name and text content. Uploaded content is used verbatim —
   never rewrite, summarize, or "improve" it before storing.
4. **Regenerate from scratch** only on explicit request: `DELETE` (reset),
   then `POST /generate`.
5. **Use the KB downstream.** For Marketing Map, intent generation, or any
   other consumer, read the KB through
   `GET /v1/plugin/brand-knowledge?shop_id=...`. Treat it as the merchant
   context of record and carry its `provenance` label into anything you
   produce from it. The Intent Library is the downstream consumer of
   record: `POST /v1/plugin/intent-library/generate` models the KB into
   the PSI Marketing Map and expands it into canonical
   `IntentLibraryRecordV3` intents (see the Intent Library section in the
   Tool surface).
6. **Enrich with search demand (v2).** With the KB ready, harvest the
   keyword candidates it implies — product terms, pain phrases, the
   persona AI-search language fingerprints from the PSI modeling below —
   and POST them (with `source: "brand_knowledge"` when KB-derived) to
   the enrichment endpoint. Treat the returned `search_volume`, `cpc`,
   `competition`, `monthly_history`, and SERP rows as the demand and
   competitive evidence base for PSI modeling and priority scoring;
   keywords without data are `no_data` — carry that forward as
   "unmeasured", never as zero demand. Inside the Intent Library these
   measurements land in each record's `demand` block; the library
   generate job runs this enrichment itself (T4), so a manual enrichment
   run is only needed outside the library chain.
7. **Enumerate the product landing-page inventory (v2).** When Product &
   SKU management (or the site-intent matcher) needs the merchant's
   product pages, run `POST /v1/plugin/products/inventory` and read the
   result back through the GET route. Treat the classification as
   advisory-but-evidenced: `product_landing_page` and `likely_product`
   pages feed product-level work; `uncertain` pages are listed with their
   evidence and may need a human look — never silently drop them, and
   never promote them to product pages without new evidence.
8. **Competitor analysis (site-research 竞品分析).** With the KB ready,
   identify and research competitors into the KB's `## Competitors`
   section by re-running `POST /generate` with a `competitors` block.
   Three identification sources, each rendered with its own provenance
   label — never mix them:
   - **merchant_provided** — competitors the merchant names in their KB
     upload or edit. The most authoritative source; render with the
     merchant's own wording as the evidence.
   - **research_derived** — competitors evidenced by research: who ranks
     for the store's core keywords (treg.to organic SERP via
     `serp_keywords`; the store's own domain is always excluded), plus
     what a robots-gated bounded crawl of a confirmed competitor's public
     pages (home/product) extracts — positioning, price range, key
     products, each with its snapshot or SERP-row citation. If the
     competitor's robots.txt denies the crawl or the site is unreachable,
     record it as `unavailable` with the typed reason — do not work
     around the denial and do not invent profile fields.
   - **llm_simulated** — same-category candidates a model proposes from
     the researched KB (`infer_candidates`). These carry NO crawled
     evidence and render with an explicit `SIMULATED` hint; treat them
     as leads to confirm (merchant confirmation or a successful crawl
     upgrades them), never as established facts.
   Rules that hold across all sources: a record exists only with a
   provenance label and an evidence citation; absent evidence means the
   field stays empty — never a guess written as fact; with no competitor
   inputs at all the section reads `none recorded` rather than
   fabricating rivals. Competitor analysis is platform-agnostic: it
   never changes the URL-pattern heuristics of the platform-detection
   table. The section persists with the KB's existing versioning and is
   readable through the GET route like every other section.
9. **AI visibility baseline (labeled procedure step, not a measurement
   API).** Where a baseline is wanted, run 10 cold-start prompts (no
   prior conversation) across ChatGPT Search, Perplexity, Google AI
   Overviews, and Gemini and record which sources each answer cites.
   Every number from this step is provenance-marked
   `ai_visibility_baseline` (manual spot check, date, platform): it is a
   qualitative baseline, NOT a measured conversion, traffic, or revenue
   figure — never present it as one.

## Research rules (why the API is shaped this way)

- **Permission first.** The crawl is gated by the site's robots.txt with
  per-domain rate caps and page/depth bounds. A denial is terminal: the
  job fails `fetch_robots_disallowed` and nothing is generated. Never ask
  the agent to fetch around a denial.
- **Evidence before claims.** Every KB claim traces to extracted site
  evidence (profiles, page digests with source URLs). When the crawl
  yields nothing citable, the job fails `extraction_empty` — a typed
  failure, never invented facts.
- **Low evidence is an answer.** If the KB says a section lacks evidence,
  report that to the merchant as the finding. Do not fill gaps from
  imagination or from third-party sources this API did not collect.
- **Provenance travels.** Anything generated from the KB inherits the KB's
  provenance label. Downstream output generated from a `user_uploaded` KB
  is merchant-authored knowledge, not site-researched.

## PSI framework methodology (v2 — Persona, Scenario, Intent)

Follow this methodology after the KB is ready and search-demand
enrichment has run. Its output is what the Intent Library generate job
produces and stores as canonical `IntentLibraryRecordV3` records — the
steps below describe the model; the library API (Tool surface above) is
where the result lives and is read. The normative reference is
[docs/skills/references/psi-framework.md](../references/psi-framework.md);
this section adapts its five-step standard to the API surface above.
In the generative-search era (GEO/AEO), models match buyers through
semantic persona, scenario, and intent — not literal keyword strings —
so keyword research alone is an input, never the analysis.

### Step 1 — Entity & baseline extraction

Identify the business model (DTC storefront, marketplace, B2B,
affiliate), the value proposition, and the technical/formulation moats
from the KB (evidence-cited), and run the AI visibility baseline as
procedure step 9 above — labeled, qualitative, never presented as
measured conversions.

### Step 2 — 4-dimension persona modeling

Build 3–4 mutually exclusive, collectively exhaustive personas for the
category. Each persona carries six fields (the "4-dimension" model of
the reference — persona, frustration, objection, trigger):

1. **Persona Title & Archetype** — e.g. "the sleep-deprived retiree".
2. **Demographics & Profile** — age, gender, region, purchasing power /
   price sensitivity.
3. **Core Frustrations & Pain Points** — the deep physical, emotional,
   or social pain.
4. **Cognitive Bias & Objections** — defensive beliefs ("supplements
   online are a scam", "fear of prescription side effects").
5. **Decision Triggers** — the threshold events that force change (a
   partner's complaint, a checkup alarm, an embarrassing trip).
6. **AI Search Language Fingerprint** — the exact colloquial phrasings
   the persona types into an AI chat box. These fingerprints are the
   seed keyword list for enrichment (procedure step 6).

### Step 3 — Scenario mapping with trigger events

Slice the persona's day (or year) into the three decision scenes:

- **Daily Routine Pain** — the quiet, recurring drain.
- **Emergency / Acute Trigger** — the moment that sends them to an AI
  assistant immediately.
- **Final Shelf / Cart Comparison** — the last verification pass right
  before the purchase button.

### Step 4 — Intent classification (double taxonomy)

Classify every intent against both canonical vocabularies, one value
each — the same enums the Intent Library record carries (`BUYER_STAGES_V2`
/ `INTENT_CATEGORIES_V2` in `packages/core-schema`); never free text:

**Buyer stage** (`buyer_stage`, single-select): `Awareness` (mechanism
literacy) → `Problem Discovery` (naming the problem) → `Solution Research`
(ingredient/option surveys) → `Vendor Evaluation` (brand-vs-brand
comparisons) → `Purchase` (refunds, coupons, avoidance-of-pitfalls) →
`Expansion` (repurchase cycles, recommendations).

**Intent category** (`intent_category`, single-select): `Educational`,
`Pain Point`, `Solution Research`, `Vendor Comparison`, `Pricing`, `ROI`,
`Implementation`, `Technical`, `Compliance`, `Future Trends`.

### Step 5 — Priority scoring: Priority = f(Volume, Fit, Gap)

Grade every intent S / A / B from measured evidence only. In the library
record this is the `priority` block: `tier` ∈ `S | A | B | null`, derived
only by intent-engine's `derivePriorityTier` (Stage A.4) — you never
author a tier by hand. A record missing any input is `unscored` with a
machine-readable `unscored_reason`:

- **S (act now)** — demand is high, the business fit is strong, and no
  single competitor monopolizes the AI answers (per the reference:
  answers recommending no brand make up ≥25%).
- **A (build deliberately)** — demand is clear but head competitors
  hold the answers; break through with differentiated proof.
- **B (long-tail maintenance)** — generic educational topics, or
  topics a competitor monopolizes.

Evidence rules, no exceptions:

- **Volume must be measured.** Every volume claim cites the enrichment
  run and lands in the record's `demand` block (`enrichment_run_id`,
  `enrichment_version`, `monthly_search_volume`, `cpc`, `competition`,
  `source: "dataforseo_measured"`). A `no_data` keyword leaves
  `demand.status` at `no_data` with a null volume — scored as unmeasured
  (`unscored_reason: "volume_not_measured"`); state "no DataForSEO
  data", never guess or write 0.
- **Gap must be SERP-evidenced.** Competitor-gap claims cite the
  organic SERP rows (positions, domains) from the same run, plus — where
  run — the labeled AI visibility baseline. No SERP evidence, no gap
  claim; without a measured void rate the record stays unscored
  (`gap_not_measured`) — never a substituted default.
- **Fit is argued from the KB**, with its own provenance chain intact
  (`fit_score` is `llm_estimated`, labeled as such).

### Export format

Structured per-intent records (prompt, visibility, buyer stage, intent
category, persona, scenario context, source platform, date, competitor
benchmarks, recommended content strategy) follow the YAML template in
the reference document, section 3 — the BUYER INTENT GEO EXPORT SPEC.
On the API the deterministic renderers live behind
`GET /v1/plugin/intent-library/export?shop_id=...&format=yaml|json|csv`
(YAML per the reference §3, JSON per the product plan §4.1, CSV) — never
hand-render an export. Visibility values in exports carry their
provenance label (`ai_visibility_baseline` for spot checks); volume
values carry `dataforseo_measured` with the enrichment run they came
from; an unmeasured value renders "not measured", never 0.
