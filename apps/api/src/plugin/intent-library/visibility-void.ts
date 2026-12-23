/**
 * The visibility→library bridge: the run-side half of the T4 void-rate
 * input (correction spec §4 T4, FIX-4). The latest COMPLETED
 * site-visibility run's measured samples are grouped by the prompt set's
 * intent binding and scored with the site-visibility scorer's own
 * opportunityVoidPct and visibilityPct — no new formulas live here, only
 * the grouping and the provenance-shaped measurement.
 *
 * Absence rules: no completed run, an unresolvable pinned prompt set, or
 * an intent the run never measured all mean "not measured" — an empty
 * result, never a default. A measured 0% void (or 0% visibility) is a
 * real measurement and is returned as 0.
 */

import type { ParsedSample } from "../site-visibility/types.js";
import type { VisibilityPromptSet, VisibilityRun } from "../site-visibility/types.js";
import { opportunityVoidPct, visibilityPct } from "../site-visibility/scoring.js";
import type {
  VisibilityPromptSetStore,
  VisibilityRunStore,
} from "../site-visibility/store.js";

export interface VisibilityVoidStores {
  runs: Pick<VisibilityRunStore, "latestCompletedForShop">;
  promptSets: Pick<VisibilityPromptSetStore, "get">;
}

/**
 * One intent's measured slice of a run: the parsed samples bound to it by
 * the prompt set's intent binding, and the monitored competitors those
 * prompts name.
 */
export interface IntentRunSamples {
  readonly samples: ParsedSample[];
  readonly competitors: string[];
}

/**
 * FIX-4: groups a run's measured samples by the intent their prompts were
 * generated for — the same grouping the void-rate reader uses, shared with
 * `applyVisibilityRun` so the write-back and the T4 ladder can never
 * disagree about what a run measured. Attempts with status no_data or an
 * unresolvable prompt id contribute nothing (absent answers, not zeros).
 */
export function groupRunSamplesByIntent(
  run: VisibilityRun,
  promptSet: VisibilityPromptSet,
): Map<string, IntentRunSamples> {
  const promptById = new Map(promptSet.prompts.map((prompt) => [prompt.prompt_id, prompt]));
  const groups = new Map<string, { samples: ParsedSample[]; competitors: Set<string> }>();
  for (const attempt of run.attempts) {
    if (attempt.status !== "measured" || attempt.parsed === null) continue;
    const prompt = promptById.get(attempt.prompt_id);
    if (prompt === undefined) continue;
    // Get-or-create explicitly: the old `get(...) ?? {...}` created the
    // fallback, mutated it, and never stored it — the map stayed empty and
    // every intent read as unmeasured. This was the pre-FIX-4 bug.
    const existing = groups.get(prompt.intent_id);
    const group = existing ?? { samples: [], competitors: new Set<string>() };
    group.samples.push(attempt.parsed);
    for (const competitor of prompt.competitors) group.competitors.add(competitor);
    if (existing === undefined) {
      groups.set(prompt.intent_id, group);
    }
  }
  return new Map(
    [...groups.entries()].map(([intentId, group]) => [
      intentId,
      { samples: group.samples, competitors: [...group.competitors] } satisfies IntentRunSamples,
    ]),
  );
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

  return intentVoidRatesOfRun(run, promptSet);
}

/** The per-intent opportunity void of one resolved run + prompt set. */
export function intentVoidRatesOfRun(
  run: VisibilityRun,
  promptSet: VisibilityPromptSet,
): Map<string, number> {
  const voidRates = new Map<string, number>();
  for (const [intentId, group] of groupRunSamplesByIntent(run, promptSet)) {
    const voidPct = opportunityVoidPct(group.samples, group.competitors);
    if (voidPct !== null) {
      voidRates.set(intentId, voidPct);
    }
  }
  return voidRates;
}

/**
 * FIX-4 — the write-back measurement for one intent's slice of a run: the
 * Brand Visibility % (fl_RYLeL8Lm) over the intent's own samples, with the
 * v3 field rules' provenance — measurement_status "measured",
 * measurement_source naming the engines that produced the answers, and a
 * MeasurementProvenance carrying the run id, the engines and the run
 * window. null when the run measured nothing for the intent — absence is
 * never a zero, and the caller leaves the record's previous visibility
 * untouched.
 */
export function visibilityMeasurementOfIntent(
  run: VisibilityRun,
  group: IntentRunSamples,
  brand: string,
): {
  visibility_pct: number;
  measurement_source: string;
  measurement_provenance: {
    source: string;
    model_id: string;
    date_range: { from: string; to: string };
  };
} | null {
  if (group.samples.length === 0) {
    return null;
  }
  const pct = visibilityPct(group.samples, brand);
  if (pct === null) {
    return null;
  }
  // The engines whose calls produced measured samples — the measurement's
  // origin, in the v2 field's "gemini-2.5-pro / dataforseo" sense. The
  // run id is the producing source in the provenance block; the window is
  // the date range the underlying answers were collected in.
  const measuredEngines = [
    ...new Set(
      run.attempts
        .filter((attempt) => attempt.status === "measured")
        .map((attempt) => attempt.engine),
    ),
  ];
  const engineList = measuredEngines.length > 0 ? measuredEngines.join(",") : run.engines.map((engine) => engine.engine).join(",");
  return {
    visibility_pct: pct,
    measurement_source: engineList,
    measurement_provenance: {
      source: run.id,
      model_id: engineList,
      date_range: {
        from: run.windowStart,
        to: run.windowEnd ?? run.windowStart,
      },
    },
  };
}
