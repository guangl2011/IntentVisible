/**
 * Storage for the Marketing Map surface: the durable Drizzle rows (one
 * per map write, highest version wins) — the same convention as the
 * Brand Knowledge store next door.
 */

import { desc, eq } from "drizzle-orm";

import { type MarketingMapProvenance, type PluginDb, marketingMap } from "@intentvisible/plugin-schema";

import { MarketingMapGraphSchema, type MarketingMapGraph } from "./graph.js";

/** One map write — a generation that produced a materially new graph. */
export interface MarketingMapEntry {
  id: string;
  shopId: string;
  version: number;
  provenance: MarketingMapProvenance;
  kbId: string;
  kbVersion: number;
  graph: MarketingMapGraph;
  createdAt: string;
}

export interface MarketingMapStore {
  /** The current map for the shop — highest version, null when none. */
  current(shopId: string): Promise<MarketingMapEntry | null>;
  /** The version the next materially new map receives. */
  nextVersion(shopId: string): Promise<number>;
  save(entry: MarketingMapEntry): Promise<void>;
}

/** Drizzle realization over the plugin-schema marketing_map table. */
export class DrizzleMarketingMapStore implements MarketingMapStore {
  constructor(private readonly db: PluginDb) {}

  async current(shopId: string): Promise<MarketingMapEntry | null> {
    const [row] = await this.db
      .select()
      .from(marketingMap)
      .where(eq(marketingMap.shopId, shopId))
      .orderBy(desc(marketingMap.version))
      .limit(1);
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      shopId: row.shopId,
      version: row.version,
      provenance: row.provenance as MarketingMapProvenance,
      kbId: row.kbId,
      kbVersion: row.kbVersion,
      graph: MarketingMapGraphSchema.parse(JSON.parse(row.graph)),
      createdAt: row.createdAt,
    };
  }

  async nextVersion(shopId: string): Promise<number> {
    const currentEntry = await this.current(shopId);
    return currentEntry === null ? 1 : currentEntry.version + 1;
  }

  async save(entry: MarketingMapEntry): Promise<void> {
    await this.db.insert(marketingMap).values({
      id: entry.id,
      shopId: entry.shopId,
      version: entry.version,
      provenance: entry.provenance,
      kbId: entry.kbId,
      kbVersion: entry.kbVersion,
      graph: JSON.stringify(entry.graph),
      createdAt: entry.createdAt,
    });
  }
}
