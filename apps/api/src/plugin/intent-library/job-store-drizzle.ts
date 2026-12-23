/**
 * FIX-10 (R11) — persisted job store for the Intent Library generate
 * chain: the same interface the pipeline already consumes (save / get /
 * latestForShop / activeForShop), realized over the `intent_library_jobs`
 * table instead of process memory. A job id survives a server restart —
 * a poll after restart returns the real record instead of a 404 — and
 * `failInterrupted` is the boot-time sweep: jobs left `queued`/`running`
 * by a crash are marked `failed` with reason "interrupted", because the
 * process that would have advanced them no longer exists.
 *
 * The memory store (`MemoryIntentLibraryJobStore`) stays the default for
 * tests that don't exercise persistence; production wiring hands the
 * Drizzle store to the pipeline via its existing `jobs` seam.
 */

import { and, desc, eq, inArray } from "drizzle-orm";

import { intentLibraryJobs, type PluginDb } from "@intentvisible/plugin-schema";

import {
  isActiveIntentLibraryJob,
  type IntentLibraryJobRecord,
} from "./job-store.js";

/**
 * Parses a stored payload back into the typed record. It was written from
 * the same type; a malformed row is a loud error, never a silently
 * skipped job.
 */
function parseJob(json: string): IntentLibraryJobRecord {
  return JSON.parse(json) as IntentLibraryJobRecord;
}

/** Drizzle realization over the plugin-schema intent_library_jobs table. */
export class DrizzleIntentLibraryJobStore {
  constructor(private readonly db: PluginDb) {}

  async save(job: IntentLibraryJobRecord): Promise<void> {
    // One row per job, rewritten in place as the chain progresses.
    await this.db
      .insert(intentLibraryJobs)
      .values({
        id: job.job_id,
        shopId: job.shop_id,
        status: job.status,
        payload: JSON.stringify(job),
        createdAt: job.created_at,
        updatedAt: job.updated_at,
      })
      .onConflictDoUpdate({
        target: intentLibraryJobs.id,
        set: {
          status: job.status,
          payload: JSON.stringify(job),
          updatedAt: job.updated_at,
        },
      });
  }

  async get(jobId: string): Promise<IntentLibraryJobRecord | null> {
    const [row] = await this.db
      .select()
      .from(intentLibraryJobs)
      .where(eq(intentLibraryJobs.id, jobId))
      .limit(1);
    if (!row) {
      return null;
    }
    return parseJob(row.payload);
  }

  /** The shop's most recent job, terminal or not. */
  async latestForShop(shopId: string): Promise<IntentLibraryJobRecord | null> {
    const [row] = await this.db
      .select()
      .from(intentLibraryJobs)
      .where(eq(intentLibraryJobs.shopId, shopId))
      .orderBy(desc(intentLibraryJobs.createdAt), desc(intentLibraryJobs.id))
      .limit(1);
    if (!row) {
      return null;
    }
    return parseJob(row.payload);
  }

  /** The shop's job still holding the write path, if any. */
  async activeForShop(shopId: string): Promise<IntentLibraryJobRecord | null> {
    const rows = await this.db
      .select()
      .from(intentLibraryJobs)
      .where(
        and(
          eq(intentLibraryJobs.shopId, shopId),
          inArray(intentLibraryJobs.status, ["queued", "running"]),
        ),
      )
      .orderBy(desc(intentLibraryJobs.createdAt), desc(intentLibraryJobs.id));
    for (const row of rows) {
      const job = parseJob(row.payload);
      if (isActiveIntentLibraryJob(job.status)) {
        return job;
      }
    }
    return null;
  }

  /**
   * The boot-time sweep (FIX-10): every job still queued/running was left
   * there by a dead process — no in-process job can advance it. Each is
   * marked failed with the typed "interrupted" reason and its incomplete
   * steps stay as recorded. Returns the swept job ids.
   */
  async failInterrupted(nowIso: string): Promise<string[]> {
    const rows = await this.db
      .select()
      .from(intentLibraryJobs)
      .where(inArray(intentLibraryJobs.status, ["queued", "running"]));
    const swept: string[] = [];
    for (const row of rows) {
      const job = parseJob(row.payload);
      const failed: IntentLibraryJobRecord = {
        ...job,
        status: "failed",
        error: { reason: "interrupted", detail: `job ${job.job_id} was interrupted by a server restart` },
        updated_at: nowIso,
      };
      await this.save(failed);
      swept.push(job.job_id);
    }
    return swept;
  }
}
