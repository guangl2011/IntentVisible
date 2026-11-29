---
name: site-visibility
description: >
  Measures how visible a merchant's brand is inside AI search answers
  (ChatGPT Search, Claude, Perplexity, Gemini, Google AI Overviews). Turns
  the Marketing Map's search intents into buyer-voice prompt sets, runs them
  repeatedly across AI engines through the treg.to relay, scores brand
  visibility, leader gap, opportunity void, citation share, and sentiment,
  and emits a site-visibility-report.md. Use when an agent needs an
  evidence-backed AI-visibility (GEO/AEO) baseline and monitoring loop for
  an e-commerce site.
---

# Site Visibility — AI Search Monitoring

A portable, agent-agnostic procedure for AI-search visibility monitoring.
This skill follows the Anthropic Agent Skills convention (this file is
`SKILL.md` with YAML frontmatter `name` + `description`, followed by the
markdown body) and is usable by any agent, including Claude: copy or mount
the folder (`docs/skills/site-visibility/`) as-is. Nothing is repo-bound —
the only dependencies are the HTTP endpoints below and the treg.to relay
they call. No other HTTP services are required.

The loop this skill automates: **analysis → prompts → monitor → report**.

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
4. **Report** — the API scores the answers into the visibility metrics
   and renders `site-visibility-report.md`.

Never run the monitoring calls yourself and never call treg.to directly —
the API owns the engines, the retries, and the spend.

## Using this skill from any agent (incl. Claude)

- **Portable as a folder.** `SKILL.md` at `docs/skills/site-visibility/`
  is the whole skill. No build step, no repo tooling required.
- **HTTP dependencies (all called over plain HTTP, no SDKs):**
  1. The plugin API base `/v1/plugin/visibility` — listed in the Tool
     surface section below.
  2. `https://treg.to/call/...` AI-search tools — only ever called by the
     monitoring route on your behalf, never by you directly.
- **Prerequisites.** A shop with a Marketing Map (from Brand Knowledge)
  whose graph has at least one Search Intent. Prompt generation reads the
  map; monitoring needs a generated prompt set.
- **Spend discipline.** Every monitoring run bills the treg.to prepaid
  balance per answer. Choose engines and attempt counts deliberately; the
  API defaults to all supported engines × 2 attempts per prompt.

## Tool surface (IntentVisible plugin API)

All routes are relative to the API base (`/v1/plugin/visibility`). Every
response labels provenance: `generated_from_kb` for prompt sets (derived
from the Marketing Map, which is generated from the knowledge base) and
`treg_measured` for monitoring runs (measured answers relayed through
treg.to).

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

### Typed errors

Every error is `{"error":{"reason","detail"}}` — never a bare 500.

| Reason | Meaning |
|---|---|
| `invalid_request` | Body/query failed validation (bad shop_id, attempts out of 2–5, unknown engine name) |
| `not_found` | Unknown shop id, or no run / no completed run / no prompt set yet (HTTP 404) |
| `map_missing` | The shop has no Marketing Map yet — generate one first (HTTP 409) |
| `intents_empty` | The map graph has no Search Intents to generate prompts from |
| `intent_unknown` | An `intent_ids` entry matches no intent in the map |
| `prompts_missing` | Monitoring requested before any prompt set was generated (HTTP 409) |
| `job_conflict` | A run is already queued or running for this shop — one at a time (HTTP 409) |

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
5. **Report.** `GET /v1/plugin/visibility/report` for
   `site-visibility-report.md`. Deliver it verbatim: every number already
   carries its engine, run count, window date, and data-mode provenance.
6. **Loop.** Re-monitor on a cadence (weekly is a sensible default) and
   compare windows: visibility, leader gap, void rate, sentiment, and
   citation drift are the movement signals. Runs are versioned per shop,
   so history is retained.

## Provenance guardrails (why the API is shaped this way)

- **Measured or absent — never estimated.** Every prompt set is
  `generated_from_kb` (derived from the Marketing Map); every monitoring
  number is `treg_measured` (a real engine answer relayed through
  treg.to). An engine with no treg.to tool is recorded `unsupported`
  with its reason; a failed or empty answer is `no_data` with its cause.
  Nothing is simulated, zero-filled, or averaged over missing answers.
- **no_data stays out of denominators.** Visibility, gap, void, and
  sentiment are computed over measured samples only. An engine that
  returned nothing shows `n/a` in the report — that is the finding.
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
  reproducible.
