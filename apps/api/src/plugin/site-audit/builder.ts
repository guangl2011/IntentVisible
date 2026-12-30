/**
 * Pure site-audit report builder (task todo_k5QzZwrY deliverable 2). Maps
 * the PR #64 site-visibility monitoring results onto the §00–§11 sections
 * of the geo-search-visibility-audit-report skill. No I/O — the same run +
 * prompt set + Marketing Map always produce the same report.
 *
 * Mapping (brief deliverable 2):
 *   §01 core metrics   → visibility scoring (scoring.ts)
 *   §02 scope          → monitoring configuration (prompt set + engines)
 *   §04 personas       → Marketing Map (generated_from_kb)
 *   §05 topics         → tracked prompts, grouped per intent
 *   §06 competition    → competitor visibility (T1 ≥25%, T2 5–25%, T3 <5%)
 *   §07 platform matrix→ per-engine brand/competitor comparison
 *   §08 sentiment      → sentiment index + mention distribution
 *   §09 citations      → domain citation share Top 10
 *   §10 priorities     → demand/business-fit/visibility-gap factor model
 *   §11 actions        → campaigns derived from the graded signals, with
 *                        evidence anchored to the numbers above
 *
 * Provenance discipline: a section with no source renders `no_data` (§03
 * market context has no internal source at all); null fields are absent
 * measurements, never zeros; every derived claim cites the section that
 * produced it.
 */

import type { StoredMarketingMapEntry } from "../marketing-map/graph.js";
import {
  competitorVisibilityPct,
  domainCitationShare,
  leaderGap,
  measuredAttempts,
  sentimentIndex,
  visibilityPct,
} from "../site-visibility/scoring.js";
import type { ParsedSample, VisibilityPrompt, VisibilityPromptSet, VisibilityRun } from "../site-visibility/types.js";
import type {
  SiteAuditActionCard,
  SiteAuditActionsSection,
  SiteAuditBrandRow,
  SiteAuditCitationRow,
  SiteAuditCitationsSection,
  SiteAuditCompetitionSection,
  SiteAuditCoverSection,
  SiteAuditExecutiveSection,
  SiteAuditMarketContextSection,
  SiteAuditPerceptionSection,
  SiteAuditPersona,
  SiteAuditPersonasSection,
  SiteAuditPlatformRow,
  SiteAuditPlatformsSection,
  SiteAuditPrioritiesSection,
  SiteAuditPriorityTopic,
  SiteAuditReport,
  SiteAuditScopeSection,
  SiteAuditTopic,
  SiteAuditTopicsSection,
} from "./types.js";

/** T1/T2/T3 visibility thresholds (brief deliverable 2, §06). */
export const TIER_T1_MIN_PCT = 25;
export const TIER_T2_MIN_PCT = 5;

/** Grading thresholds for §10 with the demand factor unavailable. */
export const GRADE_S_GAP_PCT = 50;
export const GRADE_A_GAP_PCT = 25;

export interface SiteAuditInput {
  shopId: string;
  run: VisibilityRun | null;
  promptSet: VisibilityPromptSet | null;
  graph: StoredMarketingMapEntry | null;
  generatedAt: string;
}

/** Supported engines of the run, in run order — the monitored platforms. */
function monitoredEngines(run: VisibilityRun | null): string[] {
  if (run === null) return [];
  return run.engines.filter((engine) => engine.status === "supported").map((engine) => engine.engine);
}

function brandOf(promptSet: VisibilityPromptSet | null): string | null {
  return promptSet?.prompts[0]?.brand ?? null;
}

function competitorsOf(promptSet: VisibilityPromptSet | null): string[] {
  return promptSet?.prompts[0]?.competitors ?? [];
}

/** §00 封面与报告元信息. */
export function buildCover(input: SiteAuditInput): SiteAuditCoverSection {
  const { run, promptSet } = input;
  const engines = monitoredEngines(run);
  const promptCount = promptSet?.prompts.length ?? null;
  const brand = brandOf(promptSet);
  const hasAnySource = promptSet !== null;
  return {
    status: hasAnySource ? "ok" : "no_data",
    provenance: run !== null ? "measured" : hasAnySource ? "generated_from_kb" : "no_data",
    shop_id: input.shopId,
    brand,
    // No internal target-market source exists in this surface.
    market: null,
    round_label:
      run === null ? null : run.version === 1 ? "First run" : `Run ${run.version}`,
    run_version: run?.version ?? null,
    window_start: run?.windowStart ?? null,
    window_end: run?.windowEnd ?? null,
    engines,
    prompt_count: promptCount,
    sample_replies:
      promptCount !== null && engines.length > 0 ? `${promptCount} × ${engines.length}` : null,
    data_mode: run?.provenance ?? null,
  };
}

/** Brand rank among all monitored brands (1 = leader); null unmeasured. */
export function marketRank(
  brandVisibility: number | null,
  ranking: SiteAuditBrandRow[],
): number | null {
  if (brandVisibility === null) return null;
  const ahead = ranking.filter(
    (row) => !row.is_own_brand && row.visibility_pct !== null && row.visibility_pct > brandVisibility,
  ).length;
  return ahead + 1;
}

function buildExecutive(input: SiteAuditInput): SiteAuditExecutiveSection {
  const { run, promptSet } = input;
  const brand = brandOf(promptSet);
  const competitors = competitorsOf(promptSet);
  const samples = run === null ? [] : measuredAttempts(run.attempts).flatMap((a) => (a.parsed ? [a.parsed] : []));
  if (run === null || brand === null || samples.length === 0) {
    return {
      status: "no_data",
      provenance: "no_data",
      overall_visibility_pct: null,
      market_rank: null,
      brand_count: null,
      competitor_count: competitors.length > 0 ? competitors.length + 1 : null,
      leader_gap_pp: null,
      sentiment_index: null,
      prompt_count: promptSet?.prompts.length ?? null,
      answer_count: samples.length,
      distinct_citation_domains: null,
    };
  }
  const visibility = visibilityPct(samples, brand);
  const ranking = buildRanking(samples, brand, competitors);
  return {
    status: "ok",
    provenance: "measured",
    overall_visibility_pct: visibility,
    market_rank: marketRank(visibility, ranking),
    brand_count: ranking.length,
    competitor_count: competitors.length,
    leader_gap_pp: leaderGap(samples, brand, competitors),
    sentiment_index: sentimentIndex(samples),
    prompt_count: promptSet?.prompts.length ?? null,
    answer_count: samples.length,
    distinct_citation_domains: domainCitationShare(samples).length,
  };
}

/** §06 ranking rows — the brand ranked among its monitored competitors. */
function buildRanking(
  samples: readonly ParsedSample[],
  brand: string,
  competitors: readonly string[],
): SiteAuditBrandRow[] {
  const all = [brand, ...competitors.filter((c) => c !== brand)];
  // Same mention rule as scoring.visibilityPct: the brand counts when it was
  // named as the answer's subject; a competitor when the answer names it.
  const mentionsOf = (name: string, sample: ParsedSample): boolean =>
    name === brand
      ? sample.brand_mentioned || sample.competitors_mentioned.includes(brand)
      : sample.competitors_mentioned.includes(name);
  const rows: SiteAuditBrandRow[] = all.map((name) => ({
    brand: name,
    visibility_pct:
      samples.length === 0
        ? null
        : (samples.filter((sample) => mentionsOf(name, sample)).length / samples.length) * 100,
    is_own_brand: name === brand,
  }));
  return rows.sort(
    (a, b) => (b.visibility_pct ?? -1) - (a.visibility_pct ?? -1) || a.brand.localeCompare(b.brand),
  );
}

/** §02 监控覆盖范围. */
function buildScope(input: SiteAuditInput): SiteAuditScopeSection {
  const { run, promptSet } = input;
  const engines = monitoredEngines(run);
  const topicCount = promptSet === null ? null : new Set(promptSet.prompts.map((p) => p.intent_id)).size;
  const hasSource = promptSet !== null;
  return {
    status: hasSource ? "ok" : "no_data",
    provenance: hasSource ? "generated_from_kb" : "no_data",
    optimization_units: null,
    tracked_prompt_count: promptSet?.prompts.length ?? null,
    platform_count: engines.length > 0 ? engines.length : null,
    topic_count: topicCount,
    engines,
    note: hasSource
      ? "The Marketing Map no longer counts optimization units, so this figure is marked no data rather than 0."
      : null,
  };
}

/** §03 市场与行业背景 — no internal data source, always explicit no_data. */
function buildMarketContext(): SiteAuditMarketContextSection {
  return {
    status: "no_data",
    provenance: "no_data",
    reason:
      "Market size, category growth and entry barriers have no internal source, so this section is always no data.",
  };
}

/** §04 目标用户画像 — persona cards from the Marketing Map. */
function buildPersonas(input: SiteAuditInput, prompts: readonly VisibilityPrompt[]): SiteAuditPersonasSection {
  const graph = input.graph;
  if (graph?.map.kind !== "core") {
    // No map, or a legacy stored map with unparseable nodes — the section
    // is no_data; regenerating the map is the repair, never a guess.
    return { status: "no_data", provenance: "no_data", personas: [] };
  }
  const personas: SiteAuditPersona[] = graph.map.graph.personas.map((persona) => ({
    persona_id: persona.persona_id,
    name: persona.archetype,
    core_role: persona.demographics.text,
    // Frustrations are the anxiety evidence supports; the six-field persona
    // has no price-sensitivity or age field — absent, not invented.
    anxiety: persona.core_frustrations[0]?.text ?? null,
    price_sensitivity: null,
    age_profile: null,
    example_prompts: prompts
      .filter((prompt) => prompt.persona === persona.archetype || prompt.persona === persona.persona_id)
      .slice(0, 2)
      .map((prompt) => prompt.prompt),
    opportunity_note: null,
  }));
  return { status: "ok", provenance: "generated_from_kb", personas };
}

/** Group prompts per intent — the §05 topic rows in prompt-set order. */
export function groupTopics(
  prompts: readonly VisibilityPrompt[],
  graph: StoredMarketingMapEntry | null,
): SiteAuditTopic[] {
  const byIntent = new Map<string, string[]>();
  for (const prompt of prompts) {
    const list = byIntent.get(prompt.intent_id) ?? [];
    if (list.length < 2) {
      list.push(prompt.prompt);
    }
    byIntent.set(prompt.intent_id, list);
  }
  return [...byIntent.entries()].map(([intentId, representative]) => ({
    intent_id: intentId,
    topic: topicLabel(graph, intentId),
    representative_prompts: representative,
  }));
}

/**
 * The topic label for one prompt group. Legacy stored maps carry no
 * intent topics at all, and a missing label falls back to the raw id —
 * the label is never invented from prompt text.
 */
function topicLabel(graph: StoredMarketingMapEntry | null, intentId: string): string {
  if (graph?.map.kind !== "core") {
    return intentId;
  }
  return graph.map.graph.intent_topics.find((topic) => topic.intent_id === intentId)?.intent_name ?? intentId;
}

function buildTopics(input: SiteAuditInput): SiteAuditTopicsSection {
  const prompts = input.promptSet?.prompts ?? [];
  if (prompts.length === 0) {
    return { status: "no_data", provenance: "no_data", topics: [] };
  }
  return { status: "ok", provenance: "generated_from_kb", topics: groupTopics(prompts, input.graph) };
}

/** §06 竞争格局与分层 — T1 ≥25%, T2 5–25%, T3 <5%. */
function buildCompetition(input: SiteAuditInput): SiteAuditCompetitionSection {
  const { run, promptSet } = input;
  const brand = brandOf(promptSet);
  const competitors = competitorsOf(promptSet);
  const samples = run === null ? [] : measuredAttempts(run.attempts).flatMap((a) => (a.parsed ? [a.parsed] : []));
  if (run === null || brand === null || samples.length === 0) {
    return { status: "no_data", provenance: "no_data", ranking: [], tiers: { t1: [], t2: [], t3: [] } };
  }
  const ranking = buildRanking(samples, brand, competitors);
  const tiers = {
    t1: ranking.filter((row) => (row.visibility_pct ?? 0) >= TIER_T1_MIN_PCT),
    t2: ranking.filter(
      (row) => (row.visibility_pct ?? 0) >= TIER_T2_MIN_PCT && (row.visibility_pct ?? 0) < TIER_T1_MIN_PCT,
    ),
    t3: ranking.filter((row) => (row.visibility_pct ?? 0) < TIER_T2_MIN_PCT),
  };
  return { status: "ok", provenance: "measured", ranking, tiers };
}

/** §07 平台表现拆解 — one row per monitored engine. */
function buildPlatforms(input: SiteAuditInput): SiteAuditPlatformsSection {
  const { run, promptSet } = input;
  const brand = brandOf(promptSet);
  const competitors = competitorsOf(promptSet);
  const engines = monitoredEngines(run);
  if (run === null || brand === null || engines.length === 0) {
    return { status: "no_data", provenance: "no_data", matrix: [] };
  }
  const matrix: SiteAuditPlatformRow[] = engines.map((engine) => {
    const engineSamples = measuredAttempts(run.attempts)
      .filter((attempt) => attempt.engine === engine)
      .flatMap((attempt) => (attempt.parsed ? [attempt.parsed] : []));
    return {
      engine,
      engine_status: engineSamples.length > 0 ? "measured" : "no_data",
      brand_visibility_pct: visibilityPct(engineSamples, brand),
      competitors: competitorVisibilityPct(engineSamples, competitors).map((row) => ({
        competitor: row.competitor,
        // No measured answers on this engine → an absent measurement,
        // never a zero.
        visibility_pct: engineSamples.length === 0 ? null : row.visibility_pct,
      })),
    };
  });
  return { status: "ok", provenance: "measured", matrix };
}

/** §08 品牌感知与情感倾向. */
function buildPerception(input: SiteAuditInput): SiteAuditPerceptionSection {
  const { run, promptSet } = input;
  const brand = brandOf(promptSet);
  const competitors = competitorsOf(promptSet);
  const samples = run === null ? [] : measuredAttempts(run.attempts).flatMap((a) => (a.parsed ? [a.parsed] : []));
  if (run === null || brand === null || samples.length === 0) {
    return {
      status: "no_data",
      provenance: "no_data",
      brand_sentiment_index: null,
      distribution: { positive: null, neutral: null, negative: null },
      competitors: competitors.map((competitor) => ({ competitor, sentiment_index: null, state: "unmentioned_blank" })),
    };
  }
  const mentioned = samples.filter((sample) => sample.brand_mentioned);
  const count = (sentiment: "positive" | "neutral" | "negative") =>
    mentioned.length === 0 ? null : mentioned.filter((sample) => sample.sentiment === sentiment).length;
  return {
    status: "ok",
    provenance: "measured",
    brand_sentiment_index: sentimentIndex(samples),
    distribution: { positive: count("positive"), neutral: count("neutral"), negative: count("negative") },
    competitors: competitors.map((competitor) => ({ competitor, sentiment_index: null, state: "unmentioned_blank" })),
  };
}

/** §09 引用来源透视 — domain citation share Top 10. */
function buildCitations(input: SiteAuditInput): SiteAuditCitationsSection {
  const { run } = input;
  const samples = run === null ? [] : measuredAttempts(run.attempts).flatMap((a) => (a.parsed ? [a.parsed] : []));
  const shares = domainCitationShare(samples).slice(0, 10);
  if (shares.length === 0) {
    return {
      status: "no_data",
      provenance: "no_data",
      top_domains: [],
      top_domain_share_pct: null,
      top10_share_pct: null,
      insight: null,
    };
  }
  const rows: SiteAuditCitationRow[] = shares.map((row, index) => ({
    rank: index + 1,
    domain: row.domain,
    share_pct: row.share_pct,
    citations: row.citations,
    attribute: null,
  }));
  return {
    status: "ok",
    provenance: "measured",
    top_domains: rows,
    top_domain_share_pct: rows[0]?.share_pct ?? null,
    top10_share_pct: rows.reduce((acc, row) => acc + row.share_pct, 0),
    insight: null,
  };
}

/**
 * §10 grading with the demand factor unavailable (no search-volume source
 * on this read surface): grade from the measured visibility gap (factor C)
 * plus Marketing Map business fit (factor B), documented and deterministic:
 *   S — gap ≥ 50% AND the topic maps to a Marketing Map intent
 *   A — gap ≥ 50% (unmapped) OR gap ≥ 25%
 *   B — otherwise
 */
export function gradeFor(gapPct: number, businessFitMapped: boolean): "S" | "A" | "B" {
  if (gapPct >= GRADE_S_GAP_PCT && businessFitMapped) return "S";
  if (gapPct >= GRADE_S_GAP_PCT || gapPct >= GRADE_A_GAP_PCT) return "A";
  return "B";
}

function buildPriorities(input: SiteAuditInput): SiteAuditPrioritiesSection {
  const { run, promptSet, graph } = input;
  const brand = brandOf(promptSet);
  const prompts = promptSet?.prompts ?? [];
  if (run === null || brand === null || prompts.length === 0) {
    return {
      status: "no_data",
      provenance: "no_data",
      factors: {
        demand: { provenance: "no_data", note: "No internal search-demand source, so factor A is unavailable." },
        business_fit: { provenance: "no_data", note: "No Marketing Map yet." },
        visibility_gap: { provenance: "no_data", note: "Monitoring has not run." },
      },
      weighted_visibility_total: null,
      topics: [],
    };
  }
  const mapIntentIds = new Set(
    graph?.map.kind === "core" ? graph.map.graph.intent_topics.map((topic) => topic.intent_id) : [],
  );
  const topics: SiteAuditPriorityTopic[] = groupTopics(prompts, graph).map((topic) => {
    const topicPrompts = new Set(
      prompts.filter((prompt) => prompt.intent_id === topic.intent_id).map((prompt) => prompt.prompt_id),
    );
    const topicSamples = measuredAttempts(run.attempts)
      .filter((attempt) => topicPrompts.has(attempt.prompt_id))
      .flatMap((attempt) => (attempt.parsed ? [attempt.parsed] : []));
    const visibility = visibilityPct(topicSamples, brand);
    const gap = visibility === null ? null : 100 - visibility;
    const mapped = mapIntentIds.has(topic.intent_id);
    return {
      intent_id: topic.intent_id,
      topic: topic.topic,
      grade: gap === null ? null : gradeFor(gap, mapped),
      topic_visibility_pct: visibility,
      visibility_gap_pct: gap,
      evidence: {
        demand: null,
        business_fit: mapped ? `Marketing Map intent ${topic.intent_id} (generated_from_kb)` : null,
        visibility_gap:
          gap === null || visibility === null
            ? null
            : `Topic visibility ${visibility.toFixed(1)}%, gap ${gap.toFixed(1)}% (${topicSamples.length} measured samples)`,
      },
      sample_prompt_ids: [...topicPrompts],
    };
  });
  return {
    status: "ok",
    provenance: "measured",
    factors: {
      demand: { provenance: "no_data", note: "No internal search-demand source: grades use B (business fit) and C (visibility gap) only, and A is marked no data." },
      business_fit: {
        provenance: graph === null ? "no_data" : "generated_from_kb",
        note: graph === null ? "No Marketing Map, so factor B is unavailable." : "Factor B comes from the Marketing Map intent mapping (generated_from_kb).",
      },
      visibility_gap: { provenance: "measured", note: "Factor C is the measured topic visibility gap (1 − brand mention rate within the topic)." },
    },
    weighted_visibility_total: null,
    topics,
  };
}

/** §11 优先行动建议 — campaigns derived from the measured signals. */
export function buildActionCards(input: SiteAuditInput): SiteAuditActionCard[] {
  const { run, promptSet } = input;
  const brand = brandOf(promptSet);
  const competitors = competitorsOf(promptSet);
  const samples = run === null ? [] : measuredAttempts(run.attempts).flatMap((a) => (a.parsed ? [a.parsed] : []));
  if (run === null || brand === null || samples.length === 0) {
    return [];
  }
  const campaigns: SiteAuditActionCard[] = [];
  const gap = leaderGap(samples, brand, competitors);
  const voidAnswers = samples.filter(
    (sample) => !sample.competitors_mentioned.some((mentioned) => competitors.includes(mentioned)),
  ).length;
  const voidPct = (voidAnswers / samples.length) * 100;
  const brandCited = samples.filter((sample) => sample.brand_domain_cited).length / samples.length;

  if (gap !== null && gap > 0) {
    campaigns.push({
      code: "P0",
      name: `Close the ${gap.toFixed(1)} pp visibility gap to the leader`,
      actions: [
        `Publish head-to-head comparisons with ${competitors.slice(0, 3).join(", ")}`,
        "Add structured spec tables to the comparison pages so engines can cite them",
      ],
      evidence: [
        `§01: ${gap.toFixed(1)} pp behind the leader (${samples.length} measured samples)`,
        `§06 tiers: ${competitors.join(", ")}`,
      ],
      impact: "high",
      cost: "medium",
    });
  }
  if (voidPct >= 25) {
    campaigns.push({
      code: "P1",
      name: `Claim the ${voidPct.toFixed(1)}% of answers that recommend no brand`,
      actions: [
        "Publish content that directly answers the questions where no brand is recommended",
      ],
      evidence: [`§01/§06: ${voidPct.toFixed(1)}% of measured answers recommend no monitored brand`],
      impact: "medium",
      cost: "medium",
    });
  }
  if (brandCited < 0.5) {
    campaigns.push({
      code: "P2",
      name: "Raise the share of answers that cite your domain",
      actions: [
        "Win coverage on the review and ranking sites engines already cite",
        "Keep your own spec pages crawlable and structured",
      ],
      evidence: [`§09: ${(brandCited * 100).toFixed(1)}% of measured samples cite your domain (threshold 50%)`],
      impact: "medium",
      cost: "low",
    });
  }
  if (campaigns.length === 0) {
    campaigns.push({
      code: "P2",
      name: "Hold the baseline and keep monitoring",
      actions: ["All measured signals are healthy. Keep the weekly run and watch sentiment and citation drift."],
      evidence: [`§01: visibility ${visibilityPct(samples, brand)?.toFixed(1)}%; §09: citations stable; no urgent gap`],
      impact: "low",
      cost: "low",
    });
  }
  return campaigns.slice(0, 3);
}

function buildActions(input: SiteAuditInput): SiteAuditActionsSection {
  const campaigns = buildActionCards(input);
  return {
    status: campaigns.length > 0 ? "ok" : "no_data",
    provenance: campaigns.length > 0 ? "measured" : "no_data",
    campaigns,
  };
}

/** Renders the whole §00–§11 report. */
export function buildSiteAuditReport(input: SiteAuditInput): SiteAuditReport {
  return {
    shop_id: input.shopId,
    generated_at: input.generatedAt,
    spec: { skill: "geo-search-visibility-audit-report", version: "1.0.0" },
    sections: {
      cover: buildCover(input),
      executive: buildExecutive(input),
      scope: buildScope(input),
      marketContext: buildMarketContext(),
      personas: buildPersonas(input, input.promptSet?.prompts ?? []),
      topics: buildTopics(input),
      competition: buildCompetition(input),
      platforms: buildPlatforms(input),
      perception: buildPerception(input),
      citations: buildCitations(input),
      priorities: buildPriorities(input),
      actions: buildActions(input),
    },
  };
}
