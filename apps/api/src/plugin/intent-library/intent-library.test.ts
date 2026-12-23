/**
 * Tests for the Intent Library (correction spec §4 T3): the recorded
 * Solix fixture drives every LLM call — no test touches the network.
 * Covered: the Drizzle store's version contract, the async job chain
 * (T2 map → T3 expansion, T4/T5 planned), idempotent regeneration,
 * merchant-edit preservation and carry-forward, PATCH versioning and
 * audit, the route surface (generate/list/record/patch), the live-mode
 * compatibility read, and the correction-spec §4 T3 acceptance criteria
 * on the Solix fixture — including the seed being unreachable in live
 * mode.
 */

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { parseV3YamlExport } from "@intentvisible/intent-lib-export";

import { migratePluginDb, openPluginDb } from "@intentvisible/plugin-schema";
import type { PluginDb } from "@intentvisible/plugin-schema";
import { IntentLibraryRecordV3Schema, type IntentLibraryRecordV3 } from "@intentvisible/core-schema";

import { MarketingMapPipeline, type BrandKnowledgeReader, type MarketingMapPipelineDeps } from "../marketing-map/pipeline.js";
import type { MarketingMapEntry, MarketingMapStore } from "../marketing-map/store.js";
import { SiteIntentPipeline } from "../site-intent/pipeline.js";
import { DrizzleSiteIntentStore } from "../site-intent/store.js";
import {
  RECORDED_ABOUT_URL,
  RECORDED_FAQ_URL,
  RECORDED_MODEL,
  RECORDED_NOW,
  RECORDED_SHOP,
  RECORDED_S2000_URL,
  recordedInventory,
  recordedKb,
} from "../marketing-map/recorded-fixture.js";
import { DrizzleIntentLibraryStore } from "./store.js";
import {
  reassociateEditedRecords,
  IntentLibraryPipeline,
  type IntentLibraryPipelineDeps,
} from "./pipeline.js";
import { registerIntentLibraryRoutes } from "./routes.js";
import { libraryPromptReader } from "./prompt-source.js";
import {
  RECORDED_EXPANSION_INTENT_COUNT,
  recordedDemandEnrichment,
  recordedLibraryAdapter,
} from "./recorded-fixture.js";
import { LlmError, tokenJaccardSimilarity, type LlmAdapter } from "@intentvisible/intent-engine";
import {
  VisibilityPromptsPipeline,
  VisibilityRunPipeline,
} from "../site-visibility/pipeline.js";
import {
  recordedAiSearchClient,
  RECORDED_VISIBILITY_BRAND,
  RECORDED_VISIBILITY_COMPETITOR,
} from "../site-visibility/recorded-fixture.js";
import {
  DrizzleVisibilityPromptSetStore,
  DrizzleVisibilityRunStore,
} from "../site-visibility/store.js";
import type {
  ParsedSample,
  VisibilityPrompt,
  VisibilityPromptSet,
  VisibilityRun,
} from "../site-visibility/types.js";
import { InProcessQueue } from "../../queue.js";

const SHOP = RECORDED_SHOP;
const MODEL = RECORDED_MODEL;
const FIXED_NOW = RECORDED_NOW;
const PRODUCT_TITLE = "S2000 Portable Power Station";

const KB = recordedKb();
const INVENTORY = recordedInventory();
const fixedClock = { nowMs: () => Date.parse(FIXED_NOW), isoNow: () => FIXED_NOW, sleep: async () => {} };

// The migration is awaited so a test's first store write can never race
// the drizzle migrator on a fresh :memory: database.
async function migratedDb(): Promise<PluginDb> {
  const db = openPluginDb(":memory:");
  await migratePluginDb(db);
  return db;
}

/** In-memory MarketingMapStore — same shape as the T2 test's. */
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

interface TestHarness {
  db: PluginDb;
  store: DrizzleIntentLibraryStore;
  pipeline: IntentLibraryPipeline;
  mapPipeline: MarketingMapPipeline;
  mapStore: MemoryMapStore;
}

async function makeHarness(
  overrides?: {
    blockedMapPipeline?: MarketingMapPipeline;
    /** Overrides the brand-knowledge reader for both the map pipeline and
     * the library chain — null simulates a shop with no KB. */
    readBrandKnowledge?: BrandKnowledgeReader;
    /** Overrides the LLM adapter — for scripted step-level failures. */
    adapter?: LlmAdapter;
    /** FIX-7: overrides the shop market reader on the map pipeline. */
    readShopMarket?: MarketingMapPipelineDeps["readShopMarket"];
    /** Scripted T4 enrichment call — defaults to a typed treg failure so
     * T3-focused tests keep their generated records untouched. */
    runDemandEnrichment?: IntentLibraryPipelineDeps["runDemandEnrichment"];
    readVisibilityIntentVoid?: IntentLibraryPipelineDeps["readVisibilityIntentVoid"];
  },
): Promise<TestHarness> {
  const db = await migratedDb();
  const store = new DrizzleIntentLibraryStore(db);
  const mapStore = new MemoryMapStore();
  const readBrandKnowledge = overrides?.readBrandKnowledge ?? (async () => KB);
  const adapter = overrides?.adapter ?? recordedLibraryAdapter();
  const mapPipeline =
    overrides?.blockedMapPipeline ??
    new MarketingMapPipeline({
      mapStore,
      readBrandKnowledge,
      readProductInventory: async () => INVENTORY,
      adapter,
      clock: fixedClock,
      ...(overrides?.readShopMarket !== undefined ? { readShopMarket: overrides.readShopMarket } : {}),
    } satisfies MarketingMapPipelineDeps);
  const pipeline = new IntentLibraryPipeline({
    mapPipeline,
    readBrandKnowledge,
    readProductInventory: async () => INVENTORY,
    store,
    adapter,
    clock: fixedClock,
    runDemandEnrichment:
      overrides?.runDemandEnrichment ??
      (async () => ({ ok: false, reason: "treg_unavailable", detail: "not wired in this test" })),
    ...(overrides?.readVisibilityIntentVoid !== undefined
      ? { readVisibilityIntentVoid: overrides.readVisibilityIntentVoid }
      : {}),
  });
  return { db, store, pipeline, mapPipeline, mapStore };
}

/** Waits until the job leaves queued/running, then returns it. */
async function settled(pipeline: IntentLibraryPipeline, jobId: string): Promise<NonNullable<Awaited<ReturnType<IntentLibraryPipeline["job"]>>>> {
  const deadline = Date.now() + 5_000;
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

interface ListBody {
  count: number;
  records: unknown[];
  facet_counts: {
    buyer_stage: Record<string, number>;
    intent_category: Record<string, number>;
    priority: Record<string, number>;
    review_status: Record<string, number>;
    persona: Record<string, number>;
  };
  pinned: Record<string, unknown>;
}

function makeApp(harness: TestHarness): FastifyInstance {
  const app = Fastify();
  registerIntentLibraryRoutes(app, {
    shops: {
      getShop: async (shopId: string) =>
        shopId === SHOP
          ? { shopId, shopDomain: "lib-test.myshopify.com", isDemo: false, installedAt: FIXED_NOW, country: "US", language: "en" }
          : null,
    },
    pipeline: harness.pipeline,
    readMap: (shopId) => harness.mapStore.current(shopId),
    readEnrichmentRun: async () => null,
  });
  return app;
}

describe("IntentLibraryPipeline — the async generation chain", () => {
  it("runs T2 map, T3 expansion, and a typed T4 warning to completion", async () => {
    const { pipeline } = await makeHarness();
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    // The 202 contract: the job exists before any work finishes (it may
    // already be running — the queue hands the chain off synchronously).
    const queued = await pipeline.job(start.job.job_id);
    expect(["queued", "running"]).toContain(queued?.status);

    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.error).toBeNull();
    expect(job.steps.find((step) => step.step === "marketing_map")).toMatchObject({
      status: "complete",
      detail: expect.stringContaining("map v1"),
    });
    expect(job.steps.find((step) => step.step === "intent_expansion")).toMatchObject({
      status: "complete",
      detail: expect.stringContaining(`${RECORDED_EXPANSION_INTENT_COUNT} version(s)`),
    });
    expect(job.records_written).toBe(RECORDED_EXPANSION_INTENT_COUNT);
    // The harness's scripted enrichment fails typed, so the T4 step
    // degrades to a warning and the records stay untouched.
    expect(job.steps.find((step) => step.step === "demand_enrichment")).toMatchObject({
      status: "warning",
      detail: expect.stringContaining("treg_unavailable"),
    });
    expect(job.steps.find((step) => step.step === "prompt_generation")).toMatchObject({
      status: "complete",
      detail: expect.stringContaining("buyer-voice prompts by"),
    });

    const records = await pipeline.current(SHOP);
    expect(records).toHaveLength(RECORDED_EXPANSION_INTENT_COUNT);
    // Every stored record carries the recorded model's provenance.
    for (const record of records) {
      expect(record.generation_model).toBe(MODEL);
      expect(record.generation_method).toBe("llm_with_page_evidence");
    }
  });

  it("refuses a second start while a job is active", async () => {
    // A map pipeline that never finishes holds the job in `running`.
    const blocked = new Promise<never>(() => {});
    const { pipeline } = await makeHarness({
      blockedMapPipeline: {
        generate: () => blocked,
      } as unknown as MarketingMapPipeline,
    });

    const first = await pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    const second = await pipeline.start(SHOP);
    expect(second).toMatchObject({ ok: false, reason: "generation_in_progress" });
  });

  it("is idempotent: an unchanged regeneration writes nothing and keeps review state", async () => {
    const { pipeline, store } = await makeHarness();
    const first = await pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await settled(pipeline, first.job.job_id);

    // A merchant approves one intent, then the chain runs again.
    const before = await pipeline.current(SHOP);
    const target = before[0];
    expect(target).toBeDefined();
    const patched = await pipeline.patch(SHOP, target!.intent_id, { review_status: "approved" });
    expect(patched.ok).toBe(true);

    const second = await pipeline.start(SHOP);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const job = await settled(pipeline, second.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.records_written).toBe(0);

    const after = await pipeline.current(SHOP);
    expect(after).toHaveLength(RECORDED_EXPANSION_INTENT_COUNT);
    // The T5 pass wrote one prompt version per record (v2); the patched
    // record sits at v3 (its review-status write); the regeneration itself
    // wrote nothing.
    for (const record of after) {
      expect(record.intent_version).toBe(record.intent_id === target!.intent_id ? 3 : 2);
    }
    expect((await store.listAudit(SHOP, target!.intent_id)).map((entry) => entry.toVersion)).toEqual([3, 2, 1]);
    const approved = await pipeline.record(SHOP, target!.intent_id);
    expect(approved).toMatchObject({ review_status: "approved", merchant_edited: false });
  });

  it("re-associates a regenerated renamed intent and writes no redundant version", async () => {
    const { pipeline } = await makeHarness();
    const first = await pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await settled(pipeline, first.job.job_id);

    const before = await pipeline.current(SHOP);
    const target = before[0];
    expect(target).toBeDefined();
    const edited = await pipeline.patch(SHOP, target!.intent_id, {
      intent_name: "merchant renamed intent",
      pain_point: "merchant reworded pain point",
    });
    expect(edited.ok).toBe(true);

    // The replay produces the same content the merchant's edit replaced.
    // The regenerated draft must re-attach to the edited intent (no
    // duplicate), and the merged content equals the stored edit — so
    // nothing is written.
    const second = await pipeline.start(SHOP);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const job = await settled(pipeline, second.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.records_written).toBe(0);

    const after = await pipeline.current(SHOP);
    expect(after).toHaveLength(RECORDED_EXPANSION_INTENT_COUNT);
    const carried = await pipeline.record(SHOP, target!.intent_id);
    expect(carried).toMatchObject({
      intent_version: 3,
      intent_name: "merchant renamed intent",
      pain_point: "merchant reworded pain point",
      merchant_edited: true,
      review_status: "draft",
    });
  });

  it("re-associates generated records onto edited intents only when the anchor is unambiguous", () => {
    const storedBase = {
      scope: "brand" as const,
      brand_id: "brand_solix",
      country: "US",
      language: "en",
      persona_id: "persona_rv_boondocker",
      scenario_id: "scenario_rv_daily_pain",
      scenario_type: "daily_pain" as const,
      buyer_stage: "Problem Discovery" as const,
      intent_category: "Educational" as const,
      evidence_urls: ["https://e.example/a"],
      demand: { keywords: ["k1"], monthly_search_volume: null, cpc: null, competition: null, status: "not_requested" as const, source: null, enrichment_run_id: null, enrichment_version: null },
    };
    const stored: IntentLibraryRecordV3 = IntentLibraryRecordV3Schema.parse({
      schema_version: "3.0.0",
      intent_id: "int_edited",
      intent_version: 2,
      ...storedBase,
      intent_name: "merchant renamed intent",
      persona: "RV Boondocker",
      pain_point: "merchant reworded pain point",
      prompts: [{ prompt_id: "prompt_1", text: "a prompt", funnel_stage: "category_discovery", branded: false, language: "en" }],
      recommended_content: { angle: "a", required_proof: "b", recommended_cta: "c" },
      landing_urls: [],
      sku_ids: [],
      generation_method: "llm_with_page_evidence",
      generation_model: "fixture-model-1",
      generated_at: FIXED_NOW,
      measurement_status: "not_measured",
      measurement_source: null,
      visibility_pct: null,
      confidence: "low",
      priority: { tier: null, volume_tier: null, fit_score: 0.5, void_rate_pct: null, status: "unscored", unscored_reason: "volume_not_measured" },
      review_status: "draft",
      merchant_edited: true,
    });
    const regeneratedDraft = {
      ...stored,
      intent_id: "int_renamed_copy",
      intent_version: 1,
      intent_name: "how long a power station runs a 12v fridge overnight",
      pain_point: "the original model pain point",
      merchant_edited: false,
    };
    // Unambiguous anchor match → the draft joins the edited intent.
    const single = reassociateEditedRecords([regeneratedDraft], [stored]);
    expect(single.get(regeneratedDraft)).toBe("int_edited");

    // A second stored record with the same anchor makes the match ambiguous
    // — the draft stays a fresh intent rather than guessing.
    const twin = { ...stored, intent_id: "int_edited_twin" };
    expect(reassociateEditedRecords([regeneratedDraft], [stored, twin]).size).toBe(0);

    // A generated record that already matched a stored id is never remapped.
    const matched = { ...regeneratedDraft, intent_id: "int_edited" };
    expect(reassociateEditedRecords([matched], [stored]).size).toBe(0);
  });
});

describe("IntentLibraryPipeline — the merchant PATCH", () => {
  async function seeded(harness: TestHarness): Promise<void> {
    const start = await harness.pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    await settled(harness.pipeline, start.job.job_id);
  }

  it("writes a new version and an audit row for a content edit", async () => {
    const harness = await makeHarness();
    await seeded(harness);
    const before = await harness.pipeline.current(SHOP);
    const target = before[0]!;

    const outcome = await harness.pipeline.patch(SHOP, target.intent_id, {
      intent_name: "renamed intent",
      prompts: [{ text: "a rewritten prompt", funnel_stage: "category_discovery" }],
      recommended_content: { angle: "rewritten angle" },
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.record).toMatchObject({
      intent_version: 3,
      intent_name: "renamed intent",
      merchant_edited: true,
      review_status: "draft",
    });
    expect(outcome.record.recommended_content).toMatchObject({
      angle: "rewritten angle",
      required_proof: target.recommended_content.required_proof,
    });
    expect(outcome.record.prompts[0]).toMatchObject({
      text: "a rewritten prompt",
      funnel_stage: "category_discovery",
    });

    const audit = await harness.pipeline.audit(SHOP, target.intent_id);
    expect(audit[0]).toMatchObject({
      intentId: target.intent_id,
      // The chain left the record at v2 (the T5 prompt write); the patch
      // writes v3 on top of it.
      fromVersion: 2,
      toVersion: 3,
      changeSource: "merchant_edit",
      patch: JSON.stringify({ intent_name: "renamed intent", prompts: [{ text: "a rewritten prompt", funnel_stage: "category_discovery" }], recommended_content: { angle: "rewritten angle" } }),
    });
  });

  it("keeps merchant_edited false for a review-status-only patch", async () => {
    const harness = await makeHarness();
    await seeded(harness);
    const before = await harness.pipeline.current(SHOP);
    const target = before[0]!;

    const outcome = await harness.pipeline.patch(SHOP, target.intent_id, {
      review_status: "approved",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.record).toMatchObject({ review_status: "approved", merchant_edited: false });
  });

  it("rejects an empty patch, an unknown intent, and an unknown funnel stage", async () => {
    const harness = await makeHarness();
    await seeded(harness);
    const before = await harness.pipeline.current(SHOP);
    const target = before[0]!;

    expect(await harness.pipeline.patch(SHOP, target.intent_id, {})).toMatchObject({
      ok: false,
      reason: "invalid_request",
    });
    expect(await harness.pipeline.patch(SHOP, "int_missing", { intent_name: "x" })).toMatchObject({
      ok: false,
      reason: "not_found",
    });
    expect(
      await harness.pipeline.patch(SHOP, target.intent_id, {
        prompts: [{ text: "a prompt", funnel_stage: "Not A Funnel Stage" }],
      }),
    ).toMatchObject({ ok: false, reason: "invalid_request" });
    // The failed patch wrote nothing — the record keeps the T5 version
    // (v2) the generation chain wrote.
    expect(await harness.pipeline.record(SHOP, target.intent_id)).toMatchObject({ intent_version: 2 });
  });
});

describe("The Drizzle store — version contract", () => {
  it("serves the highest version per intent and re-validates payloads", async () => {
    const harness = await makeHarness();
    const start = await harness.pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    await settled(harness.pipeline, start.job.job_id);

    const first = (await harness.pipeline.current(SHOP))[0]!;
    await harness.pipeline.patch(SHOP, first.intent_id, { intent_name: "second version name" });
    expect(await harness.pipeline.record(SHOP, first.intent_id)).toMatchObject({
      // v2 is the chain's T5 prompt write; the patch writes v3.
      intent_version: 3,
      intent_name: "second version name",
    });
  });
});

describe("Intent Library routes", () => {
  async function makeRunningApp(): Promise<{ app: FastifyInstance; harness: TestHarness }> {
    const harness = await makeHarness();
    return { app: makeApp(harness), harness };
  }

  it("POST generate returns 202 with a queued job and the job endpoint serves it", async () => {
    const { app, harness } = await makeRunningApp();
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/intent-library/generate",
      payload: { shop_id: SHOP },
    });
    expect(res.statusCode).toBe(202);
    const { job } = res.json() as { job: { job_id: string; status: string } };
    expect(["queued", "running"]).toContain(job.status);

    const polled = await app.inject({ method: "GET", url: `/v1/plugin/intent-library/jobs/${job.job_id}` });
    expect(polled.statusCode).toBe(200);

    await settled(harness.pipeline, job.job_id);
    const done = await app.inject({ method: "GET", url: `/v1/plugin/intent-library/jobs/${job.job_id}` });
    expect((done.json() as { job: { status: string } }).job.status).toBe("complete");
  });

  it("rejects unknown shops, bad bodies, and unknown jobs with typed errors", async () => {
    const { app } = await makeRunningApp();
    expect(
      (await app.inject({ method: "POST", url: "/v1/plugin/intent-library/generate", payload: { shop_id: "shop_nope" } })).json(),
    ).toMatchObject({ error: { reason: "not_found" } });
    expect(
      (await app.inject({ method: "POST", url: "/v1/plugin/intent-library/generate", payload: {} })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: "GET", url: "/v1/plugin/intent-library/jobs/job_nope" })).json(),
    ).toMatchObject({ error: { reason: "not_found" } });
  });

  it("filters the library and reports facets over the whole library", async () => {
    const { app, harness } = await makeRunningApp();
    const start = await harness.pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    await settled(harness.pipeline, start.job.job_id);

    const list = await app.inject({ method: "GET", url: `/v1/plugin/intent-library?shop_id=${SHOP}` });
    expect(list.statusCode).toBe(200);
    const body = list.json() as ListBody;
    expect(body.count).toBe(RECORDED_EXPANSION_INTENT_COUNT);

    const stageKey = Object.keys(body.facet_counts.buyer_stage)[0]!;
    const filtered = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library?shop_id=${SHOP}&stage=${encodeURIComponent(stageKey)}`,
    });
    const filteredBody = filtered.json() as ListBody;
    expect(filteredBody.count).toBe(body.facet_counts.buyer_stage[stageKey]);
    expect(filteredBody.count).toBeLessThan(body.count);
    // Facets still describe the whole library.
    expect(filteredBody.facet_counts.buyer_stage).toEqual(body.facet_counts.buyer_stage);

    const unscored = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library?shop_id=${SHOP}&priority=unscored`,
    });
    expect((unscored.json() as ListBody).count).toBe(body.count);

    const unknownStage = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library?shop_id=${SHOP}&stage=Not%20A%20Stage`,
    });
    expect(unknownStage.statusCode).toBe(400);
    const unknownShop = await app.inject({
      method: "GET",
      url: "/v1/plugin/intent-library?shop_id=shop_nope",
    });
    expect(unknownShop.json()).toMatchObject({ error: { reason: "not_found" } });
  });

  it("serves the record plus its full evidence chain and audit", async () => {
    const { app, harness } = await makeRunningApp();
    const start = await harness.pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    await settled(harness.pipeline, start.job.job_id);
    const target = (await harness.pipeline.current(SHOP))[0]!;

    const res = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library/${target.intent_id}?shop_id=${SHOP}`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      record: { intent_id: string };
      chain: { persona: unknown; scenario: unknown; prompts: unknown[]; landing_urls: unknown[]; audit: unknown[] };
    };
    expect(body.record.intent_id).toBe(target.intent_id);
    // The persona and scenario resolve in the pinned map — the chain is
    // complete, not dangling references.
    expect(body.chain.persona).not.toBeNull();
    expect(body.chain.scenario).not.toBeNull();
    expect(body.chain.prompts.length).toBeGreaterThan(0);
    // Landing URLs stay empty until the site-intent matching pass exists —
    // the chain renders the coverage gap truthfully, never a filler URL.
    expect(body.chain.landing_urls).toEqual([]);
    // Two audited writes: the regeneration (v1) and the T5 prompt write
    // (v2) — newest first.
    expect(body.chain.audit).toHaveLength(2);
    expect(body.chain.audit[0]).toMatchObject({ fromVersion: 1, toVersion: 2 });
    expect(body.chain.audit[1]).toMatchObject({ fromVersion: 0, toVersion: 1 });

    expect(
      (await app.inject({ method: "GET", url: `/v1/plugin/intent-library/int_nope?shop_id=${SHOP}` })).json(),
    ).toMatchObject({ error: { reason: "not_found" } });
  });

  it("PATCHes over HTTP and writes a new version", async () => {
    const { app, harness } = await makeRunningApp();
    const start = await harness.pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    await settled(harness.pipeline, start.job.job_id);
    const target = (await harness.pipeline.current(SHOP))[0]!;

    const patched = await app.inject({
      method: "PATCH",
      url: `/v1/plugin/intent-library/${target.intent_id}?shop_id=${SHOP}`,
      payload: { intent_name: "http renamed", review_status: "approved" },
    });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as { record: { intent_name: string; intent_version: number } }).record).toMatchObject({
      intent_name: "http renamed",
      intent_version: 3,
    });

    expect(
      (await app.inject({
        method: "PATCH",
        url: `/v1/plugin/intent-library/${target.intent_id}?shop_id=${SHOP}`,
        payload: {},
      })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({
        method: "PATCH",
        url: "/v1/plugin/intent-library/int_nope?shop_id=shop_nope",
        payload: { intent_name: "x" },
      })).json(),
    ).toMatchObject({ error: { reason: "not_found" } });
  });

  it("keeps the compat read live: v3 records only, never the seed", async () => {
    const { app, harness } = await makeRunningApp();
    // Before any generation the live compat read is empty — a seed-backed
    // server would return the demo shop's seeded v1 units here.
    const empty = await app.inject({ method: "GET", url: `/v1/plugin/shops/${SHOP}/intents` });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ data_mode: "live", count: 0, intents: [] });

    const start = await harness.pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    await settled(harness.pipeline, start.job.job_id);

    const res = await app.inject({ method: "GET", url: `/v1/plugin/shops/${SHOP}/intents` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data_mode: string; count: number; intents: unknown[] };
    expect(body.data_mode).toBe("live");
    expect(body.count).toBe(RECORDED_EXPANSION_INTENT_COUNT);
    for (const record of body.intents) {
      expect(() => IntentLibraryRecordV3Schema.parse(record)).not.toThrow();
    }
  });
});

describe("Correction-spec §4 T3 acceptance — the Solix fixture", () => {
  it("generates ≥15 intents over ≥4 stages and ≥4 categories with zero product-title names, all v3-valid", async () => {
    const harness = await makeHarness();
    const app = makeApp(harness);
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/intent-library/generate",
      payload: { shop_id: SHOP },
    });
    expect(res.statusCode).toBe(202);
    const { job } = res.json() as { job: { job_id: string } };
    const done = await settled(harness.pipeline, job.job_id);
    expect(done.status).toBe("complete");

    const list = await app.inject({ method: "GET", url: `/v1/plugin/intent-library?shop_id=${SHOP}` });
    expect(list.statusCode).toBe(200);
    const body = list.json() as ListBody;

    // ≥ 15 intents.
    expect(body.records.length).toBeGreaterThanOrEqual(15);
    // Spanning ≥ 4 buyer stages and ≥ 4 categories.
    expect(Object.keys(body.facet_counts.buyer_stage).length).toBeGreaterThanOrEqual(4);
    expect(Object.keys(body.facet_counts.intent_category).length).toBeGreaterThanOrEqual(4);
    // Zero intents whose name equals a product title (case-insensitive).
    for (const record of body.records as { intent_name: string }[]) {
      expect(record.intent_name.toLowerCase()).not.toBe(PRODUCT_TITLE.toLowerCase());
    }
    // Every record validates against the v3 contract.
    for (const record of body.records) {
      expect(() => IntentLibraryRecordV3Schema.parse(record)).not.toThrow();
    }
    // Evidence-or-assumption: every record cites the recorded registry.
    for (const record of body.records as { evidence_urls: string[] }[]) {
      expect(record.evidence_urls.length).toBeGreaterThan(0);
      for (const url of record.evidence_urls) {
        expect([RECORDED_ABOUT_URL, RECORDED_FAQ_URL, RECORDED_S2000_URL]).toContain(url);
      }
    }
  });

  it("never reaches the seed: the live compat read serves library rows only", async () => {
    // The harness composes exactly what the live server composes — plugin
    // stores and the Intent Library surface, no seed-backed routes.
    const harness = await makeHarness();
    const app = makeApp(harness);

    // Before generation: live mode has an empty library, so the compat
    // read returns zero intents. The seed-backed surface would return the
    // fixture shop's seeded units for any shop id it knows.
    const empty = await app.inject({ method: "GET", url: `/v1/plugin/shops/any_shop/intents` });
    expect(empty.statusCode).toBe(404);
    expect(empty.json()).toMatchObject({ error: { reason: "not_found" } });

    // And the demo shop the fixtures server seeds is unknown to the live
    // surface — the seed never leaks through shop lookup.
    const seededShopProbe = await app.inject({ method: "GET", url: `/v1/plugin/intent-library?shop_id=demo_shop` });
    expect(seededShopProbe.statusCode).toBe(404);
  });
});

describe("Correction-spec §4 T7 — the v3 export endpoint", () => {
  /**
   * Generates the library on the recorded fixtures and returns a settled
   * app. The recorded site-visibility run supplies a per-intent void rate
   * (the first rung of the T4 void ladder), so measured intents score a
   * tier and the export renders both scored and unscored priorities.
   */
  async function generatedApp() {
    let store: DrizzleIntentLibraryStore | null = null;
    const harness = await makeHarness({
      runDemandEnrichment: recordedDemandEnrichment(),
      readVisibilityIntentVoid: async (shopId) => {
        const records = store === null ? [] : await store.currentRecords(shopId);
        return new Map(records.map((record) => [record.intent_id, 25]));
      },
    });
    store = harness.store;
    const app = makeApp(harness);
    const start = await app.inject({
      method: "POST",
      url: "/v1/plugin/intent-library/generate",
      payload: { shop_id: SHOP },
    });
    expect(start.statusCode).toBe(202);
    const { job } = start.json() as { job: { job_id: string } };
    const done = await settled(harness.pipeline, job.job_id);
    expect(done.status).toBe("complete");
    return { harness, app };
  }

  it("exports yaml, json, and csv with provenance-labeled numbers", async () => {
    const { app } = await generatedApp();
    for (const [format, marker] of [
      ["yaml", "Buyer Intent Library Export v3"],
      ["json", '"export_spec": "Buyer Intent Library Export v3"'],
      ["csv", "Prompt,Visibility,Monthly Volume"],
    ] as const) {
      const res = await app.inject({
        method: "GET",
        url: `/v1/plugin/intent-library/export?shop_id=${SHOP}&format=${format}`,
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain(
        { yaml: "application/yaml", json: "application/json", csv: "text/csv" }[format],
      );
      const body = res.body;
      expect(body).toContain(marker);
      // The acceptance rule, on the wire: no Visibility/Monthly Volume
      // value renders as a bare number — every one carries its provenance
      // or the not-measured label.
      for (const match of body.matchAll(/Visibility: ([^\r\n]+)/g)) {
        expect(match[1]).toMatch(/not measured|\(\w/);
      }
      for (const match of body.matchAll(/Monthly Volume: ([^\r\n]+)/g)) {
        expect(match[1]).toMatch(/not measured|\(\w/);
      }
    }
  });

  it("renders measured volume with its run provenance and no_data as not measured", async () => {
    const { harness, app } = await generatedApp();
    const records = await harness.pipeline.current(SHOP);
    const measured = records.find((record) => record.demand.status === "measured");
    const noData = records.find((record) => record.demand.status === "no_data");
    expect(measured).toBeDefined();
    expect(noData).toBeDefined();

    const res = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library/export?shop_id=${SHOP}&format=yaml`,
    });
    expect(res.body).toContain(
      `${measured!.demand.monthly_search_volume} (dataforseo_measured, enrichment run kenr_recorded_t4 v1)`,
    );
    expect(res.body).toContain("not measured (no_data — enrichment run kenr_recorded_t4 v1)");
    // Priority: a scored record prints its tier, an unscored one its reason.
    expect(res.body).toMatch(/Priority: [SAB]\b/);
    expect(res.body).toContain("Unscored (volume_not_measured)");
  });

  it("is a typed 400 for an unknown format and 404 for an unknown shop", async () => {
    const harness = await makeHarness();
    const app = makeApp(harness);
    const badFormat = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library/export?shop_id=${SHOP}&format=xml`,
    });
    expect(badFormat.statusCode).toBe(400);
    expect(badFormat.json()).toMatchObject({ error: { reason: "invalid_request" } });

    const unknownShop = await app.inject({
      method: "GET",
      url: "/v1/plugin/intent-library/export?shop_id=nope&format=yaml",
    });
    expect(unknownShop.statusCode).toBe(404);
    expect(unknownShop.json()).toMatchObject({ error: { reason: "not_found" } });
  });

  it("exports an empty library as a valid, zero-record export", async () => {
    const harness = await makeHarness();
    const app = makeApp(harness);
    const res = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library/export?shop_id=${SHOP}&format=json`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ count: 0, records: [], brand_id: null });
  });

  it("resolves the brand name and scenario descriptions from the pinned graph (FIX-8)", async () => {
    const { harness, app } = await generatedApp();
    const res = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library/export?shop_id=${SHOP}&format=yaml`,
    });
    // FIX-7's resolved display name reaches the export instead of the raw
    // brand_<slug> id.
    expect(res.body).toContain("Brand: Solix Demo");
    expect(res.body).not.toMatch(/Brand: brand_/);
    // Every Scenario Context row is a resolved situation sentence: a
    // "<type>: <description>" pair whose description is one the graph
    // actually carries — quoting-proof (the emitter quotes values with
    // ": "), read through the same parser a consumer uses.
    const entry = await harness.mapStore.current(SHOP);
    if (entry?.map.kind !== "core") throw new Error("recorded map is not a core graph");
    const descriptions = new Set(
      entry.map.graph.scenarios.map((scenario) => `${scenario.scenario_type}: ${scenario.description.text}`),
    );
    const parsedYaml = parseV3YamlExport(res.body);
    const rendered = parsedYaml.records.map((row) => row["Scenario Context"]);
    expect(rendered.length).toBeGreaterThan(0);
    for (const context of rendered) {
      expect(descriptions.has(context)).toBe(true);
    }
    expect(res.body).not.toContain("(legacy — no scenario description)");
    // The branded flag rides every row too.
    expect(res.body).toMatch(/Branded: (true|false)/);
  });
});

describe("FIX-1 — failed generation jobs report failed, never complete", () => {
  const plannedStepNames = ["intent_expansion", "demand_enrichment", "prompt_generation"] as const;

  it("KB missing → failed with kb_missing and later steps planned", async () => {
    const { pipeline } = await makeHarness({ readBrandKnowledge: async () => null });
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(pipeline, start.job.job_id);
    // The old bug: this job ended {status:"complete", error:{reason:"kb_missing"}}.
    expect(job.status).toBe("failed");
    expect(job.error).toMatchObject({ reason: "kb_missing" });
    expect(job.steps.find((step) => step.step === "marketing_map")).toMatchObject({ status: "failed" });
    for (const name of plannedStepNames) {
      expect(job.steps.find((step) => step.step === name)).toMatchObject({ status: "planned" });
    }
    // No records were written by the failed chain.
    expect(job.records_written).toBe(0);
    expect((await pipeline.current(SHOP)).length).toBe(0);
  });

  it("map llm_unavailable / llm_invalid_output / evidence_insufficient land as failed with the mapped reason", async () => {
    for (const [reason, mapped] of [
      ["llm_unavailable", "map_llm_unavailable"],
      ["llm_invalid_output", "map_llm_invalid_output"],
      ["evidence_insufficient", "map_evidence_insufficient"],
    ] as const) {
      const { pipeline } = await makeHarness({
        blockedMapPipeline: {
          generate: async () => ({ ok: false, reason, detail: `recorded ${reason} outage` }),
        } as unknown as MarketingMapPipeline,
      });
      const start = await pipeline.start(SHOP);
      expect(start.ok).toBe(true);
      if (!start.ok) return;

      const job = await settled(pipeline, start.job.job_id);
      expect(job.status).toBe("failed");
      expect(job.error).toMatchObject({ reason: mapped, detail: `recorded ${reason} outage` });
      expect(job.steps.find((step) => step.step === "marketing_map")).toMatchObject({
        status: "failed",
        detail: `recorded ${reason} outage`,
      });
      for (const name of plannedStepNames) {
        expect(job.steps.find((step) => step.step === name)).toMatchObject({ status: "planned" });
      }
    }
  });

  it("an expansion LLM failure fails the job at intent_expansion", async () => {
    const recorded = recordedLibraryAdapter();
    const { pipeline } = await makeHarness({
      adapter: {
        complete: async (request) => {
          if (request.system.includes("expanding a usage scenario")) {
            // Non-retryable — Stage A wraps it into llm_unavailable.
            throw new LlmError("unreachable", "recorded expansion outage", false);
          }
          return recorded.complete(request);
        },
      },
    });
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("failed");
    expect(job.error).toMatchObject({ reason: "llm_unavailable", detail: "recorded expansion outage" });
    expect(job.steps.find((step) => step.step === "marketing_map")).toMatchObject({ status: "complete" });
    expect(job.steps.find((step) => step.step === "intent_expansion")).toMatchObject({ status: "failed" });
  });

  it("a prompt-generation failure fails the job at prompt_generation", async () => {
    const recorded = recordedLibraryAdapter();
    const { pipeline } = await makeHarness({
      adapter: {
        complete: async (request) => {
          if (request.system.includes("buyer-voice prompt writer")) {
            throw new LlmError("unreachable", "recorded prompt outage", false);
          }
          return recorded.complete(request);
        },
      },
    });
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("failed");
    expect(job.error).toMatchObject({ reason: "llm_unavailable" });
    expect(job.error?.detail ?? "").toContain("recorded prompt outage");
    expect(job.steps.find((step) => step.step === "prompt_generation")).toMatchObject({ status: "failed" });
    // The steps before T5 stayed complete.
    expect(job.steps.find((step) => step.step === "marketing_map")).toMatchObject({ status: "complete" });
    expect(job.steps.find((step) => step.step === "intent_expansion")).toMatchObject({ status: "complete" });
  });

  it("a treg failure completes the job with one demand_enrichment warning", async () => {
    const { pipeline } = await makeHarness();
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.error).toBeNull();
    expect(job.warnings).toEqual([
      { step: "demand_enrichment", reason: "treg_unavailable", detail: "not wired in this test" },
    ]);
  });

  it("the happy path stays complete with no warnings and no stale T5 detail", async () => {
    const { pipeline } = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.error).toBeNull();
    expect(job.warnings).toEqual([]);
    const promptStep = job.steps.find((step) => step.step === "prompt_generation");
    expect(promptStep).toMatchObject({ status: "complete" });
    // The removed stale detail never reappears in any step.
    for (const step of job.steps) {
      expect(step.detail ?? "").not.toContain("not implemented yet");
    }
  });
});

describe("FIX-2 — regeneration preserves what the draft does not own, retires dropped intents", () => {
  /** The recorded expansion's first rv-daily-pain intent — deterministic. */
  const FRIDGE_INTENT = "how long a power station runs a 12v fridge overnight";

  /** A second generation over the same store with a mutated expansion fixture. */
  function secondPipeline(harness: TestHarness, mutation?: Parameters<typeof recordedLibraryAdapter>[0]): IntentLibraryPipeline {
    return new IntentLibraryPipeline({
      mapPipeline: harness.mapPipeline,
      readBrandKnowledge: async () => KB,
      readProductInventory: async () => INVENTORY,
      store: harness.store,
      adapter: recordedLibraryAdapter(mutation),
      clock: fixedClock,
      runDemandEnrichment: recordedDemandEnrichment(),
    });
  }

  /** Generation 1 with working T4, then a real site-intent match synced back. */
  async function generateAndSyncMatch(harness: TestHarness): Promise<void> {
    const first = await harness.pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const job = await settled(harness.pipeline, first.job.job_id);
    expect(job.status).toBe("complete");

    const siteIntent = new SiteIntentPipeline({
      store: new DrizzleSiteIntentStore(harness.db),
      readMarketingMap: (shopId) => harness.mapStore.current(shopId),
      readInventory: async () => INVENTORY,
      readLibraryRecords: () => harness.store.currentRecords(SHOP),
      clock: fixedClock,
    });
    const match = await siteIntent.run(SHOP, "deterministic");
    expect(match.ok).toBe(true);
    if (!match.ok) return;
    await harness.pipeline.syncLandingUrls(SHOP, match.run);
  }

  it("a regenerated pain_point keeps the record's landing_urls, demand and priority", async () => {
    const harness = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    await generateAndSyncMatch(harness);

    // The site-intent match must have landed at least one record — the
    // matched one is the target whose preservation we assert.
    const matched = (await harness.pipeline.current(SHOP)).filter(
      (record) => record.landing_urls.length > 0,
    );
    expect(matched.length).toBeGreaterThan(0);
    const target = matched[0]!;
    // The recorded T4 table answers some keywords no_data — either honest
    // state is carry-forward material; what matters is it survives intact.
    expect(["measured", "no_data"]).toContain(target.demand.status);
    // The recorded void-rate ladder is empty, so the priority may be
    // unscored — what matters is that the block survives unchanged.
    expect(target.priority.status).toBe("unscored");

    // KB change → the intent's pain_point changes in the regeneration.
    const newPainPoint = `${target.pain_point} — recorded KB updated the numbers`;
    const second = secondPipeline(harness, {
      mutation: { kind: "rewrite_pain_point", intent_name: target.intent_name, pain_point: newPainPoint },
    });
    const start = await second.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const job = await settled(second, start.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.steps.find((step) => step.step === "intent_expansion")).toMatchObject({
      detail: expect.stringContaining("1 version(s) written"),
    });

    const after = await harness.pipeline.record(SHOP, target.intent_id);
    expect(after).not.toBeNull();
    // T3-owned content changed → the new version carries it.
    expect(after!.pain_point).toBe(newPainPoint);
    // Two versions in this job: the T3 regeneration (pain_point), then
    // FIX-3's T5 pass — the regeneration changed T5's inputs (pain_point,
    // plus the landing_urls synced after the first job's T5), so the
    // stored prompts_input_digest went stale and T5 re-consulted the
    // model and stamped the fresh digest.
    expect(after!.intent_version).toBe(target.intent_version + 2);
    // …and everything the draft does not own survived intact.
    expect(after!.landing_urls).toEqual(target.landing_urls);
    expect(after!.demand).toEqual(target.demand);
    expect(after!.priority).toEqual(target.priority);
    expect(after!.visibility_pct).toBe(target.visibility_pct);
    expect(after!.measurement_status).toBe(target.measurement_status);
    // Newest audit entry is the T5 pass (digest stamp); beneath it the
    // T3 regeneration from the stored version.
    const audit = await harness.pipeline.audit(SHOP, target.intent_id);
    expect(audit[0]!.changeSource).toBe("prompt_generation");
    expect(audit[1]!.changeSource).toBe("regeneration");
    expect(audit[1]!.fromVersion).toBe(target.intent_version);
  });

  it("changed demand.keywords reset demand, then T4 re-measures it in the same job", async () => {
    const harness = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    await generateAndSyncMatch(harness);

    const target = (await harness.pipeline.current(SHOP)).find(
      (record) => record.intent_name === FRIDGE_INTENT,
    );
    expect(target).toBeDefined();
    const oldKeywordCount = target!.demand.keywords.length;

    // Drop one keyword → the old measurement no longer matches the set.
    const second = secondPipeline(harness, {
      mutation: { kind: "rewrite_keywords", intent_name: FRIDGE_INTENT, demand_keywords: ["12v fridge power station runtime"] },
    });
    const start = await second.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const job = await settled(second, start.job.job_id);
    expect(job.status).toBe("complete");

    const after = await harness.pipeline.record(SHOP, target!.intent_id);
    expect(after).not.toBeNull();
    // T4 re-measured in the same job: the recorded table answers the one
    // remaining keyword with a measured row.
    expect(after!.demand.status).toBe("measured");
    expect(after!.demand.keywords).toEqual(["12v fridge power station runtime"]);
    expect(after!.demand.monthly_search_volume).toBe(1500);
    expect(after!.demand.enrichment_run_id).toBe("kenr_recorded_t4");
    // The audit proves the sequence inside job 2: regeneration wrote the
    // not_requested version first, the demand re-measure built on it.
    const audit = await harness.pipeline.audit(SHOP, target!.intent_id);
    expect(audit[0]!.changeSource).toBe("demand_enrichment");
    const regenEntry = audit.find((entry) => entry.changeSource === "regeneration");
    expect(regenEntry).toBeDefined();
    expect(audit[0]!.fromVersion).toBe(regenEntry!.toVersion);
    // Landing urls and the priority (re-derived from the new measurement)
    // still came through the regeneration.
    expect(after!.landing_urls).toEqual(target!.landing_urls);
    expect(after!.priority.volume_tier).not.toBeNull();
    expect(oldKeywordCount).toBeGreaterThan(after!.demand.keywords.length);
  });

  it("a missing intent is retired; a merchant-edited one goes stale, not retired", async () => {
    const harness = await makeHarness();
    const first = await harness.pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await settled(harness.pipeline, first.job.job_id);

    const before = await harness.pipeline.current(SHOP);
    const plainTarget = before.find((record) => record.merchant_edited === false)!;
    const editedTarget = before[1]!;
    const edited = await harness.pipeline.patch(SHOP, editedTarget.intent_id, {
      pain_point: "merchant reworded pain point",
    });
    expect(edited.ok).toBe(true);
    // Version baselines as they stand when the second generation starts —
    // the patch and job 1's T5 write both already count.
    const baseline = await harness.pipeline.current(SHOP);
    const plainBase = baseline.find((record) => record.intent_id === plainTarget.intent_id)!;
    const editedBase = baseline.find((record) => record.intent_id === editedTarget.intent_id)!;

    // The second generation produces neither intent anymore.
    const drop = {
      mutation: {
        kind: "drop_intents" as const,
        intent_names: [plainTarget.intent_name, editedTarget.intent_name],
      },
    };
    const second = secondPipeline(harness, drop);
    const start = await second.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const job = await settled(second, start.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.steps.find((step) => step.step === "intent_expansion")).toMatchObject({
      detail: expect.stringContaining("2 retired"),
    });

    // The plain record: retired, content kept as history.
    const retired = await harness.pipeline.record(SHOP, plainTarget.intent_id);
    expect(retired).toMatchObject({
      review_status: "retired",
      merchant_edited: false,
      intent_name: plainTarget.intent_name,
    });
    expect(retired!.stale).toBeUndefined();
    const retiredAudit = await harness.pipeline.audit(SHOP, plainTarget.intent_id);
    const retiredEntry = retiredAudit.find((entry) => entry.changeSource === "regeneration_retired");
    expect(retiredEntry).toMatchObject({ fromVersion: plainBase.intent_version });

    // The merchant-edited record: never auto-retired — stale, merchant decides.
    const stale = await harness.pipeline.record(SHOP, editedTarget.intent_id);
    expect(stale).toMatchObject({
      stale: true,
      merchant_edited: true,
      review_status: "draft",
      pain_point: "merchant reworded pain point",
    });
    expect(stale!.review_status).not.toBe("retired");
    const staleAudit = await harness.pipeline.audit(SHOP, editedTarget.intent_id);
    const staleEntry = staleAudit.find((entry) => entry.changeSource === "regeneration_retired");
    expect(staleEntry).toMatchObject({ fromVersion: editedBase.intent_version });

    // The state job 3 must not churn.
    const afterJob2 = await harness.pipeline.current(SHOP);
    const retiredAt = afterJob2.find((r) => r.intent_id === plainTarget.intent_id)!.intent_version;
    const staleAt = afterJob2.find((r) => r.intent_id === editedTarget.intent_id)!.intent_version;

    // A replay that still misses both writes nothing — no version churn.
    const third = secondPipeline(harness, drop);
    const start3 = await third.start(SHOP);
    expect(start3.ok).toBe(true);
    if (!start3.ok) return;
    const job3 = await settled(third, start3.job.job_id);
    expect(job3.status).toBe("complete");
    expect(job3.records_written).toBe(0);
    const settledRecords = await harness.pipeline.current(SHOP);
    expect(settledRecords.find((r) => r.intent_id === plainTarget.intent_id)!.intent_version).toBe(
      retiredAt,
    );
    expect(settledRecords.find((r) => r.intent_id === editedTarget.intent_id)!.intent_version).toBe(
      staleAt,
    );
  });

  it("the list route hides retired records by default; ?review_status=retired lists them; facets count them", async () => {
    const harness = await makeHarness();
    const first = await harness.pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await settled(harness.pipeline, first.job.job_id);
    const before = await harness.pipeline.current(SHOP);
    const target = before[0]!;
    const patched = await harness.pipeline.patch(SHOP, target.intent_id, { review_status: "retired" });
    expect(patched.ok).toBe(true);

    const app = makeApp(harness);
    const all = await app.inject({ method: "GET", url: `/v1/plugin/intent-library?shop_id=${SHOP}` });
    const allBody = all.json() as ListBody;
    expect(allBody.count).toBe(before.length - 1);
    expect(
      allBody.records.some((record) => (record as { intent_id: string }).intent_id === target.intent_id),
    ).toBe(false);
    // Facets describe the whole library — the retired record counts.
    expect(allBody.facet_counts.review_status.retired).toBe(1);

    const retired = await app.inject({
      method: "GET",
      url: `/v1/plugin/intent-library?shop_id=${SHOP}&review_status=retired`,
    });
    const retiredBody = retired.json() as ListBody;
    expect(retiredBody.count).toBe(1);
    expect(
      (retiredBody.records[0] as { intent_id: string }).intent_id,
    ).toBe(target.intent_id);
  });
});

describe("FIX-3 — T5 respects approval, fails per intent, and runs after landing URLs exist", () => {
  /** The recorded expansion's first rv-daily-pain intent — deterministic. */
  const TARGET_INTENT = "how long a power station runs a 12v fridge overnight";

  /** The recorded adapter with every regenerated prompt suffixed — makes an "all" run visibly rewrite. */
  function promptMutationAdapter(): LlmAdapter {
    const recorded = recordedLibraryAdapter();
    return {
      complete: async (request) => {
        const response = await recorded.complete(request);
        if (request.system.includes("buyer-voice prompt writer")) {
          const parsed = JSON.parse(response.text) as { prompts: { text: string }[] };
          for (const prompt of parsed.prompts) {
            prompt.text = `${prompt.text} v2`;
          }
          return { ...response, text: JSON.stringify(parsed) };
        }
        return response;
      },
    };
  }

  /** A second pipeline over the same store, wired to the real deterministic site-intent match. */
  function secondPipelineWithSiteMatch(harness: TestHarness, adapter?: LlmAdapter): IntentLibraryPipeline {
    const siteIntent = new SiteIntentPipeline({
      store: new DrizzleSiteIntentStore(harness.db),
      readMarketingMap: (shopId) => harness.mapStore.current(shopId),
      readInventory: async () => INVENTORY,
      readLibraryRecords: () => harness.store.currentRecords(SHOP),
      clock: fixedClock,
    });
    return new IntentLibraryPipeline({
      mapPipeline: harness.mapPipeline,
      readBrandKnowledge: async () => KB,
      readProductInventory: async () => INVENTORY,
      store: harness.store,
      adapter: adapter ?? recordedLibraryAdapter(),
      clock: fixedClock,
      runDemandEnrichment: recordedDemandEnrichment(),
      runSiteIntentMatch: (shopId) => siteIntent.run(shopId, "deterministic"),
    });
  }

  it("an approved intent keeps its prompts through a default regeneration — no new version", async () => {
    const harness = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    const first = await harness.pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await settled(harness.pipeline, first.job.job_id);

    const target = (await harness.pipeline.current(SHOP))[0]!;
    const patched = await harness.pipeline.patch(SHOP, target.intent_id, { review_status: "approved" });
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    const approved = patched.record;

    const second = await harness.pipeline.start(SHOP);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const job = await settled(harness.pipeline, second.job.job_id);
    expect(job.status).toBe("complete");

    const after = await harness.pipeline.record(SHOP, target.intent_id);
    expect(after!.intent_version).toBe(approved.intent_version);
    expect(after!.review_status).toBe("approved");
    expect(after!.prompts).toEqual(approved.prompts);
    // The audit trail stops at the approval — the T5 skip wrote nothing.
    expect((await harness.pipeline.audit(SHOP, target.intent_id))[0]!.toVersion).toBe(
      approved.intent_version,
    );
  });

  it("regenerate_prompts:'all' gives the approved intent new prompts and resets it to draft", async () => {
    const harness = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    const first = await harness.pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await settled(harness.pipeline, first.job.job_id);

    const target = (await harness.pipeline.current(SHOP))[0]!;
    const patched = await harness.pipeline.patch(SHOP, target.intent_id, { review_status: "approved" });
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    const approved = patched.record;

    const second = secondPipelineWithSiteMatch(harness, promptMutationAdapter());
    const start = await second.start(SHOP, { regeneratePrompts: "all" });
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const job = await settled(second, start.job.job_id);
    expect(job.status).toBe("complete");

    const after = await harness.pipeline.record(SHOP, target.intent_id);
    expect(after!.review_status).toBe("draft");
    expect(after!.intent_version).toBe(approved.intent_version + 1);
    expect(after!.prompts.length).toBeGreaterThan(0);
    expect(after!.prompts.every((prompt) => prompt.text.endsWith(" v2"))).toBe(true);
    // The reset is audited as a prompt_generation write, not a merchant edit.
    const latestAudit = (await harness.pipeline.audit(SHOP, target.intent_id))[0]!;
    expect(latestAudit.toVersion).toBe(after!.intent_version);
  });

  it("1 of N intents returning invalid output → N-1 get prompts, step warning, job complete", async () => {
    const recorded = recordedLibraryAdapter();
    let targetCalls = 0;
    const adapter: LlmAdapter = {
      complete: async (request) => {
        if (request.system.includes("buyer-voice prompt writer") && request.user.includes(TARGET_INTENT)) {
          targetCalls += 1;
          return { text: "not json at all", model: MODEL };
        }
        return recorded.complete(request);
      },
    };
    const harness = await makeHarness({ adapter, runDemandEnrichment: recordedDemandEnrichment() });
    const start = await harness.pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(harness.pipeline, start.job.job_id);
    expect(job.status).toBe("complete");
    expect(job.error).toBeNull();

    // The step degrades to warning with the typed error on the step detail.
    const step = job.steps.find((entry) => entry.step === "prompt_generation")!;
    expect(step.status).toBe("warning");
    expect(step.detail).toContain("prompt_generation_error");
    // Exactly one job warning, naming the failed intent.
    const promptWarnings = job.warnings.filter((warning) => warning.step === "prompt_generation");
    expect(promptWarnings).toHaveLength(1);
    expect(promptWarnings[0]!.detail).toContain(TARGET_INTENT);
    // The retry budget was actually spent on the failing intent.
    expect(targetCalls).toBeGreaterThanOrEqual(3);

    // N-1 intents keep their generated prompts; the failed one keeps its seed.
    const records = await harness.pipeline.current(SHOP);
    const failed = records.find((record) => record.intent_name === TARGET_INTENT)!;
    expect(failed.prompts).toHaveLength(1);
    const succeeded = records.filter((record) => record.intent_name !== TARGET_INTENT);
    expect(succeeded.length).toBeGreaterThan(0);
    for (const record of succeeded) {
      expect(record.prompts).toHaveLength(5);
      expect(record.prompts_input_digest).toBeDefined();
    }
  });

  it("the chain runs the site-intent match before T4/T5 — matched records enter T5 with landing URLs", async () => {
    const harness = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    const pipeline = secondPipelineWithSiteMatch(harness);
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("complete");
    // FIX-3 chain order, in the job's own step list.
    expect(job.steps.map((entry) => entry.step)).toEqual([
      "marketing_map",
      "intent_expansion",
      "site_intent_match",
      "demand_enrichment",
      "prompt_generation",
    ]);
    expect(job.steps.find((entry) => entry.step === "site_intent_match")).toMatchObject({
      status: "complete",
    });

    // At least one record was matched and synced BEFORE T5 — its prompts
    // carry the digest of inputs that include the landing URLs.
    const matched = (await harness.pipeline.current(SHOP)).filter(
      (record) => record.landing_urls.length > 0,
    );
    expect(matched.length).toBeGreaterThan(0);
    for (const record of matched) {
      expect(record.prompts_input_digest).toBeDefined();
      // gotcha #1 with non-empty productNames: the use-case prompts name
      // no product (the validator rejected a naming attempt at generation
      // time — proven at the engine level; here the flags stay honest).
      for (const prompt of record.prompts.filter((entry) => entry.funnel_stage === "use_case_scenario")) {
        expect(prompt.branded).toBe(false);
      }
    }
  });

  it("no inventory → the site-intent step warns and landing_urls stay empty", async () => {
    const harness = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    const pipeline = new IntentLibraryPipeline({
      mapPipeline: harness.mapPipeline,
      readBrandKnowledge: async () => KB,
      readProductInventory: async () => INVENTORY,
      store: harness.store,
      adapter: recordedLibraryAdapter(),
      clock: fixedClock,
      runDemandEnrichment: recordedDemandEnrichment(),
      runSiteIntentMatch: async () => ({
        ok: false,
        reason: "inventory_missing",
        detail: "no product landing-page inventory for this shop yet — run a discovery pass first",
      }),
    });
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    const job = await settled(pipeline, start.job.job_id);
    expect(job.status).toBe("complete");
    const matchStep = job.steps.find((entry) => entry.step === "site_intent_match")!;
    expect(matchStep.status).toBe("warning");
    expect(matchStep.detail).toContain("inventory_missing");
    expect(job.warnings.some((warning) => warning.step === "site_intent_match")).toBe(true);
    // Honest coverage gap, never a placeholder.
    for (const record of await harness.pipeline.current(SHOP)) {
      expect(record.landing_urls).toEqual([]);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// FIX-4 — the visibility write-back, the deterministic re-score, and the
// /rescore route. Every LLM and treg call replays the recorded fixtures.
// ─────────────────────────────────────────────────────────────────────────────

describe("FIX-4 — the visibility write-back and the deterministic re-score", () => {
  /** A hand-built current record with a chosen demand/priority shape. */
  function makeRecord(
    intentId: string,
    options: {
      fit: number;
      volume: number | null;
      demandStatus: "measured" | "no_data";
      priority?: IntentLibraryRecordV3["priority"];
      reviewStatus?: IntentLibraryRecordV3["review_status"];
    },
  ): IntentLibraryRecordV3 {
    const demand: IntentLibraryRecordV3["demand"] = {
      keywords: [`${intentId} keyword`],
      monthly_search_volume: options.demandStatus === "measured" ? options.volume : null,
      cpc: options.demandStatus === "measured" ? 0.5 : null,
      competition: options.demandStatus === "measured" ? 0.4 : null,
      status: options.demandStatus,
      source: options.demandStatus === "measured" ? "dataforseo_measured" : null,
      enrichment_run_id: options.demandStatus === "measured" ? "kenr_t4" : null,
      enrichment_version: options.demandStatus === "measured" ? 1 : null,
    };
    return {
      schema_version: "3.0.0",
      intent_id: intentId,
      intent_version: 1,
      scope: "brand",
      brand_id: "brand_solix",
      intent_name: `intent ${intentId}`,
      persona_id: "persona_rv",
      scenario_id: "scenario_rv_daily",
      scenario_type: "daily_pain",
      buyer_stage: "Solution Research",
      intent_category: "Educational",
      persona: "RV boondocker",
      pain_point: "advertised runtime never survives a real 12v fridge overnight",
      country: "US",
      language: "en",
      prompts: [
        {
          prompt_id: `prompt_${intentId}_1`,
          text: `tell me about ${intentId}`,
          funnel_stage: "use_case_scenario",
          branded: false,
          language: "en",
        },
      ],
      recommended_content: {
        angle: "runtime math",
        required_proof: "the published spec table",
        recommended_cta: "see the calculator",
      },
      landing_urls: [],
      sku_ids: [],
      evidence_urls: ["https://solix-demo.example.com/pages/about"],
      generation_method: "llm_with_page_evidence",
      generation_model: MODEL,
      measurement_status: "not_measured",
      measurement_source: null,
      visibility_pct: null,
      confidence: "high",
      demand,
      priority: options.priority ?? {
        tier: null,
        volume_tier: null,
        fit_score: options.fit,
        void_rate_pct: null,
        status: "unscored",
        unscored_reason: "volume_not_measured",
      },
      review_status: options.reviewStatus ?? "draft",
      merchant_edited: false,
      generated_at: FIXED_NOW,
    };
  }

  const COMPETITORS = [RECORDED_VISIBILITY_COMPETITOR];

  /** One monitoring prompt bound to an intent. */
  function promptFor(intentId: string, index: number): VisibilityPrompt {
    return {
      prompt_id: `vp_${intentId}_${index}`,
      prompt: `monitoring prompt for ${intentId} ${index}`,
      buyer_stage: "use_case_scenario",
      intent_category: "Educational",
      pain_point: "the power dies",
      persona: "RV boondocker",
      scenario_context: "off-grid overnight",
      language: "en",
      brand: RECORDED_VISIBILITY_BRAND,
      competitors: COMPETITORS,
      recommended_proof: "the published spec table",
      intent_id: intentId,
    };
  }

  /** A brand-mention sample (no monitored competitor — counts as void). */
  const brandSample: ParsedSample = {
    brand_mentioned: true,
    rank: 3,
    sentiment: "positive",
    cited_urls: [],
    competitors_mentioned: [],
    brand_domain_cited: false,
  };
  /** A competitor-mention sample (brand absent — not a void). */
  const competitorSample: ParsedSample = {
    brand_mentioned: false,
    rank: 0,
    sentiment: null,
    cited_urls: [],
    competitors_mentioned: [RECORDED_VISIBILITY_COMPETITOR],
    brand_domain_cited: false,
  };

  /**
   * A completed run over a prompt set bound to the given intents. Each
   * entry names the samples its intent's prompts produced.
   */
  function makeRunAndPromptSet(
    samplesByIntent: Record<string, ParsedSample[]>,
    overrides?: { runId?: string; promptSetId?: string },
  ): { run: VisibilityRun; promptSet: VisibilityPromptSet } {
    const promptSetId = overrides?.promptSetId ?? "vps_fix4";
    const prompts: VisibilityPrompt[] = [];
    const attempts: VisibilityRun["attempts"] = [];
    for (const [intentId, samples] of Object.entries(samplesByIntent)) {
      const prompt = promptFor(intentId, samples.length);
      prompts.push(prompt);
      samples.forEach((parsed, index) => {
        attempts.push({
          prompt_id: prompt.prompt_id,
          engine: "chatgpt_search",
          attempt: index + 1,
          status: "measured",
          answer_text: "recorded answer",
          parsed,
          detail: null,
        });
      });
    }
    const promptSet: VisibilityPromptSet = {
      id: promptSetId,
      shopId: SHOP,
      version: 1,
      provenance: "generated_from_kb",
      mapId: "",
      mapVersion: 0,
      language: "en",
      prompts,
      generationModel: null,
      sourceScope: null,
      createdAt: FIXED_NOW,
    };
    const run: VisibilityRun = {
      id: overrides?.runId ?? "vrn_fix4",
      shopId: SHOP,
      version: 1,
      promptSetId,
      promptSetVersion: promptSet.version,
      status: "complete",
      provenance: "treg_measured",
      engines: [
        { engine: "chatgpt_search", tool_id: "treg.ai-search.chatgpt.scrape", status: "supported", reason: null },
      ],
      attempts,
      windowStart: FIXED_NOW,
      windowEnd: FIXED_NOW,
      brandDomain: null,
      error: null,
      createdAt: FIXED_NOW,
    };
    return { run, promptSet };
  }

  /** Saves the records as the store's current versions. */
  async function seedRecords(store: DrizzleIntentLibraryStore, records: IntentLibraryRecordV3[]): Promise<void> {
    for (const record of records) {
      await store.saveVersion(SHOP, record, {
        fromVersion: 0,
        changeSource: "regeneration",
        patch: "{}",
        createdAt: FIXED_NOW,
      });
    }
  }

  it("writes measured visibility + provenance and re-derives the tier — hand-computed table", async () => {
    // The hand-computed table (thresholds: high volume ≥ 1000, fit strong
    // ≥ 0.7, gap open ≥ 25% void):
    //
    //   intent   samples (brand/comp)  vis%  void%  vol   fit   tier
    //   int_s    3 brand, 1 comp (4)    75     75   1500  0.9   S
    //   int_a    1 brand, 0 comp (1)   100    100    220  0.6   A
    //   int_b    2 brand, 2 comp (4)    50     50     40  0.9   B (low volume)
    //   int_novol 1 brand, 0 comp (1)  100    100  no_data —    unscored (volume_not_measured)
    //   int_absent  — not in the run     —      —      —   —   untouched
    const { store, pipeline } = await makeHarness();
    await seedRecords(store, [
      makeRecord("int_s", { fit: 0.9, volume: 1500, demandStatus: "measured" }),
      makeRecord("int_a", { fit: 0.6, volume: 220, demandStatus: "measured" }),
      makeRecord("int_b", { fit: 0.9, volume: 40, demandStatus: "measured" }),
      makeRecord("int_novol", { fit: 0.9, volume: null, demandStatus: "no_data" }),
      makeRecord("int_absent", { fit: 0.9, volume: 1500, demandStatus: "measured" }),
    ]);
    const { run, promptSet } = makeRunAndPromptSet({
      int_s: [brandSample, brandSample, brandSample, competitorSample],
      int_a: [brandSample],
      int_b: [brandSample, competitorSample, brandSample, competitorSample],
      int_novol: [brandSample],
    });

    const written = await pipeline.applyVisibilityRun(SHOP, run, promptSet);
    expect(written).toBe(4);

    const s = await pipeline.record(SHOP, "int_s");
    expect(s).toMatchObject({
      measurement_status: "measured",
      visibility_pct: 75,
      measurement_source: "chatgpt_search",
    });
    expect(s!.measurement_provenance).toEqual({
      source: "vrn_fix4",
      model_id: "chatgpt_search",
      date_range: { from: FIXED_NOW, to: FIXED_NOW },
    });
    expect(s!.priority).toMatchObject({
      tier: "S",
      status: "scored",
      volume_tier: "high",
      fit_score: 0.9,
      void_rate_pct: 75,
    });
    expect(s!.intent_version).toBe(2);

    const a = await pipeline.record(SHOP, "int_a");
    expect(a!.priority).toMatchObject({ tier: "A", status: "scored", void_rate_pct: 100 });
    expect(a!.visibility_pct).toBe(100);

    const b = await pipeline.record(SHOP, "int_b");
    expect(b!.priority).toMatchObject({ tier: "B", status: "scored", volume_tier: "low" });
    expect(b!.visibility_pct).toBe(50);

    // Measured visibility is written even where the tier stays unscored —
    // no_data volume is volume_not_measured, never a guessed tier.
    const novol = await pipeline.record(SHOP, "int_novol");
    expect(novol).toMatchObject({ measurement_status: "measured", visibility_pct: 100 });
    expect(novol!.priority).toMatchObject({
      tier: null,
      status: "unscored",
      unscored_reason: "volume_not_measured",
    });

    // An intent the run did not measure keeps its previous visibility.
    const absent = await pipeline.record(SHOP, "int_absent");
    expect(absent).toMatchObject({
      measurement_status: "not_measured",
      visibility_pct: null,
      intent_version: 1,
    });

    // The audit trail names the visibility run as the change source.
    const audit = await pipeline.audit(SHOP, "int_s");
    expect(audit[0]!.changeSource).toBe("visibility_run");
    expect(audit[0]!.fromVersion).toBe(1);
  });

  it("replaying the same run writes nothing (idempotent)", async () => {
    const { store, pipeline } = await makeHarness();
    await seedRecords(store, [makeRecord("int_s", { fit: 0.9, volume: 1500, demandStatus: "measured" })]);
    const { run, promptSet } = makeRunAndPromptSet({ int_s: [brandSample, brandSample] });
    expect(await pipeline.applyVisibilityRun(SHOP, run, promptSet)).toBe(1);
    expect(await pipeline.applyVisibilityRun(SHOP, run, promptSet)).toBe(0);
    const record = await pipeline.record(SHOP, "int_s");
    expect(record!.intent_version).toBe(2);
  });

  it("a retired record is frozen history — the write-back never revives it", async () => {
    const { store, pipeline } = await makeHarness();
    await seedRecords(store, [
      makeRecord("int_retired", { fit: 0.9, volume: 1500, demandStatus: "measured", reviewStatus: "retired" }),
    ]);
    const { run, promptSet } = makeRunAndPromptSet({ int_retired: [brandSample] });
    expect(await pipeline.applyVisibilityRun(SHOP, run, promptSet)).toBe(0);
    const record = await pipeline.record(SHOP, "int_retired");
    expect(record).toMatchObject({ measurement_status: "not_measured", intent_version: 1 });
  });

  it("/rescore re-derives priority from stored inputs with zero adapter and treg calls", async () => {
    let adapterCalls = 0;
    let enrichmentCalls = 0;
    const adapter: LlmAdapter = {
      complete: async (_request) => {
        adapterCalls += 1;
        throw new LlmError("unreachable", "the rescore must never call the model", false);
      },
    };
    const { store, pipeline } = await makeHarness({
      adapter,
      runDemandEnrichment: async () => {
        enrichmentCalls += 1;
        return { ok: false, reason: "treg_unavailable", detail: "must never be called" };
      },
      readVisibilityIntentVoid: async () => new Map([["int_gap", 75]]),
    });
    // int_gap's stored priority is stale: demand is measured, the latest
    // visibility run holds a 75% void, but the record still says
    // unscored/gap_not_measured. The re-score fixes exactly this.
    await seedRecords(store, [
      makeRecord("int_gap", {
        fit: 0.9,
        volume: 1500,
        demandStatus: "measured",
        priority: {
          tier: null,
          volume_tier: "high",
          fit_score: 0.9,
          void_rate_pct: null,
          status: "unscored",
          unscored_reason: "gap_not_measured",
        },
      }),
      makeRecord("int_fresh", {
        fit: 0.9,
        volume: 1500,
        demandStatus: "measured",
        // T4's honest block for this state: measured volume, no visibility
        // measurement — so the re-score finds nothing to change.
        priority: {
          tier: null,
          volume_tier: "high",
          fit_score: 0.9,
          void_rate_pct: null,
          status: "unscored",
          unscored_reason: "gap_not_measured",
        },
      }),
    ]);

    const result = await pipeline.rescore(SHOP);
    expect(adapterCalls).toBe(0);
    expect(enrichmentCalls).toBe(0);
    expect(result).toEqual({ written: 1, scored: 1 });
    const gap = await pipeline.record(SHOP, "int_gap");
    expect(gap!.priority).toMatchObject({
      tier: "S",
      status: "scored",
      void_rate_pct: 75,
    });
    expect(gap!.intent_version).toBe(2);
    const audit = await pipeline.audit(SHOP, "int_gap");
    expect(audit[0]!.changeSource).toBe("rescore");
    // The already-correct record wrote nothing.
    const fresh = await pipeline.record(SHOP, "int_fresh");
    expect(fresh!.intent_version).toBe(1);
  });

  it("POST /v1/plugin/intent-library/rescore returns the re-score summary", async () => {
    const harness = await makeHarness({
      readVisibilityIntentVoid: async () => new Map([["int_gap", 75]]),
    });
    await seedRecords(harness.store, [
      makeRecord("int_gap", {
        fit: 0.9,
        volume: 1500,
        demandStatus: "measured",
        priority: {
          tier: null,
          volume_tier: "high",
          fit_score: 0.9,
          void_rate_pct: null,
          status: "unscored",
          unscored_reason: "gap_not_measured",
        },
      }),
    ]);
    const app = makeApp(harness);
    const response = await app.inject({
      method: "POST",
      url: "/v1/plugin/intent-library/rescore",
      body: { shop_id: SHOP },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ shop_id: SHOP, versions_written: 1, scored: 1 });

    const unknown = await app.inject({
      method: "POST",
      url: "/v1/plugin/intent-library/rescore",
      body: { shop_id: "shop_unknown" },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it(
    "fixture: generate → recorded visibility run → the afterRun seam writes tiers and visibility back",
    async () => {
    const harness = await makeHarness({ runDemandEnrichment: recordedDemandEnrichment() });
    const first = await harness.pipeline.start(SHOP);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const job = await settled(harness.pipeline, first.job.job_id);
    expect(job.status).toBe("complete");

    const promptSetStore = new DrizzleVisibilityPromptSetStore(harness.db);
    const runStore = new DrizzleVisibilityRunStore(harness.db);
    // T5: the prompt set is a projection of the library — its version IS
    // the library version it read, so a written visibility_pct is always
    // traceable to the prompts that measured it (FIX-4 point 5).
    const promptsPipeline = new VisibilityPromptsPipeline({
      promptSetStore,
      readLibraryPrompts: libraryPromptReader(harness.store),
      clock: fixedClock,
    });
    const projected = await promptsPipeline.generate({
      shopId: SHOP,
      brand: RECORDED_VISIBILITY_BRAND,
      competitors: COMPETITORS,
      language: "en",
    });
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.set.version).toBeGreaterThan(0);

    const queue = new InProcessQueue(1);
    const runPipeline = new VisibilityRunPipeline({
      promptSetStore,
      runStore,
      treg: recordedAiSearchClient(),
      queue,
      clock: fixedClock,
      // The production wiring's seam — the run flows into the library
      // the moment it completes.
      afterRun: async (run) => {
        const set = await promptSetStore.get(run.promptSetId);
        if (set !== null) {
          await harness.pipeline.applyVisibilityRun(run.shopId, run, set);
        }
      },
    });
    const started = await runPipeline.start({ shopId: SHOP });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    // The run reaches "complete" a moment before the afterRun write-back
    // lands — wait for the library, not the run.
    const deadline = Date.now() + 10_000;
    for (;;) {
      const recordsNow = await harness.pipeline.current(SHOP);
      if (recordsNow.some((record) => record.measurement_status === "measured")) break;
      if (Date.now() > deadline) throw new Error("the visibility write-back never landed");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const records = await harness.pipeline.current(SHOP);
    const measured = records.filter(
      (record) => record.measurement_status === "measured" && record.visibility_pct !== null,
    );
    // The journey-level acceptance: measured visibility values exist…
    expect(measured.length).toBeGreaterThan(0);
    for (const record of measured) {
      expect(record.measurement_source).toContain("chatgpt_search");
      expect(record.measurement_provenance?.source).toMatch(/^vrn_/);
      expect(record.measurement_provenance?.date_range.from).toBe(FIXED_NOW);
    }
    // …and so do derived tiers where demand is measured.
    const scored = records.filter((record) => record.priority.tier !== null);
    expect(scored.length).toBeGreaterThan(0);
    for (const record of scored) {
      expect(["S", "A", "B"]).toContain(record.priority.tier);
      expect(record.demand.status).toBe("measured");
    }
    // no_data volume never becomes a tier — it stays honestly unscored.
    for (const record of records) {
      if (record.demand.status === "no_data" && record.priority.tier === null) {
        expect(record.priority.unscored_reason).toBe("volume_not_measured");
      }
      if (record.measurement_status === "measured") {
        const audit = await harness.pipeline.audit(SHOP, record.intent_id);
        expect(audit[0]!.changeSource).toBe("visibility_run");
      }
    }
  },
    // Two recorded chains in one test — the generation job and a full
    // all-engines monitoring run — comfortably past the 5s default.
    30_000,
  );
});


// ─────────────────────────────────────────────────────────────────────────────
// FIX-5 — the generation-time near-duplicate bar: over the recorded Solix
// chain, no two same-stage prompts may reach token-Jaccard similarity ≥ 0.9
// (correction spec §4 T5 acceptance).
// ─────────────────────────────────────────────────────────────────────────────

describe("FIX-5 — the recorded Solix run's same-stage pairwise similarity stays under 0.9", () => {
  it("max same-stage pairwise similarity < 0.9 (correction spec §4 T5 acceptance)", async () => {
    const { pipeline } = await makeHarness();
    const start = await pipeline.start(SHOP);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    await settled(pipeline, start.job.job_id);

    const records = await pipeline.current(SHOP);
    expect(records.length).toBeGreaterThan(0);
    // The pairwise sweep is only meaningful over full 5-prompt sets — the
    // composition the T5 pass writes.
    for (const record of records) {
      expect(record.prompts).toHaveLength(5);
    }

    let maxSimilarity = 0;
    let maxPair: [string, string] | null = null;
    for (const stage of [
      "category_discovery",
      "use_case_scenario",
      "head_to_head_comparison",
      "trust_support_purchase_validation",
    ] as const) {
      const stagePrompts = records.flatMap((record) =>
        record.prompts.filter((prompt) => prompt.funnel_stage === stage),
      );
      for (let i = 0; i < stagePrompts.length; i += 1) {
        for (let j = i + 1; j < stagePrompts.length; j += 1) {
          const similarity = tokenJaccardSimilarity(stagePrompts[i]!.text, stagePrompts[j]!.text);
          if (similarity > maxSimilarity) {
            maxSimilarity = similarity;
            maxPair = [stagePrompts[i]!.text, stagePrompts[j]!.text];
          }
        }
      }
    }
    expect(
      maxSimilarity,
      `max same-stage pairwise similarity ${maxSimilarity.toFixed(3)} ≥ 0.9 between "${maxPair?.[0]}" and "${maxPair?.[1]}"`,
    ).toBeLessThan(0.9);
  });
});

describe("FIX-7 — the shop's configured market flows through the chain", () => {
  it(
    "a shop configured AU/en produces records with country AU and the map stores AU/en",
    async () => {
      const harness = await makeHarness({
        readShopMarket: async () => ({ country: "AU", language: "en" }),
      });
      const start = await harness.pipeline.start(SHOP);
      if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
      const job = await settled(harness.pipeline, start.job.job_id);
      expect(job.status).toBe("complete");
      expect(job.error).toBeNull();

      // The map entry carries the shop's configuration.
      const map = await harness.mapStore.current(SHOP);
      expect(map?.country).toBe("AU");
      expect(map?.language).toBe("en");

      // …and every generated library record copies it — the acceptance
      // criterion "a shop configured AU/en produces records with country AU".
      const records = await harness.pipeline.current(SHOP);
      expect(records.length).toBeGreaterThan(0);
      for (const record of records) {
        expect(record.country).toBe("AU");
        expect(record.language).toBe("en");
      }
    },
    // One recorded chain — the same 30s budget the FIX-4 chain test uses.
    30_000,
  );

  it(
    "an unconfigured shop's records carry the US/en fallback — the chain still completes",
    async () => {
      const harness = await makeHarness({
        // Unwired reader = unconfigured shop.
        readShopMarket: async () => null,
      });
      const start = await harness.pipeline.start(SHOP);
      if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
      const job = await settled(harness.pipeline, start.job.job_id);
      expect(job.status).toBe("complete");
      expect(job.error).toBeNull();

      const records = await harness.pipeline.current(SHOP);
      expect(records.length).toBeGreaterThan(0);
      for (const record of records) {
        expect(record.country).toBe("US");
        expect(record.language).toBe("en");
      }
    },
    30_000,
  );
});
