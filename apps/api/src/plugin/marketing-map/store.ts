/**
 * Storage for the Marketing Map surface: the durable Drizzle rows (one
 * per map write, highest version wins) — the same convention as the
 * Brand Knowledge store next door. Stored payloads are parsed through the
 * read-time migrator: core-schema graphs read as current, retired plugin
 * maps read as legacy (marked, never faked).
 */

import { desc, eq } from "drizzle-orm";

import { type MarketingMapProvenance, type PluginDb, marketingMap } from "@intentvisible/plugin-schema";

import { parseStoredMap, type StoredMarketingMap } from "./graph.js";

/** One map write — a generation that produced a materially new graph. */
export interface MarketingMapEntry {
  id: string;
  shopId: string;
  version: number;
  provenance: MarketingMapProvenance;
  /** The KB row the map was modeled over. */
  kbId: string;
  kbVersion: number;
  /** The inventory run pinned into the map — null when none existed. */
  inventoryRunId: string | null;
  inventoryVersion: number | null;
  /** The market the map was modeled for (FIX-7) — null on pre-FIX-7 maps. */
  country: string | null;
  language: string | null;
  map: StoredMarketingMap;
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
      inventoryRunId: row.inventoryRunId,
      inventoryVersion: row.inventoryVersion,
      country: row.country,
      language: row.language,
      map: parseStoredMap(JSON.parse(row.graph)),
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
      inventoryRunId: entry.inventoryRunId,
      inventoryVersion: entry.inventoryVersion,
      country: entry.country,
      language: entry.language,
      graph: JSON.stringify(entry.map.kind === "core" ? entry.map.graph : entry.map.raw),
      createdAt: entry.createdAt,
    });
  }
}
