/**
 * The KB path's 3–4 persona cap (correction spec §4 T2, FIX-9): the KB
 * envelope tolerates a wandering model (up to 10 personas) but the graph
 * never carries more than 4 — the cap keeps the personas with the most
 * evidence-cited traits (ties break in model order) and emits a typed
 * persona_cap drop event per removed persona. The crawl path is not
 * capped. All responses are recorded fixtures — no network.
 */

import { describe, expect, it } from "vitest";

import { KB_PERSONA_CAP, parseKbPersonasModeling, parsePersonasModeling } from "../../src/stage-a/modeling.js";
import { runKbStageA } from "../../src/stage-a/kb.js";
import { FakeClock, ScriptedAdapter } from "../test-doubles.js";

const REGISTRY_URL_A = "https://kb-fixture.example.com/about";
const REGISTRY_URL_B = "https://kb-fixture.example.com/faq";
const REGISTRY = new Set([REGISTRY_URL_A, REGISTRY_URL_B]);

const RETRY = { max_attempts: 3, base_delay_ms: 1, max_delay_ms: 4 };

/** One valid persona: all six PSI fields, one scenario per type. The first
 *  `citedCount` traits (demographics → scenario descriptions, in order)
 *  cite the registry; the rest flag an assumption — so the count of
 *  evidence-cited traits is exactly `citedCount`. */
function kbPersonaJson(archetype: string, citedCount: number): unknown {
  const trait = (cited: boolean, text: string) =>
    cited
      ? { text, evidence_urls: [citesFaqUrl(text) ? REGISTRY_URL_B : REGISTRY_URL_A], assumption: false }
      : { text, assumption: true };
  const traits = [
    trait(citedCount > 0, `${archetype} demographics`),
    trait(citedCount > 1, `${archetype} core frustration`),
    trait(citedCount > 2, `${archetype} cognitive bias`),
    trait(citedCount > 3, `${archetype} decision trigger`),
    trait(citedCount > 4, `${archetype} ai fingerprint`),
    trait(citedCount > 5, `${archetype} daily pain`),
    trait(citedCount > 6, `${archetype} acute trigger`),
    trait(citedCount > 7, `${archetype} shelf comparison`),
  ];
  const [demographics, frustration, bias, trigger, fingerprint, daily, acute, shelf] = traits;
  return {
    archetype,
    demographics,
    core_frustrations: [frustration],
    cognitive_biases: [bias],
    decision_triggers: [trigger],
    ai_language_fingerprint: fingerprint,
    scenarios: [
      { scenario_type: "daily_pain", description: daily },
      { scenario_type: "acute_trigger", description: acute },
      { scenario_type: "final_shelf_comparison", description: shelf },
    ],
  };
}

/** Cites the FAQ URL for half the traits so both registry entries are exercised. */
function citesFaqUrl(text: string): boolean {
  return text.includes("frustration") || text.includes("daily pain") || text.includes("shelf");
}

function kbEnvelope(personas: unknown[]): string {
  return JSON.stringify({ personas, intent_topics: [] });
}

describe("parseKbPersonasModeling — the 3-4 persona cap", () => {
  it(`keeps the ${KB_PERSONA_CAP} most evidence-cited personas and emits one persona_cap drop per removed persona`, () => {
    // Cited-trait counts: idx0=8, idx1=0, idx2=7, idx3=0, idx4=6, idx5=0.
    // The cap keeps 0, 2, 4 outright; the last seat is a 0-vs-0 tie between
    // idx1 and idx3, broken by model order (idx1 wins).
    const personas = [
      kbPersonaJson("Full Citation", 8),
      kbPersonaJson("All Assumption One", 0),
      kbPersonaJson("Seven Citations", 7),
      kbPersonaJson("All Assumption Two", 0),
      kbPersonaJson("Six Citations", 6),
      kbPersonaJson("All Assumption Three", 0),
    ];
    const parsed = parseKbPersonasModeling(kbEnvelope(personas), REGISTRY);

    expect(parsed.personas.map((persona) => persona.archetype)).toEqual([
      "Full Citation",
      "All Assumption One",
      "Seven Citations",
      "Six Citations",
    ]);
    const capDrops = parsed.dropped.filter((event) => event.reason === "persona_cap");
    expect(capDrops.map((event) => event.subject)).toEqual([
      "personas[3] (All Assumption Two)",
      "personas[5] (All Assumption Three)",
    ]);
    for (const event of capDrops) {
      expect(event.detail).toContain("3-4 persona cap");
    }
    // Evidence validation itself still passed for every persona — no other drops.
    expect(parsed.dropped).toHaveLength(capDrops.length);
  });

  it("leaves a sub-cap persona set untouched — no persona_cap drop events", () => {
    const personas = [kbPersonaJson("Alpha", 8), kbPersonaJson("Beta", 0), kbPersonaJson("Gamma", 3)];
    const parsed = parseKbPersonasModeling(kbEnvelope(personas), REGISTRY);

    expect(parsed.personas).toHaveLength(3);
    expect(parsed.dropped.filter((event) => event.reason === "persona_cap")).toHaveLength(0);
    expect(parsed.dropped).toHaveLength(0);
  });

  it("the crawl path stays uncapped — 6 validated personas pass through parsePersonasModeling", () => {
    const personas = Array.from({ length: 6 }, (_, index) => kbPersonaJson(`Persona ${index}`, 8));
    // The crawl envelope carries intent topics; one minimal valid topic suffices.
    const crawlEnvelope = JSON.stringify({
      personas,
      intent_topics: [
        {
          intent_name: "portable power station",
          buyer_stage: "Solution Research",
          intent_category: "Solution Research",
          keywords: ["portable power station"],
          fit: { score: 0.9 },
          evidence_urls: [REGISTRY_URL_A],
        },
      ],
    });
    const parsed = parsePersonasModeling(crawlEnvelope, REGISTRY);

    expect(parsed.personas).toHaveLength(6);
    expect(parsed.dropped.filter((event) => event.reason === "persona_cap")).toHaveLength(0);
  });
});

describe("runKbStageA — the cap rides the outcome and the graph", () => {
  function entityResponse(): string {
    return JSON.stringify({
      business_model: "dtc",
      value_proposition: {
        text: "Cited value proposition.",
        evidence_urls: [REGISTRY_URL_A],
        assumption: false,
      },
      moats: [{ text: "A cited moat.", evidence_urls: [REGISTRY_URL_A], assumption: false }],
      competitors: [
        {
          name: "RivalOne",
          relation: "direct",
          claims: [{ text: "A cited claim.", evidence_urls: [REGISTRY_URL_B], assumption: false }],
          evidence_urls: [REGISTRY_URL_B],
        },
      ],
      spot_check_prompts: Array.from({ length: 10 }, (_, index) => `spot check prompt ${index + 1}`),
    });
  }

  function kbInput() {
    return {
      brandId: "brand_fixture",
      brandName: "Fixture Brand",
      country: "US",
      language: "en",
      graphVersion: 1,
      generatedAt: "2026-12-23T00:00:00.000Z",
      evidence: {
        kbMarkdown: `# Brand Profile\nFixture brand value proposition (evidence: ${REGISTRY_URL_A}).\nCompetitors compare on runtime (evidence: ${REGISTRY_URL_B}).`,
        brandName: "Fixture Brand",
        inventoryPages: [],
      },
    };
  }

  it("caps a 6-persona response: graph has 4 personas and the outcome carries 2 persona_cap drop events", async () => {
    const adapter = new ScriptedAdapter([
      entityResponse(),
      kbEnvelope([
        kbPersonaJson("Full Citation", 8),
        kbPersonaJson("All Assumption One", 0),
        kbPersonaJson("Seven Citations", 7),
        kbPersonaJson("All Assumption Two", 0),
        kbPersonaJson("Six Citations", 6),
        kbPersonaJson("All Assumption Three", 0),
      ]),
    ]);
    const outcome = await runKbStageA(kbInput(), {
      adapter,
      clock: new FakeClock(),
      retry: RETRY,
    });

    if (!outcome.ok) {
      throw new Error(`expected ok, got ${outcome.reason}: ${outcome.detail}`);
    }
    expect(outcome.graph.personas).toHaveLength(4);
    expect(outcome.graph.personas.map((persona) => persona.archetype)).toEqual([
      "Full Citation",
      "All Assumption One",
      "Seven Citations",
      "Six Citations",
    ]);
    const capDrops = outcome.dropped.filter((event) => event.reason === "persona_cap");
    expect(capDrops).toHaveLength(2);
    expect(capDrops.map((event) => event.subject)).toEqual([
      "personas[3] (All Assumption Two)",
      "personas[5] (All Assumption Three)",
    ]);
  });

  it("caps a 10-persona envelope (the schema max) to 4 with 6 drop events", async () => {
    const personas = Array.from({ length: 10 }, (_, index) => kbPersonaJson(`Persona ${index}`, index < 6 ? 8 : 0));
    const adapter = new ScriptedAdapter([entityResponse(), kbEnvelope(personas)]);
    const outcome = await runKbStageA(kbInput(), {
      adapter,
      clock: new FakeClock(),
      retry: RETRY,
    });

    if (!outcome.ok) {
      throw new Error(`expected ok, got ${outcome.reason}: ${outcome.detail}`);
    }
    expect(outcome.graph.personas).toHaveLength(4);
    // Ties among the six fully-cited personas break by model order — the first four win.
    expect(outcome.graph.personas.map((persona) => persona.archetype)).toEqual([
      "Persona 0",
      "Persona 1",
      "Persona 2",
      "Persona 3",
    ]);
    expect(outcome.dropped.filter((event) => event.reason === "persona_cap")).toHaveLength(6);
  });

  it("leaves a 3-persona response unchanged — no persona_cap drop events", async () => {
    const adapter = new ScriptedAdapter([
      entityResponse(),
      kbEnvelope([kbPersonaJson("Alpha", 8), kbPersonaJson("Beta", 0), kbPersonaJson("Gamma", 3)]),
    ]);
    const outcome = await runKbStageA(kbInput(), {
      adapter,
      clock: new FakeClock(),
      retry: RETRY,
    });

    if (!outcome.ok) {
      throw new Error(`expected ok, got ${outcome.reason}: ${outcome.detail}`);
    }
    expect(outcome.graph.personas).toHaveLength(3);
    expect(outcome.dropped.filter((event) => event.reason === "persona_cap")).toHaveLength(0);
  });

  // A scripted run must never fall through to the network: an unexpected
  // third call throws from the adapter itself — assert the budget holds.
  it("the scripted two-pass run consumes exactly the entity and personas responses", async () => {
    const adapter = new ScriptedAdapter([
      entityResponse(),
      kbEnvelope([kbPersonaJson("Alpha", 8), kbPersonaJson("Beta", 0), kbPersonaJson("Gamma", 3)]),
    ]);
    await runKbStageA(kbInput(), { adapter, clock: new FakeClock(), retry: RETRY });
    expect(adapter.remaining).toBe(0);
  });

  it("an invalid envelope still fails typed (llm_invalid_output), never silently capped", async () => {
    // One scripted copy per retry attempt: the retry driver re-calls the
    // adapter for each attempt before exhausting as llm_invalid_output.
    const adapter = new ScriptedAdapter([entityResponse(), "not json", "not json", "not json"]);
    const outcome = await runKbStageA(kbInput(), { adapter, clock: new FakeClock(), retry: RETRY });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("llm_invalid_output");
    }
  });
});
