/**
 * T4 demand enrichment + S/A/B priority tests (correction spec §4 T4).
 * Every LLM call replays the recorded Solix fixture and every
 * treg/DataForSEO call replays a recorded response — no test touches the
 * network. Covered: the volume-tier threshold constant, the void-rate
 * fallback ladder, the hand-computed tier table over derivePriorityTier,
 * the pipeline writing measured volume + run id into each record's demand
 * block, no_data rendering "not measured" (never zero), the missing-input
 * unscored reasons, the typed treg warning (records stay not_requested,
 * job completes), and idempotent replay writing no new versions.
 */

import { describe, expect, it } from "vitest";

import type { IntentLibraryRecordV3, MarketingGraph } from "@intentvisible/core-schema";
import {
  VOID_OPPORTUNITY_THRESHOLD_PCT,
} from "@intentvisible/metrics";

import {
  migratePluginDb,
  openPluginDb,
} from "@intentvisible/plugin-schema";
import type { PluginDb } from "@intentvisible/plugin-schema";

import { MarketingMapPipeline, type MarketingMapPipelineDeps } from "../marketing-map/pipeline.js";
import type { MarketingMapEntry, MarketingMapStore } from "../marketing-map/store.js";
import {
  RECORDED_NOW,
  RECORDED_SHOP,
  recordedInventory,
  recordedKb,
} from "../marketing-map/recorded-fixture.js";
import type { EnrichedKeyword } from "../keyword-enrichment/types.js";
import { DrizzleIntentLibraryStore } from "./store.js";
import {
  buildDemandBlock,
  buildPriority,
  collectEnrichmentKeywords,
  fingerprintPhrasesOfGraph,
  FIT_NOT_ESTIMATED,
  GAP_NOT_MEASURED,
  resolveVoidRate,
  selectIntentDemand,
  spotCheckVoidRateOfGraph,
  VOLUME_NOT_MEASURED,
  VOLUME_TIER_THRESHOLDS,
  volumeTierFromVolume,
} from "./demand-enrichment.js";
import {
  recordedLibraryAdapter,
} from "./recorded-fixture.js";
import { IntentLibraryPipeline, type IntentLibraryPipelineDeps } from "./pipeline.js";

const SHOP = RECORDED_SHOP;
const FIXED_NOW = RECORDED_NOW;

const KB = recordedKb();
const INVENTORY = recordedInventory();
const fixedClock = { nowMs: () => Date.parse(FIXED_NOW), isoNow: () => FIXED_NOW, sleep: async () => {} };

// ── Recorded DataForSEO fixture ─────────────────────────────────────────────

/** A measured keyword row the way the enrichment run records it. */
function measuredRow(keyword: string, searchVolume: number, cpc: number, competition: number): EnrichedKeyword {
  return {
    keyword,
    status: "measured",
    volume: { search_volume: searchVolume, cpc, competition, monthly_history: [] },
    serp: [],
  };
}

/** The relay's "no row for this keyword" answer — an answer, never a zero. */
function noDataRow(keyword: string): EnrichedKeyword {
  return { keyword, status: "no_data", volume: null, serp: [] };
}

/**
 * The recorded enrichment data for the Solix fixture's demand keywords.
 * Keywords absent here come back no_data, exactly as the relay does.
 */
const RECORDED_T4_VOLUMES = new Map<string, EnrichedKeyword>([
  // Intent "how long a power station runs a 12v fridge overnight" (fit 0.9):
  // two measured keywords, the higher volume wins.
  ["12v fridge power station runtime", measuredRow("12v fridge power station runtime", 1500, 0.85, 0.42)],
  ["fridge overnight camping battery", measuredRow("fridge overnight camping battery", 220, 0.5, 0.3)],
  // "a cooler of spoiled food after a warm night" (fit 0.7): one measured keyword.
  ["camping battery dies overnight", measuredRow("camping battery dies overnight", 220, 0.5, 0.3)],
  // "power station capacity two nights" (fit 0.85): only the long-tail
  // keyword measured → volume_tier low → the B tier's long-tail case.
  ["power station capacity two nights", noDataRow("power station capacity two nights")],
  ["wh calculator camping", measuredRow("wh calculator camping", 40, 0.2, 0.1)],
  // "quiet camping fridge" (fit 0.8): high volume but the visibility run
  // never measured this intent and no spot-check ran → gap_not_measured.
  ["quiet camping fridge power", measuredRow("quiet camping fridge power", 5000, 0.9, 0.5)],
  ["silent power station campground", noDataRow("silent power station campground")],
]);

/** The persona AI language fingerprint phrases the recorded graph carries. */
const RECORDED_FINGERPRINT_PHRASES = [
  "asks in plain urgent English about fridge runtime",
  "asks about laptop-hour estimates in plain language",
  "asks about blackout runtime and device compatibility",
];

/** A void rate the scripted visibility run measured, or undefined to omit. */
function voidFor(record: IntentLibraryRecordV3): number | undefined {
  const keywords = record.demand.keywords;
  // The fridge-runtime intent: open gap at/over the 25% threshold → S.
  if (keywords.includes("12v fridge power station runtime")) return 30;
  // The spoiled-food intent: entrenched competitors below the threshold → A.
  if (keywords.includes("camping battery dies overnight")) return 10;
  // The capacity/cost-comparison intent: open gap → the long-tail B case.
  if (keywords.includes("wh calculator camping")) return 30;
  // The quiet-camping intent is deliberately NOT in the visibility run —
  // the gap input is missing there.
  return 30;
}

// ── Pure-function tests: the hand-computed table ────────────────────────────

describe("volumeTierFromVolume — the ONE threshold constant", () => {
  it("draws the tier boundaries at the config constant", () => {
    expect(VOLUME_TIER_THRESHOLDS).toEqual({ high: 1000, medium: 100 });
    expect(volumeTierFromVolume(0)).toBe("low");
    expect(volumeTierFromVolume(99)).toBe("low");
    expect(volumeTierFromVolume(100)).toBe("medium");
    expect(volumeTierFromVolume(999)).toBe("medium");
    expect(volumeTierFromVolume(1000)).toBe("high");
    expect(volumeTierFromVolume(74000)).toBe("high");
  });
});

describe("resolveVoidRate — the measured-or-absent ladder", () => {
  it("prefers the visibility run's per-intent measurement, including a measured 0", () => {
    expect(resolveVoidRate(30, 12)).toBe(30);
    expect(resolveVoidRate(0, 12)).toBe(0);
    expect(resolveVoidRate(0, null)).toBe(0);
  });
  it("falls back to the Stage A spot-check, then stays absent", () => {
    expect(resolveVoidRate(undefined, 12)).toBe(12);
    expect(resolveVoidRate(undefined, null)).toBeNull();
  });
});

describe("spotCheckVoidRateOfGraph — the pooled Stage A probe", () => {
  it("reads the spot-check void from any intent topic", () => {
    const graph = {
      intent_topics: [{ gap: { void_rate_pct: 18 } }],
    } as unknown as Pick<MarketingGraph, "intent_topics">;
    expect(spotCheckVoidRateOfGraph(graph)).toBe(18);
  });
  it("is null when the probe never ran (KB-modeled graphs have no topics)", () => {
    const graph = { intent_topics: [] } as unknown as Pick<MarketingGraph, "intent_topics">;
    expect(spotCheckVoidRateOfGraph(graph)).toBeNull();
  });
});

describe("collectEnrichmentKeywords — demand keywords plus fingerprint phrases", () => {
  it("unions, trims, and deduplicates in stable order, phrases last", () => {
    const records = [
      { demand: { keywords: [" 12v fridge runtime ", "camping battery"] } },
      { demand: { keywords: ["camping battery", ""] } },
    ];
    const phrases = ["  asks in plain urgent English about fridge runtime "];
    expect(collectEnrichmentKeywords(records, phrases)).toEqual([
      "12v fridge runtime",
      "camping battery",
      "asks in plain urgent English about fridge runtime",
    ]);
  });
});

describe("fingerprintPhrasesOfGraph", () => {
  it("lifts each persona's ai_language_fingerprint text", () => {
    const personas = [
      { ai_language_fingerprint: { text: "phrase one" } },
      { ai_language_fingerprint: { text: "phrase two" } },
    ];
    expect(fingerprintPhrasesOfGraph(personas)).toEqual(["phrase one", "phrase two"]);
  });
});

describe("selectIntentDemand — the intent's own keywords, best measured volume", () => {
  it("returns no_data when none of the intent's keywords measured", () => {
    const byKeyword = new Map([
      ["other keyword", measuredRow("other keyword", 5000, 1, 1)],
      ["null volume", { ...measuredRow("null volume", 0, 1, 1), volume: { search_volume: null, cpc: 1, competition: 1, monthly_history: [] } }],
    ]);
    expect(selectIntentDemand(["missing", "null volume"], byKeyword)).toEqual({
      status: "no_data",
      monthly_search_volume: null,
      cpc: null,
      competition: null,
      selected_keyword: null,
    });
  });
  it("selects the highest measured volume and carries its cpc and competition", () => {
    const byKeyword = new Map([
      ["12v fridge power station runtime", measuredRow("12v fridge power station runtime", 1500, 0.85, 0.42)],
      ["fridge overnight camping battery", measuredRow("fridge overnight camping battery", 220, 0.5, 0.3)],
    ]);
    expect(selectIntentDemand(["12v fridge power station runtime", "fridge overnight camping battery"], byKeyword)).toEqual({
      status: "measured",
      monthly_search_volume: 1500,
      cpc: 0.85,
      competition: 0.42,
      selected_keyword: "12v fridge power station runtime",
    });
  });
});

describe("buildDemandBlock — the run ref is the provenance of every answer", () => {
  const record = { demand: { keywords: ["12v fridge power station runtime"] } } as Pick<IntentLibraryRecordV3, "demand">;
  it("stamps dataforseo_measured provenance on a measured block", () => {
    expect(
      buildDemandBlock(
        record,
        { status: "measured", monthly_search_volume: 1500, cpc: 0.85, competition: 0.42, selected_keyword: "12v fridge power station runtime" },
        { id: "kenr_t4", version: 3 },
      ),
    ).toEqual({
      keywords: ["12v fridge power station runtime"],
      monthly_search_volume: 1500,
      cpc: 0.85,
      competition: 0.42,
      status: "measured",
      source: "dataforseo_measured",
      enrichment_run_id: "kenr_t4",
      enrichment_version: 3,
    });
  });
  it("keeps no_data at null volume with the run id — not measured, never zero", () => {
    const block = buildDemandBlock(
      record,
      { status: "no_data", monthly_search_volume: null, cpc: null, competition: null, selected_keyword: null },
      { id: "kenr_t4", version: 3 },
    );
    expect(block.status).toBe("no_data");
    expect(block.monthly_search_volume).toBeNull();
    expect(block.source).toBeNull();
    expect(block.enrichment_run_id).toBe("kenr_t4");
    expect(block.enrichment_version).toBe(3);
  });
});

describe("buildPriority — the hand-computed tier table over derivePriorityTier", () => {
  // Gap-open boundary comes from the shared metrics constant (25%).
  const OPEN = VOID_OPPORTUNITY_THRESHOLD_PCT + 5; // 30
  const ENTRENCHED = VOID_OPPORTUNITY_THRESHOLD_PCT - 15; // 10

  it("S = volume high + fit strong + gap open", () => {
    expect(buildPriority({ demandMeasured: true, fitScore: 0.9, voidRatePct: OPEN, monthlySearchVolume: 1500 })).toEqual({
      tier: "S",
      volume_tier: "high",
      fit_score: 0.9,
      void_rate_pct: OPEN,
      status: "scored",
    });
  });
  it("A = clear demand, entrenched competitors", () => {
    expect(buildPriority({ demandMeasured: true, fitScore: 0.7, voidRatePct: ENTRENCHED, monthlySearchVolume: 220 })).toEqual({
      tier: "A",
      volume_tier: "medium",
      fit_score: 0.7,
      void_rate_pct: ENTRENCHED,
      status: "scored",
    });
  });
  it("B = the long tail, no matter how open the gap", () => {
    expect(buildPriority({ demandMeasured: true, fitScore: 0.85, voidRatePct: OPEN, monthlySearchVolume: 40 })).toEqual({
      tier: "B",
      volume_tier: "low",
      fit_score: 0.85,
      void_rate_pct: OPEN,
      status: "scored",
    });
  });
  it("B = a fit/business mismatch, no matter how attractive the volume", () => {
    expect(buildPriority({ demandMeasured: true, fitScore: 0.4, voidRatePct: OPEN, monthlySearchVolume: 5000 })).toEqual({
      tier: "B",
      volume_tier: "high",
      fit_score: 0.4,
      void_rate_pct: OPEN,
      status: "scored",
    });
  });
  it("unmeasured volume → unscored volume_not_measured, volume_tier null", () => {
    expect(buildPriority({ demandMeasured: false, fitScore: 0.9, voidRatePct: OPEN, monthlySearchVolume: null })).toEqual({
      tier: null,
      volume_tier: null,
      fit_score: 0.9,
      void_rate_pct: OPEN,
      status: "unscored",
      unscored_reason: VOLUME_NOT_MEASURED,
    });
  });
  it("unmeasured gap → unscored gap_not_measured, tier null but volume_tier kept", () => {
    expect(buildPriority({ demandMeasured: true, fitScore: 0.8, voidRatePct: null, monthlySearchVolume: 5000 })).toEqual({
      tier: null,
      volume_tier: "high",
      fit_score: 0.8,
      void_rate_pct: null,
      status: "unscored",
      unscored_reason: GAP_NOT_MEASURED,
    });
  });
  it("missing fit → unscored fit_not_estimated", () => {
    expect(buildPriority({ demandMeasured: true, fitScore: null, voidRatePct: OPEN, monthlySearchVolume: 1500 })).toEqual({
      tier: null,
      volume_tier: "high",
      fit_score: null,
      void_rate_pct: OPEN,
      status: "unscored",
      unscored_reason: FIT_NOT_ESTIMATED,
    });
  });
});

// ── Pipeline tests over the recorded fixture ────────────────────────────────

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

interface T4Harness {
  db: PluginDb;
  store: DrizzleIntentLibraryStore;
  pipeline: IntentLibraryPipeline;
  /** The keywords the enrichment run submitted, recorded for assertions. */
  submittedKeywords: string[];
}

function makeT4Harness(overrides?: {
  /** Scripted enrichment outcome; defaults to the recorded fixture. */
  runDemandEnrichment?: IntentLibraryPipelineDeps["runDemandEnrichment"];
  /** Per-intent visibility void, or undefined to leave the intent unmeasured. */
  voidFor?: (record: IntentLibraryRecordV3) => number | undefined;
}): T4Harness {
  const db = openPluginDb(":memory:");
  migratePluginDb(db);
  const store = new DrizzleIntentLibraryStore(db);
  const adapter = recordedLibraryAdapter();
  const mapPipeline = new MarketingMapPipeline({
    mapStore: new MemoryMapStore(),
    readBrandKnowledge: async () => KB,
    readProductInventory: async () => INVENTORY,
    adapter,
    clock: fixedClock,
  } satisfies MarketingMapPipelineDeps);
  const submittedKeywords: string[] = [];
  const defaultEnrichment: IntentLibraryPipelineDeps["runDemandEnrichment"] = async (
    _shopId,
    keywords,
  ) => {
    submittedKeywords.push(...keywords);
    return {
      ok: true,
      runId: "kenr_t4_recorded",
      runVersion: 3,
      keywords: keywords.map((keyword) => RECORDED_T4_VOLUMES.get(keyword) ?? noDataRow(keyword)),
    };
  };
  const pipeline = new IntentLibraryPipeline({
    mapPipeline,
    readBrandKnowledge: async () => KB,
    readProductInventory: async () => INVENTORY,
    store,
    adapter,
    clock: fixedClock,
    runDemandEnrichment: overrides?.runDemandEnrichment ?? defaultEnrichment,
    readVisibilityIntentVoid: async (shopId) => {
      const records = await store.currentRecords(shopId);
      const voids = new Map<string, number>();
      for (const record of records) {
        // An override returning undefined means "leave unmeasured" — do not
        // fall through to the default script.
        const voidRate =
          overrides?.voidFor !== undefined ? overrides.voidFor(record) : voidFor(record);
        if (voidRate !== undefined) voids.set(record.intent_id, voidRate);
      }
      return voids;
    },
  });
  return { db, store, pipeline, submittedKeywords };
}

/** Waits until the job leaves queued/running, then returns it. */
async function settled(
  pipeline: IntentLibraryPipeline,
  jobId: string,
): Promise<NonNullable<Awaited<ReturnType<IntentLibraryPipeline["job"]>>>> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const job = await pipeline.job(jobId);
    if (job === null) {
      throw new Error(`job ${jobId} vanished`);
    }
    if (job.status !== "queued" && job.status !== "running") {
      return job;
    }
    if (Date.now() > deadline) {
      throw new Error(`job ${jobId} never settled (status ${job.status})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function recordWithKeyword(records: IntentLibraryRecordV3[], keyword: string): IntentLibraryRecordV3 {
  const found = records.find((record) => record.demand.keywords.includes(keyword));
  if (found === undefined) {
    throw new Error(`no generated record carries the keyword "${keyword}"`);
  }
  return found;
}

describe("IntentLibraryPipeline T4 — demand enrichment over the recorded fixture", () => {
  it("submits demand keywords plus persona fingerprint phrases to one brand_knowledge run", async () => {
    const { pipeline, submittedKeywords } = makeT4Harness();
    const start = await pipeline.start(SHOP);
    if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.error).toBeNull();

    // The fingerprint phrases ride in the same run as the demand keywords.
    for (const phrase of RECORDED_FINGERPRINT_PHRASES) {
      expect(submittedKeywords).toContain(phrase);
    }
    // And so do every generated intent's demand keywords.
    expect(submittedKeywords).toContain("12v fridge power station runtime");
    expect(submittedKeywords).toContain("power station for sump pump");
    // Order-stable, deduplicated.
    expect(new Set(submittedKeywords).size).toBe(submittedKeywords.length);
  });

  it("writes measured volume + run id into demand blocks and tiers matching the hand-computed table", async () => {
    const { pipeline } = makeT4Harness();
    const start = await pipeline.start(SHOP);
    if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("complete");

    const records = await pipeline.current(SHOP);
    expect(records.length).toBeGreaterThan(0);

    // The S intent: high measured volume, strong fit, open gap.
    const sRecord = recordWithKeyword(records, "12v fridge power station runtime");
    expect(sRecord.demand).toMatchObject({
      status: "measured",
      monthly_search_volume: 1500,
      cpc: 0.85,
      competition: 0.42,
      source: "dataforseo_measured",
      enrichment_run_id: "kenr_t4_recorded",
      enrichment_version: 3,
    });
    expect(sRecord.priority).toEqual({
      tier: "S",
      volume_tier: "high",
      fit_score: 0.9,
      void_rate_pct: 30,
      status: "scored",
    });

    // The A intent: medium demand, entrenched competitors.
    const aRecord = recordWithKeyword(records, "camping battery dies overnight");
    expect(aRecord.demand).toMatchObject({ status: "measured", monthly_search_volume: 220, enrichment_run_id: "kenr_t4_recorded" });
    expect(aRecord.priority).toEqual({
      tier: "A",
      volume_tier: "medium",
      fit_score: 0.7,
      void_rate_pct: 10,
      status: "scored",
    });

    // The B intent: only a long-tail keyword measured.
    const bRecord = recordWithKeyword(records, "wh calculator camping");
    expect(bRecord.demand).toMatchObject({ status: "measured", monthly_search_volume: 40 });
    expect(bRecord.priority).toEqual({
      tier: "B",
      volume_tier: "low",
      fit_score: 0.85,
      void_rate_pct: 30,
      status: "scored",
    });

    // Every unscored record names its missing input — never a guessed tier.
    const unscored = records.filter((record) => record.priority.status === "unscored");
    for (const record of unscored) {
      expect([VOLUME_NOT_MEASURED, GAP_NOT_MEASURED]).toContain(record.priority.unscored_reason);
    }
  });

  it("renders no_data as 'not measured' with the run id, never a zero", async () => {
    const { pipeline } = makeT4Harness();
    const start = await pipeline.start(SHOP);
    if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
    await settled(pipeline, start.job.job_id);
    const records = await pipeline.current(SHOP);

    // An intent whose keywords all came back no_data.
    const noDataRecord = recordWithKeyword(records, "power station recharge time solar");
    expect(noDataRecord.demand.status).toBe("no_data");
    expect(noDataRecord.demand.monthly_search_volume).toBeNull();
    expect(noDataRecord.demand.enrichment_run_id).toBe("kenr_t4_recorded");
    expect(noDataRecord.demand.source).toBeNull();
    expect(noDataRecord.priority).toEqual({
      tier: null,
      volume_tier: null,
      fit_score: 0.7,
      void_rate_pct: 30,
      status: "unscored",
      unscored_reason: "volume_not_measured",
    });
  });

  it("leaves no tier on an intent missing any scoring input (gap unmeasured)", async () => {
    const { pipeline } = makeT4Harness({
      voidFor: (record) =>
        record.demand.keywords.includes("quiet camping fridge power") ? undefined : 30,
    });
    const start = await pipeline.start(SHOP);
    if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
    await settled(pipeline, start.job.job_id);
    const records = await pipeline.current(SHOP);

    const gapMissing = recordWithKeyword(records, "quiet camping fridge power");
    expect(gapMissing.demand.status).toBe("measured");
    expect(gapMissing.demand.monthly_search_volume).toBe(5000);
    expect(gapMissing.priority).toEqual({
      tier: null,
      volume_tier: "high",
      fit_score: 0.8,
      void_rate_pct: null,
      status: "unscored",
      unscored_reason: "gap_not_measured",
    });
  });

  it("completes with a typed warning on a treg failure; records stay not_requested", async () => {
    const { pipeline } = makeT4Harness({
      runDemandEnrichment: async () => ({
        ok: false,
        reason: "treg_rate_limited",
        detail: "quota exhausted for December",
      }),
    });
    const start = await pipeline.start(SHOP);
    if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
    const job = await settled(pipeline, start.job.job_id);

    // The chain completes — the typed failure is a warning, not a failure.
    expect(job.status).toBe("complete");
    expect(job.error).toBeNull();
    const step = job.steps.find((entry) => entry.step === "demand_enrichment");
    expect(step).toMatchObject({
      status: "warning",
      detail: expect.stringContaining("treg_rate_limited"),
    });
    expect(step?.detail).toContain("quota exhausted for December");

    const records = await pipeline.current(SHOP);
    for (const record of records) {
      expect(record.demand.status).toBe("not_requested");
      expect(record.demand.enrichment_run_id).toBeNull();
      expect(record.priority.status).toBe("unscored");
      expect(record.priority.tier).toBeNull();
    }
  });

  it("replays idempotently — the same run writes no new versions", async () => {
    const { pipeline } = makeT4Harness();
    const first = await pipeline.start(SHOP);
    if (!first.ok) throw new Error(`start failed: ${JSON.stringify(first)}`);
    await settled(pipeline, first.job.job_id);
    const afterFirst = await pipeline.current(SHOP);

    const second = await pipeline.start(SHOP);
    if (!second.ok) throw new Error(`second start failed: ${JSON.stringify(second)}`);
    const secondJob = await settled(pipeline, second.job.job_id);
    expect(secondJob.status).toBe("complete");

    const afterSecond = await pipeline.current(SHOP);
    expect(afterSecond.map((record) => record.intent_version)).toEqual(
      afterFirst.map((record) => record.intent_version),
    );
    const step = secondJob.steps.find((entry) => entry.step === "demand_enrichment");
    expect(step?.detail).toContain("0 version(s) written");
  });
});
