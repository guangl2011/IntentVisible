---
name: site-research
description: >
  Robots-aware site research for a merchant storefront and Brand Knowledge
  base management through the IntentVisible plugin API: permission-gated
  bounded crawl, evidence-cited profile extraction, and a single
  knowledge-base Markdown file (generated from the site or uploaded by the
  merchant) that downstream generation (Marketing Map, intents) consumes.
---

# Site Research — Brand Knowledge Base

Distilled from the url-extractor package (robots-aware fetcher, snapshots,
evidence-cited profile extraction) and Pipeline v2 Stage A (crawl plan →
profiles → modeling). This skill is the procedure an agent follows; the
API endpoints are the tool surface. Never call the crawl or LLM yourself —
the API owns them.

## Tool surface (IntentVisible plugin API)

All routes are relative to the API base (`/v1/plugin/brand-knowledge`).
Every response labels provenance: `generated_from_site` (researched from
the store's public site) or `user_uploaded` (merchant-authored, replaces
the researched KB for all downstream reads).

### POST /v1/plugin/brand-knowledge/generate

Request: `{"shop_id": "..."}` → `202 {"job_id","shop_id","status":"queued"}`

Starts an async job: robots-gated bounded crawl of `https://<shop_domain>`,
evidence-cited profile extraction, then one LLM pass that writes the KB as
a single Markdown file (sections below). Returns immediately; poll GET.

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
   `## Audiences`, `## Key Constraints`.
3. **Merchant has their own KB?** Prefer upload: `POST /upload` with the
   file's name and text content. Uploaded content is used verbatim —
   never rewrite, summarize, or "improve" it before storing.
4. **Regenerate from scratch** only on explicit request: `DELETE` (reset),
   then `POST /generate`.
5. **Use the KB downstream.** For Marketing Map, intent generation, or any
   other consumer, read the KB through
   `GET /v1/plugin/brand-knowledge?shop_id=...` (or the pipeline's
   `readContent(shopId)` seam in API code). Treat it as the merchant
   context of record and carry its `provenance` label into anything you
   produce from it.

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
