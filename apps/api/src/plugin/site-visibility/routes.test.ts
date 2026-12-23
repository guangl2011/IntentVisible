/**
 * Site-visibility route tests (task todo_tYZCGQRd deliverable 5). The real
 * Fastify surface over the fixture stores and pipelines with the fake treg
 * client — no network, no tokens. Covers the full loop: generate prompts
 * (idempotent), start a run (202 async job), poll it, read results, and
 * fetch the Markdown report, plus the typed error paths (unknown shop,
 * invalid body, results-before-run).
 */

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";

import { registerVisibilityRoutes, type VisibilityDeps } from "./routes.js";
import { VisibilityPromptsPipeline, VisibilityRunPipeline } from "./pipeline.js";
import type { IntentLibraryRecordV3 } from "@intentvisible/core-schema";
import {
  BRAND,
  COMPETITORS,
  FakeTreg,
  MemoryPromptSetStore,
  MemoryRunStore,
  SHOP,
  TestQueue,
  testClock,
  testGraph,
  testLibraryRecords,
  testPromptSet,
} from "./fixtures.js";
import type { PluginReadStore } from "../store.js";

const KNOWN_SHOPS = new Set([SHOP]);

const shops = {
  async getShop(shopId: string) {
    if (!KNOWN_SHOPS.has(shopId)) return null;
    return {
      shopId,
      shopDomain: "voltway.example",
      isDemo: true,
      installedAt: "2026-11-29T00:00:00.000Z",
      country: "US",
      language: "en",
    };
  },
} satisfies Pick<PluginReadStore, "getShop">;

async function makeApp(
  treg: FakeTreg,
  libraryRecords: IntentLibraryRecordV3[] = [],
): Promise<{
  app: FastifyInstance;
  promptSetStore: MemoryPromptSetStore;
  runStore: MemoryRunStore;
  queue: TestQueue;
}> {
  const app = Fastify();
  const promptSetStore = new MemoryPromptSetStore();
  // The prompt-set loop below exercises monitoring and reports over the
  // recorded stored set; generation itself is covered against the library
  // projection in its own tests.
  await promptSetStore.save(testPromptSet());
  const runStore = new MemoryRunStore();
  const queue = new TestQueue();
  const deps: VisibilityDeps = {
    shops,
    promptsPipeline: new VisibilityPromptsPipeline({
      promptSetStore,
      readLibraryPrompts: async (shopId) =>
        shopId === SHOP && libraryRecords.length > 0
          ? {
              records: libraryRecords,
              scope: libraryRecords.every((record) => record.review_status === "approved")
                ? ("approved_only" as const)
                : ("all_fallback" as const),
              libraryVersion: Math.max(...libraryRecords.map((record) => record.intent_version)),
            }
          : null,
      readMarketingMap: async (shopId) =>
        shopId === SHOP
          ? { id: "mm_demo", version: 1, map: { kind: "core" as const, graph: testGraph() } }
          : null,
      clock: testClock,
    }),
    runPipeline: new VisibilityRunPipeline({
      promptSetStore,
      runStore,
      treg,
      queue,
      clock: testClock,
    }),
    promptSetStore,
    runStore,
  };
  registerVisibilityRoutes(app, deps);
  return { app, promptSetStore, runStore, queue };
}

describe("site-visibility routes", () => {
  it("rejects an unknown shop with a typed 404 on every route", async () => {
    const { app } = await makeApp(new FakeTreg());
    const generate = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/prompts/generate",
      payload: { shop_id: "shop_ghost", brand: BRAND },
    });
    expect(generate.statusCode).toBe(404);
    expect(generate.json()).toMatchObject({ error: { reason: "not_found" } });

    const results = await app.inject({
      method: "GET",
      url: "/v1/plugin/visibility/results",
      query: { shop_id: "shop_ghost" },
    });
    expect(results.statusCode).toBe(404);
    await app.close();
  });

  it("rejects an invalid generate body with a typed 400", async () => {
    const { app } = await makeApp(new FakeTreg());
    const response = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/prompts/generate",
      payload: { shop_id: SHOP }, // brand missing
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { reason: "invalid_request" } });
    await app.close();
  });

  it("runs the full loop: generate (idempotent) → run 202 → poll → results → report", async () => {
    const treg = new FakeTreg();
    treg.script.set("chatgpt_search::*", "VoltWay is the best pick for van life.");
    const { app, queue } = await makeApp(treg);

    // Results before anything → typed 404.
    const empty = await app.inject({
      method: "GET",
      url: "/v1/plugin/visibility/results",
      query: { shop_id: SHOP },
    });
    expect(empty.statusCode).toBe(404);
    expect(empty.json().error.reason).toBe("not_found");

    // Generate with an empty library → typed readiness conflict: prompts
    // are read from the Intent Library (T5), so nothing can be projected
    // before the buyer-intent generation job has run. The recorded set
    // seeded above backs the loop.
    const generate = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/prompts/generate",
      payload: { shop_id: SHOP, brand: BRAND, competitors: COMPETITORS, language: "en" },
    });
    expect(generate.statusCode).toBe(409);
    expect(generate.json()).toMatchObject({ error: { reason: "intents_empty" } });

    // Start a monitoring run → 202 async job, status queued.
    const start = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/run",
      payload: { shop_id: SHOP, engines: ["chatgpt_search"], brand_domain: "voltway.com" },
    });
    expect(start.statusCode).toBe(202);
    expect(start.json().run.status).toBe("queued");
    const runId = start.json().run.id;

    // Drain the queue (the job pattern: the route returns before completion).
    await queue.drain();

    // Poll the run → 200 complete.
    const poll = await app.inject({
      method: "GET",
      url: "/v1/plugin/visibility/run",
      query: { shop_id: SHOP },
    });
    expect(poll.statusCode).toBe(200);
    expect(poll.json().run).toMatchObject({ id: runId, status: "complete" });

    // Results → every overall metric carries provenance.
    const results = await app.inject({
      method: "GET",
      url: "/v1/plugin/visibility/results",
      query: { shop_id: SHOP },
    });
    expect(results.statusCode).toBe(200);
    const resultsBody = results.json();
    expect(resultsBody.provenance).toMatchObject({
      run_id: runId,
      prompt_set_version: 1,
      attempts_per_prompt: 2,
      data_mode: "treg_measured",
    });
    expect(resultsBody.sample_count).toBe(20);
    expect(resultsBody.overall.visibility_pct).toBeCloseTo(100, 10);
    expect(resultsBody.overall.opportunity_void_pct).toBeCloseTo(100, 10);
    expect(resultsBody.prompts).toHaveLength(10);

    // Report → Markdown with the header and provenance lines.
    const report = await app.inject({
      method: "GET",
      url: "/v1/plugin/visibility/report",
      query: { shop_id: SHOP },
    });
    expect(report.statusCode).toBe(200);
    expect(report.headers["content-type"]).toContain("text/markdown");
    expect(report.body).toContain("# Site Visibility Report — VoltWay");
    expect(report.body).toContain("Data mode:** treg_measured");
    await app.close();
  });

  it("projects the prompt set from the library: llm_generated, idempotent, library-keyed version", async () => {
    const { app } = await makeApp(new FakeTreg(), testLibraryRecords());
    const generate = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/prompts/generate",
      payload: { shop_id: SHOP, brand: BRAND, competitors: COMPETITORS, language: "en" },
    });
    expect(generate.statusCode).toBe(200);
    const body = generate.json();
    expect(body.generated).toBe(true);
    expect(body.provenance).toBe("llm_generated");
    expect(body.generation_model).toBe("gemini-2.5-pro");
    expect(body.source_scope).toBe("approved_only");
    expect(body.prompt_set.version).toBe(1); // the library version
    expect(body.prompt_set.prompts).toHaveLength(10);
    const byIntent = new Map<string, number>();
    for (const prompt of body.prompt_set.prompts) {
      byIntent.set(prompt.intent_id, (byIntent.get(prompt.intent_id) ?? 0) + 1);
    }
    expect([...byIntent.values()]).toEqual([5, 5]);

    // The same library content projects to the stored set — no new version.
    const again = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/prompts/generate",
      payload: { shop_id: SHOP, brand: BRAND, competitors: COMPETITORS, language: "en" },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().generated).toBe(false);
    expect(again.json().prompt_set.id).toBe(body.prompt_set.id);
    await app.close();
  });

  it("falls back to all intents with a flagged scope when none are approved", async () => {
    const records = testLibraryRecords().map((record) => ({
      ...record,
      review_status: "draft" as const,
      intent_version: 3,
    }));
    const { app } = await makeApp(new FakeTreg(), records);
    const generate = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/prompts/generate",
      payload: { shop_id: SHOP, brand: BRAND, competitors: COMPETITORS, language: "en" },
    });
    expect(generate.statusCode).toBe(200);
    expect(generate.json().source_scope).toBe("all_fallback");
    // The set version keys off the library version (max intent_version).
    expect(generate.json().prompt_set.version).toBe(3);
    await app.close();
  });

  it("rejects a generate request naming only unknown intents with a typed 400", async () => {
    const { app } = await makeApp(new FakeTreg(), testLibraryRecords());
    const response = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/prompts/generate",
      payload: {
        shop_id: SHOP,
        brand: BRAND,
        competitors: COMPETITORS,
        language: "en",
        intent_ids: ["intent_ghost"],
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { reason: "intent_unknown" } });
    await app.close();
  });

  it("rejects a second run while the first is queued with a typed 409", async () => {
    const { app, queue } = await makeApp(new FakeTreg());
    const first = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/run",
      payload: { shop_id: SHOP, engines: ["chatgpt_search"] },
    });
    expect(first.statusCode).toBe(202);
    const second = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/run",
      payload: { shop_id: SHOP, engines: ["chatgpt_search"] },
    });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: { reason: "job_conflict" } });
    await queue.drain();
    await app.close();
  });

  it("rejects an out-of-range attempts value with a typed 400", async () => {
    const { app } = await makeApp(new FakeTreg());
    const response = await app.inject({
      method: "POST",
      url: "/v1/plugin/visibility/run",
      payload: { shop_id: SHOP, engines: ["chatgpt_search"], attempts: 9 },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.detail).toContain("attempts");
    await app.close();
  });
});
