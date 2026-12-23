/**
 * Scenario-targeted intent expansion (correction spec §4 T3): for each
 * scenario in the pinned Marketing Graph, 2–5 buyer intents through one
 * LLM pass per scenario, then semantic dedup and v3 record construction.
 *
 * This module reuses the engine's existing machinery and adds no new
 * plumbing: the Stage A retry driver (completeAndParse + parseEnvelope)
 * drives the LLM call, the evidence rule is the engine's own (every
 * citation must come from the supplied evidence registry — the KB's
 * cited URLs plus the inventory page URLs, the same registry Stage A
 * modeled over), and dedupDrafts assigns ids and change-only versions
 * against the stored library view. Each scenario's intent names are
 * buyer-voice questions, never product titles — a name that normalizes
 * to a product title is dropped, not renamed.
 *
 * Records are built in exactly one place — buildLibraryRecord — which
 * hard-sets the unmeasured nulls (no visibility run, no enrichment run
 * exists at this step) and derives what is derivable honestly: the seed
 * prompt's funnel stage from the canonical buyer stage (T5 replaces the
 * seed prompt with buyer-voice sets) and the branded flag mechanically
 * from the brand/product names. The core-schema v3 validator is the
 * final gate.
 */

import { z } from "zod";

import {
  BUYER_STAGES_V2,
  BUYER_STAGE_V2_TO_FUNNEL_STAGE,
  CONFIDENCE_LEVELS,
  INTENT_CATEGORIES_V2,
  IntentLibraryRecordV3Schema,
  type IntentLibraryRecordV3,
  type MarketingGraph,
  type PromptEntry,
  type RecommendedContentV3,
} from "@intentvisible/core-schema";

import type { LlmAdapter } from "../adapter.js";
import type { Clock } from "../clock.js";
import { dedupDrafts, type DedupDraft, type ExistingIntentSummary } from "../dedup.js";
import { completeAndParse, parseEnvelope, StageAFailure } from "../stage-a/llm.js";
import { freshStableId } from "../stage-a/graph.js";
import { slugify } from "../slug.js";
import { DEFAULT_RETRY_OPTIONS, type RetryOptions } from "../generate.js";

/** Why one expanded candidate was dropped — dropped candidates are never stored. */
export const EXPANSION_DROP_REASONS = ["unevidenced_claim", "product_title_name"] as const;
export type ExpansionDropReason = (typeof EXPANSION_DROP_REASONS)[number];

export interface ExpansionDropEvent {
  scenario_id: string;
  intent_name?: string;
  reason: ExpansionDropReason;
  detail: string;
}

/** The per-scenario cap (spec T3: 2–5); the floor is never padded to. */
export const MAX_INTENTS_PER_SCENARIO = 5;

/** 1–3 demand keywords per intent (spec T3). */
export const MAX_DEMAND_KEYWORDS_PER_INTENT = 3;

const RawCandidateSchema = z.strictObject({
  intent_name: z.string().min(1).max(200),
  /** The model's semantic label — dedup match material (reworded names cluster). */
  topic: z.string().min(1).max(200).optional(),
  buyer_stage: z.enum(BUYER_STAGES_V2),
  intent_category: z.enum(INTENT_CATEGORIES_V2),
  pain_point: z.string().min(1).max(500),
  evidence_urls: z.array(z.string().min(1)).min(1).max(20),
  demand_keywords: z.array(z.string().min(1).max(200)).min(1).max(MAX_DEMAND_KEYWORDS_PER_INTENT),
  fit_score: z.number().min(0).max(1),
  confidence: z.enum(CONFIDENCE_LEVELS).optional(),
  /** One provisional buyer-voice question — replaced by the T5 prompt pass. */
  seed_prompt: z.string().min(1).max(1000),
  recommended_content: z.strictObject({
    angle: z.string().min(1).max(500),
    required_proof: z.string().min(1).max(500),
    recommended_cta: z.string().min(1).max(200),
  }),
});

const RawExpansionSchema = z.strictObject({
  intents: z.array(RawCandidateSchema).min(1).max(10),
});

export type RawCandidate = z.output<typeof RawCandidateSchema>;

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export function intentExpansionSystemPrompt(): string {
  // The vocabularies come from the canonical enums — the model may only
  // emit values the v3 record schema will accept.
  const stageVocabulary = BUYER_STAGES_V2.join(" | ");
  const categoryVocabulary = INTENT_CATEGORIES_V2.join(" | ");
  const confidenceVocabulary = CONFIDENCE_LEVELS.join(" | ");
  return [
    "You are a buyer-experience researcher expanding a usage scenario into the distinct buyer intents real buyers bring to AI search assistants (ChatGPT, Perplexity, Google AI Overviews, Gemini).",
    "",
    "Produce, as JSON (no prose, no markdown fences):",
    "{",
    '  "intents": [',
    "    {",
    '      "intent_name": "the buyer\'s intent as a short description (10-200 chars)",',
    '      "topic": "a short semantic label for this intent (used to match rewordings)",',
    `      "buyer_stage": "${stageVocabulary}",`,
    `      "intent_category": "${categoryVocabulary}",`,
    '      "pain_point": "the concrete frustration behind the intent (10-500 chars)",',
    '      "evidence_urls": ["URLs ONLY from the EVIDENCE URLS list that support this intent"],',
    '      "demand_keywords": ["1 to 3 realistic search phrases a buyer would type"],',
    '      "fit_score": 0.0,',
    `      "confidence": "${confidenceVocabulary}",`,
    '      "seed_prompt": "one first-person buyer question for this intent (10-1000 chars)",',
    '      "recommended_content": { "angle": "...", "required_proof": "...", "recommended_cta": "..." }',
    "    }",
    "  ]",
    "}",
    "",
    "Field rules:",
    `- Write between 2 and ${MAX_INTENTS_PER_SCENARIO} intents for the scenario: distinct questions a buyer in this scenario actually needs answered, not paraphrases of one question.`,
    "- The intent_name is a buyer intent, NEVER a product title or a shelf label. An intent name that equals a product or catalog page title is dropped by validation.",
    "- buyer_stage and intent_category MUST come from the lists above — never free text.",
    "- Cite only URLs from the EVIDENCE URLS list. An intent citing no listed URL is dropped by validation.",
    "- fit_score: 0 to 1, your estimate of how well the brand's evidenced offering serves this intent (llm-estimated, never a measured number).",
    '- recommended_content.required_proof must reference proof found on the cited pages (a spec, a review count, a certification) or say "no on-page proof found — create: <what to create>". Never invent proof.',
    "- Write everything in the target market's language named below.",
  ].join("\n");
}

export interface ExpansionPromptInput {
  brandName: string;
  brandId: string;
  country: string;
  language: string;
  persona: MarketingGraph["personas"][number];
  scenario: MarketingGraph["scenarios"][number];
  competitorNames: readonly string[];
  productTitles: readonly string[];
  evidenceUrls: readonly string[];
}

export function buildIntentExpansionUserPrompt(input: ExpansionPromptInput): string {
  const persona = input.persona;
  const frustrations = persona.core_frustrations.map((trait) => `"${trait.text}"`).join("; ");
  const triggers = persona.decision_triggers.map((trait) => `"${trait.text}"`).join("; ");
  return [
    `INTENT EXPANSION — one scenario, 2-${MAX_INTENTS_PER_SCENARIO} buyer intents.`,
    `Brand: ${input.brandName} (brand_id ${input.brandId}). Target market: country ${input.country}, language ${input.language}.`,
    input.competitorNames.length > 0
      ? `Competitors resolved for this brand: ${input.competitorNames.join(", ")}.`
      : "No competitors were resolved in the graph.",
    "",
    `SCENARIO ${input.scenario.scenario_id} (${input.scenario.scenario_type}): "${input.scenario.description.text}"${input.scenario.description.assumption ? " [assumption]" : ""}`,
    "",
    `PERSONA ${input.persona.persona_id} ("${persona.archetype}"):`,
    `  Demographics: "${persona.demographics.text}"`,
    `  Core frustrations: ${frustrations}`,
    `  Decision triggers: ${triggers}`,
    `  AI-search language: "${persona.ai_language_fingerprint.text}"`,
    "",
    input.productTitles.length > 0
      ? `PRODUCT / CATALOG PAGE TITLES (never use one as an intent_name): ${input.productTitles.join(" | ")}`
      : "No catalog page titles were supplied.",
    "",
    "EVIDENCE URLS (the only URLs an intent may cite):",
    ...input.evidenceUrls.map((url) => `- ${url}`),
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Validation + drafts
// ---------------------------------------------------------------------------

/** A validated expansion candidate, ready for dedup and record construction. */
export interface ExpansionDraft extends DedupDraft {
  buyer_stage: (typeof BUYER_STAGES_V2)[number];
  persona_id: string;
  scenario_id: string;
  scenario_type: "daily_pain" | "acute_trigger" | "final_shelf_comparison";
  persona: string;
  pain_point: string;
  evidence_urls: string[];
  demand_keywords: string[];
  fit_score: number;
  confidence: "low" | "medium" | "high";
  seed_prompt: string;
  recommended_content: RecommendedContentV3;
  /** Canonical digest of the content fields a regeneration can change. */
  content_key: string;
}

export interface ExpansionValidationContext {
  brandId: string;
  country: string;
  language: string;
  personaId: string;
  personaName: string;
  scenarioId: string;
  scenarioType: "daily_pain" | "acute_trigger" | "final_shelf_comparison";
  /** The run's evidence registry — the only URLs an intent may cite. */
  registry: ReadonlySet<string>;
  /** Slugs of product/catalog page titles — intent names may never equal one. */
  productTitleSlugs: ReadonlySet<string>;
}

function wordBoundaryRegex(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped.replace(/\s+/g, "\\s+")}\\b`, "i");
}

/** True when the prompt text names the brand (any alias), or a product/catalog page title. */
export function isBrandedPrompt(
  text: string,
  brandName: string,
  productTitles: readonly string[],
  brandAliases: readonly string[] = [],
): boolean {
  // FIX-7: the full name first, then the alias list — "a SOLIX power
  // station" is branded even though "Anker SOLIX" never appears.
  if (wordBoundaryRegex(brandName).test(text) || brandAliases.some((alias) => wordBoundaryRegex(alias).test(text))) {
    return true;
  }
  return productTitles.some((title) => wordBoundaryRegex(title).test(text));
}

function drop(
  candidate: RawCandidate,
  context: ExpansionValidationContext,
  reason: ExpansionDropReason,
  detail: string,
): ExpansionDropEvent {
  return { scenario_id: context.scenarioId, intent_name: candidate.intent_name, reason, detail };
}

/**
 * The library content digest: the same field set the stored-record summary
 * digests (libraryRecordContentKey), so dedup's change-only version bump
 * compares like with like. Prompt ids are excluded — they are derived.
 */
export function libraryContentKey(fields: {
  intent_name: string;
  buyer_stage: string;
  intent_category: string;
  persona_id: string;
  scenario_id: string;
  scenario_type: string;
  persona: string;
  pain_point: string;
  prompts: readonly (readonly [text: string, funnel_stage: string])[];
  recommended_content: RecommendedContentV3;
  demand_keywords: readonly string[];
  evidence_urls: readonly string[];
  confidence: string;
}): string {
  return [
    JSON.stringify([
      fields.intent_name,
      fields.buyer_stage,
      fields.intent_category,
      fields.persona,
      fields.pain_point,
      fields.prompts,
      fields.recommended_content,
      [], // sku_ids — no sku anchoring exists at this step
      fields.evidence_urls,
      fields.confidence,
    ]),
    JSON.stringify([fields.persona_id, fields.scenario_id, fields.scenario_type, fields.demand_keywords]),
  ].join("|");
}

/** Validates one candidate against the run's evidence registry and naming rule. */
export function validateExpansionCandidate(
  candidate: RawCandidate,
  context: ExpansionValidationContext,
): { ok: true; draft: ExpansionDraft } | { ok: false; event: ExpansionDropEvent } {
  const unknownUrls = candidate.evidence_urls.filter((url) => !context.registry.has(url));
  if (unknownUrls.length > 0) {
    return {
      ok: false,
      event: drop(
        candidate,
        context,
        "unevidenced_claim",
        `intent cites URLs outside the evidence registry: ${unknownUrls.join(", ")}`,
      ),
    };
  }

  if (context.productTitleSlugs.has(slugify(candidate.intent_name))) {
    return {
      ok: false,
      event: drop(
        candidate,
        context,
        "product_title_name",
        `intent name "${candidate.intent_name}" normalizes to a product/catalog page title — an intent is a buyer question, not a shelf label`,
      ),
    };
  }

  const funnelStage = BUYER_STAGE_V2_TO_FUNNEL_STAGE[candidate.buyer_stage];
  const common = {
    intent_name: candidate.intent_name,
    buyer_stage: candidate.buyer_stage,
    intent_category: candidate.intent_category,
    persona_id: context.personaId,
    scenario_id: context.scenarioId,
    scenario_type: context.scenarioType,
    persona: context.personaName,
    pain_point: candidate.pain_point,
    prompts: [[candidate.seed_prompt, funnelStage]] as const,
    recommended_content: candidate.recommended_content,
    demand_keywords: candidate.demand_keywords,
    evidence_urls: candidate.evidence_urls,
    confidence: candidate.confidence ?? "low",
  } as const;

  const draft: ExpansionDraft = {
    scope: "brand",
    brand_id: context.brandId,
    country: context.country,
    language: context.language,
    intent_name: candidate.intent_name,
    topic: candidate.topic,
    intent_category: candidate.intent_category,
    buyer_stage: candidate.buyer_stage,
    persona_id: context.personaId,
    scenario_id: context.scenarioId,
    scenario_type: context.scenarioType,
    persona: context.personaName,
    pain_point: candidate.pain_point,
    evidence_urls: [...candidate.evidence_urls],
    demand_keywords: [...candidate.demand_keywords],
    fit_score: candidate.fit_score,
    confidence: candidate.confidence ?? "low",
    seed_prompt: candidate.seed_prompt,
    recommended_content: candidate.recommended_content,
    content_key: libraryContentKey(common),
  };
  return { ok: true, draft };
}

// ---------------------------------------------------------------------------
// Record construction + stored-record summary
// ---------------------------------------------------------------------------

export interface LibraryRecordBuild {
  generationModel: string;
  generatedAt: string;
  brandName: string;
  /** FIX-7: brand aliases the branded flag also matches on. */
  brandAliases: readonly string[];
  productTitles: readonly string[];
  /** Collision guard for minted prompt ids, threaded across the run. */
  usedPromptIds: Set<string>;
}

/**
 * The one place an IntentLibraryRecordV3 is constructed from an expansion
 * draft. Unmeasured fields are hard nulls with truthful statuses; the v3
 * schema is the final gate (a violation throws, it is never silently kept).
 */
export function buildLibraryRecord(
  draft: ExpansionDraft,
  intentId: string,
  intentVersion: number,
  build: LibraryRecordBuild,
): IntentLibraryRecordV3 {
  const promptEntry: PromptEntry = {
    prompt_id: freshStableId("prompt", `${intentId} prompt 1`, build.usedPromptIds),
    text: draft.seed_prompt,
    funnel_stage: BUYER_STAGE_V2_TO_FUNNEL_STAGE[draft.buyer_stage],
    branded: isBrandedPrompt(draft.seed_prompt, build.brandName, build.productTitles, build.brandAliases),
    language: draft.language,
  };
  return IntentLibraryRecordV3Schema.parse({
    schema_version: "3.0.0",
    intent_id: intentId,
    intent_version: intentVersion,
    scope: "brand",
    brand_id: draft.brand_id,
    intent_name: draft.intent_name,
    buyer_stage: draft.buyer_stage,
    intent_category: draft.intent_category,
    persona: draft.persona,
    pain_point: draft.pain_point,
    country: draft.country,
    language: draft.language,
    persona_id: draft.persona_id,
    scenario_id: draft.scenario_id,
    scenario_type: draft.scenario_type,
    prompts: [promptEntry],
    recommended_content: draft.recommended_content,
    // No site-intent matching runs at this step — an empty list is the
    // truthful value until that pass exists.
    landing_urls: [],
    sku_ids: [],
    evidence_urls: draft.evidence_urls,
    generation_method: "llm_with_page_evidence",
    generation_model: build.generationModel,
    generated_at: build.generatedAt,
    measurement_status: "not_measured",
    measurement_source: null,
    visibility_pct: null,
    confidence: draft.confidence,
    demand: {
      keywords: draft.demand_keywords,
      monthly_search_volume: null,
      cpc: null,
      competition: null,
      status: "not_requested",
      source: null,
      enrichment_run_id: null,
      enrichment_version: null,
    },
    priority: {
      tier: null,
      volume_tier: null,
      fit_score: draft.fit_score,
      void_rate_pct: null,
      status: "unscored",
      unscored_reason: "volume_not_measured",
    },
    review_status: "draft",
    merchant_edited: false,
  });
}

/** The dedup view of a stored v3 record — same digest field set as the drafts. */
export function summaryOfLibraryRecord(record: IntentLibraryRecordV3): ExistingIntentSummary {
  return {
    intent_id: record.intent_id,
    scope: record.scope,
    brand_id: record.brand_id,
    country: record.country,
    language: record.language,
    intent_category: record.intent_category,
    intent_name: record.intent_name,
    intent_version: record.intent_version,
    content_key: libraryContentKey({
      intent_name: record.intent_name,
      buyer_stage: record.buyer_stage,
      intent_category: record.intent_category,
      persona_id: record.persona_id,
      scenario_id: record.scenario_id,
      scenario_type: record.scenario_type,
      persona: record.persona,
      pain_point: record.pain_point,
      prompts: record.prompts.map((prompt) => [prompt.text, prompt.funnel_stage]),
      recommended_content: record.recommended_content,
      demand_keywords: record.demand.keywords,
      evidence_urls: record.evidence_urls,
      confidence: record.confidence,
    }),
  };
}

/** The digest of a record's content — the change detector for re-generation. */
export function libraryRecordContentKey(record: IntentLibraryRecordV3): string {
  return summaryOfLibraryRecord(record).content_key ?? "";
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export interface LibraryExpansionInput {
  graph: MarketingGraph;
  brandId: string;
  brandName: string;
  /** FIX-7: brand aliases (e.g. ["Anker SOLIX", "SOLIX", "Anker"]) the branded detector also matches. */
  brandAliases?: readonly string[];
  country: string;
  language: string;
  /** KB-cited URLs + inventory page URLs — the run's evidence registry. */
  evidenceUrls: readonly string[];
  /** Product/inventory page titles — intent names may never equal one. */
  productTitles: readonly string[];
  /** Existing library view for dedup + change-only versioning. */
  existing: readonly ExistingIntentSummary[];
  /** Per-scenario cap; defaults to MAX_INTENTS_PER_SCENARIO. */
  maxPerScenario?: number;
  retry?: Partial<RetryOptions>;
  generatedAt: string;
}

export interface LibraryExpansionDeps {
  adapter: LlmAdapter;
  clock: Clock;
  log?: (...parts: unknown[]) => void;
}

export interface ExpansionReport {
  scenario_count: number;
  candidate_count: number;
  kept_count: number;
  fresh_count: number;
  reused_count: number;
  dropped: ExpansionDropEvent[];
}

export type LibraryExpansionOutcome =
  | { ok: true; records: IntentLibraryRecordV3[]; report: ExpansionReport; model: string }
  | { ok: false; reason: "llm_unavailable" | "llm_invalid_output" | "expansion_empty"; detail: string };

/**
 * Runs one expansion pass per scenario over the pinned graph, validates,
 * dedups across scenarios and the stored library, and builds v3 records.
 * Never pads: a scenario that yields nothing is recorded as dropped work,
 * not filled.
 */
export async function runLibraryExpansion(
  input: LibraryExpansionInput,
  deps: LibraryExpansionDeps,
): Promise<LibraryExpansionOutcome> {
  const maxPerScenario = input.maxPerScenario ?? MAX_INTENTS_PER_SCENARIO;
  const registry = new Set(input.evidenceUrls);
  const productTitleSlugs = new Set(input.productTitles.map((title) => slugify(title)));
  const personaById = new Map(input.graph.personas.map((persona) => [persona.persona_id, persona]));
  const build: LibraryRecordBuild = {
    generationModel: "",
    generatedAt: input.generatedAt,
    brandName: input.brandName,
    brandAliases: input.brandAliases ?? [],
    productTitles: input.productTitles,
    usedPromptIds: new Set<string>(),
  };

  const drafts: ExpansionDraft[] = [];
  const dropped: ExpansionDropEvent[] = [];
  let candidateCount = 0;

  for (const scenario of input.graph.scenarios) {
    const persona = personaById.get(scenario.persona_id);
    if (persona === undefined) {
      // The graph schema enforces persona existence; a violation is a
      // programming error, not model noise — fail loudly.
      throw new Error(`scenario ${scenario.scenario_id} references unknown persona ${scenario.persona_id}`);
    }

    let response: { model: string };
    let parsed: z.output<typeof RawExpansionSchema>;
    try {
      const result = await completeAndParse(
        { adapter: deps.adapter, clock: deps.clock, retry: { ...DEFAULT_RETRY_OPTIONS, ...input.retry } },
        {
          system: intentExpansionSystemPrompt(),
          user: buildIntentExpansionUserPrompt({
            brandName: input.brandName,
            brandId: input.brandId,
            country: input.country,
            language: input.language,
            persona,
            scenario,
            competitorNames: input.graph.competitors.map((competitor) => competitor.name),
            productTitles: input.productTitles,
            evidenceUrls: input.evidenceUrls,
          }),
        },
        (text) => parseEnvelope(text, RawExpansionSchema),
      );
      response = result.response;
      parsed = result.parsed;
      // One model per run; the record's provenance carries the real one.
      build.generationModel = response.model;
    } catch (error) {
      if (error instanceof StageAFailure) {
        return { ok: false, reason: error.reason, detail: error.detail };
      }
      throw error;
    }

    candidateCount += parsed.intents.length;
    const context: ExpansionValidationContext = {
      brandId: input.brandId,
      country: input.country,
      language: input.language,
      personaId: persona.persona_id,
      personaName: persona.archetype,
      scenarioId: scenario.scenario_id,
      scenarioType: scenario.scenario_type,
      registry,
      productTitleSlugs,
    };

    // The cap applies to the model's own ordering — never padded past it.
    for (const candidate of parsed.intents.slice(0, maxPerScenario)) {
      const validated = validateExpansionCandidate(candidate, context);
      if (validated.ok) {
        drafts.push(validated.draft);
      } else {
        dropped.push(validated.event);
        deps.log?.(
          `[intent-expansion] dropped candidate "${validated.event.intent_name ?? "?"}" (${validated.event.reason}): ${validated.event.detail}`,
        );
      }
    }
  }

  const dedup = dedupDrafts(drafts, input.existing);
  const records = dedup.assigned.map((assignment) =>
    buildLibraryRecord(assignment.draft, assignment.intent_id, assignment.intent_version, build),
  );

  if (records.length === 0) {
    return {
      ok: false,
      reason: "expansion_empty",
      detail: `no valid intents from ${input.graph.scenarios.length} scenarios (${dropped.length} candidates dropped)`,
    };
  }

  return {
    ok: true,
    records,
    model: build.generationModel || "unknown",
    report: {
      scenario_count: input.graph.scenarios.length,
      candidate_count: candidateCount,
      kept_count: records.length,
      fresh_count: dedup.fresh,
      reused_count: dedup.reused,
      dropped,
    },
  };
}
