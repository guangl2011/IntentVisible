/**
 * The Intent Library pipeline (correction spec §4 T3–T5): an async job
 * running the chain T2 (Marketing Map, idempotent) → T3 (scenario-targeted
 * intent expansion) → site-intent match + landing_urls sync (FIX-3) →
 * T4 (demand enrichment + derived S/A/B priority) → T5 (buyer-voice
 * prompt generation, engine-backed).
 *
 * Versioning contract: rows are insert-only. The engine's dedup assigns
 * ids and change-only versions against the stored library view; the merge
 * here then (a) skips a record whose content digest equals the stored
 * current digest — an unchanged intent keeps its version, review_status
 * and merchant_edited untouched, (b) carries the merchant-edited fields
 * (intent_name, pain_point, prompts, recommended_content) forward onto a
 * new version when the stored record was merchant-edited, resetting only
 * review_status so changed content re-enters review, and (c) never
 * destroys what the T3 draft does not own: landing_urls, measured demand,
 * priority, visibility and the T5 prompt surface are carried forward
 * from the stored version (FIX-2). Intents a run no longer produces are
 * retired (or, when merchant-edited, marked stale for the merchant to
 * decide) instead of staying current forever. Nothing is ever deleted;
 * the audit trail records every version-creating event.
 */

import { randomUUID } from "node:crypto";

import {
  BUYER_STAGE_V2_TO_FUNNEL_STAGE,
  type IntentLibraryRecordV3,
  IntentLibraryRecordV3Schema,
  type MarketingGraph,
  type REVIEW_STATUSES,
} from "@intentvisible/core-schema";
import {
  kbEvidenceRegistry,
  libraryRecordContentKey,
  runLibraryExpansion,
  runLibraryPromptGeneration,
  summaryOfLibraryRecord,
  type LlmAdapter,
  type PromptRegeneratePolicy,
} from "@intentvisible/intent-engine";
import type { Clock } from "@intentvisible/url-extractor";

import { brandAliases, readKbBrandName } from "../marketing-map/generate.js";
import type {
  BrandKnowledgeReader,
  MarketingMapPipeline,
  ProductInventoryReader,
} from "../marketing-map/pipeline.js";
import {
  MemoryIntentLibraryJobStore,
  type IntentLibraryFailureReason,
  type IntentLibraryJobRecord,
  type IntentLibraryJobStep,
  type IntentLibraryJobStore,
  type IntentLibraryJobWarning,
} from "./job-store.js";
import type { SiteIntentRunOutcome } from "../site-intent/pipeline.js";
import {
  buildDemandBlock,
  buildPriority,
  collectEnrichmentKeywords,
  fingerprintPhrasesOfGraph,
  resolveVoidRate,
  selectIntentDemand,
} from "./demand-enrichment.js";
import type { IntentLibraryStore } from "./store.js";
import type { EnrichedKeyword } from "../keyword-enrichment/types.js";
import type { SiteIntentMatchRun } from "../site-intent/types.js";
import type {
  VisibilityPromptSet,
  VisibilityRun,
} from "../site-visibility/types.js";
import {
  groupRunSamplesByIntent,
  visibilityMeasurementOfIntent,
} from "./visibility-void.js";
import { opportunityVoidPct } from "../site-visibility/scoring.js";

/**
 * The enrichment call the T4 step makes, behind a seam so tests replay a
 * recorded DataForSEO fixture and no test ever touches the network. A
 * typed treg failure rides through as `{ ok: false }` — the step turns it
 * into a warning, never a chain failure (spec §4 T4).
 */
export type DemandEnrichmentRunOutcome =
  | { ok: true; runId: string; runVersion: number; keywords: EnrichedKeyword[] }
  | { ok: false; reason: string; detail: string };

export interface IntentLibraryPipelineDeps {
  mapPipeline: MarketingMapPipeline;
  readBrandKnowledge: BrandKnowledgeReader;
  readProductInventory: ProductInventoryReader;
  store: IntentLibraryStore;
  adapter: LlmAdapter;
  clock: Clock;
  /** The T4 keyword-enrichment call — source "brand_knowledge" is the seam caller's choice. */
  runDemandEnrichment: (
    shopId: string,
    keywords: readonly string[],
  ) => Promise<DemandEnrichmentRunOutcome>;
  /**
   * The latest site-visibility run's per-intent opportunity void rates —
   * the first rung of the T4 void ladder. Unwired means no visibility
   * measurement exists (an empty map), never a default value.
   */
  readVisibilityIntentVoid?: (shopId: string) => Promise<Map<string, number>>;
  /**
   * FIX-3: the site-intent match seam — the chain runs it after the T3
   * merge so landing_urls exist before T4/T5. The production wiring hands
   * the shop's SiteIntentPipeline in deterministic mode; unwired (tests,
   * fixture compositions) means the step completes quietly and
   * landing_urls stay as stored.
   */
  runSiteIntentMatch?: (shopId: string) => Promise<SiteIntentRunOutcome>;
  log?: (...parts: unknown[]) => void;
}

export type IntentLibraryStartOutcome =
  | { ok: true; job: IntentLibraryJobRecord }
  | { ok: false; reason: "generation_in_progress"; detail: string };

/**
 * The chain's verdict: `{ ok: false }` means failStep already recorded the
 * failing step and the typed error — the final status is "failed", never
 * overwritten back to "complete". `{ ok: true }` carries the degraded
 * steps' warnings onto the completed job.
 */
type IntentLibraryChainOutcome =
  | { ok: true; warnings: IntentLibraryJobWarning[] }
  | { ok: false };

export type IntentLibraryPatchBody = {
  intent_name?: string;
  pain_point?: string;
  prompts?: { text: string; funnel_stage?: string }[];
  recommended_content?: { angle?: string; required_proof?: string; recommended_cta?: string };
  review_status?: (typeof REVIEW_STATUSES)[number];
};

export type IntentLibraryPatchOutcome =
  | { ok: true; record: IntentLibraryRecordV3 }
  | { ok: false; reason: "not_found" | "invalid_request"; detail: string };

export class IntentLibraryPipeline {
  private readonly mapPipeline: MarketingMapPipeline;
  private readonly readBrandKnowledge: BrandKnowledgeReader;
  private readonly readProductInventory: ProductInventoryReader;
  private readonly store: IntentLibraryStore;
  private readonly adapter: LlmAdapter;
  private readonly clock: Clock;
  private readonly runDemandEnrichment: (
    shopId: string,
    keywords: readonly string[],
  ) => Promise<DemandEnrichmentRunOutcome>;
  private readonly readVisibilityIntentVoid: (shopId: string) => Promise<Map<string, number>>;
  private readonly runSiteIntentMatch: ((shopId: string) => Promise<SiteIntentRunOutcome>) | undefined;
  private readonly log: (...parts: unknown[]) => void;
  private readonly jobs: IntentLibraryJobStore;

  constructor(deps: IntentLibraryPipelineDeps & { jobs?: IntentLibraryJobStore }) {
    this.mapPipeline = deps.mapPipeline;
    this.readBrandKnowledge = deps.readBrandKnowledge;
    this.readProductInventory = deps.readProductInventory;
    this.store = deps.store;
    this.adapter = deps.adapter;
    this.clock = deps.clock;
    this.runDemandEnrichment = deps.runDemandEnrichment;
    this.readVisibilityIntentVoid = deps.readVisibilityIntentVoid ?? (async () => new Map());
    this.runSiteIntentMatch = deps.runSiteIntentMatch;
    this.log = deps.log ?? (() => {});
    this.jobs = deps.jobs ?? new MemoryIntentLibraryJobStore();
  }

  /**
   * Creates the job in `queued` state and hands the chain to the queue —
   * returns immediately, like the brand-knowledge generate. One active
   * job per shop: a second start while one runs is a typed conflict.
   * FIX-3: the caller may loosen the prompt skip policy with
   * `regeneratePrompts` — default "missing".
   */
  async start(
    shopId: string,
    options?: { regeneratePrompts?: PromptRegeneratePolicy },
  ): Promise<IntentLibraryStartOutcome> {
    const active = await this.jobs.activeForShop(shopId);
    if (active !== null) {
      return {
        ok: false,
        reason: "generation_in_progress",
        detail: `cannot generate while job ${active.job_id} is ${active.status} — wait for it to finish`,
      };
    }
    const now = this.clock.isoNow();
    const job: IntentLibraryJobRecord = {
      job_id: `intent_library_job_${randomUUID()}`,
      shop_id: shopId,
      status: "queued",
      steps: [
        { step: "marketing_map", status: "planned" },
        { step: "intent_expansion", status: "planned" },
        { step: "site_intent_match", status: "planned" },
        { step: "demand_enrichment", status: "planned" },
        { step: "prompt_generation", status: "planned" },
      ],
      records_written: 0,
      warnings: [],
      regenerate_prompts: options?.regeneratePrompts ?? "missing",
      error: null,
      created_at: now,
      updated_at: now,
    };
    await this.jobs.save(job);
    this.queueRun(job);
    return { ok: true, job };
  }

  async job(jobId: string): Promise<IntentLibraryJobRecord | null> {
    return this.jobs.get(jobId);
  }

  /** The shop's current (highest-version) library records. */
  async current(shopId: string): Promise<IntentLibraryRecordV3[]> {
    return this.store.currentRecords(shopId);
  }

  async record(shopId: string, intentId: string): Promise<IntentLibraryRecordV3 | null> {
    return this.store.getRecord(shopId, intentId);
  }

  /** The audit trail for one intent, newest first. */
  async audit(shopId: string, intentId: string) {
    return this.store.listAudit(shopId, intentId);
  }

  /**
   * The site-intent match's landing_urls write-back (correction spec §2
   * diagram: the library's landing_urls come from the site-intent match
   * run). Called after a regenerated match run is persisted: each record's
   * landing_urls is set to the URLs the run matched for it — empty for
   * unmatched intents, the honest "no landing page covers this intent
   * yet" state, never a placeholder. Unchanged URLs write nothing.
   * Retired records are frozen history — the write-back never revives
   * them with fresh URLs (FIX-2). Returns the number of versions written.
   */
  async syncLandingUrls(shopId: string, run: SiteIntentMatchRun): Promise<number> {
    const urlsByIntent = new Map(
      run.intents.map((match) => [match.intent_id, match.matches.map((page) => page.url)]),
    );
    const records = await this.store.currentRecords(shopId);
    let written = 0;
    for (const record of records) {
      if (record.review_status === "retired") {
        continue;
      }
      const landingUrls = urlsByIntent.get(record.intent_id) ?? [];
      if (JSON.stringify(record.landing_urls) === JSON.stringify(landingUrls)) {
        continue;
      }
      // The v3 contract is the write gate — a shape violation is a loud
      // error, never a stored bad row.
      const validated = IntentLibraryRecordV3Schema.parse({
        ...record,
        intent_version: record.intent_version + 1,
        landing_urls: landingUrls,
      });
      await this.store.saveVersion(shopId, validated, {
        fromVersion: record.intent_version,
        changeSource: "site_intent_match",
        patch: JSON.stringify({ site_intent_run_id: run.id, site_intent_version: run.version }),
        createdAt: this.clock.isoNow(),
      });
      written += 1;
    }
    return written;
  }

  /**
   * FIX-4 — the visibility write-back (correction spec §2 diagram: the
   * library's visibility_pct comes from the site-visibility run). Pure
   * code, no LLM: each current, non-retired record the run measured (its
   * prompts bound the run's samples to the intent) gets the measured
   * visibility_pct with measurement_status "measured" and the run's
   * provenance, and its priority recomputed from the stored demand + fit
   * + the run's void rate. A record the run did not measure keeps its
   * previous visibility untouched — never reset to 0. Unchanged records
   * write nothing. Returns the number of versions written.
   */
  async applyVisibilityRun(shopId: string, run: VisibilityRun, promptSet: VisibilityPromptSet): Promise<number> {
    const groups = groupRunSamplesByIntent(run, promptSet);
    const brand = promptSet.prompts[0]?.brand ?? "";
    const records = await this.store.currentRecords(shopId);
    let written = 0;
    for (const record of records) {
      // Retired records are frozen history — no measurement write revives
      // them (FIX-2).
      if (record.review_status === "retired") {
        continue;
      }
      const group = groups.get(record.intent_id);
      if (group === undefined) {
        continue;
      }
      const measurement = visibilityMeasurementOfIntent(run, group, brand);
      // The run measured nothing for this intent (all its attempts were
      // no_data) — the record keeps its previous visibility state.
      if (measurement === null) {
        continue;
      }
      // A measured 0% void is a real measurement and feeds the tier as-is.
      const voidRatePct = opportunityVoidPct(group.samples, group.competitors);
      const priority = buildPriority({
        demandMeasured: record.demand.status === "measured",
        fitScore: record.priority.fit_score,
        voidRatePct,
        monthlySearchVolume: record.demand.monthly_search_volume,
      });
      // Unchanged blocks write nothing — replaying the same run is not a
      // new version.
      if (
        record.measurement_status === "measured" &&
        record.visibility_pct === measurement.visibility_pct &&
        record.measurement_source === measurement.measurement_source &&
        JSON.stringify(record.measurement_provenance ?? null) ===
          JSON.stringify(measurement.measurement_provenance) &&
        JSON.stringify(record.priority) === JSON.stringify(priority)
      ) {
        continue;
      }
      // The v3 contract is the write gate — a shape violation is a loud
      // error, never a stored bad row.
      const validated = IntentLibraryRecordV3Schema.parse({
        ...record,
        intent_version: record.intent_version + 1,
        measurement_status: "measured",
        measurement_source: measurement.measurement_source,
        measurement_provenance: measurement.measurement_provenance,
        visibility_pct: measurement.visibility_pct,
        priority,
      });
      await this.store.saveVersion(shopId, validated, {
        fromVersion: record.intent_version,
        changeSource: "visibility_run",
        patch: JSON.stringify({ visibility_run_id: run.id, visibility_run_version: run.version }),
        createdAt: this.clock.isoNow(),
      });
      written += 1;
    }
    return written;
  }

  /**
   * FIX-4 — re-derive every record's priority from what is already stored
   * (demand, fit, the latest visibility run's void rates). No LLM, no
   * treg call: the derivation is deterministic code over measured inputs,
   * so the merchant can refresh S/A/B tiers after a visibility run
   * without paying for a regeneration. Unchanged records write nothing.
   * Returns the versions written and how many records ended scored.
   */
  async rescore(shopId: string): Promise<{ written: number; scored: number }> {
    const records = await this.store.currentRecords(shopId);
    const visibilityVoids = await this.readVisibilityIntentVoid(shopId);
    let written = 0;
    let scored = 0;
    for (const record of records) {
      // Retired records are frozen history — a re-score never touches them.
      if (record.review_status === "retired") {
        continue;
      }
      const priority = buildPriority({
        demandMeasured: record.demand.status === "measured",
        fitScore: record.priority.fit_score,
        // FIX-4: no spot-check rung — a missing visibility measurement is
        // gap_not_measured, never a default void rate.
        voidRatePct: resolveVoidRate(visibilityVoids.get(record.intent_id)),
        monthlySearchVolume: record.demand.monthly_search_volume,
      });
      if (priority.tier !== null) scored += 1;
      if (JSON.stringify(record.priority) === JSON.stringify(priority)) {
        continue;
      }
      // The v3 contract is the write gate — a shape violation is a loud
      // error, never a stored bad row.
      const validated = IntentLibraryRecordV3Schema.parse({
        ...record,
        intent_version: record.intent_version + 1,
        priority,
      });
      await this.store.saveVersion(shopId, validated, {
        fromVersion: record.intent_version,
        changeSource: "rescore",
        patch: "{}",
        createdAt: this.clock.isoNow(),
      });
      written += 1;
    }
    return { written, scored };
  }

  /**
   * The merchant PATCH: edits content fields and/or sets review_status,
   * writing a new version plus an audit row. Every PATCH writes a new
   * version — the previous version stays as stored history.
   */
  async patch(
    shopId: string,
    intentId: string,
    body: IntentLibraryPatchBody,
  ): Promise<IntentLibraryPatchOutcome> {
    const stored = await this.store.getRecord(shopId, intentId);
    if (stored === null) {
      return { ok: false, reason: "not_found", detail: `no intent ${intentId} for shop ${shopId}` };
    }

    const contentFieldsChanged =
      body.intent_name !== undefined ||
      body.pain_point !== undefined ||
      body.prompts !== undefined ||
      body.recommended_content !== undefined;

    const applied: IntentLibraryPatchBody = {};
    if (body.intent_name !== undefined) applied.intent_name = body.intent_name;
    if (body.pain_point !== undefined) applied.pain_point = body.pain_point;
    if (body.prompts !== undefined) applied.prompts = body.prompts;
    if (body.recommended_content !== undefined) applied.recommended_content = body.recommended_content;
    if (body.review_status !== undefined) {
      applied.review_status = body.review_status;
    }
    if (Object.keys(applied).length === 0) {
      return { ok: false, reason: "invalid_request", detail: "the patch carries no editable field" };
    }

    const defaultFunnelStage = BUYER_STAGE_V2_TO_FUNNEL_STAGE[stored.buyer_stage];
    // Minted deterministically from the intent id + ordinal — unique within
    // the new version's prompt list; the seed they replace is stored history.
    const candidate = {
      ...stored,
      intent_version: stored.intent_version + 1,
      intent_name: body.intent_name ?? stored.intent_name,
      pain_point: body.pain_point ?? stored.pain_point,
      prompts:
        body.prompts === undefined
          ? stored.prompts
          : body.prompts.map((prompt, index) => ({
              prompt_id: `prompt_${stored.intent_id.replace(/^int_/, "")}_${index + 1}`,
              text: prompt.text,
              funnel_stage: prompt.funnel_stage ?? defaultFunnelStage,
              branded: stored.prompts[index]?.branded ?? false,
              language: stored.language,
            })),
      recommended_content: body.recommended_content
        ? {
            angle: body.recommended_content.angle ?? stored.recommended_content.angle,
            required_proof:
              body.recommended_content.required_proof ?? stored.recommended_content.required_proof,
            recommended_cta:
              body.recommended_content.recommended_cta ?? stored.recommended_content.recommended_cta,
          }
        : stored.recommended_content,
      review_status: body.review_status ?? stored.review_status,
      merchant_edited: stored.merchant_edited || contentFieldsChanged,
    };

    try {
      // The v3 contract is the write gate — a shape violation is a typed
      // invalid_request, never a stored bad row.
      const validated = IntentLibraryRecordV3Schema.parse(candidate);
      await this.store.saveVersion(shopId, validated, {
        fromVersion: stored.intent_version,
        changeSource: "merchant_edit",
        patch: JSON.stringify(applied),
        createdAt: this.clock.isoNow(),
      });
      return { ok: true, record: validated };
    } catch (error) {
      return {
        ok: false,
        reason: "invalid_request",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // -------------------------------------------------------------------------
  // The chain
  // -------------------------------------------------------------------------

  private queueRun(job: IntentLibraryJobRecord): void {
    void this.run(job).catch((error: unknown) => {
      // A bug escaped the typed failure mapping — surface it, never swallow.
      this.log(`[intent-library] job ${job.job_id} escaped its error handling: ${String(error)}`);
    });
  }

  private async run(job: IntentLibraryJobRecord): Promise<void> {
    job.status = "running";
    job.updated_at = this.clock.isoNow();
    await this.jobs.save(job);
    try {
      const outcome = await this.runChain(job);
      // The typed outcome owns the final status: a chain that reports a
      // failure stays failed exactly as failStep recorded it — the old
      // bug was this line unconditionally completing the job.
      job.status = outcome.ok ? "complete" : "failed";
      if (outcome.ok) {
        job.warnings = outcome.warnings;
      }
      job.updated_at = this.clock.isoNow();
      await this.jobs.save(job);
    } catch (error) {
      this.log(`[intent-library] job ${job.job_id} failed: ${String(error)}`);
      job.status = "failed";
      job.error = { reason: "internal_error", detail: String(error) };
      job.updated_at = this.clock.isoNow();
      await this.jobs.save(job);
    }
  }

  private failStep(
    job: IntentLibraryJobRecord,
    stepName: IntentLibraryJobStep["step"],
    reason: IntentLibraryFailureReason,
    detail: string,
  ): void {
    const step = job.steps.find((entry) => entry.step === stepName);
    if (step !== undefined) {
      step.status = "failed";
      step.detail = detail;
    }
    job.status = "failed";
    job.error = { reason, detail };
    job.updated_at = this.clock.isoNow();
  }

  private async runChain(job: IntentLibraryJobRecord): Promise<IntentLibraryChainOutcome> {
    const shopId = job.shop_id;

    // --- T2: the Marketing Map (idempotent; unchanged inputs return stored) ---
    const map = await this.mapPipeline.generate(shopId);
    if (!map.ok) {
      const reason: IntentLibraryFailureReason =
        map.reason === "kb_missing"
          ? "kb_missing"
          : map.reason === "evidence_insufficient"
            ? "map_evidence_insufficient"
            : map.reason === "llm_unavailable"
              ? "map_llm_unavailable"
              : "map_llm_invalid_output";
      this.failStep(job, "marketing_map", reason, map.detail);
      await this.jobs.save(job);
      return { ok: false };
    }
    const mapStep = job.steps.find((entry) => entry.step === "marketing_map");
    if (mapStep !== undefined) {
      mapStep.status = "complete";
      mapStep.detail = `map v${map.map.graph_version}${map.regenerated ? " regenerated" : " unchanged"}`;
    }
    job.updated_at = this.clock.isoNow();
    await this.jobs.save(job);

    // --- T3: scenario-targeted intent expansion ---
    const kb = await this.readBrandKnowledge(shopId);
    if (kb === null) {
      this.failStep(job, "intent_expansion", "kb_missing", "no brand knowledge base for this shop");
      await this.jobs.save(job);
      return { ok: false };
    }
    const inventory = await this.readProductInventory(shopId);
    const inventoryPages = (inventory?.pages ?? []).map((page) => ({
      url: page.url,
      title: page.title,
      classification: page.classification,
      evidence: page.evidence,
    }));

    const existingRecords = await this.store.currentRecords(shopId);
    const siteRoot = /^https?:\/\//.test(kb.source) ? kb.source : `https://${kb.source}`;
    // FIX-7: the map's stored brand_name is the resolved display name —
    // the KB reader is only the fallback for maps that predate it.
    const brandName =
      map.map.brand_name !== undefined ? map.map.brand_name : readKbBrandName(kb.markdown, siteRoot);
    // FIX-7: the market rides the generate outcome — the shop's
    // configured country/language at generation time, copied onto
    // library records.
    const market = map.market;
    const evidenceUrls = [
      ...kbEvidenceRegistry({ kbMarkdown: kb.markdown, brandName, inventoryPages }),
    ];
    const outcome = await runLibraryExpansion(
      {
        graph: map.map,
        brandId: map.map.personas[0]?.brand_id ?? map.map.scenarios[0]?.brand_id ?? "",
        brandName,
        brandAliases: brandAliases(brandName),
        country: market.country,
        language: market.language,
        evidenceUrls,
        // Untitled pages contribute evidence by URL, never a title the
        // product-title naming rule could trip over.
        productTitles: inventoryPages.flatMap((page) => (page.title === null ? [] : [page.title])),
        existing: existingRecords.map(summaryOfLibraryRecord),
        generatedAt: this.clock.isoNow(),
      },
      { adapter: this.adapter, clock: this.clock, log: this.log },
    );
    if (!outcome.ok) {
      this.failStep(job, "intent_expansion", outcome.reason, outcome.detail);
      await this.jobs.save(job);
      return { ok: false };
    }

    const { written, retired } = await this.mergeRecords(shopId, existingRecords, outcome.records);
    const expansionStep = job.steps.find((entry) => entry.step === "intent_expansion");
    if (expansionStep !== undefined) {
      expansionStep.status = "complete";
      expansionStep.detail = `${written} version(s) written — ${outcome.report.fresh_count} new, ${outcome.report.reused_count} reused, ${outcome.report.dropped.length} candidate(s) dropped${retired > 0 ? `, ${retired} retired` : ""}`;
    }
    job.records_written = written;
    job.updated_at = this.clock.isoNow();
    await this.jobs.save(job);

    // --- Site-intent match + landing_urls sync (FIX-3): the intent↔page
    // match runs over the freshly merged library records so landing_urls
    // exist BEFORE T4/T5 — T5's product-name grounding and gotcha #1 need
    // them, and an unmeasured-gap draft must not keep a stale URL set.
    const siteMatchWarnings = await this.runSiteIntentMatchStep(job, shopId);
    job.updated_at = this.clock.isoNow();
    await this.jobs.save(job);

    // --- T4: demand enrichment + S/A/B priority (warnings degrade, never fail) ---
    const warnings = await this.runDemandEnrichmentStep(job, shopId, map.map);
    job.updated_at = this.clock.isoNow();
    await this.jobs.save(job);

    // --- T5: buyer-voice prompt generation into the library records ---
    const promptGen = await this.runPromptGenerationStep(
      job,
      shopId,
      map.map,
      inventoryPages,
      brandName,
      brandAliases(brandName),
    );
    job.updated_at = this.clock.isoNow();
    await this.jobs.save(job);

    return promptGen.ok
      ? { ok: true, warnings: [...siteMatchWarnings, ...warnings, ...promptGen.warnings] }
      : { ok: false };
  }

  /**
   * FIX-3 chain step: the site-intent match over the current library
   * records, with the matched URLs synced straight onto the records
   * before T4/T5 run. A typed failure (no map, no inventory, an
   * llm_assisted outage) degrades the chain, never fails it —
   * landing_urls stay as stored (empty for fresh drafts, the honest
   * "no landing page covers this intent yet" state) and the warning
   * says so. Returns the job warnings this step raised.
   */
  private async runSiteIntentMatchStep(
    job: IntentLibraryJobRecord,
    shopId: string,
  ): Promise<IntentLibraryJobWarning[]> {
    const step = job.steps.find((entry) => entry.step === "site_intent_match");
    if (this.runSiteIntentMatch === undefined) {
      if (step !== undefined) {
        step.status = "complete";
        step.detail = "site-intent match not wired — landing_urls stay as stored";
      }
      return [];
    }
    const outcome = await this.runSiteIntentMatch(shopId);
    if (!outcome.ok) {
      if (step !== undefined) {
        step.status = "warning";
        step.detail = `site-intent match skipped — ${outcome.reason}: ${outcome.detail}; landing_urls stay as stored`;
      }
      return [
        {
          step: "site_intent_match",
          reason: outcome.reason,
          detail: outcome.detail,
        },
      ];
    }
    // The write-back is the step's own job — not delegated to the
    // SiteIntentPipeline's afterRun hook, which the production wiring
    // also keeps; the sync is idempotent (unchanged URLs write nothing),
    // so the double call is a no-op.
    const written = await this.syncLandingUrls(shopId, outcome.run);
    if (step !== undefined) {
      step.status = "complete";
      step.detail = `match run v${outcome.run.version} — ${outcome.run.intents.length} intent match(es), ${written} landing_urls version(s) written`;
    }
    return [];
  }

  /**
   * T4 (correction spec §4): one keyword-enrichment run over every
   * intent's demand keywords plus the personas' fingerprint phrases, then
   * the measured results written back per record with the run id/version,
   * and the tier derived by derivePriorityTier over the resolved void
   * rate — FIX-4: the visibility rung only (the spot-check rung is
   * removed; the KB-modeled graphs never carried a probe). A typed treg
   * failure leaves every record `not_requested` and the job completes
   * with a `warning` step — the typed reason is kept in the step detail,
   * never swallowed and never a chain failure.
   */
  private async runDemandEnrichmentStep(
    job: IntentLibraryJobRecord,
    shopId: string,
    graph: MarketingGraph,
  ): Promise<IntentLibraryJobWarning[]> {
    const step = job.steps.find((entry) => entry.step === "demand_enrichment");
    const records = await this.store.currentRecords(shopId);
    const keywords = collectEnrichmentKeywords(
      records,
      fingerprintPhrasesOfGraph(graph.personas),
    );
    if (keywords.length === 0) {
      if (step !== undefined) {
        step.status = "complete";
        step.detail = "no demand keywords or fingerprint phrases to enrich — records stay not_requested";
      }
      return [];
    }

    const run = await this.runDemandEnrichment(shopId, keywords);
    if (!run.ok) {
      if (step !== undefined) {
        step.status = "warning";
        step.detail = `demand enrichment skipped — ${run.reason}: ${run.detail}; records stay not_requested`;
      }
      // The typed failure degrades the job, never fails it — but it is
      // surfaced on the record so the skipped enrichment is visible.
      return [{ step: "demand_enrichment", reason: run.reason, detail: run.detail }];
    }

    const byKeyword = new Map(run.keywords.map((keyword) => [keyword.keyword, keyword]));
    const visibilityVoids = await this.readVisibilityIntentVoid(shopId);
    let measured = 0;
    let noData = 0;
    let scored = 0;
    let written = 0;
    for (const record of records) {
      // Retired records are frozen history — no enrichment write revives them (FIX-2).
      if (record.review_status === "retired") {
        continue;
      }
      const measurement = selectIntentDemand(record.demand.keywords, byKeyword);
      if (measurement.status === "measured") {
        measured += 1;
      } else {
        noData += 1;
      }
      const demand = buildDemandBlock(record, measurement, {
        id: run.runId,
        version: run.runVersion,
      });
      const voidRatePct = resolveVoidRate(visibilityVoids.get(record.intent_id));
      const priority = buildPriority({
        demandMeasured: measurement.status === "measured",
        fitScore: record.priority.fit_score,
        voidRatePct,
        monthlySearchVolume: measurement.monthly_search_volume,
      });
      if (priority.status === "scored") scored += 1;
      // Unchanged blocks write nothing — an idempotent replay of the same
      // run is not a new version.
      if (
        JSON.stringify(record.demand) === JSON.stringify(demand) &&
        JSON.stringify(record.priority) === JSON.stringify(priority)
      ) {
        continue;
      }
      // The v3 contract is the write gate — a shape violation is a loud
      // error, never a stored bad row.
      const validated = IntentLibraryRecordV3Schema.parse({
        ...record,
        intent_version: record.intent_version + 1,
        demand,
        priority,
      });
      await this.store.saveVersion(shopId, validated, {
        fromVersion: record.intent_version,
        changeSource: "demand_enrichment",
        patch: JSON.stringify({ enrichment_run_id: run.runId, enrichment_version: run.runVersion }),
        createdAt: this.clock.isoNow(),
      });
      written += 1;
    }
    if (step !== undefined) {
      step.status = "complete";
      step.detail = `enrichment run ${run.runId} v${run.runVersion} — ${keywords.length} keyword(s) submitted, ${measured} measured / ${noData} no_data, ${scored} scored, ${written} version(s) written`;
    }
    return [];
  }

  /**
   * T5 (correction spec §4): the buyer-voice LLM pass. Writes the fixed
   * 5-prompt composition into each library record's prompts with the
   * evidence-grounded required_proof — gotcha #1 (unbranded
   * discovery/use-case), named head-to-head competitors, first-person
   * voice and shop-wide text dedup are enforced by the engine pass.
   *
   * FIX-3: retired records are filtered out before the pass (frozen
   * history pays for no LLM calls and gets no new prompts); the job's
   * regenerate_prompts policy steers which live records regenerate; each
   * successful record is persisted the moment it completes; and an
   * intent whose set exhausts its retries keeps its previous prompts —
   * its prompt_generation_error rides on the step (status "warning")
   * and the job's warnings, naming the intent. The step (and the job)
   * fails only when ZERO attempted intents succeeded.
   */
  private async runPromptGenerationStep(
    job: IntentLibraryJobRecord,
    shopId: string,
    graph: MarketingGraph,
    inventoryPages: { url: string; title: string | null }[],
    brandName: string,
    brandAliasesList: readonly string[],
  ): Promise<{ ok: boolean; warnings: IntentLibraryJobWarning[] }> {
    const step = job.steps.find((entry) => entry.step === "prompt_generation");
    const records = (await this.store.currentRecords(shopId)).filter(
      // Retired records are frozen history — the buyer-voice pass never
      // sees them, let alone rewrites their prompts (FIX-2, FIX-3).
      (record) => record.review_status !== "retired",
    );
    const titlesByUrl = new Map(
      inventoryPages.flatMap((page) => (page.title === null ? [] : [[page.url, page.title] as const])),
    );
    const outcome = await runLibraryPromptGeneration(
      {
        records,
        graph,
        brandName,
        brandAliases: brandAliasesList,
        titlesByUrl,
        generatedAt: this.clock.isoNow(),
        regenerate: job.regenerate_prompts,
        // FIX-3: save-as-you-go — an intent's later failure never
        // discards an earlier intent's written prompts.
        onRecord: async (record) => {
          await this.store.saveVersion(shopId, record, {
            fromVersion: record.intent_version - 1,
            changeSource: "prompt_generation",
            patch: JSON.stringify({ generation_model: record.generation_model ?? "unknown" }),
            createdAt: this.clock.isoNow(),
          });
        },
      },
      { adapter: this.adapter, clock: this.clock, log: this.log },
    );
    if (!outcome.ok) {
      this.failStep(job, "prompt_generation", outcome.reason, outcome.detail);
      await this.jobs.save(job);
      return { ok: false, warnings: [] };
    }
    const failures = outcome.report.failures;
    if (step !== undefined) {
      step.status = failures.length > 0 ? "warning" : "complete";
      step.detail = [
        `buyer-voice prompts by ${outcome.model} — ${outcome.report.prompted_count} version(s) written, ${outcome.report.merchant_edited_skipped} merchant-edited record(s) untouched`,
        outcome.report.approved_skipped > 0 ? `${outcome.report.approved_skipped} approved record(s) kept` : null,
        outcome.report.unchanged_skipped > 0 ? `${outcome.report.unchanged_skipped} unchanged record(s) skipped` : null,
        ...failures.map(
          (failure) =>
            `prompt_generation_error: ${JSON.stringify({
              intent_id: failure.intent_id,
              reason: failure.reason,
              detail: failure.detail,
            })}`,
        ),
      ]
        .filter((part): part is string => part !== null)
        .join("; ");
    }
    return {
      ok: true,
      warnings: failures.map((failure) => ({
        step: "prompt_generation" as const,
        reason: "prompt_generation_error",
        detail: `intent ${failure.intent_id} ("${failure.intent_name}"): ${failure.reason}: ${failure.detail}`,
      })),
    };
  }

  /**
   * The regeneration merge (FIX-2): skip unchanged content, carry the
   * surface the T3 draft does not own forward from the stored version,
   * carry merchant edits forward, write everything else as a new version
   * with an audit row — and retire stored intents the run no longer
   * produces. Returns the merge writes and retirement writes separately
   * so the step detail can name them.
   */
  private async mergeRecords(
    shopId: string,
    existingRecords: IntentLibraryRecordV3[],
    generated: IntentLibraryRecordV3[],
  ): Promise<{ written: number; retired: number }> {
    const storedByIntent = new Map(existingRecords.map((record) => [record.intent_id, record]));
    // Change detection covers the T3/T4-owned surface only: prompts and the
    // required proof are T5-owned (the buyer-voice pass rewrites them every
    // job), so their presence in a stored record must never read as a
    // regeneration change — otherwise every rerun would clobber the
    // generated prompts with the expansion draft's stale ones. Same rule
    // for landing_urls: the site-intent match owns them, and the expansion
    // draft always carries an empty list.
    const regenerationKey = (record: IntentLibraryRecordV3): string =>
      libraryRecordContentKey({
        ...record,
        prompts: [],
        landing_urls: [],
        recommended_content: { ...record.recommended_content, required_proof: "" },
      });
    // A merchant edit (e.g. a rename) changes the material dedup matches
    // on, so a regenerated draft can come back with a fresh id for an
    // intent that already exists. Re-associate it by the fields a merchant
    // PATCH cannot touch — only when the anchor is unambiguous.
    const reassociated = reassociateEditedRecords(generated, existingRecords);
    const idOf = (record: IntentLibraryRecordV3): string => reassociated.get(record) ?? record.intent_id;
    let written = 0;
    for (const record of generated) {
      const intentId = idOf(record);
      const stored = storedByIntent.get(intentId);
      if (stored === undefined) {
        await this.store.saveVersion(
          shopId,
          { ...record, intent_id: intentId },
          {
            fromVersion: 0,
            changeSource: "regeneration",
            patch: "{}",
            createdAt: this.clock.isoNow(),
          },
        );
        written += 1;
        continue;
      }
      const merged = mergeRegenerationDraft(record, stored);
      // The stored row owns the merchant-edited content fields — a
      // regeneration never overwrites them; resetting review_status lets
      // changed (non-edited) content re-enter review.
      const finalRecord =
        stored.merchant_edited === true
          ? {
              ...merged,
              intent_name: stored.intent_name,
              pain_point: stored.pain_point,
              recommended_content: stored.recommended_content,
              merchant_edited: true,
              review_status: "draft" as const,
            }
          : merged;
      // Unchanged content writes nothing: the stored version, its
      // review_status and merchant_edited survive regeneration untouched.
      if (regenerationKey(finalRecord) === regenerationKey(stored)) {
        continue;
      }
      await this.store.saveVersion(shopId, finalRecord, {
        fromVersion: stored.intent_version,
        changeSource: "regeneration",
        patch: "{}",
        createdAt: this.clock.isoNow(),
      });
      written += 1;
    }
    const retired = await this.retireDroppedIntents(shopId, existingRecords, generated, idOf);
    return { written, retired };
  }

  /**
   * FIX-2 retirement: after merging, every stored current record whose
   * intent_id this run neither produced nor re-associated stopped being
   * live. A plain record is retired (review_status "retired", its content
   * kept as history); a merchant-edited record is never retired
   * automatically — it is marked `stale: true` and the merchant decides.
   * Already-retired/stale records are left alone, so a replaying
   * regeneration writes nothing for them. Returns versions written.
   */
  private async retireDroppedIntents(
    shopId: string,
    existingRecords: IntentLibraryRecordV3[],
    generated: IntentLibraryRecordV3[],
    idOf: (record: IntentLibraryRecordV3) => string,
  ): Promise<number> {
    const producedIds = new Set(generated.map((record) => idOf(record)));
    let written = 0;
    for (const stored of existingRecords) {
      if (producedIds.has(stored.intent_id)) {
        continue;
      }
      if (stored.review_status === "retired" || stored.stale === true) {
        continue;
      }
      const flagged = stored.merchant_edited
        ? { ...stored, intent_version: stored.intent_version + 1, stale: true }
        : { ...stored, intent_version: stored.intent_version + 1, review_status: "retired" as const };
      // The v3 contract is the write gate — a shape violation is a loud
      // error, never a stored bad row.
      const validated = IntentLibraryRecordV3Schema.parse(flagged);
      await this.store.saveVersion(shopId, validated, {
        fromVersion: stored.intent_version,
        changeSource: "regeneration_retired",
        patch: stored.merchant_edited ? '{"stale":true}' : '{"review_status":"retired"}',
        createdAt: this.clock.isoNow(),
      });
      written += 1;
    }
    return written;
  }
}

/**
 * Keyword-set comparison for demand-keyword change detection: order is
 * the model's phrasing, not ownership signal — the same set re-measures
 * the same demand.
 */
function sameDemandKeywords(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const sortedB = [...b].sort();
  return [...a].sort().every((keyword, index) => keyword === sortedB[index]);
}

/**
 * The FIX-2 ownership boundary for a regenerated version: the fields the
 * T3 expansion draft does not own are carried forward from the stored
 * current version, never reset by the regeneration.
 *
 *   - prompts + required_proof are T5-owned (the buyer-voice pass decides
 *     in the same job whether to regenerate them);
 *   - landing_urls are the site-intent match's;
 *   - demand, priority and the visibility measurement survive — except a
 *     changed demand.keywords set, which orphans the old measurement and
 *     resets demand + priority to the draft's unmeasured state for T4 to
 *     re-measure.
 *
 * Everything else (names, anchors, evidence, fit, confidence, angle,
 * recommended_cta) comes from the draft — T3 owns it.
 */
export function mergeRegenerationDraft(
  draft: IntentLibraryRecordV3,
  stored: IntentLibraryRecordV3,
): IntentLibraryRecordV3 {
  const keywordsChanged = !sameDemandKeywords(draft.demand.keywords, stored.demand.keywords);
  return {
    ...draft,
    // The stored row is the version base — a re-associated draft arrives
    // with dedup's fresh-id version, which would regress.
    intent_id: stored.intent_id,
    intent_version: stored.intent_version + 1,
    prompts: stored.prompts,
    // The digest belongs to the prompts' generation inputs — it rides
    // with them (FIX-3): a draft that reuses the stored prompts must not
    // make the next T5 pass think the inputs changed.
    prompts_input_digest: stored.prompts_input_digest,
    recommended_content: {
      ...draft.recommended_content,
      required_proof: stored.recommended_content.required_proof,
    },
    landing_urls: stored.landing_urls,
    // A changed keywords set orphans the old measurement — demand and the
    // derived priority reset to the draft's honest unmeasured state for
    // the new set, and T4 re-measures both in the same job. Carrying the
    // old priority would break the schema's own invariant
    // (volume_tier requires demand.status "measured").
    demand: keywordsChanged ? draft.demand : stored.demand,
    priority: keywordsChanged ? draft.priority : stored.priority,
    measurement_status: stored.measurement_status,
    measurement_source: stored.measurement_source,
    measurement_provenance: stored.measurement_provenance,
    visibility_pct: stored.visibility_pct,
    // Live production again — a previously stale merchant edit resolved.
    stale: false,
  };
}

/**
 * The fields a regeneration reproduces and a merchant PATCH cannot change:
 * the graph anchors plus the content digests of the untouched surface. Two
 * records match for re-association only when all of them agree — never a
 * fuzzy maybe.
 */
function stableAnchor(record: IntentLibraryRecordV3): string {
  return JSON.stringify([
    record.scope,
    record.brand_id,
    record.country,
    record.language,
    record.persona_id,
    record.scenario_id,
    record.scenario_type,
    record.buyer_stage,
    record.intent_category,
    [...record.evidence_urls].sort(),
    [...record.demand.keywords].sort(),
  ]);
}

/**
 * Maps generated records that match NO stored id onto a stored
 * merchant-edited record with the same stable anchor — the regeneration of
 * an intent the merchant renamed. Ambiguous or absent matches map to
 * nothing: the draft stays a fresh intent rather than guessing.
 */
export function reassociateEditedRecords(
  generated: readonly IntentLibraryRecordV3[],
  stored: readonly IntentLibraryRecordV3[],
): Map<IntentLibraryRecordV3, string> {
  const storedByIntent = new Map(stored.map((record) => [record.intent_id, record]));
  const generatedIds = new Set(generated.map((record) => record.intent_id));
  const unclaimedEdited = stored.filter(
    (record) => record.merchant_edited && !generatedIds.has(record.intent_id),
  );
  const byAnchor = new Map<string, IntentLibraryRecordV3[]>();
  for (const record of unclaimedEdited) {
    const anchor = stableAnchor(record);
    const bucket = byAnchor.get(anchor) ?? [];
    bucket.push(record);
    byAnchor.set(anchor, bucket);
  }
  const reassociated = new Map<IntentLibraryRecordV3, string>();
  const claimed = new Set<string>();
  for (const record of generated) {
    if (storedByIntent.has(record.intent_id)) {
      continue;
    }
    const candidates = byAnchor.get(stableAnchor(record));
    if (candidates === undefined || candidates.length !== 1 || claimed.has(candidates[0]!.intent_id)) {
      continue;
    }
    const match = candidates[0]!;
    claimed.add(match.intent_id);
    reassociated.set(record, match.intent_id);
  }
  return reassociated;
}
