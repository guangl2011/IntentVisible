/**
 * Prompt-generation tests (task todo_tYZCGQRd deliverable 5): determinism,
 * funnel coverage (5 prompts per intent over the four fl_tSemoW5N stages),
 * the gotcha #1 no-brand invariant for top-of-funnel prompts, the
 * fl_RYLeL8Lm YAML-export fields, intent filtering, and pipeline-level
 * idempotency + versioning.
 */

import { describe, expect, it } from "vitest";

import { generatePrompts, promptsForIntent, promptIdFor } from "./generate.js";
import { VisibilityPromptsPipeline } from "./pipeline.js";
import {
  BRAND,
  COMPETITORS,
  MemoryPromptSetStore,
  SHOP,
  FIXED_NOW,
  testClock,
  testGraph,
  testPrompts,
} from "./fixtures.js";
import { BUYER_STAGES } from "./types.js";

describe("prompt generation — determinism and funnel coverage", () => {
  it("is deterministic: identical inputs produce identical prompts and ids", () => {
    const first = testPrompts();
    const second = testPrompts();
    expect(second).toEqual(first);
    expect(second.map((prompt) => prompt.prompt_id)).toEqual(first.map((prompt) => prompt.prompt_id));
  });

  it("generates exactly 5 prompts per intent with the fixed stage distribution", () => {
    const prompts = testPrompts();
    expect(prompts).toHaveLength(10); // 2 intents × 5

    for (const intentId of ["intent_discover", "intent_compare"]) {
      const forIntent = prompts.filter((prompt) => prompt.intent_id === intentId);
      expect(forIntent).toHaveLength(5);
      const byStage = Object.fromEntries(
        BUYER_STAGES.map((stage) => [stage, forIntent.filter((prompt) => prompt.buyer_stage === stage).length]),
      );
      expect(byStage).toEqual({
        category_discovery: 1,
        use_case_scenario: 2,
        head_to_head_comparison: 1,
        trust_support_purchase_validation: 1,
      });
      for (const stage of BUYER_STAGES) {
        expect(forIntent.some((prompt) => prompt.buyer_stage === stage)).toBe(true);
      }
    }
  });

  it("covers every one of the four fl_tSemoW5N funnel stages", () => {
    const stages = new Set(testPrompts().map((prompt) => prompt.buyer_stage));
    expect([...stages].sort()).toEqual([...BUYER_STAGES].sort());
  });

  it("writes prompts as full buyer-voice requests, not keyword concatenation", () => {
    for (const prompt of testPrompts()) {
      // Questions end with "?"; the head-to-head prompt is an imperative
      // request ending with "." — both read as a buyer speaking.
      expect(prompt.prompt.endsWith("?") || prompt.prompt.endsWith(".")).toBe(true);
      expect(prompt.prompt.split(" ").length).toBeGreaterThan(8);
    }
  });
});

describe("gotcha #1 — top-of-funnel prompts never name the brand", () => {
  it("keeps Discovery and Use-Case prompts unbranded, Comparison and Trust branded", () => {
    const prompts = testPrompts();
    for (const prompt of prompts) {
      const branded = prompt.prompt.toLowerCase().includes(BRAND.toLowerCase());
      if (prompt.buyer_stage === "category_discovery" || prompt.buyer_stage === "use_case_scenario") {
        expect(branded, `unbranded invariant broken: ${prompt.prompt}`).toBe(false);
      } else {
        expect(branded, `comparison/trust prompt should name the brand: ${prompt.prompt}`).toBe(true);
      }
    }
  });

  it("throws loudly if a template regression brands a top-of-funnel prompt", () => {
    const persona = testGraph().personas[0]!;
    const scenario = testGraph().scenarios[0]!;
    const intent = testGraph().intents[0]!;
    expect(() =>
      promptsForIntent(persona, scenario, intent, { brand: "power", competitors: [], language: "en" }),
    ).toThrow(/gotcha #1/);
  });
});

describe("fl_RYLeL8Lm YAML-export fields", () => {
  it("carries every export field non-empty on each prompt", () => {
    for (const prompt of testPrompts()) {
      expect(prompt.prompt_id).toMatch(/^vp_[0-9a-f]{12}$/);
      expect(prompt.prompt.length).toBeGreaterThan(0);
      expect(BUYER_STAGES).toContain(prompt.buyer_stage);
      expect(prompt.intent_category.length).toBeGreaterThan(0);
      expect(prompt.pain_point.length).toBeGreaterThan(0);
      expect(prompt.persona).toBe("Vanlife traveler");
      expect(prompt.scenario_context).toContain("national-park camping");
      expect(prompt.language).toBe("en");
      expect(prompt.brand).toBe(BRAND);
      expect(prompt.competitors).toEqual(COMPETITORS);
      expect(prompt.recommended_proof).toContain("reviews");
    }
  });

  it("derives stable ids from prompt content", () => {
    expect(promptIdFor("same text")).toBe(promptIdFor("same text"));
    expect(promptIdFor("same text")).not.toBe(promptIdFor("other text"));
  });
});

describe("intent filtering", () => {
  it("generates for the requested intents only", () => {
    const outcome = generatePrompts({
      graph: testGraph(),
      brand: BRAND,
      competitors: COMPETITORS,
      language: "en",
      intentIds: ["intent_discover"],
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.prompts).toHaveLength(5);
      expect(outcome.prompts.every((prompt) => prompt.intent_id === "intent_discover")).toBe(true);
    }
  });

  it("fails typed when a requested id matches no intent", () => {
    const outcome = generatePrompts({
      graph: testGraph(),
      brand: BRAND,
      competitors: COMPETITORS,
      language: "en",
      intentIds: ["intent_nope"],
    });
    expect(outcome).toMatchObject({ ok: false, reason: "intent_unknown" });
  });

  it("fails typed when the map has no intents at all", () => {
    const graph = { ...testGraph(), intents: [] };
    const outcome = generatePrompts({ graph, brand: BRAND, competitors: [], language: "en" });
    expect(outcome).toMatchObject({ ok: false, reason: "intents_empty" });
  });
});

describe("pipeline idempotency and versioning", () => {
  function makePipeline(graph = testGraph()) {
    const promptSetStore = new MemoryPromptSetStore();
    const pipeline = new VisibilityPromptsPipeline({
      promptSetStore,
      readMarketingMap: async () => ({
        id: "mm_demo",
        version: 1,
        graph,
      }),
      clock: testClock,
    });
    return { promptSetStore, pipeline };
  }

  it("returns the stored set untouched when inputs are unchanged (idempotent)", async () => {
    const { pipeline } = makePipeline();
    const first = await pipeline.generate({ shopId: SHOP, brand: BRAND, competitors: COMPETITORS, language: "en" });
    expect(first.ok && first.generated).toBe(true);

    const second = await pipeline.generate({ shopId: SHOP, brand: BRAND, competitors: COMPETITORS, language: "en" });
    expect(second.ok && second.generated).toBe(false);
    if (second.ok) {
      expect(second.set.version).toBe(1); // no new version, no duplicate row
    }
  });

  it("advances the version when the brand/competitor inputs change", async () => {
    const { pipeline } = makePipeline();
    await pipeline.generate({ shopId: SHOP, brand: BRAND, competitors: COMPETITORS, language: "en" });
    const changed = await pipeline.generate({
      shopId: SHOP,
      brand: BRAND,
      competitors: [...COMPETITORS, "Jackery"],
      language: "en",
    });
    expect(changed.ok && changed.generated).toBe(true);
    if (changed.ok) {
      expect(changed.set.version).toBe(2);
    }
  });

  it("fails typed when the shop has no marketing map yet", async () => {
    const promptSetStore = new MemoryPromptSetStore();
    const pipeline = new VisibilityPromptsPipeline({
      promptSetStore,
      readMarketingMap: async () => null,
      clock: { nowMs: () => Date.parse(FIXED_NOW), isoNow: () => FIXED_NOW, sleep: async () => {} },
    });
    const outcome = await pipeline.generate({ shopId: SHOP, brand: BRAND, competitors: [], language: "en" });
    expect(outcome).toMatchObject({ ok: false, reason: "map_missing" });
  });
});
