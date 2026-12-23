/**
 * T6 seam tests (correction spec §2 diagram): the Intent Library feeds
 * Product Landing Pages via site-intent mapping. The library is generated
 * on the recorded chain (no network), then matched against the recorded
 * inventory — one record per library record with real persona/scenario
 * bindings, the pipeline preferring library records over the map's
 * persona-less topics, and the landing_urls write-back that syncs the
 * match run into the records (idempotent, audit-trailed).
 */

import { describe, expect, it } from "vitest";

import type { MarketingGraph } from "@intentvisible/core-schema";
import { migratePluginDb, openPluginDb } from "@intentvisible/plugin-schema";
import type { PluginDb } from "@intentvisible/plugin-schema";

import { MarketingMapPipeline } from "../marketing-map/pipeline.js";
import type { MarketingMapEntry, MarketingMapStore } from "../marketing-map/store.js";
import {
  RECORDED_NOW,
  RECORDED_SHOP,
  recordedInventory,
  recordedKb,
} from "../marketing-map/recorded-fixture.js";
import { IntentLibraryPipeline } from "../intent-library/pipeline.js";
import { DrizzleIntentLibraryStore } from "../intent-library/store.js";
import {
  recordedDemandEnrichment,
  recordedLibraryAdapter,
} from "../intent-library/recorded-fixture.js";
import { matchLibraryRecordsToPages } from "./matcher.js";
import { SiteIntentPipeline } from "./pipeline.js";
import { DrizzleSiteIntentStore } from "./store.js";

const SHOP = RECORDED_SHOP;
const FIXED_NOW = RECORDED_NOW;
const fixedClock = { nowMs: () => Date.parse(FIXED_NOW), isoNow: () => FIXED_NOW, sleep: async () => {} };

const KB = recordedKb();
const INVENTORY = recordedInventory();

class MemoryMapStore implements MarketingMapStore {
  readonly rows = new Map<string, MarketingMapEntry>();
  async current(shopId: string): Promise<MarketingMapEntry | null> {
    const all = [...this.rows.values()].filter((row) => row.shopId === shopId);
    return all.sort((a, b) => b.version - a.version)[0] ?? null;
  }
  async nextVersion(shopId: string): Promise<number> {
    const current = await this.current(shopId);
    return current === null ? 1 : current.version + 1;
  }
  async save(entry: MarketingMapEntry): Promise<void> {
    this.rows.set(entry.id, entry);
  }
}

interface RecordedLibrary {
  db: PluginDb;
  store: DrizzleIntentLibraryStore;
  graph: MarketingGraph;
  records: () => Promise<Awaited<ReturnType<DrizzleIntentLibraryStore["currentRecords"]>>>;
}

/**
 * The full recorded library chain (T2 map → T3 expansion → T4 enrichment →
 * T5 prompts) over an in-memory store, exactly as the live-mode test
 * server composes it. Asserts the job completes so a broken recorded
 * fixture fails loudly here, not as a confusing downstream mismatch.
 */
async function makeRecordedLibrary(): Promise<RecordedLibrary> {
  const db = openPluginDb(":memory:");
  migratePluginDb(db);
  const store = new DrizzleIntentLibraryStore(db);
  const mapStore = new MemoryMapStore();
  const adapter = recordedLibraryAdapter();
  const mapPipeline = new MarketingMapPipeline({
    mapStore,
    readBrandKnowledge: async () => KB,
    readProductInventory: async () => INVENTORY,
    adapter,
    clock: fixedClock,
  });
  const pipeline = new IntentLibraryPipeline({
    mapPipeline,
    readBrandKnowledge: async () => KB,
    readProductInventory: async () => INVENTORY,
    store,
    adapter,
    clock: fixedClock,
    runDemandEnrichment: recordedDemandEnrichment(),
  });
  const start = await pipeline.start(SHOP);
  if (!start.ok) {
    throw new Error(`recorded library start failed: ${start.detail}`);
  }
  const deadline = Date.now() + 15_000;
  for (;;) {
    const job = await pipeline.job(start.job.job_id);
    if (job === null) throw new Error("job vanished");
    if (job.status !== "queued" && job.status !== "running") {
      if (job.status !== "complete") {
        throw new Error(`recorded library job failed: ${JSON.stringify(job.error)}`);
      }
      break;
    }
    if (Date.now() > deadline) throw new Error("recorded library job never settled");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const map = await mapStore.current(SHOP);
  if (map === null || map.map.kind !== "core") {
    throw new Error("the recorded chain did not produce a core map");
  }
  return { db, store, graph: map.map.graph, records: () => store.currentRecords(SHOP) };
}

describe("matchLibraryRecordsToPages — the library-backed match", () => {
  it("produces one record per library record with real persona/scenario bindings", async () => {
    const { graph, records } = await makeRecordedLibrary();
    const libraryRecords = await records();
    expect(libraryRecords.length).toBeGreaterThanOrEqual(15);

    const matched = matchLibraryRecordsToPages({ records: libraryRecords, graph, inventory: INVENTORY });
    expect(matched).toHaveLength(libraryRecords.length);
    // Every record keeps its graph anchors — real ids, never null the way
    // the map-topic path reports them.
    const byIntent = new Map(matched.map((record) => [record.intent_id, record]));
    for (const record of libraryRecords) {
      const match = byIntent.get(record.intent_id);
      expect(match?.persona_id).toBe(record.persona_id);
      expect(match?.scenario_id).toBe(record.scenario_id);
    }
    // At least one library intent matches the recorded inventory's product
    // page — the products-page join has something real to render.
    const matchedRecords = matched.filter((record) => record.status === "matched");
    expect(matchedRecords.length).toBeGreaterThan(0);
    const firstMatch = matchedRecords[0]!.matches[0]!;
    expect(firstMatch.url).toContain("solix");
  });

  it("leaves intents no page can serve explicitly unmatched", async () => {
    const { graph, records } = await makeRecordedLibrary();
    const libraryRecords = await records();
    const matched = matchLibraryRecordsToPages({ records: libraryRecords, graph, inventory: INVENTORY });
    for (const record of matched.filter((entry) => entry.status === "unmatched")) {
      expect(record.matches).toEqual([]);
    }
    expect(matched.every((record) => record.status === "matched" || record.status === "unmatched")).toBe(true);
  });
});

describe("SiteIntentPipeline — library records over map topics", () => {
  it("matches library records when the library exists", async () => {
    const { db, records, graph } = await makeRecordedLibrary();
    const libraryRecords = await records();
    const mapStore = new MemoryMapStore();
    await mapStore.save({
      id: "mm_lib",
      shopId: SHOP,
      version: 1,
      provenance: "llm_generated",
      kbId: "kb_lib",
      kbVersion: 1,
      inventoryRunId: INVENTORY.id,
      inventoryVersion: INVENTORY.version,
      country: "US",
      language: "en",
      map: { kind: "core", graph },
      createdAt: FIXED_NOW,
    });
    const pipeline = new SiteIntentPipeline({
      store: new DrizzleSiteIntentStore(db),
      readMarketingMap: (shopId) => mapStore.current(shopId),
      readInventory: async () => INVENTORY,
      clock: fixedClock,
      readLibraryRecords: async () => libraryRecords,
    });
    const outcome = await pipeline.run(SHOP, "deterministic");
    if (!outcome.ok) throw new Error(`site-intent run failed: ${outcome.detail}`);
    // One match record per library record, carrying the library ids —
    // approved records first, then by id.
    expect(outcome.run.intents).toHaveLength(libraryRecords.length);
    expect(new Set(outcome.run.intents.map((record) => record.intent_id))).toEqual(
      new Set(libraryRecords.map((record) => record.intent_id)),
    );
    expect(outcome.run.intents.some((record) => record.status === "matched")).toBe(true);
  });

  it("falls back to the map's intent topics when the library is empty", async () => {
    const { db, graph } = await makeRecordedLibrary();
    const mapStore = new MemoryMapStore();
    await mapStore.save({
      id: "mm_lib",
      shopId: SHOP,
      version: 1,
      provenance: "llm_generated",
      kbId: "kb_lib",
      kbVersion: 1,
      inventoryRunId: INVENTORY.id,
      inventoryVersion: INVENTORY.version,
      country: "US",
      language: "en",
      map: { kind: "core", graph },
      createdAt: FIXED_NOW,
    });
    const pipeline = new SiteIntentPipeline({
      store: new DrizzleSiteIntentStore(db),
      readMarketingMap: (shopId) => mapStore.current(shopId),
      readInventory: async () => INVENTORY,
      clock: fixedClock,
      readLibraryRecords: async () => [],
    });
    const outcome = await pipeline.run(SHOP, "deterministic");
    if (!outcome.ok) throw new Error(`site-intent run failed: ${outcome.detail}`);
    // The pre-library fallback: one record per graph topic, persona-less.
    expect(outcome.run.intents).toHaveLength(graph.intent_topics.length);
    expect(outcome.run.intents.every((record) => record.persona_id === null)).toBe(true);
  });
});

describe("IntentLibraryPipeline.syncLandingUrls — the match write-back", () => {
  it("writes matched urls per record, keeps unmatched empty, and is idempotent", async () => {
    const { db, records } = await makeRecordedLibrary();
    const libraryStore = new DrizzleIntentLibraryStore(db);
    const before = await records();
    const matchedIntent = before[0]!;
    const unmatchedIntent = before[1]!;

    const written = await writeBack(db, {
      id: "sim_sync_test",
      shopId: SHOP,
      version: 1,
      mapId: "mm_sync",
      mapVersion: 1,
      inventoryRunId: INVENTORY.id,
      inventoryVersion: INVENTORY.version,
      provenance: "generated",
      matchingMode: "deterministic",
      intents: [
        {
          intent_id: matchedIntent.intent_id,
          scenario_id: matchedIntent.scenario_id,
          persona_id: matchedIntent.persona_id,
          status: "matched",
          matches: [
            {
              url: INVENTORY.pages[0]!.url,
              title: INVENTORY.pages[0]!.title ?? "",
              rank: 1,
              score: 0.9,
              rationale: { product_alignment: "a", persona_fit: "b", scenario_fit: "c" },
              evidence: [],
            },
          ],
        },
        {
          intent_id: unmatchedIntent.intent_id,
          scenario_id: null,
          persona_id: null,
          status: "unmatched",
          matches: [],
        },
      ],
      createdAt: FIXED_NOW,
    });
    // Unmatched and absent records start with empty landing_urls — only
    // the matched intent's change creates a version.
    expect(written).toBe(1);

    const after = await records();
    const matched = after.find((record) => record.intent_id === matchedIntent.intent_id)!;
    expect(matched.landing_urls).toEqual([INVENTORY.pages[0]!.url]);
    expect(matched.intent_version).toBe(matchedIntent.intent_version + 1);
    const unmatched = after.find((record) => record.intent_id === unmatchedIntent.intent_id)!;
    expect(unmatched.landing_urls).toEqual([]);

    // The audit trail names the change source.
    const audit = await libraryStore.listAudit(SHOP, matchedIntent.intent_id);
    expect(audit.some((entry) => entry.changeSource === "site_intent_match")).toBe(true);
  });

  it("writes nothing when the run is unchanged", async () => {
    const { db, records } = await makeRecordedLibrary();
    const before = await records();
    const run = {
      id: "sim_sync_test",
      shopId: SHOP,
      version: 1,
      mapId: "mm_sync",
      mapVersion: 1,
      inventoryRunId: INVENTORY.id,
      inventoryVersion: INVENTORY.version,
      provenance: "generated" as const,
      matchingMode: "deterministic" as const,
      // An empty run over an empty-synced library changes nothing.
      intents: before.map((record) => ({
        intent_id: record.intent_id,
        scenario_id: record.scenario_id,
        persona_id: record.persona_id,
        status: "unmatched" as const,
        matches: [],
      })),
      createdAt: FIXED_NOW,
    };
    const first = await writeBack(db, run);
    const second = await writeBack(db, run);
    expect(first).toBe(0);
    expect(second).toBe(0);
  });

  it("skips retired records — the write-back never revives them (FIX-2)", async () => {
    const { db, records } = await makeRecordedLibrary();
    const before = await records();
    const target = before[0]!;
    // Retire one record through the merchant PATCH (the merchant surface
    // owns review_status; the pipeline owns the version write).
    const pipeline = new IntentLibraryPipeline({
      mapPipeline: {
        generate: async () => ({ ok: false, reason: "kb_missing", detail: "not exercised here" }),
      } as never,
      readBrandKnowledge: async () => null,
      readProductInventory: async () => null,
      store: new DrizzleIntentLibraryStore(db),
      adapter: recordedLibraryAdapter(),
      clock: fixedClock,
      runDemandEnrichment: recordedDemandEnrichment(),
    });
    const patched = await pipeline.patch(SHOP, target.intent_id, { review_status: "retired" });
    expect(patched.ok).toBe(true);
    const retiredVersion = await records().then((all) =>
      all.find((record) => record.intent_id === target.intent_id)!,
    );

    // A run that MATCHES the retired record would change its landing_urls —
    // the write-back must skip it: frozen history, no revival, no version.
    const written = await writeBack(db, {
      id: "sim_sync_retired",
      shopId: SHOP,
      version: 1,
      mapId: "mm_sync",
      mapVersion: 1,
      inventoryRunId: INVENTORY.id,
      inventoryVersion: INVENTORY.version,
      provenance: "generated",
      matchingMode: "deterministic",
      intents: [
        {
          intent_id: target.intent_id,
          scenario_id: target.scenario_id,
          persona_id: target.persona_id,
          status: "matched",
          matches: [
            {
              url: INVENTORY.pages[0]!.url,
              title: INVENTORY.pages[0]!.title ?? "",
              rank: 1,
              score: 0.9,
              rationale: { product_alignment: "a", persona_fit: "b", scenario_fit: "c" },
              evidence: [],
            },
          ],
        },
      ],
      createdAt: FIXED_NOW,
    });
    expect(written).toBe(0);
    const after = await records().then((all) =>
      all.find((record) => record.intent_id === target.intent_id)!,
    );
    expect(after.intent_version).toBe(retiredVersion.intent_version);
    expect(after.landing_urls).toEqual(retiredVersion.landing_urls);
  });
});

/** The write-back under test, via the pipeline that owns it. */
async function writeBack(db: PluginDb, run: Parameters<IntentLibraryPipeline["syncLandingUrls"]>[1]): Promise<number> {
  const pipeline = new IntentLibraryPipeline({
    mapPipeline: {
      generate: async () => ({ ok: false, reason: "kb_missing", detail: "not exercised here" }),
    } as never,
    readBrandKnowledge: async () => null,
    readProductInventory: async () => null,
    store: new DrizzleIntentLibraryStore(db),
    adapter: recordedLibraryAdapter(),
    clock: fixedClock,
    runDemandEnrichment: recordedDemandEnrichment(),
  });
  return pipeline.syncLandingUrls(run.shopId, run);
}
