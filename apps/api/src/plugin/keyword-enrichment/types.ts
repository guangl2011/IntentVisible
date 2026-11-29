/**
 * Site-research v2 keyword enrichment: types and the typed failure
 * vocabulary (task todo_e6CtedAg). The enrichment layer adds search-demand
 * evidence on top of the existing crawl/KB method — never replaces it.
 * Provenance discipline: every measured number is labeled
 * `dataforseo_measured`; a keyword the relay has no data for comes back
 * `no_data`, never zero.
 */

import type { OrganicSerpEntry } from "@intentvisible/plugin-logic";

/**
 * The enrichment provenance label. Every volume/CPC/competition number and
 * every SERP row in an enrichment response was measured by DataForSEO
 * through treg.to on this run — nothing is estimated or filled in.
 */
export const KEYWORD_ENRICHMENT_PROVENANCE = "dataforseo_measured" as const;

/** Where the keyword list came from — recorded on the run for provenance. */
export const KEYWORD_ENRICHMENT_SOURCES = ["direct", "brand_knowledge"] as const;
export type KeywordEnrichmentSource = (typeof KEYWORD_ENRICHMENT_SOURCES)[number];

/** The measured search-demand block for one keyword, when DataForSEO has data. */
export interface KeywordVolumeMeasured {
  search_volume: number | null;
  cpc: number | null;
  competition: number | null;
  monthly_history: Array<{ year: number; month: number; volume: number | null }>;
}

/** One keyword's enrichment record — the response body's unit. */
export interface EnrichedKeyword {
  keyword: string;
  /**
   * `measured` — DataForSEO returned volume data; `no_data` — the relay
   * has no row (or a null volume) for this keyword. `no_data` is an
   * answer, never a zero.
   */
  status: "measured" | "no_data";
  /** null exactly when status is no_data — absent data is never fabricated. */
  volume: KeywordVolumeMeasured | null;
  /** Organic top results today (the competitor gap signal), independently measured. */
  serp: OrganicSerpEntry[];
}

/** A persisted enrichment run — versioned per shop, payload JSON round-trips. */
export interface KeywordEnrichmentRun {
  id: string;
  shopId: string;
  version: number;
  source: KeywordEnrichmentSource;
  keywordCount: number;
  provenance: typeof KEYWORD_ENRICHMENT_PROVENANCE;
  keywords: EnrichedKeyword[];
  createdAt: string;
}

/**
 * Every reason the enrichment route can fail with. treg reasons mirror the
 * plugin-logic connector errors one-to-one; invalid_request/not_found
 * follow the established API vocabulary.
 */
export type KeywordEnrichmentErrorReason =
  | "invalid_request"
  | "not_found"
  | "treg_unavailable"
  | "treg_invalid_response"
  | "treg_rate_limited"
  | "internal_error";

export type KeywordEnrichmentErrorBody = {
  error: { reason: KeywordEnrichmentErrorReason; detail: string };
};
