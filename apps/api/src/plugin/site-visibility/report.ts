/**
 * Pure report generation (task todo_tYZCGQRd deliverable 3): the
 * site-visibility-report.md generator. Sections per fl_tSemoW5N step 4 —
 * baseline summary, categorized prompt matrix, visibility tracking table,
 * optimization next steps — with every number carrying its engine, run
 * count, window date, and data-mode provenance (fl_RYLeL8Lm formulas).
 */

import {
  averageRank,
  brandDomainCitationPct,
  competitorVisibilityPct,
  domainCitationShare,
  hasHighDifferentiationOpportunity,
  leaderGap,
  measuredAttempts,
  OPPORTUNITY_VOID_TAG,
  opportunityVoidPct,
  sentimentIndex,
  visibilityPct,
} from "./scoring.js";
import type { VisibilityPrompt, VisibilityPromptSet, VisibilityRun } from "./types.js";

const STAGE_LABELS: Record<string, string> = {
  category_discovery: "Category Discovery",
  use_case_scenario: "Use-Case & Scenario",
  head_to_head_comparison: "Head-to-Head Comparison",
  trust_support_purchase_validation: "Trust/Support/Purchase Validation",
};

function pct(value: number | null, digits = 1): string {
  return value === null ? "n/a" : `${value.toFixed(digits)}%`;
}

function mdEscapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ").trim();
}

export interface ReportInput {
  run: VisibilityRun;
  promptSet: VisibilityPromptSet;
  brand: string;
  brandDomain: string | null;
  competitors: string[];
}

export interface ReportContext {
  shopId: string;
}

function baselineSection(input: ReportInput): string[] {
  const { run, brand, brandDomain, competitors } = input;
  const unsupported = run.engines.filter((engine) => engine.status === "unsupported");
  const lines = [
    "## Brand & Competitor Baseline Summary",
    "",
    `- **Target brand:** ${brand}${brandDomain ? ` (${brandDomain})` : ""}`,
    `- **Monitored competitors (${competitors.length}):** ${competitors.length > 0 ? competitors.join(", ") : "none — Leader Gap and Void Rate need a monitored competitor set"}`,
    `- **Run:** ${run.id} v${run.version}, status ${run.status}`,
    `- **Monitoring window:** ${run.windowStart} → ${run.windowEnd ?? "in progress"}`,
    `- **Data mode:** ${run.provenance} — every number below came from measured engine answers through treg.to; engines that returned nothing are recorded as no_data, never zero.`,
  ];
  if (unsupported.length > 0) {
    lines.push(
      `- **Unsupported engines:** ${unsupported.map((engine) => `${engine.engine} (${engine.reason})`).join("; ")}`,
    );
  }
  lines.push("");
  return lines;
}

function promptMatrixSection(prompts: readonly VisibilityPrompt[]): string[] {
  return [
    "## Prompt Matrix",
    "",
    "| Prompt ID | Funnel Stage | Prompt | Target Intent |",
    "|---|---|---|---|",
    ...prompts.map(
      (prompt) =>
        `| ${prompt.prompt_id} | ${STAGE_LABELS[prompt.buyer_stage] ?? prompt.buyer_stage} | ${mdEscapeCell(prompt.prompt)} | ${prompt.intent_id} |`,
    ),
    "",
  ];
}

/** Aggregated metrics over one engine slice — the provenance unit. */
interface MetricSlice {
  engine: string;
  runs: number;
  visibility: number | null;
  leaderGap: number | null;
  voidPct: number | null;
  voidTag: string;
  sentimentIndex: number | null;
  avgRank: number | null;
  brandDomainCited: number | null;
}

function metricSlices(input: ReportInput): MetricSlice[] {
  const { run, brand, competitors } = input;
  const engines = run.engines.filter((engine) => engine.status === "supported");
  const slices: MetricSlice[] = [];
  for (const engine of engines) {
    const attempts = measuredAttempts(run.attempts).filter((attempt) => attempt.engine === engine.engine);
    const samples = attempts.flatMap((attempt) => (attempt.parsed ? [attempt.parsed] : []));
    const voidPct = opportunityVoidPct(samples, competitors);
    slices.push({
      engine: engine.engine,
      runs: samples.length,
      visibility: visibilityPct(samples, brand),
      leaderGap: leaderGap(samples, brand, competitors),
      voidPct,
      voidTag: hasHighDifferentiationOpportunity(voidPct) ? ` ${OPPORTUNITY_VOID_TAG}` : "",
      sentimentIndex: sentimentIndex(samples),
      avgRank: averageRank(samples, brand),
      brandDomainCited: brandDomainCitationPct(samples),
    });
  }
  return slices;
}

function visibilitySection(input: ReportInput): string[] {
  const { run, brand, brandDomain, competitors } = input;
  const lines: string[] = [
    "## Visibility Tracking",
    "",
    `> Every row: engine = which AI engine the samples came from; runs = measured answer samples (each prompt ran ≥ 2 times per engine for drift denoise); window = ${run.windowStart} → ${run.windowEnd ?? "in progress"}; data mode = ${run.provenance}.`,
    "",
    "### Aggregated metrics per engine",
    "",
    "| Engine | Runs (samples) | Visibility % | Leader Gap (pp) | Opportunity Void % | Sentiment Index (0–100) | Avg Rank (0–3) | Brand Domain Cited % |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const slice of metricSlices(input)) {
    lines.push(
      `| ${slice.engine} | ${slice.runs} | ${pct(slice.visibility)} | ${slice.leaderGap === null ? "n/a" : slice.leaderGap.toFixed(1)} | ${pct(slice.voidPct)}${slice.voidTag} | ${slice.sentimentIndex === null ? "n/a" : slice.sentimentIndex.toFixed(1)} | ${slice.avgRank === null ? "n/a" : slice.avgRank.toFixed(2)} | ${pct(slice.brandDomainCited)} |`,
    );
  }
  lines.push("");

  const overallAttempts = measuredAttempts(run.attempts);
  const overallSamples = overallAttempts.flatMap((attempt) => (attempt.parsed ? [attempt.parsed] : []));
  const overallVoid = opportunityVoidPct(overallSamples, competitors);
  lines.push(
    `### Overall (${overallSamples.length} samples across all supported engines)`,
    "",
    `- **Brand Visibility:** ${pct(visibilityPct(overallSamples, brand))} — mentions of ${brand} / ${overallSamples.length} answer samples × 100.`,
    `- **Leader Gap:** ${overallAttempts.length === 0 || competitors.length === 0 ? "n/a" : (leaderGap(overallSamples, brand, competitors) ?? 0).toFixed(1) + " pp"} — top-1 competitor visibility − brand visibility.`,
  );
  const competitorRows = competitorVisibilityPct(overallSamples, competitors);
  if (competitorRows.length > 0) {
    lines.push(
      `- **Competitor visibility:** ${competitorRows.map((row) => `${row.competitor} ${pct(row.visibility_pct)}`).join(", ")}.`,
    );
  }
  lines.push(
    `- **Opportunity Void:** ${pct(overallVoid)}${hasHighDifferentiationOpportunity(overallVoid) ? ` ${OPPORTUNITY_VOID_TAG}` : ""} — answers recommending no monitored competitor / ${overallSamples.length} samples × 100.`,
    `- **Sentiment Index:** ${sentimentIndex(overallSamples) === null ? "n/a" : sentimentIndex(overallSamples)!.toFixed(1) + " / 100"} — (+1 positive / 0 neutral / −1 negative, equally weighted, normalized to 0–100).`,
    `- **Domain Citation Share (top 5):** ${domainCitationShare(overallSamples).slice(0, 5).map((row) => `${row.domain} ${row.share_pct.toFixed(1)}% (${row.citations})`).join(", ") || "n/a — no citations in any measured answer"}.`,
    "",
  );

  lines.push(
    "### Rubric per prompt × engine (fl_tSemoW5N)",
    "",
    "| Prompt ID | Engine | Attempt | Mentioned (Y/N) | Rank (0–3) | Sentiment | Cited URLs | Competitors Mentioned |",
    "|---|---|---|---|---|---|---|---|",
  );
  for (const attempt of run.attempts) {
    if (attempt.status !== "measured" || attempt.parsed === null) {
      lines.push(
        `| ${attempt.prompt_id} | ${attempt.engine} | ${attempt.attempt} | no_data | — | — | — | ${attempt.detail ?? "engine returned no answer"} |`,
      );
      continue;
    }
    const sample = attempt.parsed;
    lines.push(
      `| ${attempt.prompt_id} | ${attempt.engine} | ${attempt.attempt} | ${sample.brand_mentioned ? "Y" : "N"} | ${sample.rank} | ${sample.sentiment ?? "—"} | ${sample.cited_urls.map((url) => mdEscapeCell(url)).join(", ") || "—"} | ${sample.competitors_mentioned.join(", ") || "—"} |`,
    );
  }
  lines.push("");
  if (brandDomain !== null) {
    lines.push(
      `_Brand domain attribution: ${brandDomain} — brand_domain_cited counts samples whose cited URLs include the brand's own domain._`,
      "",
    );
  }
  return lines;
}

/**
 * The 2–3 concrete optimization next steps (fl_tSemoW5N step 4), derived
 * deterministically from the measured gaps — never invented advice.
 */
export function nextSteps(input: ReportInput): string[] {
  const { run, brand, competitors } = input;
  const steps: string[] = [];
  const samples = measuredAttempts(run.attempts).flatMap((attempt) => (attempt.parsed ? [attempt.parsed] : []));
  const gap = leaderGap(samples, brand, competitors);
  const voidPct = opportunityVoidPct(samples, competitors);
  const domainShares = domainCitationShare(samples);
  const brandCited = brandDomainCitationPct(samples);

  if (gap !== null && gap > 0) {
    steps.push(
      `Close the ${gap.toFixed(1)} pp leader gap: build head-to-head comparison pages that name ${competitors.slice(0, 3).join(", ")} next to ${brand}, with structured spec tables the engines can cite.`,
    );
  }
  if (hasHighDifferentiationOpportunity(voidPct)) {
    steps.push(
      `Attack the ${pct(voidPct)} opportunity void (no monitored competitor is recommended in that share of answers): publish content that answers the top void prompts directly so engines adopt ${brand} as the default recommendation.`,
    );
  }
  if (brandCited !== null && brandCited < 50) {
    steps.push(
      `Raise brand-domain citations (currently ${pct(brandCited)} of samples): earn third-party review coverage (${domainShares.filter((row) => !row.domain.includes(brand)).slice(0, 3).map((row) => row.domain).join(", ") || "review sites the engines already cite"}) and keep the brand's own spec pages crawlable and structured.`,
    );
  }
  if (steps.length === 0) {
    steps.push(
      "Baseline is strong on every measured signal — keep the weekly monitoring cadence and watch for sentiment or citation drift between windows.",
    );
  }
  return steps.slice(0, 3);
}

/** Renders the whole site-visibility-report.md body. */
export function buildSiteVisibilityReport(input: ReportInput, context: ReportContext): string {
  const { run, promptSet, brand } = input;
  const lines: string[] = [
    `# Site Visibility Report — ${brand}`,
    "",
    `- **Shop:** ${context.shopId}`,
    `- **Prompt set:** ${run.promptSetId} v${run.promptSetVersion} (${promptSet.prompts.length} prompts, provenance ${promptSet.provenance}${promptSet.generationModel === null ? "" : ` by ${promptSet.generationModel}`}${promptSet.sourceScope === null ? "" : `, ${promptSet.sourceScope}`})`,
    `- **Run:** ${run.id} v${run.version}`,
    "",
  ];
  lines.push(...baselineSection(input));
  lines.push(...promptMatrixSection(promptSet.prompts));
  lines.push(...visibilitySection(input));
  lines.push("## Optimization Next Steps", "");
  for (const [index, step] of nextSteps(input).entries()) {
    lines.push(`${index + 1}. ${step}`);
  }
  lines.push("");
  return lines.join("\n");
}
