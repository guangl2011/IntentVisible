/**
 * Prompt-generation tests (task todo_tYZCGQRd deliverable 5, updated for the
 * correction-spec §4 T2 state): the recorded prompt fixtures stay the
 * contract for what a prompt record and a stored set carry (determinism,
 * funnel stages, the gotcha #1 no-brand invariant, the fl_RYLeL8Lm
 * YAML-export fields), while generation itself now fails typed — the PSI
 * map's intent topics are not scenario-bound, so no prompt can be
 * templated without inventing context. Prompt sets return with the intent
 * library generation (correction spec §4 T5).
 */

import { describe, expect, it } from "vitest";

import { assertNoBrandInTopOfFunnel, generatePrompts, promptIdFor } from "./generate.js";
import { VisibilityPromptsPipeline } from "./pipeline.js";
import type { StoredMarketingMapEntry } from "../marketing-map/graph.js";
import {
  BRAND,
  COMPETITORS,
  MemoryPromptSetStore,
  SHOP,
  testClock,
  testGraph,
  testPrompts,
} from "./fixtures.js";
import { BUYER_STAGES } from "./types.js";

describe("recorded prompt fixtures — the T5 contract shape", () => {
  it("is deterministic: identical inputs produce identical prompts and ids", () => {
    const first = testPrompts();
    const second = testPrompts();
    expect(second).toEqual(first);
    expect(second.map((prompt) => prompt.prompt_id)).toEqual(first.map((prompt) => prompt.prompt_id));
  });

  it("carries exactly 5 prompts per intent with the fixed stage distribution", () => {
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
    expect(() =>
      assertNoBrandInTopOfFunnel("category_discovery", `Which ${BRAND} power station should I buy?`, BRAND),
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

describe("generatePrompts — the typed T2 failure", () => {
  it("fails typed: the map's intent topics are not scenario-bound prompts", () => {
    const outcome = generatePrompts({ graph: testGraph(), brand: BRAND, competitors: [], language: "en" });
    expect(outcome).toMatchObject({ ok: false, reason: "intents_empty" });
    // The detail says why — it is a structural absence, never padded.
    if (!outcome.ok) {
      expect(outcome.detail).toMatch(/intent topics are not scenario-bound/);
    }
  });
});

describe("pipeline generation — typed states until T5", () => {
  function makePipeline(map: StoredMarketingMapEntry | null) {
    const promptSetStore = new MemoryPromptSetStore();
    const pipeline = new VisibilityPromptsPipeline({
      promptSetStore,
      readMarketingMap: async () => map,
      clock: testClock,
    });
    return { promptSetStore, pipeline };
  }

  it("fails typed when the shop has no marketing map yet", async () => {
    const { pipeline } = makePipeline(null);
    const outcome = await pipeline.generate({ shopId: SHOP, brand: BRAND, competitors: [], language: "en" });
    expect(outcome).toMatchObject({ ok: false, reason: "map_missing" });
  });

  it("fails typed on a core map: no scenario-bound intents to template from", async () => {
    const { pipeline } = makePipeline({
      id: "mm_demo",
      version: 1,
      map: { kind: "core", graph: testGraph() },
    });
    const outcome = await pipeline.generate({ shopId: SHOP, brand: BRAND, competitors: [], language: "en" });
    expect(outcome).toMatchObject({ ok: false, reason: "intents_empty" });
  });
});
