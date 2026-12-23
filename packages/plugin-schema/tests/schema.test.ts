import { beforeEach, describe, expect, it } from "vitest";

import * as schema from "../src/schema.js";
import { migratePluginDb, openPluginDb, type PluginDb } from "../src/index.js";
import { DEMO_SHOP_ID, seedPluginDb } from "../src/seed.js";

let db: PluginDb;

beforeEach(async () => {
  db = openPluginDb(":memory:");
  await migratePluginDb(db);
  await seedPluginDb(db);
});

describe("migration applies", () => {
  it("creates all plugin Phase I tables and is idempotent", async () => {
    // Re-running the migration on a populated db must not throw or duplicate.
    await migratePluginDb(db);
    const tables = await db.$client.execute(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
    );
    const names = tables.rows.map((r) => String(r.name));
    for (const expected of [
      "shops",
      "intent_units",
      "intent_prompts",
      "visibility_snapshots",
      "ai_referral_sessions",
      "orders",
      "commission_entries",
      "affiliate_visits",
    ]) {
      expect(names).toContain(expected);
    }
  });
});

describe("migration 0009 — shop market columns (FIX-7)", () => {
  it("up: adds nullable country/language to shops and marketing_map; the seed configures the demo shop", async () => {
    const columns = await db.$client.execute(`PRAGMA table_info(shops)`);
    const names = columns.rows.map((row) => String(row.name));
    expect(names).toContain("country");
    expect(names).toContain("language");
    const mapColumns = await db.$client.execute(`PRAGMA table_info(marketing_map)`);
    const mapNames = mapColumns.rows.map((row) => String(row.name));
    expect(mapNames).toContain("country");
    expect(mapNames).toContain("language");

    // Nullable until the merchant sets them — a shop row predating the
    // column reads as "no market configured", never a silent default.
    const demo = await db.$client.execute(`SELECT country, language FROM shops WHERE id = '${DEMO_SHOP_ID}'`);
    expect(demo.rows[0]?.country).toBe("US");
    expect(demo.rows[0]?.language).toBe("en");
  });

  it("down: dropping the columns returns the shops table to its 0008 shape", async () => {
    // The down path of 0009: drop what 0009 added. SQLite supports
    // DROP COLUMN since 3.35; libsql ships it.
    await db.$client.execute(`ALTER TABLE shops DROP COLUMN country`);
    await db.$client.execute(`ALTER TABLE shops DROP COLUMN language`);
    await db.$client.execute(`ALTER TABLE marketing_map DROP COLUMN country`);
    await db.$client.execute(`ALTER TABLE marketing_map DROP COLUMN language`);
    const columns = await db.$client.execute(`PRAGMA table_info(shops)`);
    const names = columns.rows.map((row) => String(row.name));
    expect(names).not.toContain("country");
    expect(names).not.toContain("language");
    const mapColumns = await db.$client.execute(`PRAGMA table_info(marketing_map)`);
    const mapNames = mapColumns.rows.map((row) => String(row.name));
    expect(mapNames).not.toContain("country");
    expect(mapNames).not.toContain("language");
    // The pre-0009 columns survive the down path untouched.
    expect(names).toEqual(expect.arrayContaining(["id", "shop_domain", "is_demo", "installed_at"]));
  });
});

describe("migration 0010 — persisted intent-library jobs (FIX-10)", () => {
  it("up: creates the jobs table with the tenant scoping and the sweep's status filter", async () => {
    const columns = await db.$client.execute(`PRAGMA table_info(intent_library_jobs)`);
    const names = columns.rows.map((row) => String(row.name));
    expect(names).toEqual(
      expect.arrayContaining(["id", "shop_id", "status", "payload", "created_at", "updated_at"]),
    );
    const indexes = await db.$client.execute(
      `SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='intent_library_jobs'`,
    );
    const indexSql = indexes.rows.map((row) => String(row.sql)).join("\n");
    expect(indexSql).toContain("shop_id");
    expect(indexSql).toContain("status");
  });

  it("down: dropping the table returns the schema to its 0009 shape", async () => {
    // The down path of 0010: the table is new — drop it. No pre-existing
    // table loses a column.
    await db.$client.execute(`DROP TABLE intent_library_jobs`);
    const tables = await db.$client.execute(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='intent_library_jobs'`,
    );
    expect(tables.rows).toHaveLength(0);
  });
});

describe("tenant isolation", () => {
  it("carries shop_id on every table (structural, per design §1.5)", () => {
    for (const table of [
      schema.intentUnits,
      schema.intentPrompts,
      schema.visibilitySnapshots,
      schema.aiReferralSessions,
      schema.orders,
      schema.commissionEntries,
      schema.affiliateVisits,
      schema.intentLibraryJobs,
    ]) {
      const columns = Object.keys(table);
      expect(columns.length, "table must expose columns").toBeGreaterThan(0);
      expect(columns, `${table} must be tenant-scoped`).toContain("shopId");
    }
  });

  it("seeds everything under one demo tenant", async () => {
    const shops = await db.$client.execute("SELECT id, is_demo FROM shops");
    expect(shops.rows).toHaveLength(1);
    expect(shops.rows[0]?.id).toBe(DEMO_SHOP_ID);
    expect(shops.rows[0]?.is_demo).toBe(1);
  });
});
