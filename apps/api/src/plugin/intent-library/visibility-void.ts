/**
 * The first rung of the T4 void-rate ladder (correction spec §4 T4): the
 * latest COMPLETED site-visibility run's per-intent opportunity void. The
 * run's measured samples are grouped by the prompt set's intent binding and
 * scored with the site-visibility scorer's own opportunityVoidPct — no new
 * void formula lives here, only the grouping.
 *
 * Absence rules: no completed run, an unresolvable pinned prompt set, or an
 * intent the run never measured all mean "not measured" — an empty map, so
 * the caller falls through to the spot-check rung. A measured 0% void is a
 * real measurement and is returned as 0.
 */

import type { ParsedSample } from "../site-visibility/types.js";
import { opportunityVoidPct } from "../site-visibility/scoring.js";
import type {
  VisibilityPromptSetStore,
  VisibilityRunStore,
} from "../site-visibility/store.js";

export interface VisibilityVoidStores {
  runs: Pick<VisibilityRunStore, "latestCompletedForShop">;
  promptSets: Pick<VisibilityPromptSetStore, "get">;
}

/**
 * The per-intent opportunity void rates of the shop's latest completed
 * visibility run, keyed by the intent id the prompts were generated for.
 */
export async function latestIntentVoidRates(
  stores: VisibilityVoidStores,
  shopId: string,
): Promise<Map<string, number>> {
  const run = await stores.runs.latestCompletedForShop(shopId);
  if (run === null) {
    return new Map();
  }
  // The run pins its prompt set by id + version; a mismatch would score
  // prompts against the wrong intent binding, which is worse than
  // reporting the intent as unmeasured.
  const promptSet = await stores.promptSets.get(run.promptSetId);
  if (promptSet === null || promptSet.version !== run.promptSetVersion) {
    return new Map();
  }

  const promptById = new Map(promptSet.prompts.map((prompt) => [prompt.prompt_id, prompt]));
  const groups = new Map<string, { samples: ParsedSample[]; competitors: Set<string> }>();
  for (const attempt of run.attempts) {
    if (attempt.status !== "measured" || attempt.parsed === null) continue;
    const prompt = promptById.get(attempt.prompt_id);
    if (prompt === undefined) continue;
    const group = groups.get(prompt.intent_id) ?? { samples: [], competitors: new Set<string>() };
    group.samples.push(attempt.parsed);
    for (const competitor of prompt.competitors) group.competitors.add(competitor);
  }

  const voidRates = new Map<string, number>();
  for (const [intentId, group] of groups) {
    const voidPct = opportunityVoidPct(group.samples, [...group.competitors]);
    if (voidPct !== null) {
      voidRates.set(intentId, voidPct);
    }
  }
  return voidRates;
}
