/**
 * Storage for the site-intent match surface: one durable Drizzle row per
 * materially new run — highest version wins — the same versioned-per-shop
 * convention as the marketing map and product inventory stores. The
 * validated match result rides as JSON; the row's provenance column is
 * always `generated`.
 */

import { desc, eq } from "drizzle-orm";

import { siteIntentMatches, type PluginDb, type SiteIntentProvenance } from "@intentvisible/plugin-schema";

import { SITE_INTENT_PROVENANCE, type IntentMatchRecord, type SiteIntentMatchRun } from "./types.js";

export interface SiteIntentStore {
  /** The version the next run receives (1 for the shop's first run). */
  nextVersion(shopId: string): Promise<number>;
  save(run: SiteIntentMatchRun): Promise<void>;
  /** The shop's most recent run, null when none — the downstream read. */
  latest(shopId: string): Promise<SiteIntentMatchRun | null>;
  /** The latest run's idempotence key, null when none — a header-only read. */
  latestContentKey(shopId: string): Promise<string | null>;
}

interface StoredPayload {
  matchingMode: SiteIntentMatchRun["matchingMode"];
  intents: IntentMatchRecord[];
  /** Idempotence key — equal keys short-circuit a re-run (no new version). */
  contentKey?: string;
}

/** Drizzle realization over the plugin-schema site_intent_matches table. */
export class DrizzleSiteIntentStore implements SiteIntentStore {
  constructor(private readonly db: PluginDb) {}

  async nextVersion(shopId: string): Promise<number> {
    const [row] = await this.db
      .select({ version: siteIntentMatches.version })
      .from(siteIntentMatches)
      .where(eq(siteIntentMatches.shopId, shopId))
      .orderBy(desc(siteIntentMatches.version))
      .limit(1);
    return row === undefined ? 1 : row.version + 1;
  }

  async save(run: SiteIntentMatchRun): Promise<void> {
    await this.db.insert(siteIntentMatches).values({
      id: run.id,
      shopId: run.shopId,
      version: run.version,
      mapId: run.mapId,
      mapVersion: run.mapVersion,
      inventoryRunId: run.inventoryRunId,
      inventoryVersion: run.inventoryVersion,
      provenance: SITE_INTENT_PROVENANCE,
      payload: JSON.stringify({
        matchingMode: run.matchingMode,
        intents: run.intents,
        ...(run.contentKey === undefined ? {} : { contentKey: run.contentKey }),
      } satisfies StoredPayload),
      createdAt: run.createdAt,
    });
  }

  async latest(shopId: string): Promise<SiteIntentMatchRun | null> {
    const [row] = await this.db
      .select()
      .from(siteIntentMatches)
      .where(eq(siteIntentMatches.shopId, shopId))
      .orderBy(desc(siteIntentMatches.version))
      .limit(1);
    if (row === undefined) {
      return null;
    }
    const payload = JSON.parse(row.payload) as Partial<StoredPayload>;
    return {
      id: row.id,
      shopId: row.shopId,
      version: row.version,
      mapId: row.mapId,
      mapVersion: row.mapVersion,
      inventoryRunId: row.inventoryRunId,
      inventoryVersion: row.inventoryVersion,
      provenance: (row.provenance as SiteIntentProvenance) ?? SITE_INTENT_PROVENANCE,
      matchingMode: payload.matchingMode ?? "deterministic",
      intents: payload.intents ?? [],
      createdAt: row.createdAt,
      ...(payload.contentKey === undefined ? {} : { contentKey: payload.contentKey }),
    };
  }

  async latestContentKey(shopId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ payload: siteIntentMatches.payload })
      .from(siteIntentMatches)
      .where(eq(siteIntentMatches.shopId, shopId))
      .orderBy(desc(siteIntentMatches.version))
      .limit(1);
    if (row === undefined) {
      return null;
    }
    const payload = JSON.parse(row.payload) as Partial<StoredPayload>;
    return payload.contentKey ?? null;
  }
}
