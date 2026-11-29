/**
 * Pure scoring (task todo_tYZCGQRd deliverable 3): the fl_RYLeL8Lm metric
 * formulas, implemented exactly as written there. Every function takes the
 * measured samples it needs and nothing else — no I/O, directly testable.
 *
 * Provenance discipline: these functions never fill a gap. Samples with
 * status `no_data` are excluded from denominators (they are absent
 * answers, not negative ones), and a metric over zero samples is null.
 */

import type { ParsedSample, RunAttempt } from "./types.js";

/** Measured samples only — no_data attempts are absent answers, never zeros. */
export function measuredAttempts(attempts: readonly RunAttempt[]): RunAttempt[] {
  return attempts.filter((attempt) => attempt.status === "measured" && attempt.parsed !== null);
}

/** Number of distinct measured answers behind a metric (the run-count provenance). */
export function sampleCount(samples: readonly ParsedSample[]): number {
  return samples.length;
}

/**
 * Brand Visibility % (fl_RYLeL8Lm):
 *   Visibility = (answers mentioning the target brand / total answer samples) × 100
 * Null over zero samples — there is no measurement, not a 0%.
 */
export function visibilityPct(samples: readonly ParsedSample[], brand: string): number | null {
  if (samples.length === 0) return null;
  const mentions = samples.filter((sample) =>
    sample.brand_mentioned || sample.competitors_mentioned.includes(brand),
  ).length;
  return (mentions / samples.length) * 100;
}

/**
 * Per-competitor visibility, the Leader Gap input: how often the answer
 * named that competitor. A competitor never mentioned in any sample has
 * visibility 0 (measured absence, not no_data).
 */
export function competitorVisibilityPct(
  samples: readonly ParsedSample[],
  competitors: readonly string[],
): Array<{ competitor: string; visibility_pct: number }> {
  if (samples.length === 0) {
    return competitors.map((competitor) => ({ competitor, visibility_pct: 0 }));
  }
  return competitors.map((competitor) => ({
    competitor,
    visibility_pct:
      (samples.filter((sample) => sample.competitors_mentioned.includes(competitor)).length /
        samples.length) *
      100,
  }));
}

/**
 * Leader Gap (fl_RYLeL8Lm): Gap = top-1 competitor visibility (%) − target
 * brand visibility (%). Null when there are no monitored competitors or no
 * samples; a negative gap means the brand already leads (reported as-is).
 */
export function leaderGap(
  samples: readonly ParsedSample[],
  brand: string,
  competitors: readonly string[],
): number | null {
  if (competitors.length === 0 || samples.length === 0) return null;
  const brandVisibility = visibilityPct(samples, brand);
  if (brandVisibility === null) return null;
  const topCompetitor = Math.max(
    ...competitorVisibilityPct(samples, competitors).map((entry) => entry.visibility_pct),
  );
  return topCompetitor - brandVisibility;
}

/**
 * Opportunity Void % (fl_RYLeL8Lm): Void Rate = (answers recommending no
 * monitored competitor / total answer samples) × 100. An answer that names
 * neither the brand nor a competitor also counts as void — it recommends
 * no monitored player. ≥ 25% tags 【高差异化突围机会】.
 */
export const OPPORTUNITY_VOID_TAG_THRESHOLD_PCT = 25;
export const OPPORTUNITY_VOID_TAG = "【高差异化突围机会】" as const;

export function opportunityVoidPct(samples: readonly ParsedSample[], competitors: readonly string[]): number | null {
  if (samples.length === 0) return null;
  const voidAnswers = samples.filter(
    (sample) => !sample.competitors_mentioned.some((mentioned) => competitors.includes(mentioned)),
  ).length;
  return (voidAnswers / samples.length) * 100;
}

export function hasHighDifferentiationOpportunity(voidPct: number | null): boolean {
  return voidPct !== null && voidPct >= OPPORTUNITY_VOID_TAG_THRESHOLD_PCT;
}

/** All citation URLs across samples, with repeat counts (distinct citations). */
export function citationCounts(samples: readonly ParsedSample[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const sample of samples) {
    for (const url of sample.cited_urls) {
      counts.set(url, (counts.get(url) ?? 0) + 1);
    }
  }
  return counts;
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Domain Citation Share % (fl_RYLeL8Lm):
 *   CitationShare(domain) = (distinct citations of the domain / all domain
 *   citations) × 100
 * URL → hostname (www stripped); duplicate citations of the same domain
 * within one answer count each time they appear — "独立次数" counts
 * citation instances, the same domain aggregates.
 */
export function domainCitationShare(samples: readonly ParsedSample[]): Array<{
  domain: string;
  citations: number;
  share_pct: number;
}> {
  const byDomain = new Map<string, number>();
  let total = 0;
  for (const sample of samples) {
    for (const url of sample.cited_urls) {
      const domain = hostnameOf(url);
      if (domain === null) continue;
      byDomain.set(domain, (byDomain.get(domain) ?? 0) + 1);
      total += 1;
    }
  }
  if (total === 0) return [];
  return [...byDomain.entries()]
    .map(([domain, citations]) => ({
      domain,
      citations,
      share_pct: (citations / total) * 100,
    }))
    .sort((a, b) => b.citations - a.citations || a.domain.localeCompare(b.domain));
}

/**
 * Sentiment Index 0–100 (fl_RYLeL8Lm): +1 positive / 0 neutral / −1
 * negative per answer sample, equally weighted, linearly normalized from
 * [−1, 1] to [0, 100]:
 *   Index = ((Σ sentiment) / n + 1) / 2 × 100
 * Samples where the brand was not mentioned carry no sentiment and are
 * excluded from the index's own denominator. Null over zero samples.
 */
export function sentimentIndex(samples: readonly ParsedSample[]): number | null {
  const scored = samples.filter((sample) => sample.sentiment !== null);
  if (scored.length === 0) return null;
  const sum = scored.reduce((acc, sample) => {
    if (sample.sentiment === "positive") return acc + 1;
    if (sample.sentiment === "negative") return acc - 1;
    return acc;
  }, 0);
  return ((sum / scored.length + 1) / 2) * 100;
}

/** Average rank over measured samples where the brand appeared (0–3). The
 * brand name is kept in the signature for call-site symmetry with the other
 * scorers; the rank itself reads the per-sample mention flag. */
export function averageRank(samples: readonly ParsedSample[], _brand: string): number | null {
  const mentioned = samples.filter((sample) => sample.brand_mentioned);
  if (mentioned.length === 0) return null;
  return mentioned.reduce((acc, sample) => acc + sample.rank, 0) / mentioned.length;
}

/**
 * Brand-domain citation share: how many samples cited the brand's own
 * domain (fl_tSemoW5N citation attribution). Null over zero samples.
 */
export function brandDomainCitationPct(samples: readonly ParsedSample[]): number | null {
  if (samples.length === 0) return null;
  return (samples.filter((sample) => sample.brand_domain_cited).length / samples.length) * 100;
}
