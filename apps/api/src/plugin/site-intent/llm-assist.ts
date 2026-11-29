/**
 * LLM-assisted matching through the existing provider adapter
 * (`LlmAdapter` from @intentvisible/intent-engine — the same seam the
 * Brand Knowledge pipeline uses, temperature 0, one call per run).
 *
 * The assist never invents candidates: the model only re-ranks and
 * annotates the deterministic matcher's candidate pages, its output is
 * zod-validated, any URL it names outside the candidate set is dropped,
 * and an intent the response omits keeps its deterministic record. The
 * output is therefore deterministic per input model behavior and can
 * never name a page the inventory did not observe.
 */

import { z } from "zod";

import { LlmError, type LlmAdapter, type LlmRequest } from "@intentvisible/intent-engine";

import type {
  IntentMatchRecord,
  MatchEvidence,
  MatchRationale,
  PageMatch,
  SiteIntentMatchInput,
} from "./types.js";
import { matchIntentsToPages, MAX_MATCHES_PER_INTENT } from "./matcher.js";

/** How many intents one assist call may carry — maps are small; this is a guard. */
export const MAX_LLM_INTENTS = 20;

/**
 * The assist prompt: the model sees each intent's map context and the
 * deterministic candidate pages (with their recorded evidence) and must
 * return, per intent, the matching pages with a three-part evidence
 * rationale. Pages not listed as candidates are forbidden; an intent
 * with no fitting page must return an empty matches array.
 */
export function buildMatchLlmRequest(input: SiteIntentMatchInput, candidates: {
  url: string;
  title: string | null;
  evidence: Array<{ kind: string; detail: string }>;
}[]): LlmRequest {
  const intents = input.graph.intents.slice(0, MAX_LLM_INTENTS).map((intent) => {
    const scenario = input.graph.scenarios.find((s) => s.scenario_id === intent.scenario_id);
    const persona = input.graph.personas.find((p) => p.persona_id === scenario?.persona_id);
    return {
      intent_id: intent.intent_id,
      intent_name: intent.name,
      core_need: intent.core_need,
      scenario: scenario === undefined ? null : { name: scenario.name, key_constraint: scenario.key_constraint ?? null },
      persona: persona === undefined ? null : { name: persona.name, core_role: persona.core_role },
    };
  });

  const pages = candidates.map((page) => ({
    url: page.url,
    title: page.title,
    evidence: page.evidence.map((item) => `${item.kind}: ${item.detail}`),
  }));

  return {
    system:
      "You are an e-commerce intent-to-page matcher. For each search intent, choose the product landing pages " +
      "that genuinely serve it, ranked best first, and justify each choice only with the recorded evidence " +
      "provided. Never invent a page, URL, or product fact. If no candidate page serves an intent, return an " +
      "empty matches array for it — an unmatched intent is a real optimization gap, never a forced match. " +
      'Answer with strict JSON: {"matches": [{"intent_id": "...", "matches": [{"url": "...", "rationale": ' +
      '{"product_alignment": "...", "persona_fit": "...", "scenario_fit": "..."}}]}]}.',
    user: JSON.stringify({ intents, candidate_pages: pages }),
    temperature: 0,
    max_output_tokens: 4096,
  };
}

const LlmAssistResponseSchema = z.object({
  matches: z
    .array(
      z.strictObject({
        intent_id: z.string().min(1),
        matches: z
          .array(
            z.strictObject({
              url: z.string().min(1),
              rationale: z.strictObject({
                product_alignment: z.string().min(1),
                persona_fit: z.string().min(1),
                scenario_fit: z.string().min(1),
              }),
            }),
          )
          .max(MAX_MATCHES_PER_INTENT),
      }),
    )
    .max(MAX_LLM_INTENTS),
});

export type LlmAssistFailure =
  | { reason: "llm_unavailable"; detail: string }
  | { reason: "llm_invalid_output"; detail: string };

/**
 * Runs the assist: deterministic candidates first, then one LLM pass that
 * re-ranks and annotates. Deterministic records are the base layer, so a
 * response that omits an intent leaves that intent deterministically
 * matched (or honestly unmatched) rather than silently dropped.
 */
export async function llmAssistedRecords(
  adapter: LlmAdapter,
  input: SiteIntentMatchInput,
): Promise<{ ok: true; intents: IntentMatchRecord[] } | { ok: false; failure: LlmAssistFailure }> {
  const deterministic = matchIntentsToPages(input);
  const candidates = input.inventory.pages
    .filter((page) => page.classification === "product_landing_page" || page.classification === "likely_product")
    .map((page) => ({ url: page.url, title: page.title, evidence: page.evidence }));

  const candidateUrls = new Set(candidates.map((page) => page.url));
  const request = buildMatchLlmRequest(input, candidates);

  let text: string;
  try {
    const response = await adapter.complete(request);
    text = response.text;
  } catch (error) {
    if (error instanceof LlmError) {
      return { ok: false, failure: { reason: "llm_unavailable", detail: `${error.reason}: ${error.message}` } };
    }
    return { ok: false, failure: { reason: "llm_unavailable", detail: error instanceof Error ? error.message : String(error) } };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(text));
  } catch {
    return { ok: false, failure: { reason: "llm_invalid_output", detail: "the LLM response was not valid JSON" } };
  }
  const validated = LlmAssistResponseSchema.safeParse(parsed);
  if (!validated.success) {
    const issue = validated.error.issues[0];
    return {
      ok: false,
      failure: {
        reason: "llm_invalid_output",
        detail: issue === undefined ? validated.error.message : `${issue.path.map(String).join(".")}: ${issue.message}`,
      },
    };
  }

  // Merge: the deterministic record is the base; the LLM's proposal for an
  // intent replaces it only when every URL it names is a real candidate.
  const proposalsById = new Map(validated.data.matches.map((entry) => [entry.intent_id, entry]));
  const intents = deterministic.map((record) => {
    const proposal = proposalsById.get(record.intent_id);
    if (proposal === undefined) {
      return record;
    }
    const usable = proposal.matches.filter((match) => candidateUrls.has(match.url));
    if (usable.length === 0) {
      return { ...record, status: "unmatched" as const, matches: [] };
    }
    const deterministicScores = new Map(record.matches.map((match) => [match.url, match.score]));
    const matches: PageMatch[] = usable.map((match, index) => {
      const evidence: MatchEvidence[] =
        candidates
          .find((page) => page.url === match.url)
          ?.evidence.map((item) => ({ kind: item.kind, detail: item.detail })) ?? [];
      return {
        url: match.url,
        title: candidates.find((page) => page.url === match.url)?.title ?? null,
        rank: index + 1,
        // The deterministic overlap score rides along as the numeric
        // strength; the LLM owns the ordering and the rationale.
        score: deterministicScores.get(match.url) ?? 0,
        rationale: match.rationale satisfies MatchRationale,
        evidence,
      };
    });
    return { ...record, status: "matched" as const, matches };
  });

  return { ok: true, intents };
}

function stripCodeFence(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  return (fenced?.[1] ?? text).trim();
}
