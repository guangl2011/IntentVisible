/**
 * Buyer-voice prompt generation (correction spec §4 T5): one LLM pass per
 * library intent writes the 5-prompt set INTO the record — 1 category
 * discovery, 2 use-case/scenario, 1 head-to-head, 1 trust/validation —
 * plus an evidence-grounded `recommended_content.required_proof`.
 *
 * Inputs are the record's own chain (persona with the AI-search language
 * fingerprint, scenario, intent) plus the shop context: brand, the graph's
 * NAMED competitors, and product names from the intent's landing pages.
 *
 * Validators are the contract, not suggestions (spec T5): gotcha #1 keeps
 * discovery/use-case prompts unbranded; a head-to-head prompt names the
 * brand AND at least one competitor when the competitor list is non-empty;
 * every prompt is first-person buyer voice; prompt text dedups by
 * normalized text across the whole shop's run. A violation throws
 * ModelOutputError so the Stage A retry driver regenerates the set — a
 * fresh attempt may phrase it within contract. Exhaustion surfaces as the
 * typed llm_invalid_output failure; a violating prompt is never quietly
 * rewritten or dropped, because the 5-prompt composition is the record's
 * own contract.
 *
 * Merchant-edited records are skipped entirely: spec §3 — regeneration
 * must not overwrite edited fields.
 */

import { z } from "zod";

import {
  FUNNEL_STAGES,
  IntentLibraryRecordV3Schema,
  type FunnelStage,
  type IntentLibraryRecordV3,
  type MarketingGraph,
  type PromptEntry,
} from "@intentvisible/core-schema";

import type { LlmAdapter } from "../adapter.js";
import type { Clock } from "../clock.js";
import { completeAndParse, parseEnvelope, ModelOutputError, StageAFailure } from "../stage-a/llm.js";
import { freshStableId } from "../stage-a/graph.js";
import { DEFAULT_RETRY_OPTIONS, type RetryOptions } from "../generate.js";

/** The fixed per-intent prompt composition (spec T5). */
export const PROMPT_STAGE_COMPOSITION: Record<FunnelStage, number> = {
  category_discovery: 1,
  use_case_scenario: 2,
  head_to_head_comparison: 1,
  trust_support_purchase_validation: 1,
};

export const PROMPTS_PER_INTENT: number = Object.values(PROMPT_STAGE_COMPOSITION).reduce(
  (sum, count) => sum + count,
  0,
);

/** The funnel stages whose prompts may never name the brand (gotcha #1). */
const UNBRANDED_STAGES: readonly FunnelStage[] = ["category_discovery", "use_case_scenario"];

// ---------------------------------------------------------------------------
// Envelope + validators
// ---------------------------------------------------------------------------

const RawPromptSchema = z.strictObject({
  funnel_stage: z.enum(FUNNEL_STAGES),
  text: z.string().min(1).max(1000),
});

const RawPromptSetSchema = z.strictObject({
  prompts: z.array(RawPromptSchema).min(1).max(10),
  required_proof: z.string().min(1).max(500),
});

export type RawPrompt = z.output<typeof RawPromptSchema>;
export type RawPromptSet = z.output<typeof RawPromptSetSchema>;

/** Word-boundary match of a name in free text (multi-word names included). */
function nameRegex(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped.replace(/\s+/g, "\\s+")}\\b`, "i");
}

/** True when the text names the brand or one of the product/catalog names. */
export function isBrandedPrompt(text: string, brandName: string, productNames: readonly string[]): boolean {
  if (nameRegex(brandName).test(text)) {
    return true;
  }
  return productNames.some((name) => nameRegex(name).test(text));
}

/** True when the text names at least one of the given competitor names. */
export function namesAnyCompetitor(text: string, competitorNames: readonly string[]): boolean {
  return competitorNames.some((name) => nameRegex(name).test(text));
}

/** First-person voice markers per language; "en" is the fallback set. */
const FIRST_PERSON_MARKERS: Readonly<Record<string, readonly string[]>> = {
  en: ["i", "i'm", "i've", "i'd", "i'll", "my", "me", "we", "our", "us"],
  zh: ["我", "我们", "我的"],
};

/** True when the prompt speaks as the buyer (first-person marker present). */
export function isFirstPersonVoice(text: string, language: string): boolean {
  const markers = FIRST_PERSON_MARKERS[language] ?? FIRST_PERSON_MARKERS["en"]!;
  if (language === "zh") {
    return markers.some((marker) => text.includes(marker));
  }
  return markers.some((marker) => nameRegex(marker).test(text));
}

/**
 * The dedup key for prompt text: case-, punctuation- and
 * whitespace-insensitive, Unicode-aware (CJK kept — letters, not separators).
 */
export function normalizePromptText(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The marker a required_proof carries when the pages hold no usable proof. */
export const NO_PROOF_MARKER = "no on-page proof found";

/**
 * Grounded proof rule (spec T5): the proof either cites the intent's
 * evidence — an evidence URL, or a token shared with a product/page name
 * found on it — or says explicitly that no on-page proof exists and what
 * to create. Generic claims anchored to nothing are rejected.
 */
export function isGroundedRequiredProof(
  proof: string,
  evidenceUrls: readonly string[],
  productNames: readonly string[],
): boolean {
  if (proof.toLowerCase().includes(NO_PROOF_MARKER)) {
    return /create\s*:/i.test(proof);
  }
  if (evidenceUrls.some((url) => proof.includes(url))) {
    return true;
  }
  const proofTokens = new Set(
    proof.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [],
  );
  return productNames.some((name) =>
    (name.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).some((token) => proofTokens.has(token)),
  );
}

/** Everything the per-intent validators check against. */
export interface PromptValidationContext {
  brandName: string;
  competitorNames: readonly string[];
  /** Product/catalog names from the intent's landing pages. */
  productNames: readonly string[];
  /** The intent's evidence — the only pages a found-proof may anchor to. */
  evidenceUrls: readonly string[];
  language: string;
  /** Normalized texts already written in this shop's run — duplicates fail. */
  existingPromptKeys: ReadonlySet<string>;
}

export type PromptSetValidation =
  | { ok: true; prompts: RawPrompt[]; required_proof: string }
  | { ok: false; detail: string };

/** Runs every spec-T5 validator over one model-produced prompt set. */
export function validateGeneratedPromptSet(
  raw: RawPromptSet,
  context: PromptValidationContext,
): PromptSetValidation {
  const counts: Record<FunnelStage, number> = {
    category_discovery: 0,
    use_case_scenario: 0,
    head_to_head_comparison: 0,
    trust_support_purchase_validation: 0,
  };
  const seenKeys = new Set<string>();
  for (const prompt of raw.prompts) {
    counts[prompt.funnel_stage] += 1;
    const key = normalizePromptText(prompt.text);
    if (seenKeys.has(key)) {
      return { ok: false, detail: `duplicate prompt text within the intent's set: "${prompt.text}"` };
    }
    if (context.existingPromptKeys.has(key)) {
      return {
        ok: false,
        detail: `prompt text duplicates another intent's prompt in this shop: "${prompt.text}"`,
      };
    }
    seenKeys.add(key);

    if (UNBRANDED_STAGES.includes(prompt.funnel_stage) && isBrandedPrompt(prompt.text, context.brandName, context.productNames)) {
      return {
        ok: false,
        detail: `gotcha #1 violated: a ${prompt.funnel_stage} prompt names the brand or a product — top-of-funnel prompts must be unbranded: "${prompt.text}"`,
      };
    }
    if (prompt.funnel_stage === "head_to_head_comparison") {
      if (!nameRegex(context.brandName).test(prompt.text)) {
        return {
          ok: false,
          detail: `head-to-head prompt does not name the brand "${context.brandName}": "${prompt.text}"`,
        };
      }
      if (context.competitorNames.length > 0 && !namesAnyCompetitor(prompt.text, context.competitorNames)) {
        return {
          ok: false,
          detail: `head-to-head prompt names no competitor (competitors exist: ${context.competitorNames.join(", ")}): "${prompt.text}"`,
        };
      }
    }
    if (!isFirstPersonVoice(prompt.text, context.language)) {
      return {
        ok: false,
        detail: `prompt is not first-person buyer voice: "${prompt.text}"`,
      };
    }
  }

  for (const [stage, expected] of Object.entries(PROMPT_STAGE_COMPOSITION)) {
    if (counts[stage as FunnelStage] !== expected) {
      return {
        ok: false,
        detail: `expected ${expected} ${stage} prompt(s), got ${counts[stage as FunnelStage]} — the 5-prompt composition is fixed`,
      };
    }
  }

  if (!isGroundedRequiredProof(raw.required_proof, context.evidenceUrls, context.productNames)) {
    return {
      ok: false,
      detail: `required_proof anchors to none of the intent's evidence (URLs or product/page names) and does not say "${NO_PROOF_MARKER} — create: …": "${raw.required_proof}"`,
    };
  }

  return { ok: true, prompts: raw.prompts, required_proof: raw.required_proof };
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export function promptGenerationSystemPrompt(): string {
  return [
    "You are a buyer-voice prompt writer for AI-search visibility measurement.",
    "",
    "For one buyer intent, write the exact prompts a real buyer would type into an AI search assistant (ChatGPT, Perplexity, Google AI Overviews, Gemini), as JSON (no prose, no markdown fences):",
    "{",
    '  "prompts": [ { "funnel_stage": "...", "text": "..." } ],',
    '  "required_proof": "..."',
    "}",
    "",
    "The set is EXACTLY five prompts with this funnel_stage distribution:",
    "- 1 × category_discovery",
    "- 2 × use_case_scenario",
    "- 1 × head_to_head_comparison",
    "- 1 × trust_support_purchase_validation",
    "",
    "Hard rules:",
    "- Every prompt is first-person buyer voice (I, my, we, our…) in the target market's language — never a keyword list, never third person.",
    "- category_discovery and use_case_scenario prompts must NOT name the brand or any of the brand's products (top-of-funnel prompts stay unbranded — a branded discovery prompt inflates measured visibility).",
    "- The head_to_head_comparison prompt MUST name the brand AND at least one competitor by name, and ask for a genuine head-to-head verdict.",
    "- The five prompts are distinct texts — never paraphrases of one another.",
    `- required_proof: cite the proof for this intent that exists on the intent's evidence pages (a spec table, a review count, a certification — name the page or product it sits on), or write exactly "${NO_PROOF_MARKER} — create: <what to create>". Never invent proof.`,
  ].join("\n");
}

export interface PromptGenerationCallInput {
  brandName: string;
  competitorNames: readonly string[];
  language: string;
  personaName: string;
  /** The persona's AI-search language fingerprint — may be unavailable. */
  languageFingerprint: string | null;
  scenarioType: string;
  scenarioDescription: string;
  intentName: string;
  painPoint: string;
  evidenceUrls: readonly string[];
  /** Product/catalog names from the intent's landing pages. */
  productNames: readonly string[];
}

export function buildPromptGenerationUserPrompt(input: PromptGenerationCallInput): string {
  return [
    `Write the 5-prompt buyer-voice set for ONE intent.`,
    `Brand: ${input.brandName}. Language: ${input.language}.`,
    input.competitorNames.length > 0
      ? `Named competitors (a head-to-head prompt must name the brand AND one of these): ${input.competitorNames.join(", ")}.`
      : "No competitors were resolved — the head-to-head prompt still names the brand and asks for a comparison.",
    "",
    `PERSONA "${input.personaName}":`,
    input.languageFingerprint !== null
      ? `  AI-search language fingerprint: "${input.languageFingerprint}"`
      : "  AI-search language fingerprint: unavailable for this persona — phrase like the intent's own buyer question.",
    "",
    `SCENARIO (${input.scenarioType}): "${input.scenarioDescription}"`,
    "",
    `INTENT: "${input.intentName}"`,
    `Pain point: ${input.painPoint}`,
    "",
    input.productNames.length > 0
      ? `PRODUCT / PAGE NAMES from this intent's landing pages (usable in head-to-head and trust prompts, never in discovery/use-case): ${input.productNames.join(" | ")}`
      : "No landing-page product names resolved for this intent.",
    "",
    "EVIDENCE PAGES (the only pages required_proof may anchor to):",
    ...input.evidenceUrls.map((url) => `- ${url}`),
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export interface LibraryPromptGenerationInput {
  records: readonly IntentLibraryRecordV3[];
  graph: MarketingGraph;
  brandName: string;
  /** Inventory page titles keyed by URL — product names for landing pages. */
  titlesByUrl?: ReadonlyMap<string, string>;
  retry?: Partial<RetryOptions>;
  generatedAt: string;
}

export interface LibraryPromptGenerationDeps {
  adapter: LlmAdapter;
  clock: Clock;
  log?: (...parts: unknown[]) => void;
}

export interface PromptGenerationReport {
  intent_count: number;
  prompted_count: number;
  merchant_edited_skipped: number;
  prompt_count: number;
}

export type LibraryPromptGenerationOutcome =
  | { ok: true; records: IntentLibraryRecordV3[]; report: PromptGenerationReport; model: string }
  | { ok: false; reason: "llm_unavailable" | "llm_invalid_output"; detail: string };

/**
 * Runs one prompt-generation pass per (non-merchant-edited) library record
 * and returns the updated records — the caller owns versioning and the
 * write. Unresolvable persona/scenario graph nodes degrade to the
 * record's own fields, logged; they never fabricate a fingerprint.
 */
export async function runLibraryPromptGeneration(
  input: LibraryPromptGenerationInput,
  deps: LibraryPromptGenerationDeps,
): Promise<LibraryPromptGenerationOutcome> {
  const personaById = new Map(input.graph.personas.map((persona) => [persona.persona_id, persona]));
  const scenarioById = new Map(input.graph.scenarios.map((scenario) => [scenario.scenario_id, scenario]));
  const competitorNames = input.graph.competitors.map((competitor) => competitor.name);
  const titlesByUrl = input.titlesByUrl ?? new Map<string, string>();
  // Shop-wide dedup is against OTHER intents' texts: a record's own stored
  // prompts are its own lineage and a rerun legitimately regenerates them,
  // so they are excluded from this record's validation set.
  const promptKeysByIntent = new Map(
    input.records.map((record) => [record.intent_id, record.prompts.map((prompt) => normalizePromptText(prompt.text))]),
  );
  const shopPromptKeys = new Set<string>(
    input.records.flatMap((record) => record.prompts.map((prompt) => normalizePromptText(prompt.text))),
  );
  const usedPromptIds = new Set<string>(
    input.records.flatMap((record) => record.prompts.map((prompt) => prompt.prompt_id)),
  );

  const updated: IntentLibraryRecordV3[] = [];
  let prompted = 0;
  let promptCount = 0;
  let merchantEditedSkipped = 0;
  let model = "";

  for (const record of input.records) {
    if (record.merchant_edited) {
      merchantEditedSkipped += 1;
      deps.log?.(
        `[prompt-generation] intent ${record.intent_id} is merchant-edited — prompts kept, not regenerated`,
      );
      continue;
    }

    const persona = personaById.get(record.persona_id);
    const scenario = scenarioById.get(record.scenario_id);
    if (persona === undefined || scenario === undefined) {
      deps.log?.(
        `[prompt-generation] intent ${record.intent_id} references graph nodes not in the pinned map — using the record's own context`,
      );
    }

    const productNames = record.landing_urls
      .map((url) => titlesByUrl.get(url))
      .filter((title): title is string => title !== undefined);

    const existingPromptKeys = new Set(shopPromptKeys);
    for (const key of promptKeysByIntent.get(record.intent_id) ?? []) {
      existingPromptKeys.delete(key);
    }

    let parsed: z.output<typeof RawPromptSetSchema>;
    try {
      const result = await completeAndParse(
        { adapter: deps.adapter, clock: deps.clock, retry: { ...DEFAULT_RETRY_OPTIONS, ...input.retry } },
        {
          system: promptGenerationSystemPrompt(),
          user: buildPromptGenerationUserPrompt({
            brandName: input.brandName,
            competitorNames,
            language: record.language,
            personaName: record.persona,
            languageFingerprint: persona?.ai_language_fingerprint.text ?? null,
            scenarioType: record.scenario_type,
            scenarioDescription: scenario?.description.text ?? record.pain_point,
            intentName: record.intent_name,
            painPoint: record.pain_point,
            evidenceUrls: record.evidence_urls,
            productNames,
          }),
        },
        (text) => {
          const raw = parseEnvelope(text, RawPromptSetSchema);
          const validated = validateGeneratedPromptSet(raw, {
            brandName: input.brandName,
            competitorNames,
            productNames,
            evidenceUrls: record.evidence_urls,
            language: record.language,
            existingPromptKeys,
          });
          if (!validated.ok) {
            throw new ModelOutputError(validated.detail);
          }
          return { prompts: validated.prompts, required_proof: validated.required_proof };
        },
      );
      parsed = result.parsed;
      model = result.response.model;
    } catch (error) {
      if (error instanceof StageAFailure) {
        return { ok: false, reason: error.reason, detail: `intent ${record.intent_id}: ${error.detail}` };
      }
      throw error;
    }

    const stageOrdinals = new Map<FunnelStage, number>();
    const prompts: PromptEntry[] = parsed.prompts.map((prompt) => {
      const ordinal = (stageOrdinals.get(prompt.funnel_stage) ?? 0) + 1;
      stageOrdinals.set(prompt.funnel_stage, ordinal);
      return {
        prompt_id: freshStableId("prompt", `${record.intent_id} ${prompt.funnel_stage} ${ordinal}`, usedPromptIds),
        text: prompt.text,
        funnel_stage: prompt.funnel_stage,
        branded: isBrandedPrompt(prompt.text, input.brandName, productNames),
        language: record.language,
      };
    });
    for (const prompt of prompts) {
      shopPromptKeys.add(normalizePromptText(prompt.text));
    }

    // Idempotent rerun: when the stored record already carries this exact
    // composition (same prompts, same required proof), no new version is
    // written — regeneration without change leaves review state alone.
    const compositionUnchanged =
      prompts.length === record.prompts.length &&
      prompts.every((prompt, index) => {
        const stored = record.prompts[index];
        return (
          stored !== undefined &&
          stored.text === prompt.text &&
          stored.funnel_stage === prompt.funnel_stage &&
          stored.branded === prompt.branded &&
          stored.language === prompt.language
        );
      });
    if (compositionUnchanged && record.recommended_content.required_proof === parsed.required_proof) {
      promptCount += prompts.length;
      continue;
    }

    // The v3 contract is the write gate — a shape violation throws, it is
    // never silently kept.
    updated.push(
      IntentLibraryRecordV3Schema.parse({
        ...record,
        intent_version: record.intent_version + 1,
        prompts,
        recommended_content: { ...record.recommended_content, required_proof: parsed.required_proof },
        generation_model: model,
        generated_at: input.generatedAt,
      }),
    );
    prompted += 1;
    promptCount += prompts.length;
  }

  return {
    ok: true,
    records: updated,
    model: model || "unknown",
    report: {
      intent_count: input.records.length,
      prompted_count: prompted,
      merchant_edited_skipped: merchantEditedSkipped,
      prompt_count: promptCount,
    },
  };
}
