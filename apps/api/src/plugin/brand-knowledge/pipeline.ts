/**
 * The Brand Knowledge pipeline: async site-research generation (analyze
 * job pattern) plus the synchronous upload/reset paths. Every failure is
 * terminal and typed; nothing is generated past a denial, and a KB is
 * only ever written from extracted evidence or merchant-provided content.
 */

import { randomUUID } from "node:crypto";

import { LlmError, serializeProfileEvidence, type LlmAdapter } from "@intentvisible/intent-engine";
import type { Clock, UrlExtractor } from "@intentvisible/url-extractor";
import type { AnalyzeQueue } from "../../queue.js";

import {
  buildBrandKbLlmRequest,
  buildCompetitorCandidatesRequest,
  kbFailureFromLlmError,
  kbMarkdownFromModelOutput,
} from "./generate.js";
import {
  applyCompetitorSiteExtraction,
  competitorsFromSerp,
  insertCompetitorsSection,
  parseMerchantCompetitors,
  parseSimulatedCandidates,
  renderCompetitorsSection,
  type CompetitorRecord,
  type CompetitorResearchOptions,
  type CompetitorSerpClient,
  type CompetitorSiteExtraction,
} from "./competitors.js";
import {
  TregInvalidResponseError,
  TregRateLimitedError,
  TregUnavailableError,
} from "@intentvisible/plugin-logic";
import type { KnowledgeFileStore } from "./knowledge-file-store.js";
import {
  type BrandKnowledgeStore,
  type MemoryBrandKnowledgeJobStore,
  type BrandKnowledgeEntry,
} from "./store.js";
import {
  BrandKnowledgeConflictError,
  type BrandKnowledgeFailureReason,
  type BrandKnowledgeContent,
  type BrandKnowledgeJobRecord,
  type BrandKnowledgeJobStatus,
} from "./types.js";

/** A shop resolved for KB work — the route layer owns the lookup. */
export interface BrandKnowledgeShop {
  shopId: string;
  /** The store's public site — crawl seed and evidence source. */
  siteUrl: string;
}

export interface BrandKnowledgePipelineDeps {
  kbStore: BrandKnowledgeStore;
  jobStore: MemoryBrandKnowledgeJobStore;
  fileStore: KnowledgeFileStore;
  /** The robots-aware bounded crawler (url-extractor). */
  extractor: UrlExtractor;
  llmAdapter: LlmAdapter;
  /**
   * treg-native SERP transport for SERP-based competitor identification —
   * mounted only when the token and the live-discovered tool id exist.
   * Optional: without it the SERP source is skipped and the Competitors
   * section is built from the other sources (never fabricated).
   */
  competitorSerpClient?: CompetitorSerpClient;
  queue: AnalyzeQueue;
  clock: Clock;
  log?: (event: string) => void;
}

export class BrandKnowledgePipeline {
  private readonly kbStore: BrandKnowledgeStore;
  private readonly jobStore: MemoryBrandKnowledgeJobStore;
  private readonly fileStore: KnowledgeFileStore;
  private readonly extractor: UrlExtractor;
  private readonly llmAdapter: LlmAdapter;
  private readonly competitorSerpClient: CompetitorSerpClient | null;
  private readonly queue: AnalyzeQueue;
  private readonly clock: Clock;
  private readonly log: (event: string) => void;

  constructor(deps: BrandKnowledgePipelineDeps) {
    this.kbStore = deps.kbStore;
    this.jobStore = deps.jobStore;
    this.fileStore = deps.fileStore;
    this.extractor = deps.extractor;
    this.llmAdapter = deps.llmAdapter;
    this.competitorSerpClient = deps.competitorSerpClient ?? null;
    this.queue = deps.queue;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
  }

  /**
   * Creates the job in `queued` state and hands the run closure to the
   * queue — returns immediately, like the analyze endpoints. Rejects
   * with a conflict while a job still holds the shop's write path.
   */
  async generate(
    shop: BrandKnowledgeShop,
    competitors?: CompetitorResearchOptions,
  ): Promise<BrandKnowledgeJobRecord> {
    await this.assertNoActiveJob(shop.shopId, "generation");
    const now = this.clock.isoNow();
    const job: BrandKnowledgeJobRecord = {
      job_id: `job_${randomUUID()}`,
      shop_id: shop.shopId,
      site_url: shop.siteUrl,
      status: "queued",
      error: null,
      created_at: now,
      updated_at: now,
    };
    await this.jobStore.save(job);
    this.queue.enqueue(() => this.run(job, shop, competitors));
    return job;
  }

  /**
   * Stores merchant-provided markdown as the current KB — it REPLACES
   * the site-researched one for all downstream reads (version advances,
   * provenance flips to user_uploaded). Synchronous: no LLM, no crawl.
   */
  async upload(
    shop: BrandKnowledgeShop,
    upload: { filename: string; content: string },
  ): Promise<BrandKnowledgeContent> {
    await this.assertNoActiveJob(shop.shopId, "upload");
    const stored = await this.fileStore.save(upload.content, shop.siteUrl);
    const entry: BrandKnowledgeEntry = {
      id: `bk_${randomUUID()}`,
      shopId: shop.shopId,
      source: upload.filename,
      version: await this.kbStore.nextVersion(shop.shopId),
      provenance: "user_uploaded",
      charCount: stored.char_count,
      storageRef: stored.storage_ref,
      createdAt: this.clock.isoNow(),
    };
    await this.kbStore.save(entry);
    return this.contentFrom(entry, upload.content);
  }

  /**
   * Removes every KB version and the job history — the reset that lets
   * a fresh generation start from version 1. Refuses while a job runs.
   */
  async reset(shopId: string): Promise<number> {
    await this.assertNoActiveJob(shopId, "reset");
    const versionsRemoved = await this.kbStore.deleteAll(shopId);
    await this.jobStore.deleteForShop(shopId);
    return versionsRemoved;
  }

  /** The shop's current KB row and its most recent generation job. */
  async state(shopId: string): Promise<{
    job: BrandKnowledgeJobRecord | null;
    entry: BrandKnowledgeEntry | null;
  }> {
    return {
      job: await this.jobStore.latestForShop(shopId),
      entry: await this.kbStore.current(shopId),
    };
  }

  /**
   * The stable downstream read: current KB metadata + markdown, or null
   * when the shop has no knowledge base yet. Consumers (Marketing Map
   * generation) depend on this shape, not on the routes.
   */
  async readContent(shopId: string): Promise<BrandKnowledgeContent | null> {
    const entry = await this.kbStore.current(shopId);
    if (!entry) {
      return null;
    }
    const markdown = await this.fileStore.read(entry.storageRef);
    return this.contentFrom(entry, markdown);
  }

  private async run(
    job: BrandKnowledgeJobRecord,
    shop: BrandKnowledgeShop,
    competitors?: CompetitorResearchOptions,
  ): Promise<void> {
    try {
      await this.execute(job, shop, competitors);
    } catch (error) {
      // Backstop: the typed failures above cover the crawler and the
      // adapter; anything else is an internal bug and must still
      // terminate the job rather than hang it.
      const detail = error instanceof Error ? error.message : String(error);
      await this.fail(job, "internal_error", detail);
    }
  }

  private async execute(
    job: BrandKnowledgeJobRecord,
    shop: BrandKnowledgeShop,
    competitors?: CompetitorResearchOptions,
  ): Promise<void> {
    // ── Fetch (+ extract inside the extractor facade) ──
    await this.transition(job, "fetching");
    const extraction = await this.extractor.analyzeUrl(shop.siteUrl, "brand");
    if (!extraction.ok) {
      await this.fail(job, extraction.reason, extraction.detail);
      return;
    }

    // Low-evidence gate: with neither a brand nor a product profile the
    // crawl yielded nothing citable — fail typed, never invent.
    if (!extraction.brand && !extraction.product) {
      await this.fail(
        job,
        "extraction_empty",
        "the crawl yielded no brand or product profile to ground the knowledge base",
      );
      return;
    }

    // ── Generate ──
    await this.transition(job, "generating");
    const request = buildBrandKbLlmRequest({
      siteUrl: shop.siteUrl,
      evidence: serializeProfileEvidence({
        brand: extraction.brand,
        product: extraction.product,
        landing_pages: extraction.landing_pages,
      }),
    });

    let markdown: string;
    try {
      const response = await this.llmAdapter.complete(request);
      const parsed = kbMarkdownFromModelOutput(response.text);
      if (!parsed.ok) {
        await this.fail(job, parsed.reason, parsed.detail);
        return;
      }
      markdown = parsed.markdown;
    } catch (error) {
      if (isLlmError(error)) {
        const failure = kbFailureFromLlmError(error);
        await this.fail(job, failure.reason, failure.detail);
        return;
      }
      throw error;
    }

    // ── Competitor research (additive, never blocks the main flow) ──
    const competitorRecords = await this.researchCompetitors(shop, extraction, competitors);
    markdown = insertCompetitorsSection(markdown, renderCompetitorsSection(competitorRecords));

    // ── Persist: file through the evidence driver, row through Drizzle ──
    const stored = await this.fileStore.save(markdown, shop.siteUrl);
    const entry: BrandKnowledgeEntry = {
      id: `bk_${randomUUID()}`,
      shopId: shop.shopId,
      source: shop.siteUrl,
      version: await this.kbStore.nextVersion(shop.shopId),
      provenance: "generated_from_site",
      charCount: stored.char_count,
      storageRef: stored.storage_ref,
      createdAt: this.clock.isoNow(),
    };
    await this.kbStore.save(entry);

    this.log(`brand knowledge generated for ${shop.shopId}: version ${entry.version}`);
    await this.transition(job, "complete");
  }

  /**
   * Competitor identification + page research. Nothing here can fail the
   * KB job: a treg relay error, an inference-LLM error, or a competitor
   * robots denial each degrades gracefully (logged and skipped / recorded
   * unavailable) — only the main crawl's failure is terminal.
   */
  private async researchCompetitors(
    shop: BrandKnowledgeShop,
    extraction: Awaited<ReturnType<UrlExtractor["analyzeUrl"]>>,
    options: CompetitorResearchOptions | undefined,
  ): Promise<CompetitorRecord[]> {
    if (options === undefined) {
      return [];
    }
    const records: CompetitorRecord[] = [];

    // (a) Merchant-provided — identity is the merchant's own word.
    records.push(...parseMerchantCompetitors(options.merchant_provided ?? []));

    // (c) SERP evidence — who ranks for the core keywords today. Typed
    // treg failures are logged and skipped: a relay outage never blocks
    // the KB and never fabricates candidates.
    const serpKeywords = options.serp_keywords ?? [];
    if (serpKeywords.length > 0) {
      if (!this.competitorSerpClient) {
        this.log(`competitor SERP identification skipped for ${shop.shopId}: no treg-native SERP client configured`);
      } else {
        try {
          const serp = await this.competitorSerpClient.fetchSerp({ keywords: [...serpKeywords] });
          records.push(...competitorsFromSerp(serp, shop.siteUrl));
        } catch (error) {
          if (
            error instanceof TregUnavailableError ||
            error instanceof TregInvalidResponseError ||
            error instanceof TregRateLimitedError
          ) {
            this.log(`competitor SERP identification skipped for ${shop.shopId}: ${error.message}`);
          } else {
            throw error;
          }
        }
      }
    }

    // (b) Model-inferred candidates — labeled llm_simulated downstream.
    // An inference failure degrades to fewer candidates, never a failure.
    if (options.infer_candidates === true && extraction.ok) {
      try {
        const response = await this.llmAdapter.complete(
          buildCompetitorCandidatesRequest({
            siteUrl: shop.siteUrl,
            positioningEvidence: [
              extraction.brand?.description ?? "",
              extraction.product?.description ?? "",
            ]
              .filter((part) => part.length > 0)
              .join("\n"),
          }),
        );
        records.push(...parseSimulatedCandidates(response.text));
      } catch (error) {
        if (isLlmError(error)) {
          this.log(`competitor candidate inference skipped for ${shop.shopId}: ${error.message}`);
        } else {
          throw error;
        }
      }
    }

    // Page research for confirmed domains (merchant-provided and SERP-
    // derived). llm_simulated candidates are not crawled — a model's guess
    // is not a research target until a human or SERP confirms it.
    for (const record of records) {
      if (record.domain === null || record.provenance === "llm_simulated") {
        continue;
      }
      const outcome = await this.extractor.analyzeUrl(`https://${record.domain}`, "product");
      const index = records.indexOf(record);
      records[index] = applyCompetitorSiteExtraction(record, this.toCompetitorExtraction(outcome));
    }
    return records;
  }

  /** Reduces the crawler's outcome to the fields a competitor profile cites. */
  private toCompetitorExtraction(
    outcome: Awaited<ReturnType<UrlExtractor["analyzeUrl"]>>,
  ): CompetitorSiteExtraction {
    if (!outcome.ok) {
      return { ok: false, reason: outcome.reason, detail: outcome.detail };
    }
    const snapshot = outcome.snapshots[0] ?? null;
    return {
      ok: true,
      brand: outcome.brand
        ? {
            name: outcome.brand.name,
            description: outcome.brand.description,
            domain: outcome.brand.domain,
          }
        : null,
      product: outcome.product
        ? {
            name: outcome.product.name,
            price: outcome.product.price ?? null,
          }
        : null,
      snapshot: snapshot ? { url: snapshot.url, storage_ref: snapshot.storage_ref } : null,
    };
  }

  private async transition(
    job: BrandKnowledgeJobRecord,
    status: Exclude<BrandKnowledgeJobStatus, "failed">,
  ): Promise<void> {
    job.status = status;
    job.updated_at = this.clock.isoNow();
    await this.jobStore.save(job);
  }

  private async fail(
    job: BrandKnowledgeJobRecord,
    reason: BrandKnowledgeFailureReason,
    detail: string,
  ): Promise<void> {
    job.status = "failed";
    job.error = { reason, detail };
    job.updated_at = this.clock.isoNow();
    await this.jobStore.save(job);
  }

  private async assertNoActiveJob(shopId: string, action: string): Promise<void> {
    const active = await this.jobStore.activeForShop(shopId);
    if (active) {
      throw new BrandKnowledgeConflictError(
        `cannot ${action} while job ${active.job_id} is ${active.status} — wait for it to finish or reset first`,
      );
    }
  }

  private contentFrom(entry: BrandKnowledgeEntry, markdown: string): BrandKnowledgeContent {
    return {
      kb_id: entry.id,
      version: entry.version,
      provenance: entry.provenance,
      source: entry.source,
      char_count: entry.charCount,
      created_at: entry.createdAt,
      markdown,
    };
  }
}

function isLlmError(error: unknown): error is LlmError {
  return error instanceof LlmError;
}
