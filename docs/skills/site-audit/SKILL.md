---
name: site-audit
description: >
  Initial AI-search visibility (GEO/AEO) audit for an e-commerce site. Runs
  the five-engine monitoring loop (ChatGPT Search, Claude, Perplexity,
  Gemini, Google AI Overviews) as the data engine and emits the
  standardized §00–§11 audit report. Use when an agent needs to produce
  the initial AI-visibility audit of a storefront — evidence-backed,
  provenance-labeled, with missing data stated as no_data, never invented.
---

# Site Audit — Initial AI-Visibility Audit (GEO §00–§11)

A portable, agent-agnostic procedure for the initial AI-visibility
(GEO/AEO) audit of an e-commerce site. This skill follows the Anthropic
Agent Skills convention (this file is `SKILL.md` with YAML frontmatter
`name` + `description`, followed by the markdown body) and is usable by
any agent, including Claude: copy or mount the folder
(`docs/skills/site-audit/`) as-is. Nothing is repo-bound — the only
dependencies are the HTTP endpoints below and the treg.to relay they
call. No other HTTP services are required.

The loop this skill automates: **analysis → prompts → monitor → audit
report**. The five-engine monitoring loop is the data engine; the
deliverable is the standardized §00–§11 GEO audit report.

1. **Analysis** — the inputs come from upstream skills: a Brand Knowledge
   Base (see `docs/skills/site-research/SKILL.md`) and a Marketing Map
   graph of personas, scenarios, and search intents.
2. **Prompts** — for each Search Intent the API generates 5 prompts in a
   real buyer's voice, covering the four funnel stages: Category
   Discovery, Use-Case & Scenario Specific, Head-to-Head Comparison, and
   Trust/Support/Purchase Validation.
3. **Monitor** — the API runs every prompt ≥ 2 times per AI engine
   (drift denoise) and stores each raw answer with its parsed rubric
   fields.
4. **Audit report** — the API renders the measured answers into the
   standardized §00–§11 GEO audit report (see the format standard,
   `docs/skills/geo-audit-report-format/SKILL.md`).

Never run the monitoring calls yourself and never call treg.to directly —
the API owns the engines, the retries, and the spend.

## Using this skill from any agent (incl. Claude)

- **Portable as a folder.** `SKILL.md` at `docs/skills/site-audit/` is
  the whole skill. No build step, no repo tooling required.
- **HTTP dependencies (all called over plain HTTP, no SDKs):**
  1. The monitoring surface `/v1/plugin/visibility` and the audit read
     `/v1/plugin/site-audit` — both listed in the Tool surface section
     below.
  2. `https://treg.to/call/...` AI-search tools — only ever called by the
     monitoring route on your behalf, never by you directly.
- **Prerequisites.** A shop with a Marketing Map (from Brand Knowledge)
  whose graph has at least one Search Intent. Prompt generation reads the
  map; monitoring needs a generated prompt set; the audit report renders
  whatever monitoring has measured — an audit before the first completed
  run is a report of explicit `no_data` sections, not an error.
- **Spend discipline.** Every monitoring run bills the treg.to prepaid
  balance per answer. Choose engines and attempt counts deliberately; the
  API defaults to all supported engines × 2 attempts per prompt.

## Tool surface (IntentVisible plugin API)

Every response labels provenance: `generated_from_kb` for prompt sets
(derived from the Marketing Map, which is generated from the knowledge
base) and `treg_measured` for monitoring runs (measured answers relayed
through treg.to). The audit report adds per-section provenance — see its
route below.

### POST /v1/plugin/visibility/prompts/generate

Request:
`{"shop_id", "brand", "competitors": ["..."], "language": "en", "intent_ids"?: ["..."]}`
→ `200 {"shop_id", "generated", "provenance", "prompt_set"}`

Generates 5 prompts per Search Intent (all map intents, or the filtered
`intent_ids` list). Each prompt carries the export fields: `prompt_id`,
`prompt`, `buyer_stage`, `intent_category`, `pain_point`, `persona`,
`scenario_context`, `language`, `brand`, `competitors`,
`recommended_proof`, `intent_id`.

**Idempotent and versioned.** Calling again with the same brand,
competitors, and language returns the stored set with `generated: false`
— no duplicate version. Changing any of those inputs persists a new
version (the old one stays for run provenance).

**Gotcha #1 (hard invariant).** Category Discovery and Use-Case prompts
never contain the brand name — a buyer exploring the category does not
know you yet. Comparison and Trust/Validation prompts name the brand. The
generator enforces this and fails loudly rather than emitting a branded
discovery prompt.

### POST /v1/plugin/visibility/run

Request:
`{"shop_id", "engines"?: ["chatgpt_search", "claude", "perplexity",
"gemini", "google_ai_overviews"], "attempts"?: 2, "brand_domain"?:
"example.com" | null}`
→ `202 {"shop_id", "provenance", "run"}` — an async job; poll GET.

Runs every prompt in the current prompt set across the requested engines
(default: all five catalogued engines), `attempts` times each (2–5,
default 2 — the drift-denoise minimum). `brand_domain` enables brand-domain
citation attribution in the report.

**Engine support is discovered, never assumed.** Engines without a
verified treg.to tool are recorded on the run as `unsupported` with the
typed reason and are never simulated. An engine call that fails
(relay down, rate-limited, invalid response) or serves no answer is
persisted as `no_data` with the cause — the run still completes with
whatever measured.

### GET /v1/plugin/visibility/run?shop_id=...

→ `200 {"shop_id", "provenance", "status", "run"}` — the latest run with
its status (`queued | running | complete | failed`), per-engine support
records, and every attempt (raw `answer_text` plus parsed rubric fields:
Mentioned Y/N, Rank 0–3, Sentiment, Cited URLs, Competitors Mentioned).

### GET /v1/plugin/visibility/results?shop_id=...

→ `200 {"shop_id", "provenance", "sample_count", "overall", "prompts"}` —
the scored latest completed run. `overall` carries:

- `visibility_pct` — Brand Visibility = answers mentioning the brand /
  total answer samples × 100.
- `leader_gap_pp` — Leader Gap = top-1 competitor visibility − brand
  visibility (percentage points; negative means the brand leads).
- `opportunity_void_pct` — Void Rate = answers recommending no monitored
  competitor / total samples × 100; ≥ 25% sets
  `high_differentiation_opportunity` to 【高差异化突围机会】.
- `sentiment_index` — (+1 positive / 0 neutral / −1 negative) over scored
  answers, linearly normalized to 0–100.
- `competitor_visibility`, `domain_citation_share` — per-competitor
  mention rates and per-domain citation shares.
- `provenance` — run id/version, prompt-set id/version, monitoring
  window, data mode, attempts per prompt.

### GET /v1/plugin/visibility/report?shop_id=...

→ `200 text/markdown` — the full `site-visibility-report.md`: brand &
competitor baseline summary (including unsupported engines), prompt
matrix (Prompt ID, Funnel Stage, Prompt, Target Intent), visibility
tracking table (per-engine aggregates + the per-prompt × engine rubric
with no_data rows), and 2–3 optimization next steps derived from the
measured gaps. Every number carries engine, run count, window date, and
data-mode provenance.

This is the **monitoring data appendix**: the raw measured evidence
behind the audit. The audit deliverable itself is the next route.

### GET /v1/plugin/site-audit?shop_id=...

→ `200` — the standardized §00–§11 GEO audit report as JSON. Implemented
in `apps/api/src/plugin/site-audit/routes.ts`:

- **Query params.** Exactly one: `shop_id` (required, non-empty). The
  query is validated with a strict schema — unknown query parameters are
  rejected with `400 invalid_request`, not ignored.
- **Order of checks.** The shop lookup runs first: an unknown shop id is
  a typed `404 not_found`, never a silent empty report.
- **Inputs it reads.** The latest completed monitoring run, the current
  prompt set, and the Marketing Map graph — read in parallel over the
  site-visibility and Marketing Map stores.
- **Response shape.** `{"shop_id", "generated_at", "spec":
  {"skill": "geo-search-visibility-audit-report", "version": "1.0.0"},
  "sections": {...}}` with the twelve sections (`cover`, `executive`,
  `scope`, `marketContext`, `personas`, `topics`, `competition`,
  `platforms`, `perception`, `citations`, `priorities`, `actions`) —
  §00 cover metadata through §11 priority action cards.
- **No language parameter.** The report follows the geo report format
  spec's bilingual conventions as fixed in the builder: e.g. the cover
  round label is `首次监控` for run v1 and `第 N 轮监控` afterwards;
  there is no `language` query to switch it.
- **Missing data is a state, not an error and not a zero.** A shop
  without monitoring (or with sections whose sources are absent — e.g.
  no search-demand data for §10) returns `200` with the affected
  sections carrying `status: "no_data"`, `provenance: "no_data"`, and a
  reason. Only `shop_id`-level failures are errors.

### Typed errors

Every error is `{"error":{"reason","detail"}}` — never a bare 500.

| Reason | Routes | Meaning |
|---|---|---|
| `invalid_request` | visibility + site-audit | Body/query failed validation (bad shop_id, attempts out of 2–5, unknown engine name; for site-audit: missing `shop_id` or an unknown query parameter) |
| `not_found` | visibility + site-audit | Unknown shop id; for visibility also: no run / no completed run / no prompt set yet (HTTP 404) |
| `map_missing` | visibility | The shop has no Marketing Map yet — generate one first (HTTP 409) |
| `intents_empty` | visibility | The map graph has no Search Intents to generate prompts from |
| `intent_unknown` | visibility | An `intent_ids` entry matches no intent in the map |
| `prompts_missing` | visibility | Monitoring requested before any prompt set was generated (HTTP 409) |
| `job_conflict` | visibility | A run is already queued or running for this shop — one at a time (HTTP 409) |

The site-audit route itself can only fail with `invalid_request` (400)
and `not_found` (404) — every data-level absence renders as a `no_data`
section instead of an error.

## Procedure

1. **Check the inputs.** The shop needs a Marketing Map with Search
   Intents (produce one via the brand-knowledge → marketing-map flow
   first). Confirm the merchant's brand name, the monitored competitor
   list, and the brand's own domain (for citation attribution).
2. **Generate the prompt set.** `POST /v1/plugin/visibility/prompts/generate`
   with brand, competitors, and language. Review the returned prompts:
   Discovery and Use-Case prompts must be unbranded; Comparison and
   Trust prompts must name the brand. Re-run only when brand,
   competitors, or language change — it is idempotent otherwise.
3. **Monitor.** `POST /v1/plugin/visibility/run` with the engines the
   merchant cares about and `brand_domain`. Poll
   `GET /v1/plugin/visibility/run` until `complete`. Read the per-engine
   records: `unsupported` engines and `no_data` attempts are findings to
   report, not errors to retry into spend.
4. **Score and read results.** `GET /v1/plugin/visibility/results` for
   the machine-readable metrics; respect the provenance block. A metric
   over zero measured samples is `null` — "no data", never 0%.
5. **Audit report.** `GET /v1/plugin/site-audit` renders the §00–§11
   GEO audit report per the format standard
   `docs/skills/geo-audit-report-format/SKILL.md` — that skill owns the
   section structure, core metrics, and semantic templates; this skill
   does not duplicate them. Deliver the audit as rendered: every section
   already carries its status and provenance, and gaps surface as
   explicit `no_data` states. When the merchant also wants the raw
   monitoring evidence, `GET /v1/plugin/visibility/report`
   (`site-visibility-report.md`) is the data appendix to attach.
6. **Loop.** Re-monitor on a cadence (weekly is a sensible default) and
   re-render the audit per window: visibility, leader gap, void rate,
   sentiment, and citation drift are the movement signals, and the
   §00 cover labels the round (`首次监控`, then `第 N 轮监控`). Runs are
   versioned per shop, so history is retained.

## Provenance guardrails (why the API is shaped this way)

- **Measured or absent — never estimated.** Every prompt set is
  `generated_from_kb` (derived from the Marketing Map); every monitoring
  number is `treg_measured` (a real engine answer relayed through
  treg.to). An engine with no treg.to tool is recorded `unsupported`
  with its reason; a failed or empty answer is `no_data` with its cause.
  Nothing is simulated, zero-filled, or averaged over missing answers.
- **no_data stays out of denominators.** Visibility, gap, void, and
  sentiment are computed over measured samples only. An engine that
  returned nothing shows `n/a` in the report — that is the finding. The
  audit extends this to whole sections: a section with no measured or
  KB-derived source (market context, search demand, demographic profiles)
  renders as its own `no_data` state with a reason — never as a zero
  and never as an invented insight.
- **Gotcha #1 is structural.** Top-of-funnel prompts are unbranded so
  the measurement answers "would the engines surface you to a buyer who
  doesn't know you?" — branded discovery prompts would flatter the
  number and destroy the signal.
- **Spend is real.** Each attempt is a billed treg.to call. The runner
  executes exactly the requested grid; do not retry no_data rows by
  re-running whole engines without saying why.
- **Public intel only.** No merchant-private data rides the treg.to
  path — prompts are buyer-voice questions derived from the public
  Marketing Map, nothing else.
- **Runs are versioned and retained.** Prompt sets version on input
  change; runs version per shop. A report always names the run and
  prompt-set versions it was computed from, so an old report stays
  reproducible — and the audit's cover names the run version and
  window it rendered.
