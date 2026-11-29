/**
 * Tests for the three-column Marketing Map (task todo_oBPlfDeh): the
 * generator emits no optimization_units and stamps schema_version 2.0.0,
 * a stored v1 graph reads back as a valid v2 graph without crashing, and
 * GET /v1/plugin/marketing-map never serves an optimization_units field.
 * All stores are in-memory — no database, no network, no LLM.
 */

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";

import type { BrandKnowledgeContent } from "../brand-knowledge/types.js";
import { deriveMarketingMapGraph } from "./generate.js";
import { MarketingMapGraphSchema, migrateV1Graph, type MarketingMapGraph } from "./graph.js";
import { MarketingMapPipeline, mapContentKey, type MarketingMapPipelineDeps } from "./pipeline.js";
import type { MarketingMapEntry, MarketingMapStore } from "./store.js";
import { registerMarketingMapRoutes } from "./routes.js";

const SHOP = "shop_map_test";

const KB: BrandKnowledgeContent = {
  kb_id: "kb_map_test",
  version: 3,
  provenance: "user_uploaded",
  source: "https://solix-demo.example.com",
  char_count: 400,
  created_at: "2026-11-29T00:00:00.000Z",
  markdown: [
    "# Brand Profile",
    "Solix Demo — portable power stations for camping and home backup.",
    "",
    "## Audiences",
    "- RV boondocker — runs a 12V fridge off a portable power station overnight.",
    "",
    "## Products & Offerings",
    "- S2000 portable power station — 12V fridge runtime for multi-day trips.",
    "",
    "## Key Constraints",
    "- Wh capacity must cover 10+ hours of compressor cycling.",
  ].join("\n"),
};

const FIXED_NOW = "2026-11-29T12:00:00.000Z";

/** A v1 row as the demo shop has it: v1 stamp plus a units array. */
function storedV1Graph(): Record<string, unknown> {
  const graph = deriveOk();
  return {
    ...graph,
    schema_version: "1.0.0",
    optimization_units: [
      {
        unit_id: "unit_legacy",
        intent_id: graph.intents[0]?.intent_id,
        landing_page_url: "https://solix-demo.example.com",
        visibility_pct: 42,
        prompt_count: 3,
        articles_count: 1,
        status: "needs_optimization",
        data_mode: "llm_simulated",
        provenance: "generated_from_kb",
      },
    ],
  };
}

function deriveOk(): MarketingMapGraph {
  const derived = deriveMarketingMapGraph({ shopId: SHOP, kb: KB, mapVersion: 1, generatedAt: FIXED_NOW });
  if (!derived.ok) {
    throw new Error(`derivation failed: ${derived.detail}`);
  }
  return derived.graph;
}

/** In-memory MarketingMapStore — one entry per shop, highest version wins. */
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

const fixedClock = { nowMs: () => Date.parse(FIXED_NOW), isoNow: () => FIXED_NOW, sleep: async () => {} };

function makePipeline(store: MemoryMapStore): MarketingMapPipeline {
  const deps: MarketingMapPipelineDeps = {
    mapStore: store,
    readBrandKnowledge: async () => KB,
    clock: fixedClock,
  };
  return new MarketingMapPipeline(deps);
}

describe("deriveMarketingMapGraph — three columns, schema 2.0.0", () => {
  it("emits no optimization_units and stamps schema_version 2.0.0", () => {
    const graph = deriveOk();
    expect(graph.schema_version).toBe("2.0.0");
    expect("optimization_units" in graph).toBe(false);
  });

  it("keeps the persona → scenario → intent chain with resolved edges", () => {
    const graph = deriveOk();
    expect(graph.personas).toHaveLength(1);
    expect(graph.scenarios).toHaveLength(1);
    expect(graph.intents).toHaveLength(1);
    expect(graph.scenarios[0]?.persona_id).toBe(graph.personas[0]?.persona_id);
    expect(graph.intents[0]?.scenario_id).toBe(graph.scenarios[0]?.scenario_id);
  });

  it("validates the three-column relation edges — a dangling intent fails the gate", () => {
    const graph = deriveOk();
    const broken: MarketingMapGraph = {
      ...graph,
      intents: graph.intents.map((intent) => ({ ...intent, scenario_id: "scenario_ghost" })),
    };
    expect(() => MarketingMapGraphSchema.parse(broken)).toThrow(/unknown scenario_id/);
  });

  it("is deterministic over an unchanged KB", () => {
    expect(mapContentKey(deriveOk())).toBe(mapContentKey(deriveOk()));
  });
});

describe("stored v1 graphs — read migration", () => {
  it("migrateV1Graph strips optimization_units and re-stamps 2.0.0", () => {
    const migrated = migrateV1Graph(storedV1Graph()) as Record<string, unknown>;
    expect(migrated.schema_version).toBe("2.0.0");
    expect("optimization_units" in migrated).toBe(false);
  });

  it("parses a stored v1 graph into a valid v2 graph — no crash, no unknown-key rejection", () => {
    const parsed = MarketingMapGraphSchema.parse(storedV1Graph());
    expect(parsed.schema_version).toBe("2.0.0");
    expect("optimization_units" in parsed).toBe(false);
    expect(parsed.personas).toHaveLength(1);
  });

  it("leaves non-v1 input untouched", () => {
    const raw = { schema_version: "3.0.0" };
    expect(migrateV1Graph(raw)).toBe(raw);
    expect(migrateV1Graph(null)).toBeNull();
  });

  it("regenerating over a stored v1 map returns it as v2 with no fourth column", async () => {
    const store = new MemoryMapStore();
    await store.save({
      id: "mm_legacy",
      shopId: SHOP,
      version: 1,
      provenance: "generated_from_kb",
      kbId: KB.kb_id,
      kbVersion: KB.version,
      graph: MarketingMapGraphSchema.parse(storedV1Graph()),
      createdAt: FIXED_NOW,
    });
    const outcome = await makePipeline(store).generate(SHOP);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    // The migrated content is materially identical to a fresh derivation —
    // idempotent regenerate, no new row, and the served graph is v2.
    expect(outcome.regenerated).toBe(false);
    expect(outcome.map.schema_version).toBe("2.0.0");
    expect("optimization_units" in outcome.map).toBe(false);
  });
});

describe("GET /v1/plugin/marketing-map", () => {
  async function makeApp(store: MemoryMapStore): Promise<FastifyInstance> {
    const app = Fastify();
    registerMarketingMapRoutes(app, {
      shops: {
        getShop: async (shopId: string) => ({
          shopId,
          shopDomain: "map-test.myshopify.com",
          isDemo: false,
          installedAt: FIXED_NOW,
        }),
      },
      pipeline: makePipeline(store),
    });
    return app;
  }

  it("serves a generated map without an optimization_units field", async () => {
    const store = new MemoryMapStore();
    const generated = await makePipeline(store).generate(SHOP);
    expect(generated.ok).toBe(true);

    const app = await makeApp(store);
    const res = await app.inject({ method: "GET", url: `/v1/plugin/marketing-map?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provenance).toBe("generated_from_kb");
    expect(body.map.schema_version).toBe("2.0.0");
    expect(body.map).not.toHaveProperty("optimization_units");
  });

  it("serves a stored v1 map migrated to v2 — no optimization_units field", async () => {
    const store = new MemoryMapStore();
    await store.save({
      id: "mm_legacy",
      shopId: SHOP,
      version: 1,
      provenance: "generated_from_kb",
      kbId: KB.kb_id,
      kbVersion: KB.version,
      graph: MarketingMapGraphSchema.parse(storedV1Graph()),
      createdAt: FIXED_NOW,
    });

    const app = await makeApp(store);
    const res = await app.inject({ method: "GET", url: `/v1/plugin/marketing-map?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().map).not.toHaveProperty("optimization_units");
  });
});
