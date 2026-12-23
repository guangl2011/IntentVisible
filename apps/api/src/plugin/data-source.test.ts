/**
 * FIX-6 acceptance: the data-source transport contract.
 *
 * 1. Every /v1/plugin response — error responses included — carries
 *    `x-data-source: fixtures | live`, stamped by buildApp from the
 *    composition's pluginDataSource (dev-fixture-server → "fixtures";
 *    server.ts and dev-live-server → "live").
 * 2. The library routes send NO response-level `data_mode` header (the
 *    library's provenance is per record and per field — see
 *    intent-library/routes.ts); the seed-backed plugin surface keeps its
 *    data_mode header in both compositions.
 * 3. Nothing in a live composition stamps data_mode llm_simulated — the
 *    header is provider_measured or absent, never the demo label.
 *
 * The composition mirrors the real entrypoints: the fixture composition
 * mounts the seeded plugin surface over the demo seed; the live
 * composition mounts the same surface at provider_measured plus the live
 * Intent Library routes. The analyze pipeline and both library LLM seams
 * are never invoked — GET reads only — so their adapters throw if a test
 * ever wanders into generation.
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { migratePluginDb, openPluginDb } from "@intentvisible/plugin-schema";
import type { PluginDb } from "@intentvisible/plugin-schema";
import { DEMO_SHOP_ID, SEED_AS_OF } from "@intentvisible/plugin-schema/seed";
import type { LlmAdapter } from "@intentvisible/intent-engine";
import { LocalFileSnapshotStore } from "@intentvisible/url-extractor";

import { AnalyzePipeline, InProcessQueue, MemoryJobStore, MemoryLibraryStore, buildApp } from "../index.js";
import { DrizzlePluginReadStore, openSeededPluginDb } from "./store.js";
import { DrizzleMarketingMapStore } from "./marketing-map/store.js";
import { MarketingMapPipeline } from "./marketing-map/pipeline.js";
import { DrizzleIntentLibraryStore } from "./intent-library/store.js";
import { IntentLibraryPipeline } from "./intent-library/pipeline.js";

const SHOP = DEMO_SHOP_ID;
const base = `/v1/plugin/shops/${SHOP}`;

const clock = { nowMs: () => Date.now(), isoNow: () => new Date().toISOString(), sleep: async () => {} };

/** GET-read-only composition: any LLM call is a test bug, not a fallback. */
const unusedAdapter: LlmAdapter = {
  complete: async () => {
    throw new Error("data-source contract tests never generate");
  },
};

async function migratedDb(): Promise<PluginDb> {
  const db = openPluginDb(":memory:");
  await migratePluginDb(db);
  return db;
}

/** The analyze pipeline is never exercised here — it only makes buildApp constructible. */
async function analyzePipeline(): Promise<AnalyzePipeline> {
  const snapshotStore = new LocalFileSnapshotStore(
    join(await mkdtemp(join(tmpdir(), "data-source-snapshots-")), "snapshots"),
  );
  return new AnalyzePipeline({
    jobStore: new MemoryJobStore(),
    libraryStore: new MemoryLibraryStore(),
    queue: new InProcessQueue(1),
    extractorDeps: { clock, fetchImpl: async () => { throw new Error("not fetched"); }, snapshotStore },
    llmAdapter: unusedAdapter,
  });
}

async function liveComposition(): Promise<Awaited<ReturnType<typeof buildApp>>> {
  const [db, pluginDb] = await Promise.all([migratedDb(), openSeededPluginDb()]);
  const libraryPipeline = new IntentLibraryPipeline({
    mapPipeline: new MarketingMapPipeline({
      mapStore: new DrizzleMarketingMapStore(db),
      readBrandKnowledge: async () => {
        throw new Error("not read in header tests");
      },
      readProductInventory: async () => {
        throw new Error("not read in header tests");
      },
      adapter: unusedAdapter,
      clock,
    }),
    readBrandKnowledge: async () => {
      throw new Error("not read in header tests");
    },
    readProductInventory: async () => {
      throw new Error("not read in header tests");
    },
    store: new DrizzleIntentLibraryStore(db),
    adapter: unusedAdapter,
    clock,
    runDemandEnrichment: async () => {
      throw new Error("not run in header tests");
    },
  });
  return buildApp({
    pipeline: await analyzePipeline(),
    jobStore: new MemoryJobStore(),
    libraryStore: new MemoryLibraryStore(),
    pluginDataSource: "live",
    plugin: {
      store: new DrizzlePluginReadStore(pluginDb),
      dataMode: "provider_measured",
      asOf: SEED_AS_OF,
      // The library surface owns /v1/plugin/shops/:shop_id/intents here,
      // exactly as server.ts and dev-live-server compose it.
      omitIntentsRoutes: true,
    },
    intentLibrary: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: libraryPipeline,
      readMap: async () => null,
      readEnrichmentRun: async () => null,
    },
  });
}

async function fixtureComposition(): Promise<Awaited<ReturnType<typeof buildApp>>> {
  const pluginDb = await openSeededPluginDb();
  return buildApp({
    pipeline: await analyzePipeline(),
    jobStore: new MemoryJobStore(),
    libraryStore: new MemoryLibraryStore(),
    // The dev-fixture-server composition: demo seed, demo data_mode.
    pluginDataSource: "fixtures",
    plugin: {
      store: new DrizzlePluginReadStore(pluginDb),
      dataMode: "llm_simulated",
      asOf: SEED_AS_OF,
      omitIntentsRoutes: true,
    },
  });
}

describe("x-data-source contract (FIX-6)", () => {
  it("fixture composition: every plugin response names x-data-source fixtures, errors included", async () => {
    const app = await fixtureComposition();
    const ok = await app.inject({ method: "GET", url: `${base}/overview` });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["x-data-source"]).toBe("fixtures");
    expect(ok.headers["data_mode"]).toBe("llm_simulated");

    const miss = await app.inject({ method: "GET", url: "/v1/plugin/shops/unknown_shop/overview" });
    expect(miss.statusCode).toBe(404);
    expect(miss.headers["x-data-source"]).toBe("fixtures");
  });

  it("live composition: x-data-source live, library routes send no data_mode, nothing stamps llm_simulated", async () => {
    const app = await liveComposition();

    // Library-owned reads: the transport carries the source flag and no
    // response-level data_mode at all.
    const libraryPaths = [
      `${base}/intents`,
      `/v1/plugin/intent-library?shop_id=${SHOP}`,
      `/v1/plugin/intent-library/${encodeURIComponent("intent_none")}?shop_id=${SHOP}`,
    ];
    for (const path of libraryPaths) {
      const res = await app.inject({ method: "GET", url: path });
      expect(res.headers["x-data-source"]).toBe("live");
      expect(res.headers["data_mode"]).toBeUndefined();
    }

    // Seed-backed plugin surface keeps its data_mode header — but in a
    // live composition it can only say provider_measured, never the demo
    // label (headers and enveloped bodies both checked).
    const overview = await app.inject({ method: "GET", url: `${base}/overview` });
    expect(overview.headers["x-data-source"]).toBe("live");
    expect(overview.headers["data_mode"]).toBe("provider_measured");
    expect(JSON.stringify(overview.json())).not.toContain("llm_simulated");

    const miss = await app.inject({ method: "GET", url: "/v1/plugin/shops/unknown_shop/overview" });
    expect(miss.headers["x-data-source"]).toBe("live");
    expect(miss.headers["data_mode"]).not.toBe("llm_simulated");
  });

  it("buildApp refuses a plugin surface without a named data source", () => {
    expect(() =>
      buildApp({
        pipeline: null as unknown as AnalyzePipeline,
        jobStore: new MemoryJobStore(),
        libraryStore: new MemoryLibraryStore(),
        plugin: {
          store: null as unknown as DrizzlePluginReadStore,
          dataMode: "provider_measured",
          asOf: SEED_AS_OF,
        },
      }),
    ).toThrow(/pluginDataSource/);
  });
});
