/**
 * Tests for the site-intent matching surface (task todo_yRJ9nIDB):
 * map/inventory fixtures in → deterministic matches out, explicit
 * unmatched states (never a forced match), evidence rationales on every
 * matched intent, idempotent versioned persistence, and typed route
 * errors. All stores are in-memory — no database file, no network, and
 * the LLM-assisted cases run against a scripted fixture adapter.
 */

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";

import { MarketingGraphSchema, type MarketingGraph } from "@intentvisible/core-schema";

import type { MarketingMapEntry } from "../marketing-map/store.js";
import type {
  InventoryPage,
  ProductInventoryRun,
} from "../product-inventory/types.js";
import { matchIntentsToPages } from "./matcher.js";
import { SiteIntentPipeline } from "./pipeline.js";
import { DrizzleSiteIntentStore } from "./store.js";
import { registerSiteIntentRoutes } from "./routes.js";
import { openSeededPluginDb } from "../store.js";
import type { LlmAdapter } from "@intentvisible/intent-engine";

const SHOP = "shop_intent_test";
const FIXED_NOW = "2026-11-29T12:00:00.000Z";
const fixedClock = { nowMs: () => Date.parse(FIXED_NOW), isoNow: () => FIXED_NOW, sleep: async () => {} };

/**
 * A two-topic core-schema graph: one power-station topic that aligns with
 * the catalog, one out-of-catalog topic that cannot match. Persona and
 * scenario nodes carry the six-field PSI shape; the topics themselves
 * carry no persona/scenario binding — the matcher preserves that absence.
 */
function mapGraph(): MarketingGraph {
  const provenance = { source: "fixture-model", retrieved_at: FIXED_NOW };
  const persona = (id: string, archetype: string, role: string, frustration: string): MarketingGraph["personas"][number] => ({
    schema_version: "2.0.0",
    persona_id: id,
    brand_id: "brand_intent_test",
    archetype,
    demographics: { text: role, assumption: false, evidence_urls: ["https://solix-demo.example.com/"] },
    core_frustrations: [{ text: frustration, assumption: false, evidence_urls: ["https://solix-demo.example.com/"] }],
    cognitive_biases: [{ text: "trusts published spec tables over marketing copy", assumption: true, evidence_urls: [] }],
    decision_triggers: [{ text: "a failed trip battery starts the search", assumption: true, evidence_urls: [] }],
    ai_language_fingerprint: { text: "asks in plain urgent English about runtime", assumption: true, evidence_urls: [] },
    data_mode: "llm_estimated",
    provenance,
    generated_at: FIXED_NOW,
  });
  const scenario = (id: string, personaId: string, kind: MarketingGraph["scenarios"][number]["scenario_type"], description: string): MarketingGraph["scenarios"][number] => ({
    schema_version: "2.0.0",
    scenario_id: id,
    persona_id: personaId,
    brand_id: "brand_intent_test",
    scenario_type: kind,
    description: { text: description, assumption: false, evidence_urls: ["https://solix-demo.example.com/"] },
    data_mode: "llm_estimated",
    provenance,
    generated_at: FIXED_NOW,
  });
  const topic = (id: string, name: string): MarketingGraph["intent_topics"][number] => ({
    intent_id: id,
    intent_name: name,
    buyer_stage: "Solution Research",
    intent_category: "Solution Research",
    volume: {
      keyword: name,
      tier: "medium",
      monthly_volume: null,
      data_mode: "llm_estimated",
      provenance,
    },
    fit: { score: 0.8, data_mode: "llm_estimated", provenance },
    gap: { void_rate_pct: 40, data_mode: "llm_simulated", provenance },
    priority: "A",
    evidence_urls: ["https://solix-demo.example.com/"],
  });
  return MarketingGraphSchema.parse({
    schema_version: "2.0.0",
    graph_id: "graph_intent_test",
    graph_version: 1,
    brand_id: "brand_intent_test",
    business_model: "dtc",
    value_proposition: {
      text: "Portable power stations sized for multi-day trips",
      assumption: false,
      evidence_urls: ["https://solix-demo.example.com/"],
    },
    moats: [],
    competitors: [],
    personas: [persona("persona_overlander", "RV Boondocker", "boondocks in an RV for weeks at a time", "advertised runtime never survives a real 12V fridge overnight")],
    scenarios: [
      scenario("scenario_offgrid", "persona_overlander", "daily_pain", "Multi-day off-grid camping"),
      scenario("scenario_offgrid_trigger", "persona_overlander", "acute_trigger", "A dead house battery on arrival"),
      scenario("scenario_offgrid_shelf", "persona_overlander", "final_shelf_comparison", "Comparing two stations by runtime"),
    ],
    intent_topics: [
      topic("int_solar", "Solar-rechargeable power station for a 12V fridge"),
      topic("int_wifi", "Whole-home mesh wifi coverage"),
    ],
    data_mode: "llm_estimated",
    provenance,
    generated_at: FIXED_NOW,
  });
}

function mapFixture(version = 1): MarketingMapEntry {
  return {
    id: `mm_${version}`,
    shopId: SHOP,
    version,
    provenance: "llm_generated",
    kbId: "kb_intent_test",
    kbVersion: 3,
    inventoryRunId: `inv_${version}`,
    inventoryVersion: version,
    country: "US",
    language: "en",
    map: { kind: "core", graph: mapGraph() },
    createdAt: FIXED_NOW,
  };
}

function inventoryPage(
  url: string,
  title: string,
  classification: InventoryPage["classification"],
): InventoryPage {
  return {
    url,
    title,
    classification,
    platform: "shopify",
    evidence: [
      { kind: "path_pattern", detail: "/products/ path", provenance: "crawl_measured" },
      { kind: "schema_org_product", detail: "Product JSON-LD found", provenance: "crawl_measured" },
    ],
    provenance: "crawl_measured",
  };
}

function inventoryFixture(version = 1): ProductInventoryRun {
  return {
    id: `inv_${version}`,
    shopId: SHOP,
    version,
    siteUrl: "https://solix-demo.example.com",
    pageCount: 3,
    provenance: "site_crawl",
    platform: "shopify",
    robots: { rootAllowed: true, sitemaps: ["https://solix-demo.example.com/sitemap.xml"] },
    pages: [
      inventoryPage(
        "https://solix-demo.example.com/products/s2000-portable-power-station",
        "S2000 Portable Power Station — solar generator with MPPT solar input",
        "product_landing_page",
      ),
      inventoryPage(
        "https://solix-demo.example.com/products/merino-camp-blanket",
        "Merino Camp Blanket — lightweight merino wool for cold nights",
        "product_landing_page",
      ),
      inventoryPage("https://solix-demo.example.com/", "Solix Demo Outfitters", "collection_or_other"),
    ],
    createdAt: FIXED_NOW,
  };
}

describe("matchIntentsToPages — deterministic matcher", () => {
  it("matches the aligned intent to the aligned page and leaves the other unmatched", () => {
    const records = matchIntentsToPages({
      graph: mapGraph(),
      inventory: inventoryFixture(),
      mode: "deterministic",
    });

    expect(records).toHaveLength(2);
    const solar = records.find((r) => r.intent_id === "int_solar");
    const wifi = records.find((r) => r.intent_id === "int_wifi");

    expect(solar?.status).toBe("matched");
    expect(solar?.matches).toHaveLength(1);
    expect(solar?.matches[0]?.url).toBe(
      "https://solix-demo.example.com/products/s2000-portable-power-station",
    );
    // A matched intent always carries the evidence rationale — product
    // alignment plus persona and scenario fit.
    expect(solar?.matches[0]?.rationale.product_alignment.length).toBeGreaterThan(0);
    expect(solar?.matches[0]?.rationale.persona_fit.length).toBeGreaterThan(0);
    expect(solar?.matches[0]?.rationale.scenario_fit.length).toBeGreaterThan(0);

    // No page in the catalog is a wifi router — an explicit unmatched
    // state, never a forced match.
    expect(wifi?.status).toBe("unmatched");
    expect(wifi?.matches).toHaveLength(0);
  });

  it("is deterministic — same fixtures produce identical records", () => {
    expect(matchIntentsToPages({ graph: mapGraph(), inventory: inventoryFixture(), mode: "deterministic" })).toEqual(
      matchIntentsToPages({ graph: mapGraph(), inventory: inventoryFixture(), mode: "deterministic" }),
    );
  });

  it("ranks the closer candidate first when two pages both clear the bar", () => {
    const run = inventoryFixture();
    const records = matchIntentsToPages({
      graph: mapGraph(),
      inventory: {
        ...run,
        pages: [
          ...run.pages,
          inventoryPage(
            "https://solix-demo.example.com/products/s100-power-station",
            "S100 Portable Power Station",
            "product_landing_page",
          ),
        ],
        pageCount: 4,
      },
      mode: "deterministic",
    });
    const solar = records.find((r) => r.intent_id === "int_solar");
    expect(solar?.matches.length).toBeGreaterThanOrEqual(2);
    // The S2000's title repeats more of the intent's terms — it ranks first.
    expect(solar?.matches[0]?.url).toContain("s2000");
    // Scores descend.
    const scores = solar?.matches.map((p) => p.score) ?? [];
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it("never matches intents against non-product pages", () => {
    const records = matchIntentsToPages({
      graph: mapGraph(),
      inventory: {
        ...inventoryFixture(),
        pages: [
          inventoryPage("https://solix-demo.example.com/", "Portable power station megastore", "collection_or_other"),
          inventoryPage("https://solix-demo.example.com/pages/about", "About our portable power station brand", "uncertain"),
        ],
      },
      mode: "deterministic",
    });
    const solar = records.find((r) => r.intent_id === "int_solar");
    expect(solar?.status).toBe("unmatched");
  });
});

describe("SiteIntentPipeline — persistence and idempotence", () => {
  it("runs and persists a versioned run, then short-circuits a re-run", async () => {
    const db = await openSeededPluginDb();
    const store = new DrizzleSiteIntentStore(db);
    const mapEntry: MarketingMapEntry | null = mapFixture();
    const run: ProductInventoryRun | null = inventoryFixture();
    const pipeline = new SiteIntentPipeline({
      store,
      readMarketingMap: async () => mapEntry,
      readInventory: async () => run,
      clock: fixedClock,
    });

    const first = await pipeline.run(SHOP, "deterministic");
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(`pipeline failed: ${first.reason}`);
    expect(first.regenerated).toBe(true);
    expect(first.run.version).toBe(1);
    expect(first.run.mapVersion).toBe(1);
    expect(first.run.inventoryVersion).toBe(1);
    expect(first.run.provenance).toBe("generated");
    expect(first.run.matchingMode).toBe("deterministic");
    expect(first.run.intents.some((i) => i.status === "matched")).toBe(true);
    expect(first.run.intents.some((i) => i.status === "unmatched")).toBe(true);

    // Re-run with no changed inputs: no new version, same run id.
    const second = await pipeline.run(SHOP, "deterministic");
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(`pipeline failed: ${second.reason}`);
    expect(second.regenerated).toBe(false);
    expect(second.run.id).toBe(first.run.id);
    expect(await store.nextVersion(SHOP)).toBe(2);

    // The read surface serves the persisted run.
    const read = await store.latest(SHOP);
    expect(read?.id).toBe(first.run.id);
    expect(read?.intents).toEqual(first.run.intents);
  });

  it("maps missing prerequisites to typed errors", async () => {
    const db = await openSeededPluginDb();
    const store = new DrizzleSiteIntentStore(db);
    const pipeline = new SiteIntentPipeline({
      store,
      readMarketingMap: async () => null,
      readInventory: async () => inventoryFixture(),
      clock: fixedClock,
    });
    const noMap = await pipeline.run(SHOP, "deterministic");
    expect(noMap.ok).toBe(false);
    if (!noMap.ok) expect(noMap.reason).toBe("map_missing");

    const pipeline2 = new SiteIntentPipeline({
      store,
      readMarketingMap: async () => mapFixture(),
      readInventory: async () => null,
      clock: fixedClock,
    });
    const noInventory = await pipeline2.run(SHOP, "deterministic");
    expect(noInventory.ok).toBe(false);
    if (!noInventory.ok) expect(noInventory.reason).toBe("inventory_missing");
  });

  it("bumps the version when the map advances between runs", async () => {
    const db = await openSeededPluginDb();
    const store = new DrizzleSiteIntentStore(db);
    let mapEntry2: MarketingMapEntry | null = mapFixture(1);
    const pipeline = new SiteIntentPipeline({
      store,
      readMarketingMap: async () => mapEntry2,
      readInventory: async () => inventoryFixture(),
      clock: fixedClock,
    });
    const first = await pipeline.run(SHOP, "deterministic");
    expect(first.ok).toBe(true);

    mapEntry2 = mapFixture(2);
    const second = await pipeline.run(SHOP, "deterministic");
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error("expected second run to succeed");
    expect(second.regenerated).toBe(true);
    expect(second.run.version).toBe(2);
    expect(second.run.mapVersion).toBe(2);
  });
});

describe("POST /v1/plugin/site-intent/match + GET /v1/plugin/site-intent", () => {
  async function makeApp(overrides?: {
    mapEntry?: MarketingMapEntry | null;
    inventory?: ProductInventoryRun | null;
    llm?: LlmAdapter;
  }): Promise<FastifyInstance> {
    const app = Fastify();
    const db = await openSeededPluginDb();
    const mapEntry = overrides?.mapEntry === undefined ? mapFixture() : overrides.mapEntry;
    const inventory = overrides?.inventory === undefined ? inventoryFixture() : overrides.inventory;
    registerSiteIntentRoutes(app, {
      shops: {
        getShop: async (shopId: string) =>
          shopId === SHOP
            ? {
                shopId,
                shopDomain: "intent-test.myshopify.com",
                isDemo: false,
                installedAt: FIXED_NOW,
                country: "US",
                language: "en",
              }
            : null,
      },
      pipeline: new SiteIntentPipeline({
        store: new DrizzleSiteIntentStore(db),
        readMarketingMap: async () => mapEntry,
        readInventory: async () => inventory,
        clock: fixedClock,
        ...(overrides?.llm ? { llm: overrides.llm } : {}),
      }),
      dataMode: "llm_simulated",
    });
    return app;
  }

  it("runs a match and serves it back through the GET read", async () => {
    const app = await makeApp();
    const post = await app.inject({
      method: "POST",
      url: "/v1/plugin/site-intent/match",
      payload: { shop_id: SHOP },
    });
    expect(post.statusCode).toBe(200);
    const body = post.json() as {
      shop_id: string;
      regenerated: boolean;
      run: {
        run_id: string;
        provenance: string;
        matching_mode: string;
        intents: Array<{ intent_id: string; status: string; matches: Array<{ url: string; rationale: { product_alignment: string } }> }>;
      };
    };
    expect(body.shop_id).toBe(SHOP);
    expect(body.regenerated).toBe(true);
    expect(body.run.provenance).toBe("generated");
    expect(body.run.matching_mode).toBe("deterministic");
    expect(body.run.intents.find((i) => i.intent_id === "int_solar")?.matches[0]?.url).toContain("s2000");
    // The persisted content key never echoes on the wire.
    expect(JSON.stringify(body)).not.toContain("contentKey");

    const get = await app.inject({
      method: "GET",
      url: `/v1/plugin/site-intent?shop_id=${SHOP}`,
    });
    expect(get.statusCode).toBe(200);
    const got = get.json() as { run: { run_id: string } };
    expect(got.run.run_id).toBe(body.run.run_id);
  });

  it("serves 404 on GET before any run, and a typed 409 for missing prerequisites", async () => {
    const app = await makeApp({ mapEntry: null, inventory: null });
    const get = await app.inject({
      method: "GET",
      url: `/v1/plugin/site-intent?shop_id=${SHOP}`,
    });
    expect(get.statusCode).toBe(404);

    const post = await app.inject({
      method: "POST",
      url: "/v1/plugin/site-intent/match",
      payload: { shop_id: SHOP },
    });
    expect(post.statusCode).toBe(409);
    expect((post.json() as { error: { reason: string } }).error.reason).toBe("map_missing");
  });

  it("validates mode and unknown shops", async () => {
    const app = await makeApp();
    const badMode = await app.inject({
      method: "POST",
      url: "/v1/plugin/site-intent/match",
      payload: { shop_id: SHOP, mode: "telepathic" },
    });
    expect(badMode.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "POST",
      url: "/v1/plugin/site-intent/match",
      payload: { shop_id: "shop_ghost" },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("reports llm_unavailable as a typed 502, never a 500", async () => {
    const failingLlm: LlmAdapter = {
      async complete() {
        throw new Error("provider down");
      },
    };
    const app = await makeApp({ llm: failingLlm });
    const post = await app.inject({
      method: "POST",
      url: "/v1/plugin/site-intent/match",
      payload: { shop_id: SHOP, mode: "llm_assisted" },
    });
    expect(post.statusCode).toBe(502);
    expect((post.json() as { error: { reason: string } }).error.reason).toBe("llm_unavailable");
  });
});
