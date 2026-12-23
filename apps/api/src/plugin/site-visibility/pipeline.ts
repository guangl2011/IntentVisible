/**
 * The site-visibility pipelines (task todo_tYZCGQRd): the prompt-set
 * projection (synchronous, idempotent — a read-only projection of the
 * shop's Intent Library records, correction spec §4 T5) and the
 * monitoring runner (async job — the analyze/Brand Knowledge pattern:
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
import { projectPromptsFromLibrary, type ProjectionContext } from "./library-projection.js";
import type {
  LibraryPromptReader,
} from "./types.js";
import type {
  VisibilityPromptSetStore,
  VisibilityRunStore,
} from "./store.js";
import type {
  EngineSupport,
  LibraryPromptProjection,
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

export const VISIBILITY_RUN_PROVENANCE = "treg_measured" as const;

export interface VisibilityPromptsPipelineDeps {
  promptSetStore: VisibilityPromptSetStore;
  /**
   * The Intent Library read (correction spec §4 T5) — the only prompt
   * source. site-visibility no longer generates prompts of its own.
   */
  readLibraryPrompts: LibraryPromptReader;
  /**
   * Optional Marketing Map read — used only for scenario-context labels
   * and competitor names on the projected prompts, never for generation.
   */
  readMarketingMap?: MarketingMapReader;
  clock: Clock;
  log?: (event: string) => void;
}

export type VisibilityPromptsOutcome =
  | { ok: true; set: VisibilityPromptSet; generated: boolean }
  | { ok: false; reason: "intents_empty" | "intent_unknown"; detail: string };

/** The material content of a prompt set — two equal keys make generation idempotent. */
export function promptSetContentKey(prompts: readonly VisibilityPrompt[], language: string): string {
  return JSON.stringify({ language, prompts });
}

export class VisibilityPromptsPipeline {
  private readonly promptSetStore: VisibilityPromptSetStore;
  private readonly readLibraryPrompts: LibraryPromptReader;
  private readonly readMarketingMap: MarketingMapReader | null;
  private readonly clock: Clock;
  private readonly log: (event: string) => void;

  constructor(deps: VisibilityPromptsPipelineDeps) {
    this.promptSetStore = deps.promptSetStore;
    this.readLibraryPrompts = deps.readLibraryPrompts;
    this.readMarketingMap = deps.readMarketingMap ?? null;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
  }

  async current(shopId: string): Promise<VisibilityPromptSet | null> {
    return await this.promptSetStore.current(shopId);
  }

  /**
   * Projects (or idempotently returns) the shop's prompt set from the
   * Intent Library. The set version keys off the library version (the
   * max projected intent_version); the same projected content returns
   * the stored set untouched — no new version, no new row.
   */
  async generate(input: {
    shopId: string;
    brand: string;
    competitors: string[];
    language: string;
    intentIds?: string[];
  }): Promise<VisibilityPromptsOutcome> {
    const projection: LibraryPromptProjection | null = await this.readLibraryPrompts(input.shopId);
    if (projection === null) {
      return {
        ok: false,
        reason: "intents_empty",
        detail:
          "no intent library records for this shop yet — run the buyer-intent generation job first",
      };
    }
    const mapEntry = this.readMarketingMap === null ? null : await this.readMarketingMap(input.shopId);
    const graph = mapEntry !== null && mapEntry.map.kind === "core" ? mapEntry.map.graph : null;
    const projected = projectPromptsFromLibrary(projection, {
      brand: input.brand,
      competitors: input.competitors,
      language: input.language,
      ...(input.intentIds !== undefined ? { intentIds: input.intentIds } : {}),
      graph,
    } satisfies ProjectionContext);
    if (!projected.ok) {
      return projected;
    }

    const currentEntry = await this.promptSetStore.current(input.shopId);
    const projectedKey = promptSetContentKey(projected.prompts, input.language);
    if (
      currentEntry !== null &&
      promptSetContentKey(currentEntry.prompts, currentEntry.language) === projectedKey
    ) {
      return { ok: true, set: currentEntry, generated: false };
    }

    const set: VisibilityPromptSet = {
      id: `vps_${randomUUID()}`,
      shopId: input.shopId,
      // Versioning keys off the library version — the set is a projection
      // of the library, so it never carries an independent counter.
      version: projection.libraryVersion,
      provenance: projected.provenance,
      mapId: mapEntry?.id ?? "",
      mapVersion: mapEntry?.version ?? 0,
      language: input.language,
      prompts: projected.prompts,
      generationModel: projected.generationModel,
      sourceScope: projected.sourceScope,
      createdAt: this.clock.isoNow(),
    };
    await this.promptSetStore.save(set);
    this.log(
      `visibility prompt set projected from the intent library for ${input.shopId}: version ${set.version}, ${set.prompts.length} prompts (${projected.sourceScope}), provenance ${projected.provenance}${projected.generationModel === null ? "" : ` by ${projected.generationModel}`}`,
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
  /**
   * FIX-4: the Intent Library write-back seam — the same afterRun pattern
   * the site-intent pipeline uses. Runs after the run reaches "complete";
   * the production wiring hands in IntentLibraryPipeline.applyVisibilityRun
   * so the library's visibility_pct and tiers update without a
   * regeneration. Unwired (standalone fixtures/tests) the run simply ends.
   */
  afterRun?: (run: VisibilityRun) => Promise<void>;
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
  private readonly afterRun: ((run: VisibilityRun) => Promise<void>) | undefined;

  constructor(deps: VisibilityRunPipelineDeps) {
    this.promptSetStore = deps.promptSetStore;
    this.runStore = deps.runStore;
    this.treg = deps.treg;
    this.queue = deps.queue;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
    this.afterRun = deps.afterRun;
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
    // FIX-4: the completed run flows into the library here — the same
    // seam-and-error behavior the site-intent afterRun has.
    if (this.afterRun !== undefined) {
      await this.afterRun(run);
    }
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
