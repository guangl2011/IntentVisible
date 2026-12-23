/**
 * FIX-10 (R11) — the persisted job store: a job id survives a store
 * restart (same plugin DB, new store instance), the active-job guard
 * reads persisted rows, and the boot-time sweep fails every job a dead
 * process left queued/running with the typed "interrupted" reason.
 * All on the in-memory libsql database — no network, no fixtures.
 */

import { describe, expect, it } from "vitest";

import { migratePluginDb, openPluginDb, type PluginDb } from "@intentvisible/plugin-schema";

import { DrizzleIntentLibraryJobStore } from "./job-store-drizzle.js";
import type { IntentLibraryJobRecord } from "./job-store.js";

const NOW = "2026-12-23T00:00:00.000Z";

function job(overrides?: Partial<IntentLibraryJobRecord>): IntentLibraryJobRecord {
  return {
    job_id: `intent_library_job_${Math.random().toString(36).slice(2)}`,
    shop_id: "shop_test",
    status: "running",
    steps: [
      { step: "marketing_map", status: "complete" },
      { step: "intent_expansion", status: "planned" },
      { step: "site_intent_match", status: "planned" },
      { step: "demand_enrichment", status: "planned" },
      { step: "prompt_generation", status: "planned" },
    ],
    records_written: 0,
    warnings: [],
    regenerate_prompts: "missing",
    error: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

async function migratedDb(): Promise<PluginDb> {
  const db = openPluginDb(":memory:");
  await migratePluginDb(db);
  return db;
}

describe("DrizzleIntentLibraryJobStore — persisted jobs (FIX-10)", () => {
  it("round-trips a job and survives a store restart on the same database", async () => {
    const db = await migratedDb();
    const store = new DrizzleIntentLibraryJobStore(db);
    const record = job({ status: "complete", records_written: 7 });
    await store.save(record);

    // A restart is a new store instance over the same DB — memory is gone.
    const restarted = new DrizzleIntentLibraryJobStore(db);
    const read = await restarted.get(record.job_id);
    expect(read).not.toBeNull();
    expect(read?.status).toBe("complete");
    expect(read?.records_written).toBe(7);
    expect(read?.steps).toHaveLength(5);
  });

  it("rewrites the row in place as the chain progresses — no duplicates", async () => {
    const db = await migratedDb();
    const store = new DrizzleIntentLibraryJobStore(db);
    const record = job();
    await store.save(record);
    await store.save({ ...record, status: "complete", updated_at: "2026-12-23T00:01:00.000Z" });

    const rows = await db.$client.execute("SELECT id FROM intent_library_jobs");
    expect(rows.rows).toHaveLength(1);
    const read = await store.get(record.job_id);
    expect(read?.status).toBe("complete");
    expect(read?.updated_at).toBe("2026-12-23T00:01:00.000Z");
  });

  it("returns the shop's most recent job from latestForShop", async () => {
    const db = await migratedDb();
    const store = new DrizzleIntentLibraryJobStore(db);
    await store.save(job({ job_id: "j1", created_at: "2026-12-23T00:00:00.000Z" }));
    await store.save(job({ job_id: "j2", created_at: "2026-12-23T00:05:00.000Z" }));

    const latest = await store.latestForShop("shop_test");
    expect(latest?.job_id).toBe("j2");
    expect(await store.latestForShop("shop_other")).toBeNull();
  });

  it("activeForShop finds the queued/running job and ignores terminal ones", async () => {
    const db = await migratedDb();
    const store = new DrizzleIntentLibraryJobStore(db);
    await store.save(job({ job_id: "done", status: "complete" }));
    expect(await store.activeForShop("shop_test")).toBeNull();

    await store.save(job({ job_id: "live", status: "running" }));
    const active = await store.activeForShop("shop_test");
    expect(active?.job_id).toBe("live");
  });

  it("the boot sweep fails every queued/running job with reason 'interrupted'", async () => {
    const db = await migratedDb();
    const store = new DrizzleIntentLibraryJobStore(db);
    await store.save(job({ job_id: "q", status: "queued" }));
    await store.save(job({ job_id: "r", status: "running" }));
    await store.save(job({ job_id: "c", status: "complete" }));
    await store.save(job({ job_id: "f", status: "failed" }));

    const swept = await store.failInterrupted("2026-12-23T01:00:00.000Z");
    expect(swept.sort()).toEqual(["q", "r"]);

    const sweptJob = await store.get("r");
    expect(sweptJob?.status).toBe("failed");
    expect(sweptJob?.error?.reason).toBe("interrupted");
    expect(sweptJob?.updated_at).toBe("2026-12-23T01:00:00.000Z");
    // A second sweep is a no-op — interrupted jobs are terminal.
    expect(await store.failInterrupted("2026-12-23T02:00:00.000Z")).toEqual([]);
  });

  it("the sweep leaves completed jobs untouched", async () => {
    const db = await migratedDb();
    const store = new DrizzleIntentLibraryJobStore(db);
    await store.save(job({ job_id: "c", status: "complete", records_written: 3 }));
    await store.failInterrupted(NOW);
    const read = await store.get("c");
    expect(read?.status).toBe("complete");
    expect(read?.error).toBeNull();
  });
});
