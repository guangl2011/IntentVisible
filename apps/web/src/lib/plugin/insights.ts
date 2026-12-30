/**
 * AI Insights rules (design v1.4 §2.4: revenue leak / intent drop-off /
 * search gap). Each diagnosis is computed from the attribution, match and
 * commission reads already on the page — no model call, no invented
 * number. A rule that finds nothing returns no insight.
 */

import type { AttributionPayload, CommissionLedgerPayload, MatchPayload } from "./types";

export type Insight =
  | { kind: "revenue_leak"; intentId: string; refunded: number; gross: number }
  | { kind: "intent_dropoff"; intentId: string; visits: number }
  | { kind: "search_gap"; intentId: string; tier: "low" | "medium" | "high"; visibilityPct: number; gapPct: number };

/** Below this many visits, zero orders is noise rather than a drop-off. */
export const DROPOFF_MIN_VISITS = 3;

const TIER_RANK = { low: 1, medium: 2, high: 3 } as const;

/** "int_quiet_power_station" → "quiet power station": a readable name for rows that carry only an id. */
export function intentLabel(intentId: string): string {
  return intentId.replace(/^int(ent)?_/, "").replaceAll("_", " ");
}

export function buildInsights(attribution: AttributionPayload, match: MatchPayload): Insight[] {
  const insights: Insight[] = [];

  const leak = attribution.intent_yield
    .filter((row) => row.refunded_sales > 0)
    .sort((a, b) => b.refunded_sales - a.refunded_sales)[0];
  if (leak !== undefined) {
    insights.push({
      kind: "revenue_leak",
      intentId: leak.intent_id,
      refunded: leak.refunded_sales,
      gross: leak.gross_sales,
    });
  }

  const visits = new Map<string, { visits: number; orders: number }>();
  for (const visit of match.affiliate_visits) {
    if (visit.landed_intent_id === null) continue;
    const row = visits.get(visit.landed_intent_id) ?? { visits: 0, orders: 0 };
    row.visits += 1;
    if (visit.order_id !== null) row.orders += 1;
    visits.set(visit.landed_intent_id, row);
  }
  const dropOff = [...visits.entries()]
    .filter(([, row]) => row.orders === 0 && row.visits >= DROPOFF_MIN_VISITS)
    .sort((a, b) => b[1].visits - a[1].visits)[0];
  if (dropOff !== undefined) {
    insights.push({ kind: "intent_dropoff", intentId: dropOff[0], visits: dropOff[1].visits });
  }

  const gap = attribution.demand_gap
    .flatMap((row) =>
      row.demand.tier !== null && row.gap_pct !== null && row.visibility_pct !== null && row.gap_pct >= 30
        ? [{ intentId: row.intent_id, tier: row.demand.tier, visibilityPct: row.visibility_pct, gapPct: row.gap_pct }]
        : [],
    )
    .sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || b.gapPct - a.gapPct)[0];
  if (gap !== undefined) {
    insights.push({ kind: "search_gap", ...gap });
  }
  return insights;
}

/** First and last billed-order dates — the window a commerce diagnosis covers. */
export function ledgerWindow(ledger: CommissionLedgerPayload): { start: string; end: string } | null {
  const days = ledger.per_order.flatMap((row) => (row.ordered_at === null ? [] : [row.ordered_at.slice(0, 10)])).sort();
  const start = days[0];
  const end = days[days.length - 1];
  return start === undefined || end === undefined ? null : { start, end };
}
