/**
 * Site-audit surface types (task todo_k5QzZwrY). The 12-section report
 * shape (§00–§11) comes from the geo-search-visibility-audit-report skill
 * (docs/skills/geo-audit-report-format/SKILL.md, uploaded fl_2rNcd9Ov).
 *
 * Provenance discipline, repo-wide: every section and every gap that has
 * no measured or KB-derived source carries the explicit `no_data`
 * provenance — an absent measurement is never written as a zero and a
 * missing insight is never invented.
 */

/** Where a section's numbers come from. */
export type AuditProvenance = "measured" | "simulated" | "generated_from_kb" | "no_data";

/** Section-level availability: `no_data` sections render as their own state. */
export type AuditSectionStatus = "ok" | "no_data";

/** §00 封面与报告元信息 — cover metadata tiles. */
export interface SiteAuditCoverSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  shop_id: string;
  brand: string | null;
  /** No internal target-market source — null with a no_data note. */
  market: string | null;
  /** "首次监控" for run v1, "第 N 轮监控" afterwards; null without a run. */
  round_label: string | null;
  run_version: number | null;
  window_start: string | null;
  window_end: string | null;
  /** The monitored AI engines of the latest run (supported ones only). */
  engines: string[];
  prompt_count: number | null;
  /** The monitoring sample basis: prompt count × monitored platform count. */
  sample_replies: string | null;
  data_mode: string | null;
}

/** §01 核心指标总览 — the big-value visibility % and its supporting matrix. */
export interface SiteAuditExecutiveSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  overall_visibility_pct: number | null;
  /** The brand's rank among all monitored brands (1 = leader). */
  market_rank: number | null;
  brand_count: number | null;
  competitor_count: number | null;
  leader_gap_pp: number | null;
  sentiment_index: number | null;
  prompt_count: number | null;
  /** Measured answer samples behind every number above. */
  answer_count: number | null;
  distinct_citation_domains: number | null;
}

/** §02 监控覆盖范围 — the four-tile scope strip. */
export interface SiteAuditScopeSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  /**
   * Retired metric: the Marketing Map dropped the Optimization Unit column
   * (PR #68) and no other source exists — always null with the note.
   */
  optimization_units: null;
  tracked_prompt_count: number | null;
  platform_count: number | null;
  topic_count: number | null;
  engines: string[];
  note: string | null;
}

/** §03 市场与行业背景 — no internal data source, always explicit no_data. */
export interface SiteAuditMarketContextSection {
  status: "no_data";
  provenance: "no_data";
  reason: string;
}

/** One §04 persona card. */
export interface SiteAuditPersona {
  persona_id: string;
  name: string;
  core_role: string;
  anxiety: string | null;
  price_sensitivity: string | null;
  /** Age/demographic profile — never collected by the Marketing Map. */
  age_profile: null;
  /** Representative tracked prompts voiced for this persona. */
  example_prompts: string[];
  /** Opportunity breakthrough notes are not derived anywhere — no_data. */
  opportunity_note: null;
}

/** §04 目标用户画像 — persona cards from the Marketing Map. */
export interface SiteAuditPersonasSection {
  status: AuditSectionStatus;
  provenance: "generated_from_kb" | "no_data";
  personas: SiteAuditPersona[];
}

/** One §05 topic row: a tracked prompt group. */
export interface SiteAuditTopic {
  intent_id: string;
  /** The Marketing Map intent name when the intent is still on the map. */
  topic: string;
  representative_prompts: string[];
}

/** §05 话题覆盖一览. */
export interface SiteAuditTopicsSection {
  status: AuditSectionStatus;
  provenance: "generated_from_kb" | "no_data";
  topics: SiteAuditTopic[];
}

/** One brand row of the §06 visibility ranking. */
export interface SiteAuditBrandRow {
  brand: string;
  visibility_pct: number | null;
  is_own_brand: boolean;
}

/** §06 竞争格局与分层 — ranking bar list plus T1/T2/T3 tier cards. */
export interface SiteAuditCompetitionSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  ranking: SiteAuditBrandRow[];
  tiers: {
    t1: SiteAuditBrandRow[];
    t2: SiteAuditBrandRow[];
    t3: SiteAuditBrandRow[];
  };
}

/** One §07 platform (engine) row of the cross-platform matrix. */
export interface SiteAuditPlatformRow {
  engine: string;
  engine_status: "measured" | "no_data";
  brand_visibility_pct: number | null;
  competitors: Array<{ competitor: string; visibility_pct: number | null }>;
}

/** §07 平台表现拆解. */
export interface SiteAuditPlatformsSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  matrix: SiteAuditPlatformRow[];
}

/** §08 品牌感知与情感倾向. */
export interface SiteAuditPerceptionSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  brand_sentiment_index: number | null;
  /** Counts among brand-mentioning samples; null when nothing was mentioned. */
  distribution: { positive: number | null; neutral: number | null; negative: number | null };
  /**
   * Sentiment is only recorded for brand mentions — competitor rows are the
   * spec-mandated 未建立认知（空白） state, never a negative reading.
   */
  competitors: Array<{ competitor: string; sentiment_index: null; state: "unmentioned_blank" }>;
}

/** One §09 top-cited domain. */
export interface SiteAuditCitationRow {
  rank: number;
  domain: string;
  share_pct: number;
  citations: number;
  /** 编辑媒体/零售商/专业机构/UGC classification has no source — no_data. */
  attribute: null;
}

/** §09 引用来源透视. */
export interface SiteAuditCitationsSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  top_domains: SiteAuditCitationRow[];
  top_domain_share_pct: number | null;
  top10_share_pct: number | null;
  /**
   * The content-form AI insight (编辑榜单/测评清单/…) would require a
   * classification step that does not exist — explicit no_data, not a guess.
   */
  insight: null;
}

/** One §10 graded topic. */
export interface SiteAuditPriorityTopic {
  intent_id: string;
  topic: string;
  grade: "S" | "A" | "B" | null;
  /** Topic visibility = brand mention share within the topic's samples. */
  topic_visibility_pct: number | null;
  /** 100 − topic visibility — the measured visibility gap. */
  visibility_gap_pct: number | null;
  evidence: {
    /** No search-volume source — always no_data. */
    demand: null;
    business_fit: string | null;
    visibility_gap: string | null;
  };
  sample_prompt_ids: string[];
}

/** §10 优化优先级推导 — the A/B/C factor model over tracked topics. */
export interface SiteAuditPrioritiesSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  factors: {
    demand: { provenance: "no_data"; note: string };
    business_fit: { provenance: "generated_from_kb" | "no_data"; note: string };
    visibility_gap: { provenance: "measured" | "no_data"; note: string };
  };
  /**
   * S+A weighted visibility total needs search-demand weights, which have
   * no source — explicit no_data rather than an invented weighting.
   */
  weighted_visibility_total: null;
  topics: SiteAuditPriorityTopic[];
}

/** One §11 campaign card. */
export interface SiteAuditActionCard {
  code: "P0" | "P1" | "P2";
  name: string;
  actions: string[];
  /** Every item anchors a number from the earlier sections. */
  evidence: string[];
  impact: "high" | "medium" | "low";
  cost: "high" | "medium" | "low";
}

/** §11 优先行动建议. */
export interface SiteAuditActionsSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  campaigns: SiteAuditActionCard[];
}

/** The full §00–§11 report payload GET /v1/plugin/site-audit returns. */
export interface SiteAuditReport {
  shop_id: string;
  generated_at: string;
  spec: { skill: "geo-search-visibility-audit-report"; version: "1.0.0" };
  sections: {
    cover: SiteAuditCoverSection;
    executive: SiteAuditExecutiveSection;
    scope: SiteAuditScopeSection;
    marketContext: SiteAuditMarketContextSection;
    personas: SiteAuditPersonasSection;
    topics: SiteAuditTopicsSection;
    competition: SiteAuditCompetitionSection;
    platforms: SiteAuditPlatformsSection;
    perception: SiteAuditPerceptionSection;
    citations: SiteAuditCitationsSection;
    priorities: SiteAuditPrioritiesSection;
    actions: SiteAuditActionsSection;
  };
}

/** Reasons the site-audit routes can fail with. */
export type SiteAuditErrorReason = "invalid_request" | "not_found";

export type SiteAuditErrorBody = { error: { reason: SiteAuditErrorReason; detail: string } };
