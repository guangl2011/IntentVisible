import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "react";

import { SiteAuditView, fmtPct } from "../src/app/(plugin)/plugin/components/site-audit-view";
import { LocaleProvider } from "../src/lib/plugin/i18n/locale";
import type { SiteAuditReport } from "../src/lib/plugin/types";

/**
 * Site Audit report view (task todo_k5QzZwrY deliverable 5): the §00–§11
 * report renders in both locales, every section carries a provenance badge,
 * and a shop without monitoring renders the explicit no_data state — never
 * zeros in place of measurements that do not exist.
 */

const MEASURED: SiteAuditReport = {
  shop_id: "shop_demo",
  generated_at: "2026-11-29T12:00:00.000Z",
  spec: { skill: "geo-search-visibility-audit-report", version: "1.0.0" },
  sections: {
    cover: {
      status: "ok",
      provenance: "measured",
      shop_id: "shop_demo",
      brand: "VoltWay",
      market: null,
      round_label: "First run",
      run_version: 1,
      window_start: "2026-11-29T00:00:00.000Z",
      window_end: "2026-11-29T12:00:00.000Z",
      engines: ["chatgpt_search", "perplexity"],
      prompt_count: 4,
      sample_replies: "4 × 2",
      data_mode: "treg_measured",
    },
    executive: {
      status: "ok",
      provenance: "measured",
      overall_visibility_pct: 50,
      market_rank: 1,
      brand_count: 3,
      competitor_count: 2,
      leader_gap_pp: 0,
      sentiment_index: 100,
      prompt_count: 4,
      answer_count: 8,
      distinct_citation_domains: 2,
    },
    scope: {
      status: "ok",
      provenance: "generated_from_kb",
      optimization_units: null,
      tracked_prompt_count: 4,
      platform_count: 2,
      topic_count: 2,
      engines: ["chatgpt_search", "perplexity"],
      note: "优化条目已停用 — no_data。",
    },
    marketContext: {
      status: "no_data",
      provenance: "no_data",
      reason: "no internal source",
    },
    personas: {
      status: "ok",
      provenance: "generated_from_kb",
      personas: [
        {
          persona_id: "persona_vanlife",
          name: "Vanlife traveler",
          core_role: "Runs a small office from a converted van",
          anxiety: "the power station dies mid-trip",
          price_sensitivity: "under $1000",
          age_profile: null,
          example_prompts: ["Best portable power station for van life?"],
          opportunity_note: null,
        },
      ],
    },
    topics: {
      status: "ok",
      provenance: "generated_from_kb",
      topics: [
        {
          intent_id: "intent_discover",
          topic: "Discover portable power stations",
          representative_prompts: ["Best portable power station for van life?"],
        },
      ],
    },
    competition: {
      status: "ok",
      provenance: "measured",
      ranking: [
        { brand: "EcoFlow", visibility_pct: 50, is_own_brand: false },
        { brand: "VoltWay", visibility_pct: 50, is_own_brand: true },
        { brand: "Bluetti", visibility_pct: 0, is_own_brand: false },
      ],
      tiers: {
        t1: [
          { brand: "EcoFlow", visibility_pct: 50, is_own_brand: false },
          { brand: "VoltWay", visibility_pct: 50, is_own_brand: true },
        ],
        t2: [],
        t3: [{ brand: "Bluetti", visibility_pct: 0, is_own_brand: false }],
      },
    },
    platforms: {
      status: "ok",
      provenance: "measured",
      matrix: [
        {
          engine: "chatgpt_search",
          engine_status: "measured",
          brand_visibility_pct: 100,
          competitors: [
            { competitor: "EcoFlow", visibility_pct: 0 },
            { competitor: "Bluetti", visibility_pct: 0 },
          ],
        },
        {
          engine: "perplexity",
          engine_status: "measured",
          brand_visibility_pct: 0,
          competitors: [{ competitor: "EcoFlow", visibility_pct: 100 }],
        },
      ],
    },
    perception: {
      status: "ok",
      provenance: "measured",
      brand_sentiment_index: 100,
      distribution: { positive: 4, neutral: 0, negative: 0 },
      competitors: [
        { competitor: "EcoFlow", sentiment_index: null, state: "unmentioned_blank" },
        { competitor: "Bluetti", sentiment_index: null, state: "unmentioned_blank" },
      ],
    },
    citations: {
      status: "ok",
      provenance: "measured",
      top_domains: [
        { rank: 1, domain: "ecoflow.com", share_pct: 50, citations: 4, attribute: null },
        { rank: 2, domain: "wirecutter.org", share_pct: 50, citations: 4, attribute: null },
      ],
      top_domain_share_pct: 50,
      top10_share_pct: 100,
      insight: null,
    },
    priorities: {
      status: "ok",
      provenance: "measured",
      factors: {
        demand: { provenance: "no_data", note: "无内部搜索热度数据源 — A 因素不可用。" },
        business_fit: { provenance: "generated_from_kb", note: "来自 Marketing Map。" },
        visibility_gap: { provenance: "measured", note: "来自监控评分。" },
      },
      weighted_visibility_total: null,
      topics: [
        {
          intent_id: "intent_discover",
          topic: "Discover portable power stations",
          grade: "S",
          topic_visibility_pct: 50,
          visibility_gap_pct: 50,
          evidence: {
            demand: null,
            business_fit: "Marketing Map 意图 intent_discover（generated_from_kb）",
            visibility_gap: "话题可见性 50.0%，差距 50.0%（4 个实测样本）",
          },
          sample_prompt_ids: ["vp_a1", "vp_a2"],
        },
      ],
    },
    actions: {
      status: "ok",
      provenance: "measured",
      campaigns: [
        {
          code: "P1",
          name: "AI 回复空洞攻击",
          actions: ["Expand the monitored prompt set", "Add missing comparison intents"],
          evidence: ["§01 空洞回复 50% ≥ 25%"],
          impact: "medium",
          cost: "medium",
        },
        {
          code: "P2",
          name: "引用与媒体资产",
          actions: ["Publish reviewable comparison pages"],
          evidence: ["§09 品牌域名引用 0% < 50%"],
          impact: "low",
          cost: "low",
        },
      ],
    },
  },
};

const NO_DATA: SiteAuditReport = {
  shop_id: "shop_demo",
  generated_at: "2026-11-29T12:00:00.000Z",
  spec: { skill: "geo-search-visibility-audit-report", version: "1.0.0" },
  sections: {
    cover: {
      status: "no_data",
      provenance: "no_data",
      shop_id: "shop_demo",
      brand: null,
      market: null,
      round_label: null,
      run_version: null,
      window_start: null,
      window_end: null,
      engines: [],
      prompt_count: null,
      sample_replies: null,
      data_mode: null,
    },
    executive: {
      status: "no_data",
      provenance: "no_data",
      overall_visibility_pct: null,
      market_rank: null,
      brand_count: null,
      competitor_count: null,
      leader_gap_pp: null,
      sentiment_index: null,
      prompt_count: null,
      answer_count: null,
      distinct_citation_domains: null,
    },
    scope: {
      status: "no_data",
      provenance: "no_data",
      optimization_units: null,
      tracked_prompt_count: null,
      platform_count: null,
      topic_count: null,
      engines: [],
      note: null,
    },
    marketContext: { status: "no_data", provenance: "no_data", reason: "no internal source" },
    personas: { status: "no_data", provenance: "no_data", personas: [] },
    topics: { status: "no_data", provenance: "no_data", topics: [] },
    competition: {
      status: "no_data",
      provenance: "no_data",
      ranking: [],
      tiers: { t1: [], t2: [], t3: [] },
    },
    platforms: { status: "no_data", provenance: "no_data", matrix: [] },
    perception: {
      status: "no_data",
      provenance: "no_data",
      brand_sentiment_index: null,
      distribution: { positive: null, neutral: null, negative: null },
      competitors: [],
    },
    citations: {
      status: "no_data",
      provenance: "no_data",
      top_domains: [],
      top_domain_share_pct: null,
      top10_share_pct: null,
      insight: null,
    },
    priorities: {
      status: "no_data",
      provenance: "no_data",
      factors: {
        demand: { provenance: "no_data", note: "无内部搜索热度数据源 — A 因素不可用。" },
        business_fit: { provenance: "no_data", note: "无 Marketing Map。" },
        visibility_gap: { provenance: "no_data", note: "监控未运行。" },
      },
      weighted_visibility_total: null,
      topics: [],
    },
    actions: { status: "no_data", provenance: "no_data", campaigns: [] },
  },
};

function html(report: SiteAuditReport, locale: "en" | "zh" = "en"): string {
  return renderToStaticMarkup(
    createElement(LocaleProvider, { initialLocale: locale, children: createElement(SiteAuditView, { report }) }),
  );
}

describe("SiteAuditView — §00–§11 measured report", () => {
  const out = html(MEASURED, "en");

  it("renders all twelve section containers §00–§11 in order", () => {
    const nums = [...out.matchAll(/data-testid="sa-section-(\d{2})"/g)].map((match) => match[1]);
    expect(nums).toEqual([
      "00",
      "01",
      "02",
      "03",
      "04",
      "05",
      "06",
      "07",
      "08",
      "09",
      "10",
      "11",
    ]);
  });

  it("§01 shows the big-value visibility number and the supporting matrix", () => {
    expect(out).toContain("Overall brand visibility");
    expect(out).toContain("50.0");
    expect(out).toContain("No. 1 / 3 brands");
    expect(out).toContain("In the lead");
  });

  it("§00 cover names the market as explicitly unsourced, not invented", () => {
    expect(out).toContain("no internal source yet");
    expect(out).toContain("4 × 2");
    expect(out).toContain("ChatGPT Search, Perplexity");
  });

  it("§06 renders the ranking plus T1/T2/T3 tier cards", () => {
    expect(out).toContain("Tier 1 — dominant (≥25% visibility)");
    // `<` is HTML-escaped in the static markup, so assert the unescaped prefix.
    expect(out).toContain("Tier 3 — weak");
    expect(out).toContain("your brand");
  });

  it("§07 renders the per-platform matrix rows", () => {
    expect(out).toContain('data-testid="sa-platform-chatgpt_search"');
    expect(out).toContain("EcoFlow 100.0%");
  });

  it("§09 renders the Top-10 citation table with the unclassified attribute state", () => {
    expect(out).toContain("ecoflow.com");
    expect(out).toContain("no_data — unclassified");
  });

  it("§10 grades topics and keeps the demand factor at no_data", () => {
    expect(out).toContain("A — Search demand");
    expect(out).toContain("no_data — needs search-demand weights");
    expect(out).toContain('badge badge-S">S');
  });

  it("§11 renders the P0/P1/P2 campaign cards with evidence lines", () => {
    expect(out).toContain("§01 空洞回复 50% ≥ 25%");
    expect(out).toContain("Impact: medium");
  });

  it("§03 market context is no_data by design in every report", () => {
    expect(out).toContain('data-testid="sa-section-03" data-status="no_data"');
    expect(out).toContain("always no data rather than an invented overview");
  });

  it("every section carries a provenance chip", () => {
    // 12 sections × 1 provenance chip each.
    expect(out.match(/iv-chip-prov/g)?.length).toBeGreaterThanOrEqual(12);
  });
});

describe("SiteAuditView — no_data discipline", () => {
  const out = html(NO_DATA, "en");

  it("renders every section as its explicit no_data state", () => {
    expect(out.match(/data-status="no_data"/g)?.length).toBe(12);
    expect(out.match(/data-status="ok"/g)?.length).toBeUndefined();
  });

  it("never substitutes zeros for missing measurements", () => {
    // No big visibility number, no fabricated brand, no ranking rows.
    expect(out).not.toContain("Overall brand visibility");
    expect(out).not.toContain("VoltWay");
    expect(out).not.toContain("EcoFlow 0.0%");
    // The no-data introduction explains what is missing and why.
    expect(out).toContain("No monitoring has run for this shop yet");
  });
});

describe("SiteAuditView — zh locale uses the report spec's original section titles", () => {
  it("renders the zh § titles from the standard format", () => {
    const out = html(MEASURED, "zh");
    for (const title of [
      "封面与报告元信息",
      "核心指标总览",
      "监控覆盖范围",
      "市场与行业背景",
      "目标用户画像",
      "话题覆盖一览",
      "竞争格局与分层",
      "平台表现拆解",
      "品牌感知与情感倾向",
      "引用来源透视",
      "优化优先级推导",
      "优先行动建议",
    ]) {
      expect(out).toContain(title);
    }
    expect(out).toContain("整体品牌可见性");
    expect(out).toContain("有数据");
  });
});

describe("fmtPct", () => {
  it("formats percentages with one decimal and a dash for no data", () => {
    expect(fmtPct(50)).toBe("50.0%");
    expect(fmtPct(50, 0)).toBe("50%");
    expect(fmtPct(null)).toBe("—");
  });
});
