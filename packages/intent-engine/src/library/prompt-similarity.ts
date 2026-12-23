/**
 * Token-set Jaccard similarity for prompt texts (FIX-5, correction spec
 * §4 T5): the shop-wide near-duplicate bar — any two prompts of the same
 * funnel stage must stay under 0.9 similarity, at generation time (the
 * validator feeds a violation into the retry) and in the projected set
 * (the library-projection acceptance test, kept as a regression guard).
 * One implementation for both, so the two can never drift.
 */

/** The spec-T5 near-duplicate bar: similarity at or above this fails. */
export const PROMPT_SIMILARITY_THRESHOLD = 0.9;

/**
 * Lowercase word tokens, deduplicated — apostrophes kept ("i'm" is one
 * token, matching the projection test's original tokenizer).
 */
export function promptTokens(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean));
}

/** Jaccard similarity of two texts' token sets; 0 when either side is empty. */
export function tokenJaccardSimilarity(a: string, b: string): number {
  const left = promptTokens(a);
  const right = promptTokens(b);
  if (left.size === 0 || right.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) {
      intersection += 1;
    }
  }
  return intersection / (left.size + right.size - intersection);
}
