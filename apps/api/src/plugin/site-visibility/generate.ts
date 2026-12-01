/**
 * Pure prompt generation (correction spec §4 T2 state): prompt sets derive
 * from scenario-bound search intents — a persona → scenario → intent
 * chain the PSI Marketing Map no longer carries. Its graph topics are
 * intentionally unbound (they need a measured gap and derived priority
 * before they become priorities), so there is currently nothing to
 * template prompts from, and fabricating persona/scenario context for
 * them would violate the provenance discipline.
 *
 * Generation therefore fails typed until the intent library generation
 * (correction spec §4 T5) supplies scenario-bound intents with prompts.
 * The prompt-id helper and the gotcha-#1 guard stay: they are the T5
 * contract's invariants, and existing stored prompt sets still carry
 * those ids.
 */

import { createHash } from "node:crypto";

import type { MarketingGraph } from "@intentvisible/core-schema";

import type { BuyerStage, VisibilityPrompt } from "./types.js";

export interface GeneratePromptsInput {
  graph: MarketingGraph;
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
 * Gotcha #1 guard (fl_tSemoW5N): discovery and use-case prompts never
 * name the brand — a branded top-of-funnel prompt inflates measured
 * visibility and hides the true Share of Voice against competitors.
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

/**
 * Generates the prompt set for a Marketing Map graph. The PSI map's
 * intent topics are not scenario-bound, so no prompt can be templated
 * without inventing context: the typed empty failure is the honest
 * output until the intent library provides prompts (spec §4 T5).
 */
export function generatePrompts(_input: GeneratePromptsInput): GeneratePromptsOutcome {
  return {
    ok: false,
    reason: "intents_empty",
    detail:
      "the marketing map's intent topics are not scenario-bound, so no prompt set can be derived without inventing context — prompt sets return with the intent library generation",
  };
}
