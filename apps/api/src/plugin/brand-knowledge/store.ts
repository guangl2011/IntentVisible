/**
 * Storage for the Brand Knowledge surface: the durable Drizzle rows (one
 * per KB write, highest version wins) and the in-memory generation job
 * records — the same memory-store-first convention as the analyze
 * surface's JobStore (apps/api/src/store.ts).
 */

import { desc, eq } from "drizzle-orm";

import { brandKnowledge, type BrandKnowledgeProvenance, type PluginDb } from "@intentvisible/plugin-schema";

import {
  isActiveBrandKnowledgeJob,
  type BrandKnowledgeJobRecord,
  type BrandKnowledgeJobStatus,
} from "./types.js";

/** One KB write — a site-research generation or a merchant upload. */
export interface BrandKnowledgeEntry {
  id: string;
  shopId: string;
  source: string;
  version: number;
  provenance: BrandKnowledgeProvenance;
  charCount: number;
  storageRef: string;
  createdAt: string;
}

export interface BrandKnowledgeStore {
  /** The current KB for the shop — highest version, null when none. */
  current(shopId: string): Promise<BrandKnowledgeEntry | null>;
  /** The version the next write (generation or upload) receives. */
  nextVersion(shopId: string): Promise<number>;
  save(entry: BrandKnowledgeEntry): Promise<void>;
  /** Removes every version for the shop — the reset path. */
  deleteAll(shopId: string): Promise<number>;
}

/** Drizzle realization over the plugin-schema brand_knowledge table. */
export class DrizzleBrandKnowledgeStore implements BrandKnowledgeStore {
  constructor(private readonly db: PluginDb) {}

  async current(shopId: string): Promise<BrandKnowledgeEntry | null> {
    const [row] = await this.db
      .select()
      .from(brandKnowledge)
      .where(eq(brandKnowledge.shopId, shopId))
      .orderBy(desc(brandKnowledge.version))
      .limit(1);
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      shopId: row.shopId,
      source: row.source,
      version: row.version,
      provenance: row.provenance as BrandKnowledgeProvenance,
      charCount: row.charCount,
      storageRef: row.storageRef,
      createdAt: row.createdAt,
    };
  }

  async nextVersion(shopId: string): Promise<number> {
    const currentEntry = await this.current(shopId);
    return currentEntry === null ? 1 : currentEntry.version + 1;
  }

  async save(entry: BrandKnowledgeEntry): Promise<void> {
    await this.db.insert(brandKnowledge).values({
      id: entry.id,
      shopId: entry.shopId,
      source: entry.source,
      version: entry.version,
      provenance: entry.provenance,
      charCount: entry.charCount,
      storageRef: entry.storageRef,
      createdAt: entry.createdAt,
    });
  }

  async deleteAll(shopId: string): Promise<number> {
    const existing = await this.db
      .select()
      .from(brandKnowledge)
      .where(eq(brandKnowledge.shopId, shopId));
    await this.db.delete(brandKnowledge).where(eq(brandKnowledge.shopId, shopId));
    return existing.length;
  }
}

/**
 * Generation job records, in-process — same lifetime convention as the
 * analyze MemoryJobStore: single-node, lost on restart, never durable.
 */
export class MemoryBrandKnowledgeJobStore {
  private readonly jobs = new Map<string, BrandKnowledgeJobRecord>();
  private readonly jobIdsByShop = new Map<string, string[]>();

  async save(job: BrandKnowledgeJobRecord): Promise<void> {
    this.jobs.set(job.job_id, { ...job });
    pushUnique(this.jobIdsByShop, job.shop_id, job.job_id);
  }

  async get(jobId: string): Promise<BrandKnowledgeJobRecord | null> {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : null;
  }

  /** The shop's most recent job, terminal or not. */
  async latestForShop(shopId: string): Promise<BrandKnowledgeJobRecord | null> {
    const jobIds = this.jobIdsByShop.get(shopId) ?? [];
    const last = jobIds[jobIds.length - 1];
    const job = last === undefined ? undefined : this.jobs.get(last);
    return job ? { ...job } : null;
  }

  /** The shop's job still holding the write path, if any. */
  async activeForShop(shopId: string): Promise<BrandKnowledgeJobRecord | null> {
    const jobIds = this.jobIdsByShop.get(shopId) ?? [];
    for (let index = jobIds.length - 1; index >= 0; index -= 1) {
      const job = this.jobs.get(jobIds[index]!);
      if (job && isActiveBrandKnowledgeJob(job.status)) {
        return { ...job };
      }
    }
    return null;
  }

  /** Clears the shop's job history — part of the reset path. */
  async deleteForShop(shopId: string): Promise<number> {
    const jobIds = this.jobIdsByShop.get(shopId) ?? [];
    for (const jobId of jobIds) {
      this.jobs.delete(jobId);
    }
    this.jobIdsByShop.delete(shopId);
    return jobIds.length;
  }
}

/** Terminal-state guard, mirroring the analyze surface's isTerminalStatus. */
export function isTerminalBrandKnowledgeJob(status: BrandKnowledgeJobStatus): boolean {
  return status === "complete" || status === "failed";
}

function pushUnique(map: Map<string, string[]>, key: string, value: string): void {
  const existing = map.get(key) ?? [];
  if (!existing.includes(value)) {
    existing.push(value);
    map.set(key, existing);
  }
}
