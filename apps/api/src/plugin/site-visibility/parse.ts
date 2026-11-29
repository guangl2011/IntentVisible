/**
 * Pure answer parsing (task todo_tYZCGQRd): one measured answer text plus
 * the brand/competitor context becomes the fl_tSemoW5N rubric fields —
 * Mentioned Y/N, Rank 0–3, Sentiment, Cited URLs, Competitors Mentioned.
 * Deterministic heuristics over the raw answer, documented inline; an
 * absent signal stays absent (null / empty), never a fabricated judgment.
 */

import type { ParsedSample, SampleSentiment } from "./types.js";

/** Positive framing markers (fl_tSemoW5N: praised for specific strengths). */
const POSITIVE_MARKERS = [
  "best",
  "top",
  "recommended",
  "recommend",
  "excellent",
  "reliable",
  "great",
  "leading",
  "trusted",
  "strong",
  "solid",
  "worth it",
  "stands out",
] as const;

/** Negative framing markers (fl_tSemoW5N: flagged for drawbacks/warnings). */
const NEGATIVE_MARKERS = [
  "however",
  "but ",
  "avoid",
  "concern",
  "issue",
  "problem",
  "complaint",
  "criticized",
  "beware",
  "risky",
  "unreliable",
  "overpriced",
  "downside",
] as const;

function countMarkers(text: string, markers: readonly string[]): number {
  let count = 0;
  for (const marker of markers) {
    let from = 0;
    for (;;) {
      const at = text.toLowerCase().indexOf(marker, from);
      if (at === -1) break;
      count += 1;
      from = at + marker.length;
    }
  }
  return count;
}

function firstBrandAt(text: string, brand: string): number {
  return text.toLowerCase().indexOf(brand.toLowerCase());
}

/**
 * Rank / prominence 0–3 (fl_tSemoW5N). The doc's rank is positional (top
 * recommendation vs top-3 group vs secondary mention); measured over a raw
 * answer text, position maps deterministically to how early the brand is
 * named: first quarter → 3, first half → 2, later → 1, absent → 0.
 */
export function prominenceRank(text: string, brand: string): 0 | 1 | 2 | 3 {
  const at = firstBrandAt(text, brand);
  if (at === -1) return 0;
  const fraction = at / Math.max(text.length, 1);
  if (fraction <= 0.25) return 3;
  if (fraction <= 0.5) return 2;
  return 1;
}

/**
 * Sentiment of the framing around the brand: positive and negative marker
 * counts over the sentence containing the first mention (falls back to the
 * whole answer when sentence splitting finds nothing). More positive than
 * negative markers → positive; more negative → negative; a tie → neutral.
 */
export function brandSentiment(text: string, brand: string): SampleSentiment | null {
  if (firstBrandAt(text, brand) === -1) return null;
  const sentences = text.split(/(?<=[.!?])\s+/);
  const sentence =
    sentences.find((part) => lowercaseIncludes(part, brand)) ?? text;
  const positive = countMarkers(sentence, POSITIVE_MARKERS);
  const negative = countMarkers(sentence, NEGATIVE_MARKERS);
  if (positive > negative) return "positive";
  if (negative > positive) return "negative";
  return "neutral";
}

function lowercaseIncludes(text: string, needle: string): boolean {
  return text.toLowerCase().includes(needle.toLowerCase());
}

/** Which monitored competitors the answer names, in monitored order. */
export function competitorsMentioned(text: string, competitors: readonly string[]): string[] {
  return competitors.filter((competitor) => lowercaseIncludes(text, competitor));
}

/**
 * Parses one measured answer. `brandDomain` (when the run knows the brand's
 * own domain) enables fl_tSemoW5N's brand-domain citation attribution.
 */
export function parseSample(
  answerText: string,
  context: { brand: string; competitors: readonly string[]; citedUrls?: readonly string[]; brandDomain?: string | null },
): ParsedSample {
  const brandMentioned = lowercaseIncludes(answerText, context.brand);
  const citedUrls = [...(context.citedUrls ?? [])];
  const brandDomainCited =
    typeof context.brandDomain === "string" &&
    citedUrls.some((url) => {
      try {
        return new URL(url).hostname.endsWith(context.brandDomain!.toLowerCase());
      } catch {
        return false;
      }
    });
  return {
    brand_mentioned: brandMentioned,
    rank: brandMentioned ? prominenceRank(answerText, context.brand) : 0,
    sentiment: brandMentioned ? brandSentiment(answerText, context.brand) : null,
    cited_urls: citedUrls,
    competitors_mentioned: competitorsMentioned(answerText, context.competitors),
    brand_domain_cited: brandDomainCited,
  };
}
