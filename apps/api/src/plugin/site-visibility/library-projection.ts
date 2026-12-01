/**
 * Library → visibility prompt-set projection (correction spec §4 T5).
 * site-visibility no longer generates prompts: it reads the shop's Intent
 * Library records (approved intents only, or all when none are approved
 * yet — the scope flag rides on the set) and shapes each stored v3 prompt
 * into the monitoring prompt record. Pure functions — the pipeline owns
 * reads, idempotency and persistence.
 *
 * Merchant-edited prompts are authoritative: the projection applies no
 * content validators (gotcha #1 and friends were enforced where the
 * prompts were born, and a merchant may legitimately brand a
 * top-of-funnel prompt).
 */

import { createHash } from "node:crypto";

import type { IntentLibraryRecordV3, MarketingGraph } from "@intentvisible/core-schema";

import type {
  BuyerStage,
  LibraryPromptProjection,
  VisibilityPrompt,
} from "./types.js";

/** Stable prompt id: a content hash — deterministic and collision-safe. */
export function promptIdFor(prompt: string): string {
  return `vp_${createHash("sha256").update(prompt).digest("hex").slice(0, 12)}`;
}

/** The provenance the projected set must carry, with the LLM model id. */
export function libraryProvenance(records: readonly IntentLibraryRecordV3[]): {
  provenance: "llm_generated" | "generated_from_kb";
  generationModel: string | null;
} {
  const models = [
    ...new Set(records.map((record) => record.generation_model).filter((model) => model !== null)),
  ];
  // Every projected record's prompts must be LLM-produced for the
  // `llm_generated` label — one deterministic-era record downgrades the
  // whole set to `generated_from_kb`. Truthful provenance, never mixed.
  const allLlm = records.every((record) => record.generation_method.startsWith("llm"));
  return {
    provenance: allLlm ? "llm_generated" : "generated_from_kb",
    generationModel: models[0] ?? null,
  };
}

export interface ProjectionContext {
  brand: string;
  /** Scoring fallback when the map is unavailable for competitor names. */
  competitors: string[];
  language: string;
  /** Project these intents only — default: every projected record. */
  intentIds?: string[];
  /** Optional map read — used only for scenario-context labels and names. */
  graph: MarketingGraph | null;
}

export type LibraryProjectionOutcome =
  | {
      ok: true;
      prompts: VisibilityPrompt[];
      provenance: "llm_generated" | "generated_from_kb";
      generationModel: string | null;
      sourceScope: LibraryPromptProjection["scope"];
      libraryVersion: number;
    }
  | { ok: false; reason: "intents_empty" | "intent_unknown"; detail: string };

function scenarioContextOf(record: IntentLibraryRecordV3, graph: MarketingGraph | null): string {
  if (graph === null) {
    return "";
  }
  return (
    graph.scenarios.find((scenario) => scenario.scenario_id === record.scenario_id)?.description
      .text ?? ""
  );
}

/**
 * Shapes every stored prompt of the projected records into a monitoring
 * prompt. Intent filtering is by the record's intent_id; an explicit
 * intentIds list that matches nothing is a typed intent_unknown, never an
 * empty set.
 */
export function projectPromptsFromLibrary(
  projection: LibraryPromptProjection,
  context: ProjectionContext,
): LibraryProjectionOutcome {
  if (projection.records.length === 0) {
    return {
      ok: false,
      reason: "intents_empty",
      detail:
        "the intent library holds no records for this shop yet — run the buyer-intent generation job first",
    };
  }
  const selected =
    context.intentIds === undefined
      ? projection.records
      : projection.records.filter((record) => context.intentIds!.includes(record.intent_id));
  if (selected.length === 0) {
    return {
      ok: false,
      reason: "intent_unknown",
      detail: `none of the requested intents exist in the shop's library — known: ${projection.records.map((record) => record.intent_id).join(", ")}`,
    };
  }
  const competitorNames =
    context.graph === null
      ? context.competitors
      : (context.graph.competitors.map((competitor) => competitor.name).length > 0
          ? context.graph.competitors.map((competitor) => competitor.name)
          : context.competitors);
  const prompts = selected.flatMap((record) =>
    record.prompts.map(
      (prompt): VisibilityPrompt => ({
        prompt_id: promptIdFor(prompt.text),
        prompt: prompt.text,
        buyer_stage: prompt.funnel_stage as BuyerStage,
        intent_category: record.intent_category,
        pain_point: record.pain_point,
        persona: record.persona,
        scenario_context: scenarioContextOf(record, context.graph),
        language: prompt.language,
        brand: context.brand,
        competitors: competitorNames,
        recommended_proof: record.recommended_content.required_proof,
        intent_id: record.intent_id,
      }),
    ),
  );
  const { provenance, generationModel } = libraryProvenance(selected);
  return {
    ok: true,
    prompts,
    provenance,
    generationModel,
    sourceScope: projection.scope,
    libraryVersion: projection.libraryVersion,
  };
}
