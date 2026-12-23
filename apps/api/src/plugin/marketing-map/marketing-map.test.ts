/**
 * Tests for the PSI-based Marketing Map (correction spec §4 T2): the
 * pipeline runs intent-engine's KB-adapted Stage A modeling over a
 * recorded Solix KB fixture, every model output is a recorded fixture —
 * no test touches the network or a real provider — and the typed
 * failure/warning contract (kb_missing, inventory_missing warn-only,
 * llm_unavailable, llm_invalid_output, evidence_insufficient) plus
 * idempotent regeneration and the read-time legacy marker are all
 * asserted exactly.
 */

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";

import type { LlmAdapter, LlmRequest } from "@intentvisible/intent-engine";
import { LlmError, runKbStageA } from "@intentvisible/intent-engine";
import { MarketingGraphSchema } from "@intentvisible/core-schema";

import type { BrandKnowledgeContent } from "../brand-knowledge/types.js";
import { parseStoredMap } from "./graph.js";
import { brandAliases, readKbBrandName } from "./generate.js";
import { resolveMarket } from "./market.js";
import { MarketingMapPipeline, type MarketingMapPipelineDeps } from "./pipeline.js";
import type { MarketingMapEntry, MarketingMapStore } from "./store.js";
import { registerMarketingMapRoutes } from "./routes.js";
import {
  RECORDED_ABOUT_URL,
  RECORDED_FAQ_URL,
  RECORDED_MODEL,
  RECORDED_NOW,
  RECORDED_SHOP,
  RECORDED_S2000_URL,
  recordedEntityResponse,
  recordedInventory,
  recordedKb,
  recordedPersonas,
  recordedPersonasEnvelope,
  recordedStageAResponses,
} from "./recorded-fixture.js";

const SHOP = RECORDED_SHOP;
const MODEL = RECORDED_MODEL;
const FIXED_NOW = RECORDED_NOW;

const ABOUT_URL = RECORDED_ABOUT_URL;
const FAQ_URL = RECORDED_FAQ_URL;
const S2000_URL = RECORDED_S2000_URL;
const KB = recordedKb();
const INVENTORY = recordedInventory();

/** Scripted adapter: explicit responses per call, then a typed failure. */
function scriptedAdapter(responses: string[]): LlmAdapter {
  let call = 0;
  return {
    complete: async (_request: LlmRequest) => {
      const text = responses[call];
      call += 1;
      if (text === undefined) {
        throw new LlmError("unreachable", "no more scripted responses", false);
      }
      return { text, model: MODEL };
    },
  };
}
const fixedClock = { nowMs: () => Date.parse(FIXED_NOW), isoNow: () => FIXED_NOW, sleep: async () => {} };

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

function makePipeline(
  store: MemoryMapStore,
  overrides?: Partial<MarketingMapPipelineDeps>,
): MarketingMapPipeline {
  return new MarketingMapPipeline({
    mapStore: store,
    readBrandKnowledge: async () => KB,
    readProductInventory: async () => INVENTORY,
    adapter: scriptedAdapter(recordedStageAResponses()),
    clock: fixedClock,
    ...overrides,
  });
}

function expectOk(outcome: Awaited<ReturnType<MarketingMapPipeline["generate"]>>): Extract<
  Awaited<ReturnType<MarketingMapPipeline["generate"]>>,
  { ok: true }
> {
  if (!outcome.ok) {
    throw new Error(`expected ok, got ${outcome.reason}: ${outcome.detail}`);
  }
  return outcome;
}

describe("MarketingMapPipeline.generate — PSI modeling over the KB", () => {
  it("models the recorded Solix KB fixture into a core-schema graph", async () => {
    const store = new MemoryMapStore();
    const outcome = expectOk(await makePipeline(store).generate(SHOP));

    // Schema gate: the graph satisfies the core MarketingGraphSchema.
    expect(() => MarketingGraphSchema.parse(outcome.map)).not.toThrow();
    // 3–4 personas, six fields each.
    expect(outcome.map.personas.length).toBeGreaterThanOrEqual(3);
    expect(outcome.map.personas.length).toBeLessThanOrEqual(4);
    for (const persona of outcome.map.personas) {
      expect(persona.archetype.length).toBeGreaterThan(0);
      expect(persona.demographics.text.length).toBeGreaterThan(0);
      expect(persona.core_frustrations.length).toBeGreaterThan(0);
      expect(persona.cognitive_biases.length).toBeGreaterThan(0);
      expect(persona.decision_triggers.length).toBeGreaterThan(0);
      expect(persona.ai_language_fingerprint.text.length).toBeGreaterThan(0);
    }
    // Exactly 3 scenarios per persona, one per MECE type, distinct.
    const types = new Set(outcome.map.scenarios.map((scenario) => scenario.scenario_type));
    expect(outcome.map.scenarios).toHaveLength(9);
    expect(types).toEqual(new Set(["daily_pain", "acute_trigger", "final_shelf_comparison"]));
    for (const persona of outcome.map.personas) {
      const own = outcome.map.scenarios.filter((scenario) => scenario.persona_id === persona.persona_id);
      expect(own.map((scenario) => scenario.scenario_type).sort()).toEqual([
        "acute_trigger",
        "daily_pain",
        "final_shelf_comparison",
      ]);
    }
    // No product name used as a scenario name.
    for (const scenario of outcome.map.scenarios) {
      expect(scenario.scenario_id).not.toMatch(/s2000/i);
      expect(scenario.description.text).not.toMatch(/S2000/);
    }
    // Evidence-or-assumption: every non-assumption trait cites a registry URL.
    const registry = new Set([ABOUT_URL, FAQ_URL, S2000_URL]);
    for (const persona of outcome.map.personas) {
      for (const trait of [
        persona.demographics,
        ...persona.core_frustrations,
        ...persona.cognitive_biases,
        ...persona.decision_triggers,
        persona.ai_language_fingerprint,
      ]) {
        if (!trait.assumption) {
          expect(trait.evidence_urls.length).toBeGreaterThan(0);
          for (const url of trait.evidence_urls) {
            expect(registry.has(url)).toBe(true);
          }
        } else {
          expect(trait.evidence_urls).toHaveLength(0);
        }
      }
    }
  });

  it("pins kb_id/kb_version and inventory_run_id/version and stamps llm_generated provenance with the model id", async () => {
    const store = new MemoryMapStore();
    const outcome = expectOk(await makePipeline(store).generate(SHOP));

    const entry = await store.current(SHOP);
    expect(entry).not.toBeNull();
    expect(entry?.provenance).toBe("llm_generated");
    expect(entry?.kbId).toBe("kb_map_test");
    expect(entry?.kbVersion).toBe(3);
    expect(entry?.inventoryRunId).toBe("inv_map_test");
    expect(entry?.inventoryVersion).toBe(2);
    // FIX-7: the resolved brand name and the market ride the row.
    expect(entry?.country).toBe("US");
    expect(entry?.language).toBe("en");
    expect(outcome.map.brand_name).toBe("Solix Demo");
    expect(outcome.brandAliases).toEqual(["Solix Demo", "Solix", "Demo"]);
    // Provenance tells the truth: the modeling model id on every persona.
    for (const persona of outcome.map.personas) {
      expect(persona.provenance.source).toBe(MODEL);
      expect(persona.data_mode).toBe("llm_estimated");
    }
    expect(outcome.model).toBe(MODEL);
    expect(outcome.warnings).toHaveLength(0);
  });

  it("is idempotent: the same fixture regenerates an identical graph with no new row", async () => {
    const store = new MemoryMapStore();
    const pipeline = makePipeline(store);
    const first = expectOk(await pipeline.generate(SHOP));
    const second = expectOk(await pipeline.generate(SHOP));

    expect(second.regenerated).toBe(false);
    expect(second.map).toEqual(first.map);
    expect(store.rows.size).toBe(1);
    expect((await store.current(SHOP))?.version).toBe(1);
  });

  it("bumps the version when the KB materially changes", async () => {
    const store = new MemoryMapStore();
    const pipeline = makePipeline(store);
    await pipeline.generate(SHOP);
    const changed: BrandKnowledgeContent = {
      ...KB,
      version: 4,
      markdown: `${KB.markdown}\n\n## New Evidence\n- The brand now publishes cycle-life test data (evidence: ${FAQ_URL}).`,
    };
    const second = expectOk(
      await makePipeline(store, { readBrandKnowledge: async () => changed }).generate(SHOP),
    );
    expect(second.regenerated).toBe(true);
    expect(second.map.graph_version).toBe(2);
    expect((await store.current(SHOP))?.kbVersion).toBe(4);
  });
});

describe("MarketingMapPipeline.generate — typed failures and warn-only gaps", () => {
  it("fails typed kb_missing when the shop has no knowledge base", async () => {
    const outcome = await makePipeline(new MemoryMapStore(), {
      readBrandKnowledge: async () => null,
    }).generate(SHOP);
    expect(outcome).toMatchObject({ ok: false, reason: "kb_missing" });
  });

  it("proceeds warn-only without an inventory run and records inventory_run_id null", async () => {
    const store = new MemoryMapStore();
    const outcome = expectOk(
      await makePipeline(store, { readProductInventory: async () => null }).generate(SHOP),
    );
    expect(outcome.warnings).toEqual([
      expect.objectContaining({ reason: "inventory_missing" }),
    ]);
    const entry = await store.current(SHOP);
    expect(entry?.inventoryRunId).toBeNull();
    expect(entry?.inventoryVersion).toBeNull();
    // The map is still stored and versioned.
    expect(entry?.version).toBe(1);
  });

  it("maps a non-retryable transport failure to llm_unavailable", async () => {
    const adapter: LlmAdapter = {
      complete: async () => {
        throw new LlmError("unreachable", "provider down", false);
      },
    };
    const outcome = await makePipeline(new MemoryMapStore(), { adapter }).generate(SHOP);
    expect(outcome).toMatchObject({ ok: false, reason: "llm_unavailable" });
  });

  it("exhausts the retry budget on garbage model output and fails as llm_invalid_output", async () => {
    const adapter = scriptedAdapter(["not json at all", "still not json", "nope"]);
    const outcome = await makePipeline(new MemoryMapStore(), { adapter }).generate(SHOP);
    expect(outcome).toMatchObject({ ok: false, reason: "llm_invalid_output" });
  });

  it("fails typed evidence_insufficient — returning the survivors, never padding — when zero personas survive", async () => {
    const adapter = scriptedAdapter([recordedEntityResponse(), recordedPersonasEnvelope([])]);
    const store = new MemoryMapStore();
    const outcome = await makePipeline(store, { adapter }).generate(SHOP);
    expect(outcome).toMatchObject({ ok: false, reason: "evidence_insufficient" });
    if (outcome.ok) return;
    expect(outcome.map).toBeUndefined();
  });

  it("stores the survivors and warns when fewer than 3 personas survive validation", async () => {
    const adapter = scriptedAdapter([recordedEntityResponse(), recordedPersonasEnvelope(recordedPersonas().slice(0, 2))]);
    const store = new MemoryMapStore();
    const outcome = await makePipeline(store, { adapter }).generate(SHOP);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.map.personas).toHaveLength(2);
    expect(outcome.warnings).toEqual([
      expect.objectContaining({ reason: "evidence_insufficient" }),
    ]);
    // What survived is stored — never padded, never dropped.
    expect((await store.current(SHOP))?.map.kind).toBe("core");
  });
});

describe("FIX-7 — brand name, aliases, and shop-configured market", () => {
  it("readKbBrandName: the full first line under '# Brand Profile' specifically, trimmed at a separator", () => {
    // The acceptance pair: "Anker SOLIX — portable power…" → "Anker SOLIX".
    expect(readKbBrandName("# Brand Profile\nAnker SOLIX — portable power stations", "host")).toBe("Anker SOLIX");
    expect(readKbBrandName("# Brand Profile\nAnker SOLIX. Portable power for camping.", "host")).toBe("Anker SOLIX");
    expect(readKbBrandName("# Brand Profile\nAnker SOLIX - portable power", "host")).toBe("Anker SOLIX");
    // Multi-word names are never cut to one word.
    expect(readKbBrandName("# Brand Profile\nAnker SOLIX", "host")).toBe("Anker SOLIX");
    // NOT any H1 — a different heading falls back to the host.
    expect(readKbBrandName("# Some Other Heading\nAnker SOLIX — portable power", "fallback.example")).toBe(
      "fallback.example",
    );
    // A missing heading falls back to the host.
    expect(readKbBrandName("no heading at all", "fallback.example")).toBe("fallback.example");
  });

  it("brandAliases: every token sequence of the full name, longest first", () => {
    expect(brandAliases("Anker SOLIX")).toEqual(["Anker SOLIX", "Anker", "SOLIX"]);
    expect(brandAliases("Solix Demo")).toEqual(["Solix Demo", "Solix", "Demo"]);
    expect(brandAliases("Solo")).toEqual(["Solo"]);
    expect(brandAliases("  ")).toEqual([]);
  });

  it("resolveMarket: shop config first; US/en last with fellBack — never a half-configured mix", () => {
    expect(resolveMarket({ country: "AU", language: "en" })).toEqual({
      country: "AU",
      language: "en",
      fellBack: false,
    });
    expect(resolveMarket(null)).toEqual({ country: "US", language: "en", fellBack: true });
    expect(resolveMarket({ country: null, language: "en" })).toEqual({
      country: "US",
      language: "en",
      fellBack: true,
    });
    expect(resolveMarket({ country: "au", language: "en" })).toEqual({
      country: "US",
      language: "en",
      fellBack: true,
    });
  });

  it("a shop configured AU/en produces a map modeled for AU/en — the acceptance flow", async () => {
    const store = new MemoryMapStore();
    const logged: string[] = [];
    const outcome = expectOk(
      await makePipeline(store, {
        readShopMarket: async () => ({ country: "AU", language: "en" }),
        log: (event) => logged.push(event),
      }).generate(SHOP),
    );
    // The map's market is the shop's configuration, not the US/en default.
    expect(outcome.market).toEqual({ country: "AU", language: "en" });
    const entry = await store.current(SHOP);
    expect(entry?.country).toBe("AU");
    expect(entry?.language).toBe("en");
    // A configured market never logs the fallback warning.
    expect(logged.some((event) => event.includes("falling back"))).toBe(false);
  });

  it("an unconfigured shop falls back to US/en with a logged warning — never silent", async () => {
    const store = new MemoryMapStore();
    const logged: string[] = [];
    const outcome = expectOk(
      await makePipeline(store, {
        readShopMarket: async () => null,
        log: (event) => logged.push(event),
      }).generate(SHOP),
    );
    expect(outcome.market).toEqual({ country: "US", language: "en" });
    expect(logged.some((event) => event.includes("not configured") && event.includes("falling back"))).toBe(true);
  });
});

describe("parseStoredMap — the read-time migrator", () => {
  it("reads a generated core-schema graph back as current", async () => {
    const store = new MemoryMapStore();
    const outcome = expectOk(await makePipeline(store).generate(SHOP));
    const parsed = parseStoredMap(outcome.map);
    expect(parsed.kind).toBe("core");
    if (parsed.kind !== "core") return;
    expect(parsed.graph).toEqual(outcome.map);
  });

  it("marks a stored pre-T2 plugin map legacy with its raw payload preserved", () => {
    const legacyPayload = {
      schema_version: "2.0.0",
      personas: [{ persona_id: "persona_old", name: "Old persona" }],
      scenarios: [],
      intents: [],
    };
    const parsed = parseStoredMap(legacyPayload);
    expect(parsed.kind).toBe("legacy");
    if (parsed.kind !== "legacy") return;
    expect(parsed.storedSchemaVersion).toBe("2.0.0");
    expect(parsed.raw).toEqual(legacyPayload);
    // No field of the core graph is invented for it.
    expect(parsed.raw).not.toHaveProperty("graph_id");
  });

  it("marks unknown shapes legacy too — regeneration is the only repair", () => {
    expect(parseStoredMap({ hello: "world" }).kind).toBe("legacy");
    expect(parseStoredMap(null).kind).toBe("legacy");
  });
});

describe("marketing-map routes", () => {
  async function makeApp(store: MemoryMapStore, pipeline?: MarketingMapPipeline): Promise<FastifyInstance> {
    const app = Fastify();
    registerMarketingMapRoutes(app, {
      shops: {
        getShop: async (shopId: string) =>
          shopId === SHOP
            ? {
                shopId,
                shopDomain: "map-test.myshopify.com",
                isDemo: false,
                installedAt: FIXED_NOW,
                country: "US",
                language: "en",
              }
            : null,
      },
      pipeline: pipeline ?? makePipeline(store),
    });
    return app;
  }

  it("POST generate returns the modeled map with llm_generated provenance", async () => {
    const app = await makeApp(new MemoryMapStore());
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/marketing-map/generate",
      payload: { shop_id: SHOP },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provenance).toBe("llm_generated");
    expect(body.model).toBe(MODEL);
    expect(body.regenerated).toBe(true);
    expect(body.warnings).toHaveLength(0);
    expect(body.map.personas).toHaveLength(3);
  });

  it("GET serves the current core graph and pins the source versions", async () => {
    const store = new MemoryMapStore();
    await makePipeline(store).generate(SHOP);
    const app = await makeApp(store);
    const res = await app.inject({ method: "GET", url: `/v1/plugin/marketing-map?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.legacy).toBe(false);
    expect(body.legacy_schema_version).toBeNull();
    expect(body.kb_id).toBe("kb_map_test");
    expect(body.kb_version).toBe(3);
    expect(body.inventory_run_id).toBe("inv_map_test");
    expect(body.inventory_version).toBe(2);
    expect(() => MarketingGraphSchema.parse(body.map)).not.toThrow();
  });

  it("POST generate fails 409 kb_missing on a shop without a knowledge base", async () => {
    const app = await makeApp(new MemoryMapStore(), makePipeline(new MemoryMapStore(), {
      readBrandKnowledge: async () => null,
    }));
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/marketing-map/generate",
      payload: { shop_id: SHOP },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe("kb_missing");
  });

  it("POST generate fails 502 llm_unavailable when the provider is unreachable", async () => {
    const adapter: LlmAdapter = {
      complete: async () => {
        throw new LlmError("unreachable", "provider down", false);
      },
    };
    const app = await makeApp(new MemoryMapStore(), makePipeline(new MemoryMapStore(), { adapter }));
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/marketing-map/generate",
      payload: { shop_id: SHOP },
    });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.reason).toBe("llm_unavailable");
  });

  it("POST generate returns 422 with the surviving map when fewer than 3 personas survive", async () => {
    const adapter = scriptedAdapter([recordedEntityResponse(), recordedPersonasEnvelope(recordedPersonas().slice(0, 2))]);
    const store = new MemoryMapStore();
    const app = await makeApp(store, makePipeline(store, { adapter }));
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/marketing-map/generate",
      payload: { shop_id: SHOP },
    });
    expect(res.statusCode).toBe(422);
    const body = res.json();
    expect(body.error.reason).toBe("evidence_insufficient");
    expect(body.map.personas).toHaveLength(2);
  });

  it("POST generate on an unknown shop is a typed 404, never a silent write", async () => {
    const app = await makeApp(new MemoryMapStore());
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/marketing-map/generate",
      payload: { shop_id: "shop_ghost" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe("not_found");
  });

  it("GET without any map is a typed 404 empty state", async () => {
    const app = await makeApp(new MemoryMapStore());
    const res = await app.inject({ method: "GET", url: `/v1/plugin/marketing-map?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe("not_found");
  });

  it("GET over a stored legacy map marks it legacy with the raw payload — no invented fields", async () => {
    const store = new MemoryMapStore();
    const legacyPayload = {
      schema_version: "1.0.0",
      personas: [{ persona_id: "persona_old", name: "Old persona" }],
      scenarios: [],
      intents: [],
    };
    await store.save({
      id: "mm_legacy",
      shopId: SHOP,
      version: 1,
      provenance: "generated_from_kb",
      kbId: KB.kb_id,
      kbVersion: KB.version,
      inventoryRunId: null,
      inventoryVersion: null,
      country: null,
      language: null,
      map: parseStoredMap(legacyPayload),
      createdAt: FIXED_NOW,
    });
    const app = await makeApp(store);
    const res = await app.inject({ method: "GET", url: `/v1/plugin/marketing-map?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.legacy).toBe(true);
    expect(body.legacy_schema_version).toBe("1.0.0");
    expect(body.map).toEqual(legacyPayload);
  });
});

describe("persona cap (FIX-9) — the KB path never stores more than 4 personas", () => {
  /** The recorded personas carry 7 evidence-cited traits each, so a cloned
   *  6-persona response resolves the cap purely by model order — the exact
   *  recorded-fixture scenario the FIX acceptance names. */
  function sixPersonas(): unknown[] {
    const base = recordedPersonas() as Array<Record<string, unknown>>;
    return [...base, ...base.map((persona, index) => ({ ...persona, archetype: `Extra Persona ${index + 1}` }))];
  }

  function kbInput() {
    return {
      brandId: "brand_map_test",
      brandName: "Solix Demo",
      country: "US",
      language: "en",
      graphVersion: 1,
      generatedAt: FIXED_NOW,
      evidence: {
        kbMarkdown: KB.markdown,
        brandName: "Solix Demo",
        inventoryPages: INVENTORY.pages.map((page) => ({
          url: page.url,
          title: page.title,
          classification: page.classification,
          evidence: page.evidence.map((item) => ({ kind: item.kind, detail: item.detail })),
        })),
      },
    };
  }

  it("recorded fixture returning 6 personas → runKbStageA graph has 4 personas and 2 persona_cap drop events", async () => {
    const outcome = await runKbStageA(kbInput(), {
      adapter: scriptedAdapter([recordedEntityResponse(), recordedPersonasEnvelope(sixPersonas())]),
      clock: fixedClock,
    });

    if (!outcome.ok) {
      throw new Error(`expected ok, got ${outcome.reason}: ${outcome.detail}`);
    }
    expect(outcome.graph.personas).toHaveLength(4);
    expect(outcome.graph.personas.map((persona) => persona.archetype)).toEqual([
      "RV Boondocker",
      "Weekend Van Worker",
      "Backup-Prepared Homeowner",
      "Extra Persona 1",
    ]);
    const capDrops = outcome.dropped.filter((event) => event.reason === "persona_cap");
    expect(capDrops).toHaveLength(2);
    expect(capDrops.map((event) => event.subject)).toEqual([
      "personas[4] (Extra Persona 2)",
      "personas[5] (Extra Persona 3)",
    ]);
  });

  it("recorded fixture returning 3 personas → unchanged, zero persona_cap drop events", async () => {
    const outcome = await runKbStageA(kbInput(), {
      adapter: scriptedAdapter(recordedStageAResponses()),
      clock: fixedClock,
    });

    if (!outcome.ok) {
      throw new Error(`expected ok, got ${outcome.reason}: ${outcome.detail}`);
    }
    expect(outcome.graph.personas).toHaveLength(3);
    expect(outcome.dropped.filter((event) => event.reason === "persona_cap")).toHaveLength(0);
  });

  it("the pipeline's generate caps the 6-persona response before the graph is stored", async () => {
    const store = new MemoryMapStore();
    const pipeline = makePipeline(store, {
      adapter: scriptedAdapter([recordedEntityResponse(), recordedPersonasEnvelope(sixPersonas())]),
    });
    const outcome = expectOk(await pipeline.generate(SHOP));
    expect(outcome.map.personas).toHaveLength(4);
    expect(() => MarketingGraphSchema.parse(outcome.map)).not.toThrow();
  });
});

