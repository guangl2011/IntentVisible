import { describe, expect, it } from "vitest";

import { AD_CAMPAIGNS_FIXTURE, adVerdict, roas } from "../src/lib/plugin/ad-fixtures";
import { buildInsights, intentLabel, ledgerWindow } from "../src/lib/plugin/insights";
import type { AttributionPayload, MatchPayload } from "../src/lib/plugin/types";
import { ATTRIBUTION, COMMISSION, MATCH_WITHHELD as MATCH } from "./plugin-fixtures";

const NO_ATTRIBUTION: AttributionPayload = {
  intent_yield: [],
  demand_gap: [],
  channel_quality: [],
  funnel: [],
  opportunity_scores: [],
};
const visitTo = (intent: string, order: string | null, n: number): MatchPayload["affiliate_visits"][number] => ({
  ...MATCH.affiliate_visits[0]!,
  visit_id: `v${n}`,
  landed_intent_id: intent,
  order_id: order,
});

describe("buildInsights", () => {
  it("names the intent with the largest refund total", () => {
    const leak = buildInsights(ATTRIBUTION, MATCH).find((row) => row.kind === "revenue_leak");
    const worst = [...ATTRIBUTION.intent_yield].sort((a, b) => b.refunded_sales - a.refunded_sales)[0]!;
    expect(leak).toMatchObject({ intentId: worst.intent_id, refunded: worst.refunded_sales });
  });

  it("reports a drop-off only from three visits with no order", () => {
    const match = (visits: MatchPayload["affiliate_visits"]): MatchPayload => ({ ...MATCH, affiliate_visits: visits });
    const cold = [1, 2, 3].map((n) => visitTo("int_cold", null, n));
    expect(buildInsights(NO_ATTRIBUTION, match(cold))).toEqual([
      { kind: "intent_dropoff", intentId: "int_cold", visits: 3 },
    ]);
    expect(buildInsights(NO_ATTRIBUTION, match(cold.slice(1)))).toEqual([]);
    expect(buildInsights(NO_ATTRIBUTION, match([...cold, visitTo("int_cold", "ord_1", 4)]))).toEqual([]);
  });

  it("never derives a search gap from an unmeasured intent", () => {
    const unmeasured = ATTRIBUTION.demand_gap.filter((row) => row.visibility_pct === null);
    expect(unmeasured.length).toBeGreaterThan(0);
    expect(buildInsights({ ...NO_ATTRIBUTION, demand_gap: unmeasured }, { ...MATCH, affiliate_visits: [] })).toEqual([]);
  });
});

describe("helpers", () => {
  it("labels ids, reads the ledger window and judges campaigns by the ledger", () => {
    expect(intentLabel("int_quiet_power_station")).toBe("quiet power station");
    expect(ledgerWindow(COMMISSION)).toEqual({ start: "2026-11-19", end: "2026-11-21" });
    expect(ledgerWindow({ ...COMMISSION, per_order: [] })).toBeNull();
    expect(AD_CAMPAIGNS_FIXTURE.map(adVerdict)).toEqual(["false_profit", "underreported", "aligned", "aligned"]);
    expect(roas(10, 0)).toBe("—");
  });
});
