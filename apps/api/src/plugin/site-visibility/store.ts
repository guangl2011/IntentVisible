/**
 * Storage for the site-visibility surface (task todo_tYZCGQRd): durable
 * Drizzle rows for versioned prompt sets and monitoring runs — the same
 * current-per-shop convention as the Marketing Map and keyword-enrichment
 * stores next door. Payloads round-trip as JSON and are re-validated on
 * read by the pipeline layer.
 */

import { desc, eq, sql } from "drizzle-orm";

import {
  type PluginDb,
  type VisibilityPromptProvenance,
  type VisibilityRunProvenance,
  visibilityPromptSets,
  visibilityRuns,
} from "@intentvisible/plugin-schema";

import type {
  EngineSupport,
  RunAttempt,
  VisibilityPrompt,
  VisibilityPromptSet,
  VisibilityRun,
} from "./types.js";
import { isActiveVisibilityRun, type VisibilityRunStatus } from "./types.js";

export interface VisibilityPromptSetStore {
  current(shopId: string): Promise<VisibilityPromptSet | null>;
  /** The exact set a stored run pinned — null when the id is unknown. */
  get(id: string): Promise<VisibilityPromptSet | null>;
  nextVersion(shopId: string): Promise<number>;
  save(entry: VisibilityPromptSet): Promise<void>;
}

/** Drizzle realization over the plugin-schema visibility_prompt_sets table. */
export class DrizzleVisibilityPromptSetStore implements VisibilityPromptSetStore {
  constructor(private readonly db: PluginDb) {}

  async current(shopId: string): Promise<VisibilityPromptSet | null> {
    const [row] = await this.db
      .select()
      .from(visibilityPromptSets)
      .where(eq(visibilityPromptSets.shopId, shopId))
      // The set version keys off the library version, so a same-version
      // re-projection replaces the row in place — the recency tie-break
      // makes the latest save win.
      .orderBy(desc(visibilityPromptSets.version), desc(visibilityPromptSets.createdAt))
      .limit(1);
    if (!row) {
      return null;
    }
    return this.rowToSet(row);
  }

  async get(id: string): Promise<VisibilityPromptSet | null> {
    const [row] = await this.db
      .select()
      .from(visibilityPromptSets)
      .where(eq(visibilityPromptSets.id, id))
      .limit(1);
    if (!row) {
      return null;
    }
    return this.rowToSet(row);
  }

  /**
   * Legacy rows (pre-T5) predate the T5 fields in the payload — they read
   * back as null, which is the truthful label for a set projected by the
   * old deterministic path.
   */
  private rowToSet(row: {
    id: string;
    shopId: string;
    version: number;
    provenance: string;
    mapId: string;
    mapVersion: number;
    language: string;
    payload: string;
    createdAt: string;
  }): VisibilityPromptSet {
    const payload = JSON.parse(row.payload) as {
      prompts: VisibilityPrompt[];
      generationModel?: string | null;
      sourceScope?: "approved_only" | "all_fallback" | null;
    };
    return {
      id: row.id,
      shopId: row.shopId,
      version: row.version,
      provenance: row.provenance as VisibilityPromptProvenance,
      mapId: row.mapId,
      mapVersion: row.mapVersion,
      language: row.language,
      prompts: payload.prompts,
      generationModel: payload.generationModel ?? null,
      sourceScope: payload.sourceScope ?? null,
      createdAt: row.createdAt,
    };
  }

  async nextVersion(shopId: string): Promise<number> {
    const currentEntry = await this.current(shopId);
    return currentEntry === null ? 1 : currentEntry.version + 1;
  }

  async save(entry: VisibilityPromptSet): Promise<void> {
    // The set version keys off the library version: a same-version
    // re-projection replaces the existing row (fresh id) instead of
    // colliding with the (shopId, version) unique index.
    await this.db
      .insert(visibilityPromptSets)
      .values({
        id: entry.id,
        shopId: entry.shopId,
        version: entry.version,
        provenance: entry.provenance,
        mapId: entry.mapId,
        mapVersion: entry.mapVersion,
        language: entry.language,
        payload: JSON.stringify({
          prompts: entry.prompts,
          generationModel: entry.generationModel,
          sourceScope: entry.sourceScope,
        }),
        createdAt: entry.createdAt,
      })
      .onConflictDoUpdate({
        target: [visibilityPromptSets.shopId, visibilityPromptSets.version],
        set: {
          id: sql`excluded.id`,
          provenance: sql`excluded.provenance`,
          mapId: sql`excluded.map_id`,
          mapVersion: sql`excluded.map_version`,
          language: sql`excluded.language`,
          payload: sql`excluded.payload`,
          createdAt: sql`excluded.created_at`,
        },
      });
  }
}

export interface VisibilityRunStore {
  get(id: string): Promise<VisibilityRun | null>;
  latestForShop(shopId: string): Promise<VisibilityRun | null>;
  latestCompletedForShop(shopId: string): Promise<VisibilityRun | null>;
  activeForShop(shopId: string): Promise<VisibilityRun | null>;
  nextVersion(shopId: string): Promise<number>;
  save(run: VisibilityRun): Promise<void>;
  /** In-place progress update from the async runner (status, attempts, window). */
  update(run: VisibilityRun): Promise<void>;
}

/** Drizzle realization over the plugin-schema visibility_runs table. */
export class DrizzleVisibilityRunStore implements VisibilityRunStore {
  constructor(private readonly db: PluginDb) {}

  private rowToRun(row: {
    id: string;
    shopId: string;
    version: number;
    promptSetId: string;
    promptSetVersion: number;
    status: string;
    provenance: string;
    engines: string;
    attempts: string;
    windowStart: string;
    windowEnd: string | null;
    brandDomain: string | null;
    error: string | null;
    createdAt: string;
  }): VisibilityRun {
    return {
      id: row.id,
      shopId: row.shopId,
      version: row.version,
      promptSetId: row.promptSetId,
      promptSetVersion: row.promptSetVersion,
      status: row.status as VisibilityRunStatus,
      provenance: row.provenance as VisibilityRunProvenance,
      engines: JSON.parse(row.engines) as EngineSupport[],
      attempts: JSON.parse(row.attempts) as RunAttempt[],
      windowStart: row.windowStart,
      windowEnd: row.windowEnd,
      brandDomain: row.brandDomain,
      error: row.error,
      createdAt: row.createdAt,
    };
  }

  async get(id: string): Promise<VisibilityRun | null> {
    const [row] = await this.db.select().from(visibilityRuns).where(eq(visibilityRuns.id, id)).limit(1);
    return row ? this.rowToRun(row) : null;
  }

  async latestForShop(shopId: string): Promise<VisibilityRun | null> {
    const [row] = await this.db
      .select()
      .from(visibilityRuns)
      .where(eq(visibilityRuns.shopId, shopId))
      .orderBy(desc(visibilityRuns.version))
      .limit(1);
    return row ? this.rowToRun(row) : null;
  }

  async latestCompletedForShop(shopId: string): Promise<VisibilityRun | null> {
    const runs = await this.db
      .select()
      .from(visibilityRuns)
      .where(eq(visibilityRuns.shopId, shopId))
      .orderBy(desc(visibilityRuns.version));
    const completed = runs.find((row) => row.status === "complete");
    return completed ? this.rowToRun(completed) : null;
  }

  async activeForShop(shopId: string): Promise<VisibilityRun | null> {
    const runs = await this.db
      .select()
      .from(visibilityRuns)
      .where(eq(visibilityRuns.shopId, shopId))
      .orderBy(desc(visibilityRuns.version));
    const active = runs.find((row) => isActiveVisibilityRun(row.status as VisibilityRunStatus));
    return active ? this.rowToRun(active) : null;
  }

  async nextVersion(shopId: string): Promise<number> {
    const latest = await this.latestForShop(shopId);
    return latest === null ? 1 : latest.version + 1;
  }

  async save(run: VisibilityRun): Promise<void> {
    await this.db.insert(visibilityRuns).values({
      id: run.id,
      shopId: run.shopId,
      version: run.version,
      promptSetId: run.promptSetId,
      promptSetVersion: run.promptSetVersion,
      status: run.status,
      provenance: run.provenance,
      engines: JSON.stringify(run.engines),
      attempts: JSON.stringify(run.attempts),
      windowStart: run.windowStart,
      windowEnd: run.windowEnd,
      brandDomain: run.brandDomain,
      error: run.error,
      createdAt: run.createdAt,
    });
  }

  /** Appends attempts and advances status/window in place (the runner's update). */
  async update(run: VisibilityRun): Promise<void> {
    await this.db
      .update(visibilityRuns)
      .set({
        status: run.status,
        engines: JSON.stringify(run.engines),
        attempts: JSON.stringify(run.attempts),
        windowEnd: run.windowEnd,
        error: run.error,
      })
      .where(eq(visibilityRuns.id, run.id));
  }
}
