/**
 * Pure prompt generation (task todo_tYZCGQRd deliverable 1): five buyer-voice
 * prompts per Search Intent, covering all four fl_tSemoW5N funnel stages.
 * No I/O and no randomness — the same map + brand + competitor inputs always
 * produce the same prompt set, which is what makes generation idempotent.
 *
 * Gotcha #1 (fl_tSemoW5N): Category Discovery and Use-Case prompts must NOT
 * contain the brand name — a branded top-of-funnel prompt inflates measured
 * visibility and hides the true Share of Voice against competitors.
 */

import { createHash } from "node:crypto";

import type { PersonaNode, ScenarioNode, SearchIntentNode } from "../marketing-map/graph.js";
import type { MarketingMapGraph } from "../marketing-map/graph.js";

import { BUYER_STAGES, type BuyerStage, type VisibilityPrompt } from "./types.js";

/** Per-intent stage coverage: 5 prompts over the four stages. */
export const PROMPTS_PER_INTENT = 5;
/** The fixed stage distribution (discovery 1, use-case 2, comparison 1, trust 1). */
export const STAGE_DISTRIBUTION: Readonly<Record<BuyerStage, number>> = {
  category_discovery: 1,
  use_case_scenario: 2,
  head_to_head_comparison: 1,
  trust_support_purchase_validation: 1,
};

export interface GeneratePromptsInput {
  graph: MarketingMapGraph;
  brand: string;
  competitors: string[];
  language: string;
  /** Generate for these intents only — default: every intent in the map. */
  intentIds?: string[];
}

export type GeneratePromptsOutcome =
  | { ok: true; prompts: VisibilityPrompt[] }
  | { ok: false; reason: "intents_empty"; detail: string }
  | { ok: false; reason: "intent_unknown"; detail: string };

/** Stable prompt id: a content hash — deterministic and collision-safe. */
export function promptIdFor(prompt: string): string {
  return `vp_${createHash("sha256").update(prompt).digest("hex").slice(0, 12)}`;
}

function lowercaseIncludes(text: string, needle: string): boolean {
  return text.toLowerCase().includes(needle.toLowerCase());
}

/**
 * Gotcha #1 guard: discovery and use-case prompts never name the brand.
 * Throws — a template regression here must fail generation loudly, not
 * quietly publish branded top-of-funnel prompts.
 */
export function assertNoBrandInTopOfFunnel(
  stage: BuyerStage,
  prompt: string,
  brand: string,
): void {
  if (
    (stage === "category_discovery" || stage === "use_case_scenario") &&
    lowercaseIncludes(prompt, brand)
  ) {
    throw new Error(
      `gotcha #1 violated: a ${stage} prompt names the brand "${brand}" — top-of-funnel prompts must be unbranded`,
    );
  }
}

/** Joins a scenario constraint into a natural question suffix. */
function constraintSuffix(scenario: ScenarioNode): string {
  const parts = [scenario.key_constraint, scenario.decision_window]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .map((part) => part.trim());
  return parts.length > 0 ? ` — ${parts.join(", ")}` : "";
}

/** The pain point, from the persona's anxiety when the KB recorded one. */
function painPointFor(persona: PersonaNode, intent: SearchIntentNode): string {
  if (typeof persona.anxiety === "string" && persona.anxiety.trim().length > 0) {
    return persona.anxiety.trim();
  }
  return `uncertainty about ${intent.core_need.trim()}`;
}

function scenarioContextFor(scenario: ScenarioNode): string {
  return (
    scenario.trigger_situation?.trim() ||
    scenario.use_environment?.trim() ||
    scenario.name.trim()
  );
}

function recommendedProofFor(intent: SearchIntentNode): string {
  return `verified customer reviews, published spec tables, and third-party test data for ${intent.core_need.trim()}`;
}

/**
 * The template families per stage. Slots come from the Marketing Map nodes
 * (persona → scenario → intent chain), phrased first-person so prompts read
 * like a real buyer's query, not keyword concatenation.
 */
function promptVariants(
  stage: BuyerStage,
  persona: PersonaNode,
  scenario: ScenarioNode,
  intent: SearchIntentNode,
  brand: string,
): string[] {
  const need = intent.core_need.trim();
  const suffix = constraintSuffix(scenario);
  const trigger = scenarioContextFor(scenario);
  switch (stage) {
    case "category_discovery":
      return [
        `I'm trying to figure out ${need}${suffix}. What are the best options out there, and what should I look for beyond the price tag?`,
      ];
    case "use_case_scenario":
      return [
        `${trigger}. I need ${need}${suffix} — which option would actually work for me, and why?`,
        `My situation: ${trigger}. Budget and constraints: ${scenario.key_constraint?.trim() || "not fixed yet"}. What should I pick to handle ${need} without overpaying?`,
      ];
    case "head_to_head_comparison":
      return [
        `${brand} vs its main competitors for ${need}${suffix} — compare them head to head and tell me which one you'd choose and why.`,
      ];
    case "trust_support_purchase_validation":
      return [
        `Is ${brand} actually reliable for ${need}? Before I buy, are there any real complaints about support, warranty, or post-purchase experience I should know about?`,
      ];
  }
}

/** Derives the five prompts for one Search Intent, in map order. */
export function promptsForIntent(
  persona: PersonaNode,
  scenario: ScenarioNode,
  intent: SearchIntentNode,
  input: { brand: string; competitors: string[]; language: string },
): VisibilityPrompt[] {
  const prompts: VisibilityPrompt[] = [];
  const perStage = new Map<BuyerStage, number>();
  const intentCategory = intent.intent_type?.trim() || intent.name.trim();
  const painPoint = painPointFor(persona, intent);
  for (const stage of BUYER_STAGES) {
    const variants = promptVariants(stage, persona, scenario, intent, input.brand);
    const count = STAGE_DISTRIBUTION[stage];
    for (let index = 0; index < count; index += 1) {
      const variant = variants[index % variants.length]!;
      assertNoBrandInTopOfFunnel(stage, variant, input.brand);
      const used = perStage.get(stage) ?? 0;
      perStage.set(stage, used + 1);
      prompts.push({
        prompt_id: promptIdFor(variant),
        prompt: variant,
        buyer_stage: stage,
        intent_category: intentCategory,
        pain_point: painPoint,
        persona: persona.name.trim(),
        scenario_context: scenarioContextFor(scenario),
        language: input.language,
        brand: input.brand,
        competitors: input.competitors,
        recommended_proof: recommendedProofFor(intent),
        intent_id: intent.intent_id,
      });
    }
  }
  return prompts;
}

/**
 * Generates the prompt set for a Marketing Map graph. Deterministic: same
 * graph + brand + competitors + language → the same prompts (including ids).
 */
export function generatePrompts(input: GeneratePromptsInput): GeneratePromptsOutcome {
  const requested = input.intentIds ?? input.graph.intents.map((intent) => intent.intent_id);
  const intents = input.graph.intents.filter((intent) => requested.includes(intent.intent_id));
  if (intents.length === 0) {
    if (input.graph.intents.length === 0) {
      return {
        ok: false,
        reason: "intents_empty",
        detail: "the marketing map has no search intents — generate a map from the brand knowledge base first",
      };
    }
    return {
      ok: false,
      reason: "intent_unknown",
      detail: `no intent in the marketing map matches the requested ids: ${requested.join(", ")}`,
    };
  }

  const scenarios = new Map(input.graph.scenarios.map((s) => [s.scenario_id, s]));
  const personas = new Map(input.graph.personas.map((p) => [p.persona_id, p]));
  const prompts: VisibilityPrompt[] = [];
  for (const intent of intents) {
    const scenario = scenarios.get(intent.scenario_id);
    const persona = scenario !== undefined ? personas.get(scenario.persona_id) : undefined;
    if (scenario === undefined || persona === undefined) {
      // The map generator guarantees the persona → scenario → intent chain;
      // a broken chain is a map bug, not something to silently skip.
      throw new Error(
        `marketing map chain broken for intent ${intent.intent_id}: missing scenario ${intent.scenario_id} or its persona`,
      );
    }
    prompts.push(
      ...promptsForIntent(persona, scenario, intent, {
        brand: input.brand,
        competitors: input.competitors,
        language: input.language,
      }),
    );
  }
  return { ok: true, prompts };
}
