/**
 * T4 demand enrichment — pure logic (correction spec §4 T4). Turns one
 * keyword-enrichment run plus the void-rate fallback ladder into the
 * per-record `demand` and `priority` blocks. No I/O here: every function
 * is deterministic and directly testable against a hand-computed table.
 *
 * Measured-or-absent (spec §2 principle 3): volume comes only from an
 * enrichment run (DataForSEO via treg.to) and always carries the run id;
 * a keyword the relay has no data for is `no_data`, never 0 and never an
 * LLM number. The tier itself is derived only by intent-engine's
 * derivePriorityTier (Stage A.4) — this module adds thresholds, not
 * scoring.
 */

import { derivePriorityTier } from "@intentvisible/intent-engine";
import type {
  DemandBlock,
  DemandTier,
  IntentLibraryRecordV3,
  MarketingGraph,
  PriorityBlock,
  PriorityTier,
} from "@intentvisible/core-schema";

import type { EnrichedKeyword } from "../keyword-enrichment/types.js";

/**
 * The ONE volume-tier tuning point (spec §4 T4: "thresholds in one config
 * constant — product owner may tune"). high ≥ high, else medium ≥ medium,
 * else low.
 */
export const VOLUME_TIER_THRESHOLDS = { high: 1000, medium: 100 } as const;

/** The unscored reason when demand carries no measured volume. */
export const VOLUME_NOT_MEASURED = "volume_not_measured";
/** The unscored reason when no visibility measurement supplies a void rate. */
export const GAP_NOT_MEASURED = "gap_not_measured";
/** Defensive: T3 always estimates fit — a record without one is unscored. */
export const FIT_NOT_ESTIMATED = "fit_not_estimated";

/**
 * The void-rate fallback ladder (spec §4 T4): the latest site-visibility
 * run's per-intent opportunity void when that intent was measured there,
 * otherwise the Stage A spot-check void rate when that probe ran, otherwise
 * null — unscored `gap_not_measured`. A measured 0% void is a real
 * measurement and wins; no default is ever substituted.
 */
export function resolveVoidRate(
  visibilityVoid: number | undefined,
  spotCheckVoid: number | null,
): number | null {
  if (visibilityVoid !== undefined) return visibilityVoid;
  return spotCheckVoid;
}

/**
 * The brand-level Stage A spot-check void rate a graph carries, or null
 * when that probe never ran. Stage A stamps every intent topic's gap with
 * the same pooled probe value (stage-a/graph.ts), so any topic carries it;
 * the KB-modeled graphs (correction spec T2) have no topics and no probe —
 * the honest answer there is null.
 */
export function spotCheckVoidRateOfGraph(
  graph: Pick<MarketingGraph, "intent_topics">,
): number | null {
  return graph.intent_topics[0]?.gap.void_rate_pct ?? null;
}

/** volume_tier from the measured volume — a threshold lookup, not scoring. */
export function volumeTierFromVolume(volume: number): DemandTier {
  if (volume >= VOLUME_TIER_THRESHOLDS.high) return "high";
  if (volume >= VOLUME_TIER_THRESHOLDS.medium) return "medium";
  return "low";
}

/**
 * The enrichment keywords for one shop's run: every current intent's
 * demand keywords plus the personas' AI language fingerprint phrases
 * (spec T4). The fingerprint phrases ride in the run — they are the
 * buyer's measured language — but belong to no single intent's demand
 * block. Order-stable and deduplicated.
 */
export function collectEnrichmentKeywords(
  records: readonly { demand: { keywords: readonly string[] } }[],
  fingerprintPhrases: readonly string[],
): string[] {
  const keywords: string[] = [];
  const seen = new Set<string>();
  const push = (keyword: string): void => {
    const trimmed = keyword.trim();
    if (trimmed === "" || seen.has(trimmed)) return;
    seen.add(trimmed);
    keywords.push(trimmed);
  };
  for (const record of records) {
    for (const keyword of record.demand.keywords) push(keyword);
  }
  for (const phrase of fingerprintPhrases) push(phrase);
  return keywords;
}

/** The persona AI language fingerprint phrases a stored graph carries. */
export function fingerprintPhrasesOfGraph(
  personas: readonly { ai_language_fingerprint: { text: string } }[],
): string[] {
  return personas.map((persona) => persona.ai_language_fingerprint.text);
}

export interface DemandMeasurement {
  /** `measured` — at least one of the intent's keywords has volume data. */
  status: "measured" | "no_data";
  /** null exactly when status is no_data — absent data is never a zero. */
  monthly_search_volume: number | null;
  /** The measured cpc/competition of the selected keyword, else null. */
  cpc: number | null;
  competition: number | null;
  /** The keyword whose measurement was selected, null when no_data. */
  selected_keyword: string | null;
}

/**
 * Per-intent demand from the run's per-keyword records, over the intent's
 * own keywords only. When several keywords measured, the highest measured
 * volume wins — the intent's strongest measured demand signal — and its
 * cpc/competition ride along. A keyword missing from the run is no_data,
 * same as an explicit null volume row.
 */
export function selectIntentDemand(
  keywords: readonly string[],
  byKeyword: ReadonlyMap<string, EnrichedKeyword>,
): DemandMeasurement {
  let best: {
    keyword: string;
    volume: NonNullable<EnrichedKeyword["volume"]>;
    searchVolume: number;
  } | null = null;
  for (const keyword of keywords) {
    const enriched = byKeyword.get(keyword);
    const volume = enriched?.volume ?? null;
    const searchVolume = volume?.search_volume;
    if (volume === null || searchVolume === undefined || searchVolume === null) continue;
    if (best === null || searchVolume > best.searchVolume) {
      best = { keyword, volume, searchVolume };
    }
  }
  if (best === null) {
    return {
      status: "no_data",
      monthly_search_volume: null,
      cpc: null,
      competition: null,
      selected_keyword: null,
    };
  }
  return {
    status: "measured",
    monthly_search_volume: best.volume.search_volume,
    cpc: best.volume.cpc,
    competition: best.volume.competition,
    selected_keyword: best.keyword,
  };
}

/** The enrichment run a demand block cites — id and version. */
export interface EnrichmentRunRef {
  id: string;
  version: number;
}

/**
 * The record's next demand block. The run ref is always written — including
 * `no_data`, where the run IS the provenance of the "not measured" answer
 * (status stays `not_requested` only while no run has ever been requested).
 */
export function buildDemandBlock(
  record: Pick<IntentLibraryRecordV3, "demand">,
  measurement: DemandMeasurement,
  run: EnrichmentRunRef,
): DemandBlock {
  return {
    keywords: [...record.demand.keywords],
    monthly_search_volume: measurement.monthly_search_volume,
    cpc: measurement.cpc,
    competition: measurement.competition,
    status: measurement.status,
    source: measurement.status === "measured" ? "dataforseo_measured" : null,
    enrichment_run_id: run.id,
    enrichment_version: run.version,
  };
}

export interface PriorityInputs {
  /** The measurement outcome for the intent's own demand keywords. */
  demandMeasured: boolean;
  /** T3's llm-estimated fit — null only on a record that predates it. */
  fitScore: number | null;
  /** The resolved void rate (visibility run → spot check → null). */
  voidRatePct: number | null;
  /** The measured volume, null when demandMeasured is false. */
  monthlySearchVolume: number | null;
}

/**
 * The priority block: tier derived only by derivePriorityTier, and only
 * when every input is present. A missing input is a named unscored reason,
 * in PSI input order (Volume, Fit, Gap) — never a guessed tier and never
 * a default score.
 */
export function buildPriority(inputs: PriorityInputs): PriorityBlock {
  if (!inputs.demandMeasured || inputs.monthlySearchVolume === null) {
    return {
      tier: null,
      volume_tier: null,
      fit_score: inputs.fitScore,
      void_rate_pct: inputs.voidRatePct,
      status: "unscored",
      unscored_reason: VOLUME_NOT_MEASURED,
    };
  }
  const volume_tier = volumeTierFromVolume(inputs.monthlySearchVolume);
  if (inputs.fitScore === null) {
    return {
      tier: null,
      volume_tier,
      fit_score: null,
      void_rate_pct: inputs.voidRatePct,
      status: "unscored",
      unscored_reason: FIT_NOT_ESTIMATED,
    };
  }
  if (inputs.voidRatePct === null) {
    return {
      tier: null,
      volume_tier,
      fit_score: inputs.fitScore,
      void_rate_pct: null,
      status: "unscored",
      unscored_reason: GAP_NOT_MEASURED,
    };
  }
  return {
    tier: derivePriorityTier({
      volume_tier,
      fit_score: inputs.fitScore,
      void_rate_pct: inputs.voidRatePct,
    }) satisfies PriorityTier,
    volume_tier,
    fit_score: inputs.fitScore,
    void_rate_pct: inputs.voidRatePct,
    status: "scored",
  };
}
