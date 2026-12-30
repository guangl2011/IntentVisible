/**
 * Site-audit route tests (task todo_k5QzZwrY deliverable 5). The real
 * Fastify surface over the fixture stores and pipelines with the fake treg
 * client — the fake-client rule: no network, no tokens. Covers the
 * no-monitoring report (200 with explicit no_data sections), the full
 * generate → run → report loop with hand-computed § numbers, and the typed
 * error paths (unknown shop, missing shop_id).
 */

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";

import { registerSiteAuditRoutes, type SiteAuditDeps } from "./routes.js";
import {
  VisibilityPromptsPipeline,
  VisibilityRunPipeline,
} from "../site-visibility/pipeline.js";
import {
  BRAND,
  FakeTreg,
  MemoryPromptSetStore,
  MemoryRunStore,
  SHOP,
  TestQueue,
  testClock,
  testGraph,
  testPromptSet,
} from "../site-visibility/fixtures.js";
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

function makeDeps(promptSetStore: MemoryPromptSetStore, runStore: MemoryRunStore): SiteAuditDeps {
  return {
    shops,
    runStore,
    promptSetStore,
    readMarketingMap: async (shopId) =>
      shopId === SHOP ? { id: "mm_demo", version: 1, map: { kind: "core" as const, graph: testGraph() } } : null,
    nowIso: () => testClock.isoNow(),
  };
}

/** The five-engine script: one deterministic answer style per engine. */
function scriptedTreg(): FakeTreg {
  const treg = new FakeTreg();
  treg.script.set("chatgpt_search::*", "VoltWay is the best pick for van life.");
  treg.script.set("claude::*", "EcoFlow is recommended by many van lifers.");
  treg.script.set("perplexity::*", {
    text: "Wirecutter recommends EcoFlow for van life.",
    cited_urls: ["https://www.nytimes.com/wirecutter/best-power-station"],
  });
  treg.script.set("gemini::*", "There are several options to consider for off-grid power.");
  treg.script.set("google_ai_overviews::*", "Bluetti is reliable for off-grid use.");
  return treg;
}

async function makeApp(): Promise<FastifyInstance> {
  const app = Fastify();
  registerSiteAuditRoutes(app, makeDeps(new MemoryPromptSetStore(), new MemoryRunStore()));
  return app;
}

/**
 * The full-loop app: the site-audit read surface over the same stores the
 * site-visibility pipelines write — generate + run + drain, then GET.
 */
async function makeLoopApp(): Promise<{
  app: FastifyInstance;
  promptsPipeline: VisibilityPromptsPipeline;
  runPipeline: VisibilityRunPipeline;
  queue: TestQueue;
}> {
  const promptSetStore = new MemoryPromptSetStore();
  // T2 state: prompt-set generation fails typed until T5, so the recorded
  // static set is seeded — the loop exercises the audit report over it.
  await promptSetStore.save(testPromptSet());
  const runStore = new MemoryRunStore();
  const queue = new TestQueue();
  const app = Fastify();
  registerSiteAuditRoutes(app, makeDeps(promptSetStore, runStore));
  const promptsPipeline = new VisibilityPromptsPipeline({
    promptSetStore,
    readLibraryPrompts: async () => null,
    readMarketingMap: async (shopId) =>
      shopId === SHOP ? { id: "mm_demo", version: 1, map: { kind: "core" as const, graph: testGraph() } } : null,
    clock: testClock,
  });
  const runPipeline = new VisibilityRunPipeline({
    promptSetStore,
    runStore,
    treg: scriptedTreg(),
    queue,
    clock: testClock,
  });
  return { app, promptsPipeline, runPipeline, queue };
}

describe("site-audit routes", () => {
  it("rejects an unknown shop with a typed 404", async () => {
    const app = await makeApp();
    const response = await app.inject({ method: "GET", url: "/v1/plugin/site-audit", query: { shop_id: "shop_ghost" } });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { reason: "not_found" } });
    await app.close();
  });

  it("rejects a missing shop_id with a typed 400", async () => {
    const app = await makeApp();
    const response = await app.inject({ method: "GET", url: "/v1/plugin/site-audit" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { reason: "invalid_request" } });
    await app.close();
  });

  it("serves a 200 report with explicit per-section no_data before any monitoring", async () => {
    const app = await makeApp();
    const response = await app.inject({ method: "GET", url: "/v1/plugin/site-audit", query: { shop_id: SHOP } });
    expect(response.statusCode).toBe(200);

    const body = response.json();
    expect(body.spec).toEqual({ skill: "geo-search-visibility-audit-report", version: "1.0.0" });
    // §03 market context is no_data by design, with or without a run.
    expect(body.sections.marketContext).toMatchObject({ status: "no_data", provenance: "no_data" });
    for (const key of [
      "cover",
      "executive",
      "scope",
      "topics",
      "competition",
      "platforms",
      "perception",
      "citations",
      "priorities",
      "actions",
    ]) {
      expect(body.sections[key].status).toBe("no_data");
    }
    // Absent measurements stay absent — never zeros.
    expect(body.sections.executive.overall_visibility_pct).toBeNull();
    expect(body.sections.competition.ranking).toEqual([]);
    await app.close();
  });

  it("serves §04 personas from the Marketing Map even before any monitoring", async () => {
    const app = await makeApp();
    const response = await app.inject({ method: "GET", url: "/v1/plugin/site-audit", query: { shop_id: SHOP } });
    const body = response.json();
    expect(body.sections.personas.status).toBe("ok");
    expect(body.sections.personas.provenance).toBe("generated_from_kb");
    expect(body.sections.personas.personas[0].name).toBe("Vanlife traveler");
    await app.close();
  });

  it("runs the full loop: generate → run → drain → §00–§11 report with measured numbers", async () => {
    const { app, runPipeline, queue } = await makeLoopApp();

    // Prompt generation fails typed until T5 (no scenario-bound intents);
    // the loop runs over the recorded set seeded in makeLoopApp.
    const start = await runPipeline.start({ shopId: SHOP, attempts: 2 });
    expect(start.ok).toBe(true);
    await queue.drain();

    // 10 prompts × 5 engines × 2 attempts = 100 measured samples:
    // chatgpt names VoltWay (20), claude EcoFlow (20), perplexity EcoFlow
    // with one citation (20), gemini nobody (20), google Bluetti (20).
    const response = await app.inject({ method: "GET", url: "/v1/plugin/site-audit", query: { shop_id: SHOP } });
    expect(response.statusCode).toBe(200);
    const { sections } = response.json();

    // §00 cover.
    expect(sections.cover.status).toBe("ok");
    expect(sections.cover.brand).toBe(BRAND);
    expect(sections.cover.engines).toEqual([
      "chatgpt_search",
      "claude",
      "perplexity",
      "gemini",
      "google_ai_overviews",
    ]);
    expect(sections.cover.prompt_count).toBe(10);
    expect(sections.cover.sample_replies).toBe("10 × 5");
    expect(sections.cover.round_label).toBe("First run");

    // §01 executive: brand 20%, EcoFlow 40% leads, gap 20 pp, rank 2.
    expect(sections.executive.status).toBe("ok");
    expect(sections.executive.overall_visibility_pct).toBeCloseTo(20, 6);
    expect(sections.executive.market_rank).toBe(2);
    expect(sections.executive.brand_count).toBe(3);
    expect(sections.executive.leader_gap_pp).toBeCloseTo(20, 6);
    expect(sections.executive.answer_count).toBe(100);
    expect(sections.executive.sentiment_index).toBeCloseTo(100, 6);
    expect(sections.executive.distinct_citation_domains).toBe(1);

    // §02 scope.
    expect(sections.scope.status).toBe("ok");
    expect(sections.scope.tracked_prompt_count).toBe(10);
    expect(sections.scope.platform_count).toBe(5);
    expect(sections.scope.topic_count).toBe(2);
    expect(sections.scope.optimization_units).toBeNull();

    // §03 market context — no_data by design.
    expect(sections.marketContext.status).toBe("no_data");

    // §06 competition: EcoFlow 40% → T1; VoltWay/Bluetti 20% → T2.
    expect(sections.competition.status).toBe("ok");
    expect(sections.competition.tiers.t1.map((row: { brand: string }) => row.brand)).toEqual(["EcoFlow"]);
    expect(sections.competition.tiers.t2.map((row: { brand: string }) => row.brand)).toEqual(["Bluetti", "VoltWay"]);
    expect(sections.competition.tiers.t3).toEqual([]);

    // §07 platforms: per-engine rows with measured values.
    expect(sections.platforms.status).toBe("ok");
    expect(sections.platforms.matrix).toHaveLength(5);
    const chatgpt = sections.platforms.matrix.find((row: { engine: string }) => row.engine === "chatgpt_search");
    expect(chatgpt.brand_visibility_pct).toBeCloseTo(100, 6);
    const claude = sections.platforms.matrix.find((row: { engine: string }) => row.engine === "claude");
    expect(claude.brand_visibility_pct).toBeCloseTo(0, 6);
    expect(claude.competitors).toContainEqual({ competitor: "EcoFlow", visibility_pct: 100 });

    // §08 perception: brand sentiment positive everywhere it was mentioned.
    expect(sections.perception.status).toBe("ok");
    expect(sections.perception.distribution).toEqual({ positive: 20, neutral: 0, negative: 0 });

    // §09 citations: the single perplexity domain holds 100% of citations.
    expect(sections.citations.status).toBe("ok");
    expect(sections.citations.top_domains[0]).toMatchObject({
      rank: 1,
      domain: "nytimes.com",
      citations: 20,
    });
    expect(sections.citations.top_domain_share_pct).toBeCloseTo(100, 6);

    // §10 priorities: both topics measured at 20% visibility → 80% gap → S.
    expect(sections.priorities.status).toBe("ok");
    expect(sections.priorities.factors.demand.provenance).toBe("no_data");
    for (const topic of sections.priorities.topics) {
      expect(topic.topic_visibility_pct).toBeCloseTo(20, 6);
      // The fixture graph carries no intent topics, so topics grade as
      // unmapped: A from the measured gap, never an invented S.
      expect(topic.grade).toBe("A");
    }

    // §11 actions: P0 gap-closer, P1 void attack (40% ≥ 25%), P2 citations.
    expect(sections.actions.status).toBe("ok");
    expect(sections.actions.campaigns.map((card: { code: string }) => card.code)).toEqual(["P0", "P1", "P2"]);

    await app.close();
  });
});
