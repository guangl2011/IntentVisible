/**
 * KB-adapted Stage A modeling (correction spec §4 T2): the plugin's
 * Marketing Map runs the same A.1 entity-resolution and A.2 persona
 * modeling passes as the pipeline, but over the Brand Knowledge base
 * markdown and the product-inventory pages instead of a fresh crawl's
 * extracted profiles. This module is the adapter between those inputs and
 * the existing passes — it adds NO new prompt: the prompt builders,
 * parsers, evidence validator and retry driver are stage-a/modeling.ts's
 * own, unchanged.
 *
 * The evidence registry is the KB's cited URLs plus the inventory run's
 * page URLs — the only URLs a claim may cite. Everything else (drop
 * events, assumption flags, the typed llm_unavailable/llm_invalid_output
 * failures) is the Stage A contract verbatim.
 */

import type { MarketingGraph } from "@intentvisible/core-schema";

import type { Clock } from "../clock.js";
import type { LlmAdapter, LlmRequest } from "../adapter.js";
import { DEFAULT_RETRY_OPTIONS, type RetryOptions } from "../generate.js";
import {
  buildEntityResolutionUserPrompt,
  buildPersonasUserPrompt,
  entityResolutionSystemPrompt,
  KB_PERSONA_CAP,
  parseEntityResolution,
  parseKbPersonasModeling,
  personasSystemPrompt,
  runModelingPass,
} from "./modeling.js";
import { StageAFailure } from "./llm.js";
import { buildKbMarketingGraph } from "./graph.js";
import type { StageADropEvent } from "./evidence.js";

/** The KB + inventory evidence the KB-adapted passes model over. */
export interface KbEvidenceInput {
  /** The Brand Knowledge base markdown, evidence citations included. */
  kbMarkdown: string;
  /** The KB's brand name (from the "# Brand Profile" heading). */
  brandName: string;
  /**
   * The latest product-inventory run's pages — titles, URLs and the
   * recorded classification evidence. Empty when no inventory exists:
   * modeling proceeds without it (a typed warning upstream).
   */
  inventoryPages: Array<{
    url: string;
    title: string | null;
    classification: string;
    evidence: Array<{ kind: string; detail: string }>;
  }>;
}

/** The URLs a KB document cites — the same "(evidence: url)" markers the KB surface writes. */
export function extractKbUrls(markdown: string): string[] {
  const urls: string[] = [];
  for (const match of markdown.matchAll(/https?:\/\/[^\s)\]]+/g)) {
    urls.push(match[0].replace(/[.,;]$/, ""));
  }
  return urls;
}

/**
 * The evidence registry: every URL a claim may cite — the KB's cited URLs
 * plus the inventory run's page URLs. Deduplicated, order-preserving.
 */
export function kbEvidenceRegistry(input: KbEvidenceInput): ReadonlySet<string> {
  const registry = new Set<string>(extractKbUrls(input.kbMarkdown));
  for (const page of input.inventoryPages) {
    registry.add(page.url);
  }
  return registry;
}

/**
 * Serializes the KB + inventory into the evidence block the modeling
 * prompts show. The KB markdown is already evidence-cited prose (the
 * brand-knowledge pipeline's own output); inventory pages follow the
 * PAGE-block shape the crawl digests use, headed by their URL — the only
 * URLs the model may cite. Deterministic: KB first, then inventory pages
 * in run order.
 */
export function serializeKbEvidence(input: KbEvidenceInput): string {
  const blocks: string[] = [
    `BRAND KNOWLEDGE BASE (evidence-cited; cite only URLs it names or the PAGE URLs below):`,
    input.kbMarkdown.trim(),
  ];
  for (const page of input.inventoryPages) {
    const evidence = page.evidence.map((item) => `${item.kind}: ${item.detail}`).join("; ");
    blocks.push(
      [
        `PAGE ${page.url}`,
        page.title === null ? "" : `Title: ${page.title}`,
        `Classification: ${page.classification}`,
        evidence === "" ? "" : `Evidence: ${evidence}`,
      ]
        .filter((line) => line !== "")
        .join("\n"),
    );
  }
  return blocks.join("\n\n");
}

/** The KB-adapted pass deps — the same shape the pipeline passes use. */
export interface KbStageADeps {
  adapter: LlmAdapter;
  clock: Clock;
  retry?: Partial<RetryOptions>;
}

export interface KbStageAInput {
  brandId: string;
  brandName: string;
  /** FIX-7: the resolved display name stored on the graph's brand_name. */
  brandDisplayName?: string;
  country: string;
  language: string;
  /** Bumped per materially new map; 1 on first generation. */
  graphVersion: number;
  generatedAt: string;
  evidence: KbEvidenceInput;
}

/** Every reason the KB-adapted Stage A can fail with — the Stage A set, minus the crawl-only reasons. */
export type KbStageAFailureReason =
  | "llm_unavailable"
  | "llm_invalid_output"
  | "modeling_empty"
  | "graph_invalid";

export type KbStageAOutcome =
  | { ok: true; graph: MarketingGraph; dropped: StageADropEvent[]; model: string }
  | { ok: false; reason: KbStageAFailureReason; detail: string; dropped: StageADropEvent[] };

function outcomeFromStageAFailure(error: StageAFailure): KbStageAOutcome {
  return {
    ok: false,
    reason: error.reason === "llm_unavailable" ? "llm_unavailable" : "llm_invalid_output",
    detail: error.detail,
    dropped: [],
  };
}

async function runKbPass<T>(
  deps: KbStageADeps,
  request: LlmRequest,
  registry: ReadonlySet<string>,
  runParse: (text: string, registry: ReadonlySet<string>) => T,
): Promise<{ result: T; model: string } | { failure: KbStageAOutcome }> {
  const retry: RetryOptions = { ...DEFAULT_RETRY_OPTIONS, ...deps.retry };
  try {
    return await runModelingPass(
      { adapter: deps.adapter, clock: deps.clock, retry },
      request,
      runParse,
      registry,
    );
  } catch (error) {
    if (error instanceof StageAFailure) {
      return { failure: outcomeFromStageAFailure(error) };
    }
    throw error;
  }
}

/**
 * Runs the KB-adapted Stage A: A.1 entity resolution over the KB, then
 * A.2 persona/scenario modeling with the resolved value proposition and
 * competitor set, then graph assembly. Intent topics are NOT emitted: a
 * graph topic needs a measured (or spot-checked) gap and a derived
 * priority, and no measurement exists at this step — an empty topic set
 * is the truthful output, never a fabricated score.
 */
export async function runKbStageA(input: KbStageAInput, deps: KbStageADeps): Promise<KbStageAOutcome> {
  const registry = kbEvidenceRegistry(input.evidence);
  const evidence = serializeKbEvidence(input.evidence);
  const dropped: StageADropEvent[] = [];

  // --- A.1 entity resolution over the KB evidence ---
  const entityPass = await runKbPass(
    deps,
    {
      system: entityResolutionSystemPrompt(),
      user: buildEntityResolutionUserPrompt({
        brandName: input.brandName,
        country: input.country,
        language: input.language,
        evidence,
      }),
      temperature: 0,
    },
    registry,
    (text, reg) => parseEntityResolution(text, reg),
  );
  if ("failure" in entityPass) {
    return entityPass.failure;
  }
  dropped.push(...entityPass.result.dropped);

  // --- A.2 persona/scenario modeling, seeded with the resolved entity ---
  const personasPass = await runKbPass(
    deps,
    {
      system: personasSystemPrompt(),
      user: buildPersonasUserPrompt({
        brandName: input.brandName,
        country: input.country,
        language: input.language,
        valueProposition: entityPass.result.entity.value_proposition.text,
        competitorNames: entityPass.result.entity.competitors.map((competitor) => competitor.name),
        personaCap: KB_PERSONA_CAP,
        evidence,
      }),
      temperature: 0,
    },
    registry,
    (text, reg) => parseKbPersonasModeling(text, reg),
  );
  if ("failure" in personasPass) {
    return personasPass.failure;
  }
  dropped.push(...personasPass.result.dropped);

  if (personasPass.result.personas.length === 0) {
    return {
      ok: false,
      reason: "modeling_empty",
      detail:
        "no persona survived evidence validation — every modeled persona lost a required PSI field or cited outside the KB/crawl registry",
      dropped,
    };
  }

  const graph = buildKbMarketingGraph({
    brandId: input.brandId,
    brandName: input.brandName,
    brandDisplayName: input.brandDisplayName,
    graphVersion: input.graphVersion,
    generatedAt: input.generatedAt,
    entityModel: entityPass.model,
    modelingModel: personasPass.model,
    entity: entityPass.result.entity,
    personas: personasPass.result.personas,
  });
  if (!graph.ok) {
    return { ok: false, reason: "graph_invalid", detail: graph.detail, dropped };
  }
  return { ok: true, graph: graph.graph, dropped: [...dropped, ...graph.dropped], model: personasPass.model };
}
