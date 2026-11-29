/**
 * Storage for the product & SKU inventory: one durable Drizzle row per
 * run — highest version wins — the same versioned-per-shop convention as
 * the keyword-enrichment and Brand Knowledge stores. The validated
 * inventory result rides as JSON; the row's provenance column is always
 * `site_crawl`.
 */

import { desc, eq } from "drizzle-orm";

import { productInventoryRuns, type PluginDb } from "@intentvisible/plugin-schema";

import {
  PRODUCT_INVENTORY_PROVENANCE,
  type InventoryCrawlResult,
  type InventoryPage,
  type InventoryPlatform,
  type ProductInventoryRun,
} from "./types.js";

export interface ProductInventoryStore {
  /** The version the next run receives (1 for the shop's first run). */
  nextVersion(shopId: string): Promise<number>;
  save(run: ProductInventoryRun): Promise<void>;
  /** The shop's most recent run, null when none — the downstream read. */
  latest(shopId: string): Promise<ProductInventoryRun | null>;
}

interface StoredPayload {
  platform: InventoryPlatform;
  robots: InventoryCrawlResult["robots"];
  pages: InventoryPage[];
}

/** Drizzle realization over the plugin-schema product_inventory_runs table. */
export class DrizzleProductInventoryStore implements ProductInventoryStore {
  constructor(private readonly db: PluginDb) {}

  async nextVersion(shopId: string): Promise<number> {
    const [row] = await this.db
      .select({ version: productInventoryRuns.version })
      .from(productInventoryRuns)
      .where(eq(productInventoryRuns.shopId, shopId))
      .orderBy(desc(productInventoryRuns.version))
      .limit(1);
    return row === undefined ? 1 : row.version + 1;
  }

  async save(run: ProductInventoryRun): Promise<void> {
    await this.db.insert(productInventoryRuns).values({
      id: run.id,
      shopId: run.shopId,
      version: run.version,
      siteUrl: run.siteUrl,
      pageCount: run.pageCount,
      provenance: PRODUCT_INVENTORY_PROVENANCE,
      payload: JSON.stringify({
        platform: run.platform,
        robots: run.robots,
        pages: run.pages,
      } satisfies StoredPayload),
      createdAt: run.createdAt,
    });
  }

  async latest(shopId: string): Promise<ProductInventoryRun | null> {
    const [row] = await this.db
      .select()
      .from(productInventoryRuns)
      .where(eq(productInventoryRuns.shopId, shopId))
      .orderBy(desc(productInventoryRuns.version))
      .limit(1);
    if (row === undefined) {
      return null;
    }
    const payload = JSON.parse(row.payload) as Partial<StoredPayload>;
    return {
      id: row.id,
      shopId: row.shopId,
      version: row.version,
      siteUrl: row.siteUrl,
      pageCount: row.pageCount,
      provenance: PRODUCT_INVENTORY_PROVENANCE,
      platform: payload.platform ?? "unknown",
      // Rows predating the robots trail get a null trail — never a
      // fabricated permission claim.
      robots: payload.robots ?? { rootAllowed: false, sitemaps: [] },
      pages: payload.pages ?? [],
      createdAt: row.createdAt,
    };
  }
}
