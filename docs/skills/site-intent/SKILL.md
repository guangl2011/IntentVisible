---
name: site-intent
description: >
  Matches a merchant's buyer intents — the canonical Intent Library
  records (IntentLibraryRecordV3) generated from the Marketing Map's PSI
  modeling (User Persona → Use Scenario → Intent) — to every product
  landing page in their Product landing-page inventory, producing ranked
  intent↔page matches with evidence rationales — or an explicit unmatched
  verdict when no page serves an intent. Use when an agent needs to know
  which of the merchant's product pages answer which buyer search intent,
  where the site has coverage gaps, and which pages to optimize first.
---

# Site Intent — Intent↔Page Matching

A portable, agent-agnostic procedure for matching buyer search intents to
product landing pages. This skill follows the Anthropic Agent Skills
convention (this file is `SKILL.md` with YAML frontmatter `name` +
`description`, followed by the markdown body) and is usable by any agent,
including Claude: copy or mount the folder (`docs/skills/site-intent/`)
as-is. Nothing is repo-bound — the only dependencies are the HTTP
endpoints below. It composes two upstream skills:

- **site-research** — which produced the Brand Knowledge Base, the
  Marketing Map (PSI modeling: User Persona → Use Scenario → Intent),
  the product landing-page inventory with per-evidence provenance, and —
  through the Intent Library generate job — the canonical
  `IntentLibraryRecordV3` intent records the matcher consumes.
- The Marketing Map, product-inventory, and Intent Library read
  contracts (stable plugin-API routes from the prerequisite features).

The matcher consumes the stored results through their API reads; it
never re-crawls, never re-derives the map or the library, and never
invents a page.

## What this skill answers

For every buyer intent in the merchant's Intent Library (the canonical
`IntentLibraryRecordV3` records; before a library exists, the Marketing
Map's intent topics):

1. **Which product landing pages serve it** — ranked, at most five per
   intent, each with a three-part evidence rationale.
2. **Which intents have NO matching page** — the explicit `unmatched`
   state. This is a real optimization gap (content the site should
   build or a page the merchant should create), never an error and
   never a forced match.

## Using this skill from any agent (incl. Claude)

- **Portable as a folder.** `SKILL.md` at `docs/skills/site-intent/` is
  the whole skill. No build step, no repo tooling required.
- **HTTP dependencies (all called over plain HTTP, no SDKs):** the
  plugin API routes in the Tool surface below. The matcher's LLM-assisted
  mode runs behind the API route — never call an LLM yourself.
- **Nothing is repo-bound.** The skill assumes only that the endpoints
  are reachable and authenticated as their own docs describe.

## Platform scope

Inherits site-research's scope: current coverage is **Shopify
storefronts (DTC and B2B)**, extending to BigCommerce, WooCommerce,
WordPress, and Shopline. This skill is platform-agnostic — it consumes
the inventory's classification verdicts and never re-runs URL-pattern
heuristics. If the inventory is missing, run the site-research skill's
inventory procedure first (it owns platform detection and
classification discipline).

## Tool surface (IntentVisible plugin API)

All routes are relative to the API base. Every response carries the
provenance label `generated` — matches are derived from the stored map
and inventory on each run, never measured from live traffic.

### Prerequisite reads (run these first)

- `GET /v1/plugin/marketing-map?shop_id=...` → the Marketing Map graph —
  a core-schema MarketingGraph (PersonaRecordSchema personas,
  ScenarioRecordSchema scenarios, three scenario types per persona),
  `provenance: "llm_generated"`. A stored pre-library map comes back
  marked `legacy: true` with its raw payload preserved — regenerate it
  (site-research skill) instead of matching against it; the matcher
  itself refuses to fake the missing fields.
- `GET /v1/plugin/products/inventory?shop_id=...` → the persisted
  inventory run (`provenance: "site_crawl"`), each page with
  `classification`, `provenance`, and per-evidence provenance labels.
- `GET /v1/plugin/intent-library?shop_id=...` → the canonical library
  records (`IntentLibraryRecordV3`: `intent_id`, `intent_name`,
  `buyer_stage`, `intent_category`, `persona_id`, `scenario_id`,
  `demand.keywords`, `landing_urls`, `review_status`, ...). When the
  library is non-empty, deterministic matching runs over these records —
  approved first, then by intent id — instead of the map's intent
  topics; the run's `landing_urls` sync writes matched pages back into
  the records. An empty library falls back to the map's intent topics.

Both must exist before matching (the library read is optional — an empty
library falls back to the map's intent topics). Matching against a stale
map or inventory is diagnosed by the version fields the run records — see
"Versioning and re-runs" below.

### POST /v1/plugin/site-intent/match

Request: `{"shop_id": "...", "mode": "deterministic" | "llm_assisted"}`
→ `200`:

```json
{
  "shop_id": "...",
  "regenerated": true,
  "run": {
    "run_id": "si_...",
    "shop_id": "...",
    "version": 1,
    "map_id": "mm_...",
    "map_version": 2,
    "inventory_run_id": "pinv_...",
    "inventory_version": 3,
    "provenance": "generated",
    "matching_mode": "deterministic",
    "intents": [
      {
        "intent_id": "...",
        "scenario_id": "...",
        "persona_id": "...",
        "status": "matched",
        "matches": [
          {
            "url": "https://.../products/...",
            "title": "... | null",
            "rank": 1,
            "score": 0.72,
            "rationale": {
              "product_alignment": "...",
              "persona_fit": "...",
              "scenario_fit": "..."
            },
            "evidence": [{"kind": "...", "detail": "..."}]
          }
        ]
      },
      {
        "intent_id": "...",
        "scenario_id": "...",
        "persona_id": "...",
        "status": "unmatched",
        "matches": []
      }
    ],
    "created_at": "..."
  }
}
```

`mode` defaults to `deterministic`. The response is synchronous — there
is no job id; failures are typed.

Deterministic mode is a pure function: for each buyer intent it scores
every candidate page (the inventory's `product_landing_page` and
`likely_product` pages — never `collection_or_other` or `uncertain`)
by token overlap between the intent's own need surface (library-backed:
the record's `demand.keywords` when present, else its `pain_point`;
topic-backed: the intent topic's name and core need) and its
persona/scenario context on one side, and the page's recorded
observations (title, URL path, classification evidence) on the other.
Candidate pages need several distinct need-term overlaps to clear the
normalized threshold (0.25) — one stray shared word never matches. At
most 5 pages per intent, ranked by score. Rationales cite only the
observations that earned the score.

`llm_assisted` mode runs one LLM pass behind the route (through the
existing provider adapter). Its output is validated and **restricted to
the inventory's candidate URLs** — a model may rank and rationalize
among real pages, never invent one. Missing prerequisites are typed
`409` conflicts; LLM provider failures are `502` with typed reasons.

### GET /v1/plugin/site-intent?shop_id=...

Returns the latest persisted run (`{"shop_id", "provenance": "generated",
"run": {...}}`, same run shape as the POST response); `404 not_found`
with a "no intent-page match run for this shop yet" detail before the
first run — the conservative empty state, never a fabricated run.

### Typed errors

Every error is `{"error":{"reason","detail"}}` — never a bare 500.

| Reason | HTTP | Meaning |
|---|---|---|
| `invalid_request` | 400 | Body/query failed validation (bad shop_id, unknown mode) |
| `not_found` | 404 | Unknown shop id — or, on GET, no run persisted yet |
| `map_missing` | 409 | No Marketing Map for this shop — generate it first |
| `inventory_missing` | 409 | No product inventory run — run the site-research inventory procedure first |
| `llm_unavailable` | 502 | The matching LLM was unreachable, rate-limited, or rejected credentials (`llm_assisted` mode only) |
| `llm_invalid_output` | 502 | The model produced no usable match list, or proposed URLs outside the inventory (`llm_assisted` mode only) |

## Procedure

1. **Read the prerequisites.** `GET /v1/plugin/marketing-map?shop_id=...`
   and `GET /v1/plugin/products/inventory?shop_id=...`. Either missing →
   stop and run the owning skill first (Marketing Map generation; the
   site-research inventory procedure). Report which prerequisite is
   missing — never match against a partial state.
2. **Run the match.** `POST /v1/plugin/site-intent/match` with the
   shop id. Prefer `deterministic` mode (idempotent re-runs, fully
   evidence-grounded); use `llm_assisted` when the merchant wants
   richer rationales or when deterministic scores leave too many
   intents unmatched and the merchant asks for a second pass. Note:
   `llm_assisted` runs over the pinned graph's intent topics, never
   over the library records — the library-backed deterministic path is
   the one that feeds `landing_urls` back into the records.
3. **Read the run back.** `GET /v1/plugin/site-intent?shop_id=...`
   returns the latest persisted run — the stable contract every
   downstream consumer (Marketing Map intent cards, Product & SKU
   matched-intents column, this skill's reporting) reads. A run over a
   non-empty library is the canonical source for the records'
   `landing_urls` — the matched pages flow back into the library, and
   the Product Landing Pages page renders them from there.
4. **Interpret matched intents.** Each match carries `rank`, `score`,
   and a three-part rationale:
   - `product_alignment` — the product/feature evidence on the page
     that serves the intent's core need (cites the page's own
     observations).
   - `persona_fit` — why the page speaks to the intent's persona.
   - `scenario_fit` — why the page fits the intent's use scenario.
   The `evidence` rows are the classification observations (URL
   pattern, structured data, cart affordances) that grounded the
   match. Treat scores as relative ranking signals, not absolute
   quality measures — they are overlap-based, not traffic-based.
5. **Report unmatched intents as the finding.** An intent with
   `status: "unmatched"` has no page whose evidence supports it — say
   so plainly to the merchant as an optimization gap: either build the
   page or extend an existing one. In the library this is exactly the
   record's empty-`landing_urls` coverage gap, rendered as such on the
   Product Landing Pages page. Never force a match, never lower the
   threshold to manufacture one, and never present "unmatched" as
   a system failure. An empty `matches` array with `status:
   "unmatched"` is a successful, informative result.
6. **Re-run when inputs change.** Matching is deterministic and
   idempotent for identical inputs: the same map + inventory produce
   the same run. Each run records the `map_version` and
   `inventory_version` it consumed, so a consumer can tell whether a
   run predates a newer map or inventory — if either is newer than the
   run's recorded version, re-run the match before trusting its
   verdicts.

## Versioning and re-runs

- Runs persist per shop with a monotonically increasing `version`
  (highest version wins on read, like the keyword-enrichment,
  inventory, and intent-library stores).
- Every run pins the exact `map_id`/`map_version` and
  `inventory_run_id`/`inventory_version` it matched — provenance that
  survives later changes on either side.
- Re-running with unchanged inputs and mode returns the existing run
  (`regenerated: false`) rather than duplicating versions; changed
  inputs produce a new version.

## Output shape (documented contract)

Consumers of this skill emit or read the run shape shown in the POST
response above. The invariants that make it safe to consume:

- `provenance` is always `generated` — derived data, never measured
  behavior.
- `intents[]` covers the intents of the pinned inputs — the library's
  records (approved first, then by intent id) when a library exists,
  otherwise the pinned map version's intent topics; each record carries
  its `persona_id` and `scenario_id` so a consumer can render the full
  chain without re-reading the map. Library-backed records carry the
  ids that resolve in the pinned graph; topic-backed records carry
  `null` bindings (never a fabricated id).
- `status` is exactly `matched` or `unmatched`; `unmatched` records
  always have `matches: []`. A consumer must treat a missing intent
  record as "not in this run" (stale run), never as unmatched.
- `matches[]` is rank-ordered, at most 5 entries, each with a complete
  three-part rationale and its evidence rows.
- Scores and rationale text are `generated` — derived from the pinned
  map + inventory versions, never from live traffic or conversions.

## Research rules (why the API is shaped this way)

- **Evidence before claims.** A match exists only because the page's
  own recorded observations overlap the intent's need. Rationales cite
  observations; nothing is invented about either side. No evidence
  above threshold → `unmatched`, which is an answer, not a failure.
- **Unmatched is a first-class state.** The merchant's coverage gaps
  are the actionable output. Forcing matches to make the report look
  complete destroys the only signal that sells the next page build.
- **Provenance travels.** The run is `generated` and pins the versions
  of everything it consumed; any artifact an agent produces from a run
  inherits that chain (map provenance → inventory provenance → run
  version). Never present a match as a measured ranking.
- **Candidates come only from the inventory.** Both matcher modes are
  restricted to pages the inventory classified — the LLM cannot invent
  a URL, and neither can you. A page you believe exists but the
  inventory lacks is an inventory finding (re-run the crawl), not a
  match.
- **Never re-crawl, never re-derive.** This skill reads stored,
  versioned results. Re-running upstream pipelines is the owning
  skills' job, on explicit request.
