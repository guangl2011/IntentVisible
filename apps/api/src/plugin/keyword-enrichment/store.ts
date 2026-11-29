/**
 * Storage for site-research v2 keyword enrichment: one durable Drizzle row
 * per run — highest version wins — mirroring the Brand Knowledge store's
 * versioned-per-shop convention. The validated enrichment result rides as
 * JSON; the row's provenance column is always `dataforseo_measured`.
 */

import { desc, eq } from "drizzle-orm";

import { keywordEnrichmentRuns, type PluginDb } from "@intentvisible/plugin-schema";

import { KEYWORD_ENRICHMENT_PROVENANCE, type EnrichedKeyword, type KeywordEnrichmentRun, type KeywordEnrichmentSource } from "./types.js";

export interface KeywordEnrichmentStore {
  /** The version the next run receives (1 for the shop's first run). */
  nextVersion(shopId: string): Promise<number>;
  save(run: KeywordEnrichmentRun): Promise<void>;
  /** The shop's most recent run, null when none — the downstream read. */
  latest(shopId: string): Promise<KeywordEnrichmentRun | null>;
}

/** Drizzle realization over the plugin-schema keyword_enrichment_runs table. */
export class DrizzleKeywordEnrichmentStore implements KeywordEnrichmentStore {
  constructor(private readonly db: PluginDb) {}

  async nextVersion(shopId: string): Promise<number> {
    const [row] = await this.db
      .select({ version: keywordEnrichmentRuns.version })
      .from(keywordEnrichmentRuns)
      .where(eq(keywordEnrichmentRuns.shopId, shopId))
      .orderBy(desc(keywordEnrichmentRuns.version))
      .limit(1);
    return row === undefined ? 1 : row.version + 1;
  }

  async save(run: KeywordEnrichmentRun): Promise<void> {
    await this.db.insert(keywordEnrichmentRuns).values({
      id: run.id,
      shopId: run.shopId,
      version: run.version,
      source: run.source,
      keywordCount: run.keywordCount,
      provenance: KEYWORD_ENRICHMENT_PROVENANCE,
      payload: JSON.stringify({ keywords: run.keywords }),
      createdAt: run.createdAt,
    });
  }

  async latest(shopId: string): Promise<KeywordEnrichmentRun | null> {
    const [row] = await this.db
      .select()
      .from(keywordEnrichmentRuns)
      .where(eq(keywordEnrichmentRuns.shopId, shopId))
      .orderBy(desc(keywordEnrichmentRuns.version))
      .limit(1);
    if (row === undefined) {
      return null;
    }
    const payload = JSON.parse(row.payload) as { keywords: EnrichedKeyword[] };
    return {
      id: row.id,
      shopId: row.shopId,
      version: row.version,
      source: row.source as KeywordEnrichmentSource,
      keywordCount: row.keywordCount,
      provenance: KEYWORD_ENRICHMENT_PROVENANCE,
      keywords: payload.keywords,
      createdAt: row.createdAt,
    };
  }
}
