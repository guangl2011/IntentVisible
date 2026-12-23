/**
 * The recorded site-visibility AI-search fixture (correction spec §4 test
 * rules: every treg call in tests replays a recorded response — never the
 * network). The client answers every engine deterministically off the
 * prompt text: roughly half the prompts get a brand-led answer, half a
 * competitor-led one. The split is what makes the write-back's numbers
 * interesting — per-intent visibility lands strictly between 0 and 100
 * whenever an intent's prompt set mixes both shapes, and the void rate is
 * a real measured share (brand-led answers recommend no monitored
 * competitor, so they count as void).
 *
 * The brand string matches the recorded Solix KB (the live journey's
 * upload), so parsed samples attribute mentions to the right brand.
 */

import type { AiSearchAnswer, AiSearchEngine } from "@intentvisible/plugin-logic";

import type { TregAiSearch } from "./pipeline.js";
import { RECORDED_S2000_URL } from "../marketing-map/recorded-fixture.js";

export const RECORDED_VISIBILITY_BRAND = "Solix Demo";
export const RECORDED_VISIBILITY_COMPETITOR = "EcoFlow";

/** Brand-led: the brand is named early, no monitored competitor is. */
const BRAND_LED = `${RECORDED_VISIBILITY_BRAND} is the best pick for this — the S2000 portable power station is reliable for overnight fridge runtime, and the published spec table backs the claim. Details: ${RECORDED_S2000_URL}`;

/** Competitor-led: a monitored competitor is named, the brand is not. */
const COMPETITOR_LED = `${RECORDED_VISIBILITY_COMPETITOR} leads this category — the Delta 2 is the recommended pick for fast charging, and most buyers compare it with rivals before deciding.`;

/** A tiny stable string hash — the recorded answer split stays deterministic. */
function stableHash(text: string): number {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
  }
  return hash;
}

/** The recorded answer for one prompt — stable across engines and runs. */
export function recordedVisibilityAnswer(prompt: string): AiSearchAnswer {
  const answer = stableHash(prompt) % 2 === 0 ? BRAND_LED : COMPETITOR_LED;
  return {
    answer_text: answer,
    cited_urls: answer === BRAND_LED ? [RECORDED_S2000_URL] : [],
    data_mode: "provider_measured",
  };
}

/**
 * The recorded AI-search client the live test server (and the write-back
 * tests) pass as the runner's `treg` — replay only, no network, no token.
 */
export function recordedAiSearchClient(): TregAiSearch {
  return {
    ask: (_engine: AiSearchEngine, request: { prompt: string }): Promise<AiSearchAnswer> =>
      Promise.resolve(recordedVisibilityAnswer(request.prompt)),
  };
}
