/**
 * Site-audit builder tests (task todo_k5QzZwrY deliverable 5). Pure
 * functions over a synthetic monitoring run: every § mapping is asserted
 * against hand-computed numbers, plus the no_data discipline (no run →
 * no_data sections, never zeros) and the tier/grade boundaries.
 */

import { describe, expect, it } from "vitest";

import { testGraph } from "../site-visibility/fixtures.js";
import type { ParsedSample, RunAttempt, VisibilityPrompt, VisibilityPromptSet, VisibilityRun } from "../site-visibility/types.js";
import {
  buildActionCards,
  buildSiteAuditReport,
  gradeFor,
  groupTopics,
  marketRank,
  type SiteAuditInput,
} from "./builder.js";

const BRAND = "VoltWay";
const COMPETITORS = ["EcoFlow", "Bluetti"];
const NOW = "2026-11-29T12:00:00.000Z";

const PROMPTS: VisibilityPrompt[] = ([
  ["intent_discover", "vp_a1", "Best portable power station for van life?"],
  ["intent_discover", "vp_a2", "What should I look for in a portable power station?"],
  ["intent_compare", "vp_b1", "VoltWay or EcoFlow for a week off grid?"],
  ["intent_compare", "vp_b2", "Compare VoltWay and Bluetti charging speed."],
] as const).map(([intentId, promptId, prompt]) => ({
  prompt_id: promptId,
  prompt,
  buyer_stage: "head_to_head_comparison",
  intent_category: "category_discovery",
  pain_point: "power anxiety",
  persona: "Vanlife traveler",
  scenario_context: "week-long trip",
  language: "en",
  brand: BRAND,
  competitors: COMPETITORS,
  recommended_proof: "reviews",
  intent_id: intentId,
}));

function sample(overrides: Partial<ParsedSample>): ParsedSample {
  return {
    brand_mentioned: false,
    rank: 0,
    sentiment: null,
    cited_urls: [],
    competitors_mentioned: [],
    brand_domain_cited: false,
    ...overrides,
  };
}

function attempt(promptId: string, engine: string, parsed: ParsedSample | null): RunAttempt {
  return {
    prompt_id: promptId,
    engine,
    attempt: 1,
    status: parsed === null ? "no_data" : "measured",
    answer_text: parsed === null ? null : "answer",
    parsed,
    detail: parsed === null ? "engine served no answer" : null,
  };
}

/** 8 measured samples: chatgpt names the brand, perplexity names EcoFlow. */
const RUN: VisibilityRun = {
  id: "vrn_test",
  shopId: "shop_demo",
  version: 1,
  promptSetId: "vps_test",
  promptSetVersion: 1,
  status: "complete",
  provenance: "treg_measured",
  engines: [
    { engine: "chatgpt_search", tool_id: "t1", status: "supported", reason: null },
    { engine: "perplexity", tool_id: "t2", status: "supported", reason: null },
    { engine: "gemini", tool_id: null, status: "unsupported", reason: "unsupported_engine" },
  ],
  attempts: [
    ...PROMPTS.map((prompt) => attempt(prompt.prompt_id, "chatgpt_search", sample({
      brand_mentioned: true,
      rank: 3,
      sentiment: "positive",
      cited_urls: ["https://www.wirecutter.org/review/a"],
    }))),
    ...PROMPTS.map((prompt) => attempt(prompt.prompt_id, "perplexity", sample({
      competitors_mentioned: ["EcoFlow"],
      cited_urls: ["https://ecoflow.com/spec"],
    }))),
  ],
  windowStart: "2026-11-29T00:00:00.000Z",
  windowEnd: NOW,
  brandDomain: "voltway.com",
  error: null,
  createdAt: NOW,
};

const PROMPT_SET: VisibilityPromptSet = {
  id: "vps_test",
  shopId: "shop_demo",
  version: 1,
  provenance: "generated_from_kb",
  generationModel: "fixture-model-1",
  sourceScope: null,
  mapId: "mm_test",
  mapVersion: 1,
  language: "en",
  prompts: PROMPTS,
  createdAt: NOW,
};

function input(overrides?: Partial<SiteAuditInput>): SiteAuditInput {
  return {
    shopId: "shop_demo",
    run: RUN,
    promptSet: PROMPT_SET,
    graph: { id: "mm_test", version: 1, map: { kind: "core", graph: testGraph() } },
    generatedAt: NOW,
    ...overrides,
  };
}

describe("buildSiteAuditReport — § mappings over a measured run", () => {
  const report = buildSiteAuditReport(input());

  it("§00 cover: brand, engines, window, sample basis from the monitoring config", () => {
    const { cover } = report.sections;
    expect(cover.status).toBe("ok");
    expect(cover.provenance).toBe("measured");
    expect(cover.brand).toBe(BRAND);
    // No internal target-market source — never a fabricated market label.
    expect(cover.market).toBeNull();
    expect(cover.round_label).toBe("First run");
    expect(cover.engines).toEqual(["chatgpt_search", "perplexity"]);
    expect(cover.prompt_count).toBe(4);
    expect(cover.sample_replies).toBe("4 × 2");
    expect(cover.data_mode).toBe("treg_measured");
  });

  it("§01 executive: big-value visibility %, rank, gap, sentiment from scoring", () => {
    const { executive } = report.sections;
    expect(executive.status).toBe("ok");
    expect(executive.provenance).toBe("measured");
    // 4 brand mentions / 8 samples.
    expect(executive.overall_visibility_pct).toBeCloseTo(50, 6);
    // Tied with EcoFlow at 50% — nobody is strictly ahead → rank 1.
    expect(executive.market_rank).toBe(1);
    expect(executive.brand_count).toBe(3);
    expect(executive.competitor_count).toBe(2);
    expect(executive.leader_gap_pp).toBeCloseTo(0, 6);
    // Only the brand-mentioning samples carry sentiment, all positive.
    expect(executive.sentiment_index).toBeCloseTo(100, 6);
    expect(executive.prompt_count).toBe(4);
    expect(executive.answer_count).toBe(8);
    expect(executive.distinct_citation_domains).toBe(2);
  });

  it("§02 scope: prompts, platforms, topics — optimization units explicitly no_data", () => {
    const { scope } = report.sections;
    expect(scope.status).toBe("ok");
    expect(scope.provenance).toBe("generated_from_kb");
    expect(scope.optimization_units).toBeNull();
    expect(scope.tracked_prompt_count).toBe(4);
    expect(scope.platform_count).toBe(2);
    expect(scope.topic_count).toBe(2);
    expect(scope.note).toContain("no data");
  });

  it("§03 market context: always explicit no_data — no internal source", () => {
    expect(report.sections.marketContext.status).toBe("no_data");
    expect(report.sections.marketContext.provenance).toBe("no_data");
  });

  it("§04 personas: Marketing Map cards with generated_from_kb provenance", () => {
    const { personas } = report.sections;
    expect(personas.status).toBe("ok");
    expect(personas.provenance).toBe("generated_from_kb");
    expect(personas.personas).toHaveLength(2);
    const persona = personas.personas[0];
    expect(persona?.name).toBe("Vanlife traveler");
    expect(persona?.anxiety).toContain("power station dies mid-trip");
    // Age profile and opportunity notes have no source — null, not invented.
    expect(persona?.age_profile).toBeNull();
    expect(persona?.opportunity_note).toBeNull();
    // The tracked prompts voiced for this persona are the English examples.
    expect(persona?.example_prompts).toHaveLength(2);
  });

  it("§05 topics: tracked prompts grouped per intent, named from the map", () => {
    const { topics } = report.sections;
    expect(topics.status).toBe("ok");
    expect(topics.topics).toHaveLength(2);
    expect(topics.topics[0]).toMatchObject({
      intent_id: "intent_discover",
      // The fixture graph carries no intent topics (they need measured
      // inputs T2 does not produce), so the label falls back to the id.
      topic: "intent_discover",
    });
    expect(topics.topics[0]?.representative_prompts).toHaveLength(2);
  });

  it("§06 competition: ranking plus T1/T2/T3 tier split at 25% / 5%", () => {
    const { competition } = report.sections;
    expect(competition.status).toBe("ok");
    expect(competition.ranking.map((row) => row.brand)).toEqual(["EcoFlow", "VoltWay", "Bluetti"]);
    expect(competition.tiers.t1.map((row) => row.brand)).toEqual(["EcoFlow", "VoltWay"]);
    expect(competition.tiers.t2).toHaveLength(0);
    expect(competition.tiers.t3.map((row) => row.brand)).toEqual(["Bluetti"]);
    const voltway = competition.ranking.find((row) => row.is_own_brand);
    expect(voltway?.is_own_brand).toBe(true);
    expect(voltway?.visibility_pct).toBeCloseTo(50, 6);
  });

  it("§07 platforms: one row per monitored engine — the unsupported one excluded", () => {
    const { platforms } = report.sections;
    expect(platforms.matrix.map((row) => row.engine)).toEqual(["chatgpt_search", "perplexity"]);
    const chatgpt = platforms.matrix[0];
    expect(chatgpt?.engine_status).toBe("measured");
    expect(chatgpt?.brand_visibility_pct).toBeCloseTo(100, 6);
    const perplexity = platforms.matrix[1];
    expect(perplexity?.brand_visibility_pct).toBeCloseTo(0, 6);
    expect(perplexity?.competitors).toEqual([
      { competitor: "EcoFlow", visibility_pct: 100 },
      { competitor: "Bluetti", visibility_pct: 0 },
    ]);
  });

  it("§08 perception: brand sentiment measured; competitors the unmentioned-blank state", () => {
    const { perception } = report.sections;
    expect(perception.status).toBe("ok");
    expect(perception.brand_sentiment_index).toBeCloseTo(100, 6);
    expect(perception.distribution).toEqual({ positive: 4, neutral: 0, negative: 0 });
    expect(perception.competitors).toEqual([
      { competitor: "EcoFlow", sentiment_index: null, state: "unmentioned_blank" },
      { competitor: "Bluetti", sentiment_index: null, state: "unmentioned_blank" },
    ]);
  });

  it("§09 citations: Top-10 domain share with ranks; the content-form insight stays no_data", () => {
    const { citations } = report.sections;
    expect(citations.status).toBe("ok");
    expect(citations.top_domains).toHaveLength(2);
    expect(citations.top_domains[0]).toMatchObject({
      rank: 1,
      domain: "ecoflow.com",
      citations: 4,
      share_pct: 50,
      attribute: null,
    });
    expect(citations.top_domain_share_pct).toBeCloseTo(50, 6);
    expect(citations.top10_share_pct).toBeCloseTo(100, 6);
    expect(citations.insight).toBeNull();
  });

  it("§10 priorities: measured gap + map fit grade the topics; demand stays no_data", () => {
    const { priorities } = report.sections;
    expect(priorities.status).toBe("ok");
    expect(priorities.factors.demand.provenance).toBe("no_data");
    expect(priorities.factors.business_fit.provenance).toBe("generated_from_kb");
    expect(priorities.factors.visibility_gap.provenance).toBe("measured");
    expect(priorities.weighted_visibility_total).toBeNull();
    // Each intent mixes both engines: chatgpt names the brand (2 samples),
    // perplexity names EcoFlow (2) → 50% visible, gap 50%. The fixture
    // graph carries no intent topics (they need measured inputs T2 does
    // not produce), so both topics are unmapped → grade A, and the
    // business-fit evidence is explicitly absent rather than invented.
    const grades = Object.fromEntries(priorities.topics.map((topic) => [topic.intent_id, topic.grade]));
    expect(grades).toEqual({ intent_discover: "A", intent_compare: "A" });
    const compare = priorities.topics.find((topic) => topic.intent_id === "intent_compare");
    expect(compare?.topic_visibility_pct).toBeCloseTo(50, 6);
    expect(compare?.visibility_gap_pct).toBeCloseTo(50, 6);
    expect(compare?.evidence.business_fit).toBeNull();
    expect(compare?.evidence.visibility_gap).toContain("50.0%");
    expect(compare?.evidence.demand).toBeNull();
    expect(compare?.sample_prompt_ids).toEqual(["vp_b1", "vp_b2"]);
  });

  it("§11 actions: campaigns derived from the measured signals, each with evidence", () => {
    const { actions } = report.sections;
    expect(actions.status).toBe("ok");
    // Gap is 0 → no P0. Void: the chatgpt samples name no monitored
    // competitor → 4/8 = 50% ≥ 25% → P1. Brand-domain citations 0% → P2.
    expect(actions.campaigns.map((card) => card.code)).toEqual(["P1", "P2"]);
    for (const card of actions.campaigns) {
      expect(card.evidence.length).toBeGreaterThan(0);
      expect(card.evidence.some((line) => line.startsWith("§"))).toBe(true);
    }
  });
});

describe("buildSiteAuditReport — no_data discipline", () => {
  it("without a run or prompt set every sourced section is no_data, never zero", () => {
    const report = buildSiteAuditReport(input({ run: null, promptSet: null, graph: null }));
    const { sections } = report;
    expect(sections.cover.status).toBe("no_data");
    expect(sections.cover.brand).toBeNull();
    expect(sections.executive.status).toBe("no_data");
    expect(sections.executive.overall_visibility_pct).toBeNull();
    expect(sections.scope.status).toBe("no_data");
    expect(sections.scope.tracked_prompt_count).toBeNull();
    expect(sections.marketContext.status).toBe("no_data");
    expect(sections.personas.status).toBe("no_data");
    expect(sections.topics.status).toBe("no_data");
    expect(sections.competition.status).toBe("no_data");
    expect(sections.competition.tiers.t1).toEqual([]);
    expect(sections.platforms.status).toBe("no_data");
    expect(sections.perception.status).toBe("no_data");
    expect(sections.citations.status).toBe("no_data");
    expect(sections.priorities.status).toBe("no_data");
    expect(sections.actions.status).toBe("no_data");
    expect(sections.actions.campaigns).toEqual([]);
  });

  it("a run with zero measured attempts keeps the measured sections at no_data", () => {
    const emptyRun: VisibilityRun = {
      ...RUN,
      attempts: [attempt("vp_a1", "chatgpt_search", null)],
    };
    const report = buildSiteAuditReport(input({ run: emptyRun }));
    expect(report.sections.executive.status).toBe("no_data");
    // The prompt set still scopes §02/§05 and the map still scopes §04.
    expect(report.sections.scope.status).toBe("ok");
    expect(report.sections.topics.status).toBe("ok");
    expect(report.sections.personas.status).toBe("ok");
  });

  it("personas fall back to no_data when the shop has no Marketing Map", () => {
    const report = buildSiteAuditReport(input({ graph: null }));
    expect(report.sections.personas.status).toBe("no_data");
    expect(report.sections.topics.topics[0]?.topic).toBe("intent_discover");
  });
});

describe("pure helpers", () => {
  it("marketRank counts only strictly-ahead competitors", () => {
    const ranking = [
      { brand: "EcoFlow", visibility_pct: 60, is_own_brand: false },
      { brand: "VoltWay", visibility_pct: 50, is_own_brand: true },
      { brand: "Bluetti", visibility_pct: null, is_own_brand: false },
    ];
    expect(marketRank(50, ranking)).toBe(2);
    expect(marketRank(null, ranking)).toBeNull();
  });

  it("gradeFor applies the S/A/B boundaries at 50% and 25% gap", () => {
    expect(gradeFor(50, true)).toBe("S");
    expect(gradeFor(80, false)).toBe("A");
    expect(gradeFor(25, false)).toBe("A");
    expect(gradeFor(24.9, false)).toBe("B");
    expect(gradeFor(10, true)).toBe("B");
  });

  it("groupTopics caps representative prompts at two and falls back to the id", () => {
    const topics = groupTopics(PROMPTS, null);
    expect(topics).toHaveLength(2);
    expect(topics[0]?.topic).toBe("intent_discover");
    expect(topics[0]?.representative_prompts).toHaveLength(2);
  });

  it("buildActionCards returns the baseline card when every signal is healthy", () => {
    // Healthy baseline: the brand co-named with a monitored competitor in
    // every sample (void 0%, gap 0 pp, brand domain cited 100%) — the
    // brand-only variant would still count as void under fl_RYLeL8Lm.
    const allBrand: VisibilityRun = {
      ...RUN,
      attempts: PROMPTS.flatMap((prompt) => [
        attempt(prompt.prompt_id, "chatgpt_search", sample({
          brand_mentioned: true,
          rank: 3,
          sentiment: "positive",
          competitors_mentioned: ["EcoFlow"],
          brand_domain_cited: true,
        })),
        attempt(prompt.prompt_id, "perplexity", sample({
          brand_mentioned: true,
          competitors_mentioned: ["EcoFlow"],
          brand_domain_cited: true,
        })),
      ]),
    };
    const campaigns = buildActionCards(input({ run: allBrand }));
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0]).toMatchObject({ code: "P2", impact: "low", cost: "low" });
  });
});
