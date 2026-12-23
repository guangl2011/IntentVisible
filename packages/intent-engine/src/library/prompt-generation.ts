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
 *
 * FIX-3 skip policy: a record is also skipped when it is approved (the
 * merchant approved that exact text — silent regeneration would change
 * approved copy behind their back) or when it already carries a valid
 * 5-prompt set whose inputs are unchanged since generation (an
 * idempotent rerun must not spend LLM calls, let alone rewrite
 * prompts). The "inputs unchanged" test compares the record's stored
 * `prompts_input_digest` against the current inputs' digest. The
 * explicit `regenerate` override loosens the policy in three steps:
 * "missing" (the default) regenerates only sets that are missing or
 * stale; "unapproved" regenerates every non-approved record; "all" also
 * regenerates approved ones and resets their review_status to "draft".
 * Failures are per intent: a record whose set exhausts its retry budget
 * keeps its previous prompts, the failure is reported to the caller, and
 * only a run where ZERO intents succeed fails.
 */

import { createHash } from "node:crypto";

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
import { PROMPT_SIMILARITY_THRESHOLD, tokenJaccardSimilarity } from "./prompt-similarity.js";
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

/** True when the text names the brand (any alias) or one of the product/catalog names. */
export function isBrandedPrompt(
  text: string,
  brandName: string,
  productNames: readonly string[],
  brandAliases: readonly string[] = [],
): boolean {
  // FIX-7: the full name first, then the alias list — "a SOLIX power
  // station" is branded even though "Anker SOLIX" never appears.
  if (nameRegex(brandName).test(text) || brandAliases.some((alias) => nameRegex(alias).test(text))) {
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

// ---------------------------------------------------------------------------
// FIX-3 skip policy: digest + per-record decision
// ---------------------------------------------------------------------------

/** How eagerly a prompt-generation run regenerates existing prompt sets. */
export type PromptRegeneratePolicy = "missing" | "unapproved" | "all";

/** The inputs a generated prompt set is a function of (FIX-3 skip policy). */
export interface PromptsInputFingerprint {
  intentName: string;
  painPoint: string;
  scenarioId: string;
  scenarioType: string;
  competitorNames: readonly string[];
  landingUrls: readonly string[];
}

/**
 * The stable digest of the T5 prompt-generation inputs. Stored on the
 * record as `prompts_input_digest` when prompts are written; a later run
 * recomputes it and a mismatch means the inputs changed since generation
 * (the prompts may be stale). Sorted arrays — order is the model's
 * phrasing, not an input change.
 */
export function promptsInputDigest(inputs: PromptsInputFingerprint): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        intent_name: inputs.intentName,
        pain_point: inputs.painPoint,
        scenario_id: inputs.scenarioId,
        scenario_type: inputs.scenarioType,
        competitors: [...inputs.competitorNames].sort(),
        landing_urls: [...inputs.landingUrls].sort(),
      }),
    )
    .digest("hex");
}

/** True when the record's stored prompts form the fixed 5-prompt composition. */
export function hasValidPromptComposition(record: IntentLibraryRecordV3): boolean {
  const counts: Record<FunnelStage, number> = {
    category_discovery: 0,
    use_case_scenario: 0,
    head_to_head_comparison: 0,
    trust_support_purchase_validation: 0,
  };
  for (const prompt of record.prompts) {
    counts[prompt.funnel_stage] += 1;
  }
  return Object.entries(PROMPT_STAGE_COMPOSITION).every(
    ([stage, expected]) => counts[stage as FunnelStage] === expected,
  );
}

/** Why a record's prompts were left untouched, when they were. */
export type PromptSkipReason =
  | "merchant_edited"
  | "approved"
  | "composition_valid_inputs_unchanged"
  | "composition_valid_missing_policy";

export type PromptSkipDecision = { skip: false } | { skip: true; reason: PromptSkipReason };

/**
 * The per-record skip decision (FIX-3). `digestUnchanged` is the stored
 * `prompts_input_digest` matching the current inputs — absent means
 * unknown, which can only be proven changed, never proven unchanged.
 *
 * - "missing" (default): regenerate a missing/invalid composition or a
 *   stale one (inputs changed since generation) — never a valid,
 *   provably unchanged set.
 * - "unapproved": every non-approved, non-merchant-edited record — the
 *   digest no longer protects an unapproved set.
 * - "all": everything merchant-edited excepted; approved records get
 *   regenerated and their review_status reset to "draft".
 */
export function promptSkipDecision(
  record: IntentLibraryRecordV3,
  policy: PromptRegeneratePolicy,
  digestUnchanged: boolean,
): PromptSkipDecision {
  if (record.merchant_edited) {
    return { skip: true, reason: "merchant_edited" };
  }
  if (policy === "all") {
    return { skip: false };
  }
  if (record.review_status === "approved") {
    return { skip: true, reason: "approved" };
  }
  if (!hasValidPromptComposition(record)) {
    return { skip: false };
  }
  if (policy === "unapproved") {
    return { skip: false };
  }
  return digestUnchanged ? { skip: true, reason: "composition_valid_inputs_unchanged" } : { skip: false };
}

/** Everything the per-intent validators check against. */
export interface PromptValidationContext {
  brandName: string;
  /** FIX-7: brand aliases the branded detector also matches on. */
  brandAliases: readonly string[];
  competitorNames: readonly string[];
  /** Product/catalog names from the intent's landing pages. */
  productNames: readonly string[];
  /** The intent's evidence — the only pages a found-proof may anchor to. */
  evidenceUrls: readonly string[];
  language: string;
  /** Normalized texts already written in this shop's run — duplicates fail. */
  existingPromptKeys: ReadonlySet<string>;
  /**
   * FIX-5: already-written shop prompts of the SAME funnel stage (other
   * intents) — token-Jaccard similarity ≥ 0.9 against any of them is a
   * validation failure fed back into the retry (correction spec §4 T5).
   */
  similarPromptStages: readonly RawPrompt[];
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
  const seenTexts: RawPrompt[] = [];
  for (const prompt of raw.prompts) {
    counts[prompt.funnel_stage] += 1;
    const key = normalizePromptText(prompt.text);
    if (seenKeys.has(key)) {
      return { ok: false, detail: `duplicate prompt text within the intent's set: "${prompt.text}"` };
    }
    // FIX-5: near-duplicates fail inside the set too — a paraphrase that
    // slips past the exact-text key ("…for camping?" vs "…for camping
    // trips?") is the same wasted measurement slot.
    for (const earlier of seenTexts) {
      const similarity = tokenJaccardSimilarity(earlier.text, prompt.text);
      if (similarity >= PROMPT_SIMILARITY_THRESHOLD) {
        return {
          ok: false,
          detail: `near-duplicate prompt within the intent's set (similarity ${similarity.toFixed(2)} ≥ ${PROMPT_SIMILARITY_THRESHOLD}): "${prompt.text}" vs "${earlier.text}"`,
        };
      }
    }
    seenTexts.push(prompt);
    if (context.existingPromptKeys.has(key)) {
      return {
        ok: false,
        detail: `prompt text duplicates another intent's prompt in this shop: "${prompt.text}"`,
      };
    }
    // FIX-5: the shop-wide near-duplicate bar (spec T5) — same funnel
    // stage, other intents. A paraphrase of an existing same-stage prompt
    // would measure the same buyer question twice.
    for (const existing of context.similarPromptStages) {
      if (existing.funnel_stage !== prompt.funnel_stage) {
        continue;
      }
      const similarity = tokenJaccardSimilarity(existing.text, prompt.text);
      if (similarity >= PROMPT_SIMILARITY_THRESHOLD) {
        return {
          ok: false,
          detail: `near-duplicate prompt across intents (similarity ${similarity.toFixed(2)} ≥ ${PROMPT_SIMILARITY_THRESHOLD}): "${prompt.text}" vs another intent's ${prompt.funnel_stage} prompt "${existing.text}"`,
        };
      }
    }
    seenKeys.add(key);

    if (UNBRANDED_STAGES.includes(prompt.funnel_stage) && isBrandedPrompt(prompt.text, context.brandName, context.productNames, context.brandAliases)) {
      return {
        ok: false,
        detail: `gotcha #1 violated: a ${prompt.funnel_stage} prompt names the brand or a product — top-of-funnel prompts must be unbranded: "${prompt.text}"`,
      };
    }
    if (prompt.funnel_stage === "head_to_head_comparison") {
      // FIX-7: any alias counts — "Solix vs RivalOne…" names the brand
      // "Solix Demo" even though the full name never appears.
      if (
        !nameRegex(context.brandName).test(prompt.text) &&
        !context.brandAliases.some((alias) => nameRegex(alias).test(prompt.text))
      ) {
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
  /** FIX-7: brand aliases (e.g. ["Anker SOLIX", "SOLIX", "Anker"]) the branded detector also matches. */
  brandAliases?: readonly string[];
  /** Inventory page titles keyed by URL — product names for landing pages. */
  titlesByUrl?: ReadonlyMap<string, string>;
  retry?: Partial<RetryOptions>;
  generatedAt: string;
  /**
   * FIX-3: how eagerly existing prompt sets regenerate — see
   * promptSkipDecision. Default "missing".
   */
  regenerate?: PromptRegeneratePolicy;
  /**
   * FIX-3: called the moment a record's new version is final, so the
   * caller can persist incrementally — a later intent's failure never
   * discards an earlier intent's written prompts.
   */
  onRecord?: (record: IntentLibraryRecordV3) => Promise<void>;
}

export interface LibraryPromptGenerationDeps {
  adapter: LlmAdapter;
  clock: Clock;
  log?: (...parts: unknown[]) => void;
}

/** One intent's exhausted prompt-generation attempts (FIX-3). */
export interface PromptGenerationFailure {
  intent_id: string;
  intent_name: string;
  reason: string;
  detail: string;
}

export interface PromptGenerationReport {
  intent_count: number;
  prompted_count: number;
  merchant_edited_skipped: number;
  /** Approved records whose prompts were kept (FIX-3). */
  approved_skipped: number;
  /** Valid, provably-unchanged sets the rerun left alone (FIX-3). */
  unchanged_skipped: number;
  prompt_count: number;
  /** Per-intent failures that did not fail the run (FIX-3). */
  failures: PromptGenerationFailure[];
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
  // FIX-5: the shop's already-written prompts with their owning intent —
  // the near-duplicate bar compares same-stage texts across intents. A
  // record's own stored prompts stay excluded (its lineage, like the
  // exact-text keys above); prompts written earlier in this run are
  // appended as their intents complete.
  const shopPrompts: { intent_id: string; funnel_stage: FunnelStage; text: string }[] =
    input.records.flatMap((record) =>
      record.prompts.map((prompt) => ({ intent_id: record.intent_id, funnel_stage: prompt.funnel_stage, text: prompt.text })),
    );
  const usedPromptIds = new Set<string>(
    input.records.flatMap((record) => record.prompts.map((prompt) => prompt.prompt_id)),
  );
  const policy = input.regenerate ?? "missing";

  const updated: IntentLibraryRecordV3[] = [];
  const failures: PromptGenerationFailure[] = [];
  let attempted = 0;
  let prompted = 0;
  let merchantEditedSkipped = 0;
  let approvedSkipped = 0;
  let unchangedSkipped = 0;
  let promptCount = 0;
  let model = "";

  for (const record of input.records) {
    // FIX-3: the per-record skip decision comes first — a skipped record
    // costs no LLM call and keeps its prompts, review state and digest.
    const currentDigest = promptsInputDigest({
      intentName: record.intent_name,
      painPoint: record.pain_point,
      scenarioId: record.scenario_id,
      scenarioType: record.scenario_type,
      competitorNames,
      landingUrls: record.landing_urls,
    });
    const decision = promptSkipDecision(
      record,
      policy,
      record.prompts_input_digest === currentDigest,
    );
    if (decision.skip) {
      if (decision.reason === "merchant_edited") {
        merchantEditedSkipped += 1;
        deps.log?.(
          `[prompt-generation] intent ${record.intent_id} is merchant-edited — prompts kept, not regenerated`,
        );
      } else if (decision.reason === "approved") {
        approvedSkipped += 1;
        deps.log?.(
          `[prompt-generation] intent ${record.intent_id} is approved — prompts kept, not regenerated`,
        );
      } else {
        unchangedSkipped += 1;
        deps.log?.(
          `[prompt-generation] intent ${record.intent_id} has its 5-prompt set and unchanged inputs — skipped`,
        );
      }
      continue;
    }
    attempted += 1;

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
    const similarPromptStages = shopPrompts.filter((entry) => entry.intent_id !== record.intent_id);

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
            brandAliases: input.brandAliases ?? [],
            competitorNames,
            productNames,
            evidenceUrls: record.evidence_urls,
            language: record.language,
            existingPromptKeys,
            similarPromptStages,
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
        // FIX-3: one intent's exhausted retries fail that intent, not the
        // run — its previous prompts stay, the failure is reported to the
        // caller, and the intents already written keep their sets.
        failures.push({
          intent_id: record.intent_id,
          intent_name: record.intent_name,
          reason: error.reason,
          detail: error.detail,
        });
        continue;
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
        branded: isBrandedPrompt(prompt.text, input.brandName, productNames, input.brandAliases ?? []),
        language: record.language,
      };
    });
    for (const prompt of prompts) {
      shopPromptKeys.add(normalizePromptText(prompt.text));
      // FIX-5: a later intent in the same run is checked against this
      // record's freshly written prompts too.
      shopPrompts.push({ intent_id: record.intent_id, funnel_stage: prompt.funnel_stage, text: prompt.text });
    }

    // Idempotent rerun: when the stored record already carries this exact
    // composition (same prompts, same required proof), no new version is
    // written — regeneration without change leaves review state alone.
    // The exception is FIX-3's "all" override on an approved record: the
    // merchant asked for new prompts, so the version is written and
    // review_status returns to "draft" even when the set came back
    // identical.
    const approvedReset = policy === "all" && record.review_status === "approved";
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
    // Identical output is still written once when the stored digest is
    // stale (inputs changed since the last generation): stamping the new
    // digest is what makes the NEXT run skip — without it a deterministic
    // model would be re-consulted on every job. (FIX-3)
    if (
      compositionUnchanged &&
      record.recommended_content.required_proof === parsed.required_proof &&
      !approvedReset &&
      record.prompts_input_digest === currentDigest
    ) {
      promptCount += prompts.length;
      continue;
    }

    // The v3 contract is the write gate — a shape violation throws, it is
    // never silently kept.
    const updatedRecord = IntentLibraryRecordV3Schema.parse({
      ...record,
      intent_version: record.intent_version + 1,
      prompts,
      review_status: approvedReset ? ("draft" as const) : record.review_status,
      recommended_content: { ...record.recommended_content, required_proof: parsed.required_proof },
      // FIX-3: the digest the next run's skip decision compares against.
      prompts_input_digest: currentDigest,
      generation_model: model,
      generated_at: input.generatedAt,
    });
    updated.push(updatedRecord);
    prompted += 1;
    promptCount += prompts.length;
    // FIX-3: persist the successful record now — a later intent's
    // failure never rolls this write back.
    await input.onRecord?.(updatedRecord);
  }

  // FIX-3: only a run where ZERO attempted intents succeeded fails — a
  // partial success completes with per-intent failures reported in the
  // step warnings.
  if (attempted > 0 && attempted === failures.length) {
    const reason = failures.some((failure) => failure.reason === "llm_unavailable")
      ? "llm_unavailable"
      : "llm_invalid_output";
    return {
      ok: false,
      reason,
      detail: failures.map((failure) => `intent ${failure.intent_id}: ${failure.detail}`).join("; "),
    };
  }

  return {
    ok: true,
    records: updated,
    model: model || "unknown",
    report: {
      intent_count: input.records.length,
      prompted_count: prompted,
      merchant_edited_skipped: merchantEditedSkipped,
      approved_skipped: approvedSkipped,
      unchanged_skipped: unchangedSkipped,
      prompt_count: promptCount,
      failures,
    },
  };
}
