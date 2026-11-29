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
  kbFailureFromLlmError,
  kbMarkdownFromModelOutput,
} from "./generate.js";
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
  private readonly queue: AnalyzeQueue;
  private readonly clock: Clock;
  private readonly log: (event: string) => void;

  constructor(deps: BrandKnowledgePipelineDeps) {
    this.kbStore = deps.kbStore;
    this.jobStore = deps.jobStore;
    this.fileStore = deps.fileStore;
    this.extractor = deps.extractor;
    this.llmAdapter = deps.llmAdapter;
    this.queue = deps.queue;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
  }

  /**
   * Creates the job in `queued` state and hands the run closure to the
   * queue — returns immediately, like the analyze endpoints. Rejects
   * with a conflict while a job still holds the shop's write path.
   */
  async generate(shop: BrandKnowledgeShop): Promise<BrandKnowledgeJobRecord> {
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
    this.queue.enqueue(() => this.run(job, shop));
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

  private async run(job: BrandKnowledgeJobRecord, shop: BrandKnowledgeShop): Promise<void> {
    try {
      await this.execute(job, shop);
    } catch (error) {
      // Backstop: the typed failures above cover the crawler and the
      // adapter; anything else is an internal bug and must still
      // terminate the job rather than hang it.
      const detail = error instanceof Error ? error.message : String(error);
      await this.fail(job, "internal_error", detail);
    }
  }

  private async execute(job: BrandKnowledgeJobRecord, shop: BrandKnowledgeShop): Promise<void> {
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
