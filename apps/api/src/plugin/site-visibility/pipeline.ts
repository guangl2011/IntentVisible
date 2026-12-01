/**
 * The site-visibility pipelines (task todo_tYZCGQRd): prompt-set generation
 * (synchronous, deterministic, idempotent — the Marketing Map pattern) and
 * the monitoring runner (async job — the analyze/Brand Knowledge pattern:
 * 202 with a job id, InProcessQueue, terminal statuses, typed failures).
 *
 * The runner never fabricates: an engine the treg catalog does not serve is
 * recorded `unsupported` with a typed reason, an engine call that fails or
 * serves no answer records a `no_data` attempt with the cause, and neither
 * ever becomes a zero or a guessed answer.
 */

import { randomUUID } from "node:crypto";

import {
  AI_SEARCH_ENGINE_TOOLS,
  type AiSearchAnswer,
  type AiSearchEngine,
  TregInvalidResponseError,
  TregRateLimitedError,
  TregUnavailableError,
} from "@intentvisible/plugin-logic";

import type { Clock } from "@intentvisible/url-extractor";
import type { AnalyzeQueue } from "../../queue.js";

import { parseSample } from "./parse.js";
import { generatePrompts } from "./generate.js";
import type {
  VisibilityPromptSetStore,
  VisibilityRunStore,
} from "./store.js";
import type {
  EngineSupport,
  RunAttempt,
  VisibilityPrompt,
  VisibilityPromptSet,
  VisibilityRun,
} from "./types.js";

/** The Marketing Map read seam — the DrizzleMarketingMapStore.current shape. */
import type { StoredMarketingMapEntry } from "../marketing-map/graph.js";

export type MarketingMapReader = (shopId: string) => Promise<StoredMarketingMapEntry | null>;

/** The seam the real TregAiSearchClient satisfies; tests script a fake. */
export type TregAiSearch = {
  ask(engine: AiSearchEngine, request: { prompt: string }): Promise<AiSearchAnswer>;
};

export const VISIBILITY_PROMPT_PROVENANCE = "generated_from_kb" as const;
export const VISIBILITY_RUN_PROVENANCE = "treg_measured" as const;

export interface VisibilityPromptsPipelineDeps {
  promptSetStore: VisibilityPromptSetStore;
  readMarketingMap: MarketingMapReader;
  clock: Clock;
  log?: (event: string) => void;
}

export type VisibilityPromptsOutcome =
  | { ok: true; set: VisibilityPromptSet; generated: boolean }
  | { ok: false; reason: "map_missing" | "intents_empty" | "intent_unknown"; detail: string };

/** The material content of a prompt set — two equal keys make generation idempotent. */
export function promptSetContentKey(prompts: readonly VisibilityPrompt[], language: string): string {
  return JSON.stringify({ language, prompts });
}

export class VisibilityPromptsPipeline {
  private readonly promptSetStore: VisibilityPromptSetStore;
  private readonly readMarketingMap: MarketingMapReader;
  private readonly clock: Clock;
  private readonly log: (event: string) => void;

  constructor(deps: VisibilityPromptsPipelineDeps) {
    this.promptSetStore = deps.promptSetStore;
    this.readMarketingMap = deps.readMarketingMap;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
  }

  async current(shopId: string): Promise<VisibilityPromptSet | null> {
    return await this.promptSetStore.current(shopId);
  }

  /**
   * Generates (or idempotently returns) the shop's prompt set. Deterministic
   * derivation over the map: the same map + brand + competitors + language
   * returns the stored set untouched — no new version, no new row.
   */
  async generate(input: {
    shopId: string;
    brand: string;
    competitors: string[];
    language: string;
    intentIds?: string[];
  }): Promise<VisibilityPromptsOutcome> {
    const mapEntry = await this.readMarketingMap(input.shopId);
    if (mapEntry === null) {
      return {
        ok: false,
        reason: "map_missing",
        detail: "no marketing map for this shop yet — generate one from the brand knowledge base first",
      };
    }
    if (mapEntry.map.kind === "legacy") {
      // A stored pre-T2 map: never templated from — regeneration is the repair.
      return {
        ok: false,
        reason: "map_missing",
        detail:
          "the stored marketing map is in the retired format — regenerate it from the brand knowledge base first",
      };
    }

    const derived = generatePrompts({
      graph: mapEntry.map.graph,
      brand: input.brand,
      competitors: input.competitors,
      language: input.language,
      ...(input.intentIds !== undefined ? { intentIds: input.intentIds } : {}),
    });
    if (!derived.ok) {
      return derived;
    }

    const currentEntry = await this.promptSetStore.current(input.shopId);
    const derivedKey = promptSetContentKey(derived.prompts, input.language);
    if (currentEntry !== null && promptSetContentKey(currentEntry.prompts, currentEntry.language) === derivedKey) {
      return { ok: true, set: currentEntry, generated: false };
    }

    const set: VisibilityPromptSet = {
      id: `vps_${randomUUID()}`,
      shopId: input.shopId,
      version: await this.promptSetStore.nextVersion(input.shopId),
      provenance: VISIBILITY_PROMPT_PROVENANCE,
      mapId: mapEntry.id,
      mapVersion: mapEntry.version,
      language: input.language,
      prompts: derived.prompts,
      createdAt: this.clock.isoNow(),
    };
    await this.promptSetStore.save(set);
    this.log(
      `visibility prompt set generated for ${input.shopId}: version ${set.version}, ${set.prompts.length} prompts from map ${set.mapId} v${set.mapVersion}`,
    );
    return { ok: true, set, generated: true };
  }
}

export interface VisibilityRunPipelineDeps {
  promptSetStore: VisibilityPromptSetStore;
  runStore: VisibilityRunStore;
  treg: TregAiSearch;
  queue: AnalyzeQueue;
  clock: Clock;
  log?: (event: string) => void;
}

/** fl_RYLeL8Lm monitoring setup: same prompt ≥ 2 runs per engine (drift denoise). */
export const MIN_ATTEMPTS = 2;
export const MAX_ATTEMPTS = 5;
export const DEFAULT_ATTEMPTS = 2;

export type VisibilityRunStartOutcome =
  | { ok: true; run: VisibilityRun }
  | { ok: false; reason: "prompts_missing" | "job_conflict"; detail: string };

export class VisibilityRunPipeline {
  private readonly promptSetStore: VisibilityPromptSetStore;
  private readonly runStore: VisibilityRunStore;
  private readonly treg: TregAiSearch;
  private readonly queue: AnalyzeQueue;
  private readonly clock: Clock;
  private readonly log: (event: string) => void;

  constructor(deps: VisibilityRunPipelineDeps) {
    this.promptSetStore = deps.promptSetStore;
    this.runStore = deps.runStore;
    this.treg = deps.treg;
    this.queue = deps.queue;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
  }

  /**
   * The engine support record for one run. Every engine requested must be a
   * catalog-verified treg tool; anything else is `unsupported` with a typed
   * reason — never silently dropped, never simulated.
   */
  engineSupport(requested: readonly string[]): EngineSupport[] {
    const catalogued = Object.keys(AI_SEARCH_ENGINE_TOOLS) as AiSearchEngine[];
    return requested.map((engine) => {
      const tool = (AI_SEARCH_ENGINE_TOOLS as Record<string, { toolId: string }>)[engine];
      if (tool !== undefined && catalogued.includes(engine as AiSearchEngine)) {
        return { engine, tool_id: tool.toolId, status: "supported" as const, reason: null };
      }
      return {
        engine,
        tool_id: null,
        status: "unsupported" as const,
        reason: "no treg.to tool for this engine — the runner records no data for it, never simulated results",
      };
    });
  }

  /**
   * Creates the run in `queued` state and hands execution to the queue —
   * returns immediately, like the analyze endpoints. Refuses while another
   * run still holds the shop's write path.
   */
  async start(input: {
    shopId: string;
    engines?: string[];
    attempts?: number;
    brandDomain?: string | null;
  }): Promise<VisibilityRunStartOutcome> {
    const promptSet = await this.promptSetStore.current(input.shopId);
    if (promptSet === null || promptSet.prompts.length === 0) {
      return {
        ok: false,
        reason: "prompts_missing",
        detail: "no visibility prompt set for this shop yet — run prompts/generate first",
      };
    }
    const active = await this.runStore.activeForShop(input.shopId);
    if (active !== null) {
      return {
        ok: false,
        reason: "job_conflict",
        detail: `run ${active.id} is still ${active.status} for this shop — one run at a time`,
      };
    }

    const requested = input.engines ?? (Object.keys(AI_SEARCH_ENGINE_TOOLS) as AiSearchEngine[]);
    const now = this.clock.isoNow();
    const run: VisibilityRun = {
      id: `vrn_${randomUUID()}`,
      shopId: input.shopId,
      version: await this.runStore.nextVersion(input.shopId),
      promptSetId: promptSet.id,
      promptSetVersion: promptSet.version,
      status: "queued",
      provenance: VISIBILITY_RUN_PROVENANCE,
      engines: this.engineSupport(requested),
      attempts: [],
      windowStart: now,
      windowEnd: null,
      brandDomain: input.brandDomain ?? null,
      error: null,
      createdAt: now,
    };
    await this.runStore.save(run);
    this.queue.enqueue(() => this.execute(run, promptSet, input));
    return { ok: true, run };
  }

  /**
   * Executes the run: every supported engine × prompt × attempts, each
   * answer parsed into the fl_tSemoW5N rubric fields. Failures are typed
   * attempt records (no_data), not thrown — a failed engine never fails
   * the whole run. Updates the row as it goes so partial progress reads.
   */
  private async execute(
    queued: VisibilityRun,
    promptSet: VisibilityPromptSet,
    input: { attempts?: number; brandDomain?: string | null },
  ): Promise<void> {
    const attemptsPerPrompt = input.attempts ?? DEFAULT_ATTEMPTS;
    const run: VisibilityRun = { ...queued, status: "running" };
    await this.runStore.update(run);

    const brand = promptSet.prompts[0]?.brand ?? "";
    const competitors = promptSet.prompts[0]?.competitors ?? [];
    const attempts = run.attempts;

    for (const engine of run.engines) {
      if (engine.status !== "supported" || engine.tool_id === null) {
        continue;
      }
      for (const prompt of promptSet.prompts) {
        for (let attemptIndex = 1; attemptIndex <= attemptsPerPrompt; attemptIndex += 1) {
          // engine.engine is a catalogued AiSearchEngine by construction of
          // engineSupport (status "supported" implies a registry tool id).
          attempts.push(await this.attemptOnce(engine.engine as AiSearchEngine, prompt, attemptIndex, {
            brand,
            competitors,
            brandDomain: input.brandDomain ?? null,
          }));
        }
      }
    }

    run.status = "complete";
    run.windowEnd = this.clock.isoNow();
    await this.runStore.update(run);
    this.log(
      `visibility run ${run.id} complete: ${attempts.filter((a) => a.status === "measured").length} measured / ${attempts.filter((a) => a.status === "no_data").length} no_data attempts`,
    );
  }

  /** One engine call → one attempt record. No failure escapes as an exception. */
  private async attemptOnce(
    engine: AiSearchEngine,
    prompt: VisibilityPrompt,
    attempt: number,
    context: { brand: string; competitors: string[]; brandDomain: string | null },
  ): Promise<RunAttempt> {
    const record: RunAttempt = {
      prompt_id: prompt.prompt_id,
      engine,
      attempt,
      status: "no_data",
      answer_text: null,
      parsed: null,
      detail: null,
    };
    try {
      const answer = await this.treg.ask(engine, { prompt: prompt.prompt });
      if (answer.answer_text === null) {
        record.detail = "engine served no answer for this prompt (miss)";
        return record;
      }
      record.status = "measured";
      record.answer_text = answer.answer_text;
      record.parsed = parseSample(answer.answer_text, {
        brand: context.brand,
        competitors: context.competitors,
        citedUrls: answer.cited_urls,
        brandDomain: context.brandDomain,
      });
      return record;
    } catch (error) {
      // Never swallow: the failure is recorded on the attempt with its cause.
      record.detail =
        error instanceof TregRateLimitedError
          ? `treg rate-limited: ${error.message}`
          : error instanceof TregUnavailableError
            ? `treg unavailable: ${error.message}`
            : error instanceof TregInvalidResponseError
              ? `unrecognized engine response: ${error.message}`
              : `engine call failed: ${String(error)}`;
      return record;
    }
  }
}
