/**
 * Scoring tests (task todo_tYZCGQRd deliverable 5): every fl_RYLeL8Lm
 * formula exercised with a worked example over hand-built parsed samples,
 * plus the no_data exclusion rule (absent answers never enter a
 * denominator) and the null-over-zero-samples rule.
 */

import { describe, expect, it } from "vitest";

import {
  averageRank,
  brandDomainCitationPct,
  citationCounts,
  competitorVisibilityPct,
  domainCitationShare,
  hasHighDifferentiationOpportunity,
  leaderGap,
  measuredAttempts,
  OPPORTUNITY_VOID_TAG,
  OPPORTUNITY_VOID_TAG_THRESHOLD_PCT,
  opportunityVoidPct,
  sampleCount,
  sentimentIndex,
  visibilityPct,
} from "./scoring.js";
import type { ParsedSample, RunAttempt } from "./types.js";

/** Builds a parsed sample; brand mentioned unless `brand` is false. */
function sample(overrides: Partial<ParsedSample> = {}): ParsedSample {
  return {
    brand_mentioned: true,
    rank: 2,
    sentiment: "neutral",
    cited_urls: [],
    competitors_mentioned: [],
    brand_domain_cited: false,
    ...overrides,
  };
}

function attempt(status: "measured" | "no_data", parsed: ParsedSample | null): RunAttempt {
  return {
    prompt_id: "vp_x",
    engine: "chatgpt_search",
    attempt: 1,
    status,
    answer_text: status === "measured" ? "text" : null,
    parsed,
    detail: status === "measured" ? null : "no answer",
  };
}

describe("visibilityPct — mentions of the target brand / total samples × 100", () => {
  it("worked example: 3 of 5 samples mention the brand → 60%", () => {
    const samples = [
      sample(),
      sample(),
      sample(),
      sample({ brand_mentioned: false }),
      sample({ brand_mentioned: false }),
    ];
    expect(visibilityPct(samples, "VoltWay")).toBeCloseTo(60, 10);
  });

  it("counts a sample as a mention when the parser found the brand in the competitor slot", () => {
    const samples = [sample({ brand_mentioned: false, competitors_mentioned: ["VoltWay"] })];
    expect(visibilityPct(samples, "VoltWay")).toBeCloseTo(100, 10);
  });

  it("is null over zero samples — no measurement, never a 0%", () => {
    expect(visibilityPct([], "VoltWay")).toBeNull();
  });
});

describe("competitorVisibilityPct and leaderGap", () => {
  it("worked example: EcoFlow 80%, Bluetti 20%, brand 60% → gap 20 pp", () => {
    const samples = [
      sample({ competitors_mentioned: ["EcoFlow"] }),
      sample({ competitors_mentioned: ["EcoFlow", "Bluetti"] }),
      sample({ competitors_mentioned: ["EcoFlow"] }),
      sample({ competitors_mentioned: ["Bluetti"] }),
      sample({ competitors_mentioned: [] }),
    ];
    expect(competitorVisibilityPct(samples, ["EcoFlow", "Bluetti"])).toEqual([
      { competitor: "EcoFlow", visibility_pct: 60 },
      { competitor: "Bluetti", visibility_pct: 40 },
    ]);
    // Brand mentioned in 2 of 5 → 40%; top competitor 60% → gap 20.
    const brandSamples = [
      sample({ competitors_mentioned: ["EcoFlow"] }),
      sample({ competitors_mentioned: ["EcoFlow", "Bluetti"] }),
      sample({ brand_mentioned: false, competitors_mentioned: ["EcoFlow"] }),
      sample({ brand_mentioned: false, competitors_mentioned: ["Bluetti"] }),
      sample({ brand_mentioned: false, competitors_mentioned: [] }),
    ];
    expect(visibilityPct(brandSamples, "VoltWay")).toBeCloseTo(40, 10);
    expect(leaderGap(brandSamples, "VoltWay", ["EcoFlow", "Bluetti"])).toBeCloseTo(20, 10);
  });

  it("reports a negative gap when the brand already leads", () => {
    const samples = [sample(), sample({ competitors_mentioned: ["EcoFlow"] })];
    // brand 100%, EcoFlow 50% → gap −50.
    expect(leaderGap(samples, "VoltWay", ["EcoFlow"])).toBeCloseTo(-50, 10);
  });

  it("is null with no monitored competitors or no samples", () => {
    expect(leaderGap([sample()], "VoltWay", [])).toBeNull();
    expect(leaderGap([], "VoltWay", ["EcoFlow"])).toBeNull();
  });

  it("gives a never-mentioned competitor 0 — a measured absence, not no_data", () => {
    expect(competitorVisibilityPct([sample()], ["GhostLabs"])).toEqual([
      { competitor: "GhostLabs", visibility_pct: 0 },
    ]);
  });
});

describe("opportunityVoidPct — answers recommending no monitored competitor × 100", () => {
  it("worked example: 1 of 4 samples recommends no monitored competitor → 25%", () => {
    const samples = [
      sample({ competitors_mentioned: ["EcoFlow"] }),
      sample({ competitors_mentioned: ["Bluetti"] }),
      sample({ competitors_mentioned: ["EcoFlow"] }),
      sample({ brand_mentioned: false, competitors_mentioned: [] }),
    ];
    expect(opportunityVoidPct(samples, ["EcoFlow", "Bluetti"])).toBeCloseTo(25, 10);
  });

  it("counts unmonitored-name-dropping answers as void", () => {
    const samples = [sample({ competitors_mentioned: ["Jackery"] })];
    expect(opportunityVoidPct(samples, ["EcoFlow", "Bluetti"])).toBeCloseTo(100, 10);
  });

  it("tags 【高差异化突围机会】 at exactly the 25% threshold and above, not below", () => {
    expect(OPPORTUNITY_VOID_TAG_THRESHOLD_PCT).toBe(25);
    expect(hasHighDifferentiationOpportunity(25)).toBe(true);
    expect(hasHighDifferentiationOpportunity(50)).toBe(true);
    expect(hasHighDifferentiationOpportunity(24.9)).toBe(false);
    expect(hasHighDifferentiationOpportunity(null)).toBe(false);
    expect(OPPORTUNITY_VOID_TAG).toBe("【高差异化突围机会】");
  });

  it("is null over zero samples", () => {
    expect(opportunityVoidPct([], ["EcoFlow"])).toBeNull();
  });
});

describe("domainCitationShare — distinct citations of a domain / all citations × 100", () => {
  it("worked example: example.com 2/4 = 50%; www strips to the domain, other subdomains stay distinct", () => {
    const samples = [
      sample({ cited_urls: ["https://example.com/review", "https://voltway.com/spec"] }),
      sample({ cited_urls: ["https://www.example.com/guide"] }),
      sample({ cited_urls: ["https://cdn.example.com/img"] }),
      sample({ cited_urls: [] }),
    ];
    const share = domainCitationShare(samples);
    expect(share).toEqual([
      { domain: "example.com", citations: 2, share_pct: 50 },
      { domain: "cdn.example.com", citations: 1, share_pct: 25 },
      { domain: "voltway.com", citations: 1, share_pct: 25 },
    ]);
  });

  it("is empty when no measured answer cites anything", () => {
    expect(domainCitationShare([sample(), sample()])).toEqual([]);
  });

  it("counts every citation instance per answer (duplicates included)", () => {
    const samples = [
      sample({ cited_urls: ["https://a.com/x", "https://a.com/y"] }),
      sample({ cited_urls: ["https://b.com/z"] }),
    ];
    expect(citationCounts(samples).get("https://a.com/x")).toBe(1);
    // 3 citation instances total → a.com 2/3 = 66.7%, b.com 1/3 = 33.3%.
    const share = domainCitationShare(samples);
    expect(share.map((row) => row.domain)).toEqual(["a.com", "b.com"]);
    expect(share[0]).toMatchObject({ citations: 2 });
    expect(share[0]!.share_pct).toBeCloseTo(66.66666666666666, 10);
    expect(share[1]).toMatchObject({ citations: 1 });
    expect(share[1]!.share_pct).toBeCloseTo(33.33333333333333, 10);
  });
});

describe("sentimentIndex — (+1/0/−1, equally weighted, normalized to 0–100)", () => {
  it("worked example: +1, 0, 0, −1 → sum 0 → index 50", () => {
    const samples = [
      sample({ sentiment: "positive" }),
      sample({ sentiment: "neutral" }),
      sample({ sentiment: "neutral" }),
      sample({ sentiment: "negative" }),
    ];
    expect(sentimentIndex(samples)).toBeCloseTo(50, 10);
  });

  it("all-positive is 100, all-negative is 0", () => {
    expect(sentimentIndex([sample({ sentiment: "positive" })])).toBeCloseTo(100, 10);
    expect(sentimentIndex([sample({ sentiment: "negative" })])).toBeCloseTo(0, 10);
  });

  it("excludes unmentioned samples from its own denominator", () => {
    const samples = [
      sample({ sentiment: "positive" }),
      sample({ sentiment: "negative" }),
      sample({ sentiment: null, brand_mentioned: false }),
      sample({ sentiment: null, brand_mentioned: false }),
    ];
    // scored = 2, sum = 0 → ((0/2)+1)/2×100 = 50 — the unscored rows do not
    // dilute the index.
    expect(sentimentIndex(samples)).toBeCloseTo(50, 10);
  });

  it("is null when nothing was scored or measured", () => {
    expect(sentimentIndex([])).toBeNull();
    expect(sentimentIndex([sample({ sentiment: null, brand_mentioned: false })])).toBeNull();
  });
});

describe("averageRank and brand-domain citations (fl_tSemoW5N rubric aggregates)", () => {
  it("average rank over brand-mentioned samples only: (3+1)/2 = 2", () => {
    const samples = [
      sample({ rank: 3 }),
      sample({ rank: 1 }),
      sample({ rank: 2, brand_mentioned: false }),
    ];
    expect(averageRank(samples, "VoltWay")).toBeCloseTo(2, 10);
    expect(averageRank([sample({ rank: 0, brand_mentioned: false })], "VoltWay")).toBeNull();
  });

  it("brandDomainCitationPct: 1 of 4 samples cited the brand domain → 25%", () => {
    const samples = [
      sample({ brand_domain_cited: true }),
      sample(),
      sample(),
      sample({ brand_mentioned: false }),
    ];
    expect(brandDomainCitationPct(samples)).toBeCloseTo(25, 10);
    expect(brandDomainCitationPct([])).toBeNull();
  });
});

describe("no_data exclusion — absent answers never enter a denominator", () => {
  it("measuredAttempts filters no_data attempts out entirely", () => {
    const attempts = [
      attempt("measured", sample()),
      attempt("no_data", null),
      attempt("measured", sample({ sentiment: "positive" })),
      attempt("no_data", sample()), // a parsed sample on a no_data row is a bug; excluded anyway
    ];
    expect(measuredAttempts(attempts)).toHaveLength(2);
    const samples = measuredAttempts(attempts).flatMap((a) => (a.parsed ? [a.parsed] : []));
    expect(sampleCount(samples)).toBe(2);
  });

  it("a run that measured nothing reports nulls, never fabricated zeros", () => {
    const samples: ParsedSample[] = [];
    expect(visibilityPct(samples, "VoltWay")).toBeNull();
    expect(leaderGap(samples, "VoltWay", ["EcoFlow"])).toBeNull();
    expect(opportunityVoidPct(samples, ["EcoFlow"])).toBeNull();
    expect(sentimentIndex(samples)).toBeNull();
    expect(brandDomainCitationPct(samples)).toBeNull();
  });
});
