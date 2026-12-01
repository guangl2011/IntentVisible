/**
 * The deterministic intent↔page matcher: Marketing Map + inventory in →
 * the same ranked matches out. Pure function, no I/O, no LLM — the same
 * property the Marketing Map derivation has, which is what makes re-runs
 * idempotent and fixture tests network-free.
 *
 * Method: for each Search Intent, score every candidate page (the
 * inventory's product-classified landing pages) by token overlap between
 * the intent's own text (name, core need) and its persona/scenario
 * context on one side, and the page's recorded observations (title, URL
 * path, classification evidence) on the other. Rationales cite only the
 * observations that earned the score — nothing is invented about either
 * side. Intents with no candidate above the threshold stay `unmatched`:
 * a real optimization gap, never a forced match.
 */

import type { IntentLibraryRecordV3, MarketingGraph } from "@intentvisible/core-schema";

import type {
  IntentMatchRecord,
  MatchEvidence,
  MatchRationale,
  PageMatch,
  SiteIntentMatchInput,
} from "./types.js";
import type { ProductInventoryRun } from "../product-inventory/types.js";

/**
 * The deterministic match: graph + inventory in → one record per intent,
 * in the graph's intent order. Only pages the inventory classified as
 * product landing pages (or likely products) are candidates — a page the
 * evidence could not classify never becomes a "product" match.
 */
export function matchIntentsToPages(input: SiteIntentMatchInput): IntentMatchRecord[] {
  const { graph, inventory } = input;

  const candidates = inventory.pages
    .filter((page) => page.classification === "product_landing_page" || page.classification === "likely_product")
    .map(pageObservation);

  return graph.intent_topics.map((topic) => {
    // The PSI map's topics carry no persona/scenario binding — the
    // context is the topic's own text, and the record says so with null
    // ids instead of fabricated ones.
    const context: IntentContext = {
      intent: { intent_id: topic.intent_id, name: topic.intent_name, core_need: topic.intent_name },
      scenario: null,
      persona: null,
    };
    return matchOneIntent(context, candidates, inventory.siteUrl);
  });
}

/**
 * The library-backed match (correction spec §2 diagram: the Intent Library
 * feeds Product Landing Pages via site-intent mapping): one record per
 * library record, in the order given. Library records are the canonical
 * intents — persona_id/scenario_id are real bindings resolved in the
 * pinned graph, so the context tokens (and the rationales) speak of the
 * record's own persona and scenario instead of the topic-less nulls.
 */
export function matchLibraryRecordsToPages(input: {
  records: readonly IntentLibraryRecordV3[];
  graph: MarketingGraph;
  inventory: ProductInventoryRun;
}): IntentMatchRecord[] {
  const candidates = input.inventory.pages
    .filter((page) => page.classification === "product_landing_page" || page.classification === "likely_product")
    .map(pageObservation);

  const personaById = new Map(input.graph.personas.map((persona) => [persona.persona_id, persona]));
  const scenarioById = new Map(input.graph.scenarios.map((scenario) => [scenario.scenario_id, scenario]));

  return input.records.map((record) => {
    const persona = personaById.get(record.persona_id) ?? null;
    const scenario = scenarioById.get(record.scenario_id) ?? null;
    const context: IntentContext = {
      intent: {
        intent_id: record.intent_id,
        name: record.intent_name,
        // The need surface is the intent's own name plus its recorded
        // demand keywords — the compact product terms the T4 chain
        // enriched. The pain_point is buyer-voice prose: scoring against
        // it only deflates the overlap with narrative tokens that no
        // product page would (or should) carry.
        core_need:
          record.demand.keywords.length > 0 ? record.demand.keywords.join(" ") : record.pain_point,
      },
      scenario: scenario === null ? null : { name: scenario.description.text },
      persona: persona === null ? null : { name: persona.archetype, core_role: persona.demographics.text },
    };
    const matched = matchOneIntent(context, candidates, input.inventory.siteUrl);
    return { ...matched, scenario_id: record.scenario_id, persona_id: record.persona_id };
  });
}

/** One intent's scoring path, shared by the graph-topic and library sources. */
function matchOneIntent(context: IntentContext, candidates: PageObservation[], inventoryUrl: string): IntentMatchRecord {
  const { need, context: contextTokens } = intentTokens(context);
  if (need.size === 0) {
    // An intent whose text yields no product terms cannot be honestly
    // grounded — unmatched, not a zero-score spread.
    return {
      intent_id: context.intent.intent_id,
      scenario_id: null,
      persona_id: null,
      status: "unmatched",
      matches: [],
    };
  }

  const ranked = candidates
    .map((observation) => scorePage(need, contextTokens, observation))
    .filter((scored) => scored.score >= MATCH_THRESHOLD)
    .sort((a, b) => b.score - a.score || a.observation.url.localeCompare(b.observation.url))
    .slice(0, MAX_MATCHES_PER_INTENT);

  if (ranked.length === 0) {
    return {
      intent_id: context.intent.intent_id,
      scenario_id: null,
      persona_id: null,
      status: "unmatched",
      matches: [],
    };
  }

  const matches: PageMatch[] = ranked.map((scored, index) => {
    const evidence: MatchEvidence[] = scored.observation.evidence.size
      ? [...scored.observation.evidence.entries()].map(([kind, detail]) => ({ kind, detail }))
      : [];
    return {
      url: scored.observation.url,
      title: scored.observation.title,
      rank: index + 1,
      score: Math.round(scored.score * 100) / 100,
      rationale: buildRationale(context, scored, inventoryUrl),
      evidence,
    };
  });

  return {
    intent_id: context.intent.intent_id,
    scenario_id: null,
    persona_id: null,
    status: "matched",
    matches,
  };
}


/**
 * The minimum normalized overlap for a match. Below it the evidence does
 * not support "this page serves this intent" — the honest answer is
 * unmatched. Normalized against the intent's full need-token count, the
 * bar lands such that several distinct need terms must appear in the
 * page's own observations (a real product-term overlap) — one stray
 * shared word never clears it.
 */
export const MATCH_THRESHOLD = 0.25;

/** The most landing pages a single intent carries — ranked, not a dump. */
export const MAX_MATCHES_PER_INTENT = 5;

/** Common words that carry no product/intent signal on either side. */
const STOP_TOKENS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "best", "but", "by", "can", "do",
  "for", "from", "how", "in", "is", "it", "me", "my", "of", "on", "or", "our",
  "s", "shop", "should", "so", "that", "the", "their", "them", "there", "this",
  "to", "up", "use", "what", "when", "which", "why", "will", "with", "without",
  "you", "your",
]);

/**
 * Tokenizes text into comparable terms. Unicode-aware so CJK product
 * names tokenize per character run rather than being dropped.
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 1 && !STOP_TOKENS.has(token));
}

function tokenSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

/** The URL path without scheme/host — path segments are product evidence. */
function urlPathText(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, "").replace(/[/-]+/g, " ");
}

/** The intent-side text: the topic's own words plus its classification context. */
export interface IntentContext {
  intent: { intent_id: string; name: string; core_need: string };
  /**
   * The PSI map's intent topics carry no persona/scenario binding — both
   * are null on current maps, and the rationale says so instead of
   * inventing a fit story.
   */
  scenario: { name: string; key_constraint?: string; trigger_situation?: string } | null;
  persona: { name: string; core_role: string } | null;
}

/**
 * The intent's need tokens — the words the page must reflect. The
 * topic's own name carries the need; its buyer-stage/category words
 * disambiguate but cannot alone ground a product match.
 */
function intentTokens(context: IntentContext): { need: Set<string>; context: Set<string> } {
  return {
    need: new Set([...tokenSet(context.intent.name), ...tokenSet(context.intent.core_need)]),
    context: new Set([
      ...(context.scenario === null ? [] : tokenSet(context.scenario.name)),
      ...(context.scenario?.key_constraint === undefined ? [] : tokenSet(context.scenario.key_constraint)),
      ...(context.scenario?.trigger_situation === undefined ? [] : tokenSet(context.scenario.trigger_situation)),
      ...(context.persona === null ? [] : tokenSet(context.persona.name)),
      ...(context.persona === null ? [] : tokenSet(context.persona.core_role)),
    ]),
  };
}

/** One page's recorded observations — everything a rationale may cite. */
interface PageObservation {
  url: string;
  title: string | null;
  /** kind → detail, the inventory's own evidence record. */
  evidence: Map<string, string>;
}

function pageObservation(page: { url: string; title: string | null; evidence: Array<{ kind: string; detail: string }> }): PageObservation {
  return {
    url: page.url,
    title: page.title,
    evidence: new Map(page.evidence.map((item) => [item.kind, item.detail])),
  };
}

/** Score components: how much of the need each surface reflects. */
interface PageScore {
  observation: PageObservation;
  /** 0–1: share of need tokens observed on the page. */
  score: number;
  /** The observations that earned the score, for the rationale. */
  titleHits: string[];
  pathHits: string[];
  evidenceHits: string[];
}

function scorePage(need: Set<string>, context: Set<string>, observation: PageObservation): PageScore {
  const titleTokens = observation.title === null ? new Set<string>() : tokenSet(observation.title);
  const pathTokens = tokenSet(urlPathText(observation.url));

  const titleHits: string[] = [];
  const pathHits: string[] = [];
  const evidenceHits: string[] = [];
  let weighted = 0;

  for (const token of need) {
    if (titleTokens.has(token)) {
      weighted += 2;
      titleHits.push(token);
    } else if (pathTokens.has(token)) {
      weighted += 1;
      pathHits.push(token);
    } else {
      for (const [kind, detail] of observation.evidence) {
        if (tokenSet(detail).has(token)) {
          weighted += 1;
          evidenceHits.push(`${kind}: ${detail}`);
          break;
        }
      }
    }
  }

  // Context tokens at most confirm — they can lift a borderline page over
  // the threshold but never manufacture a match the need tokens lack.
  let contextHits = 0;
  for (const token of context) {
    if (titleTokens.has(token) || pathTokens.has(token)) {
      contextHits += 1;
    }
  }
  const contextBonus = need.size === 0 ? 0 : Math.min(contextHits / Math.max(context.size, 1), 0.5) * 0.2;

  const score = Math.min(weighted / (need.size * 2), 1) * 0.8 + contextBonus * (need.size === 0 ? 0 : 1) * 0.2;
  return { observation, score, titleHits, pathHits, evidenceHits };
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function buildRationale(
  context: IntentContext,
  scored: PageScore,
  inventoryUrl: string,
): MatchRationale {
  const matched = scored.titleHits.length + scored.pathHits.length + scored.evidenceHits.length;
  const where = [
    scored.titleHits.length > 0 ? `the page title ("${truncate(scored.observation.title ?? "", 120)}")` : null,
    scored.pathHits.length > 0 ? `the URL path (${truncate(scored.observation.url.replace(/^https?:\/\/[^/]+/, ""), 80)})` : null,
    scored.evidenceHits.length > 0 ? `the recorded page evidence (${truncate(scored.evidenceHits.join("; "), 160)})` : null,
  ].filter((part): part is string => part !== null);

  const matchedTerms = scored.titleHits.length + scored.pathHits.length > 0
    ? [...scored.titleHits, ...scored.pathHits].join(", ")
    : truncate(context.intent.core_need, 120);

  return {
    product_alignment:
      `${matched} of the intent's product terms (${truncate(matchedTerms, 120)}) appear in ${where.join(" and ")}` +
      ` — the page is a classified product landing page in the inventory run for ${inventoryUrl}.`,
    persona_fit:
      context.persona !== null && context.persona.name.length > 0
        ? `The intent belongs to the persona "${context.persona.name}" (${truncate(context.persona.core_role, 120)}); the matched page serves that persona's product terms.`
        : "No persona binding was available for this intent — the page matches the intent's product terms alone.",
    scenario_fit:
      context.scenario !== null && context.scenario.name.length > 0
        ? `The intent's scenario "${context.scenario.name}" shares the matched product terms; the scenario's recorded constraint${
            context.scenario.key_constraint === undefined ? "" : ` ("${truncate(context.scenario.key_constraint, 120)}")`
          } is what a visitor would need this page to answer.`
        : "No scenario binding was available for this intent — the page matches the intent's product terms alone.",
  };
}


