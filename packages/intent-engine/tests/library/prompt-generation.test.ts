/**
 * Buyer-voice prompt-generation tests (correction spec §4 T5). Every LLM
 * call replays a scripted response — no network, no key. The validators
 * are the contract under test: the fixed 5-prompt composition, gotcha #1,
 * named head-to-head competitors, first-person voice, shop-wide text
 * dedup, and the evidence-grounded required_proof.
 */

import { describe, expect, it } from "vitest";

import {
  buildPromptGenerationUserPrompt,
  hasValidPromptComposition,
  isFirstPersonVoice,
  isGroundedRequiredProof,
  normalizePromptText,
  promptGenerationSystemPrompt,
  promptsInputDigest,
  runLibraryPromptGeneration,
  validateGeneratedPromptSet,
  type PromptValidationContext,
} from "../../src/library/prompt-generation.js";
import { LlmError } from "../../src/adapter.js";
import type { IntentLibraryRecordV3, MarketingGraph } from "@intentvisible/core-schema";
import { exampleIntentLibraryRecordV3 } from "@intentvisible/core-schema/testing-v3";
import { FakeClock, ScriptedAdapter } from "../test-doubles.js";

const BRAND = "Solix";
const COMPETITORS = ["RivalOne", "RivalTwo"];
const PRODUCT_URL = "https://solix-demo.example.com/products/s2000";
const EVIDENCE = ["https://solix-demo.example.com/pages/about", PRODUCT_URL];

function testGraph(): MarketingGraph {
  const trait = (text: string) => ({ text, assumption: false, evidence_urls: [EVIDENCE[0]!] });
  return {
    schema_version: "2.0.0",
    graph_id: "graph_test",
    graph_version: 1,
    brand_id: "brand_solix",
    business_model: "dtc",
    value_proposition: trait("portable power"),
    moats: [],
    competitors: COMPETITORS.map((name, index) => ({
      brand_id: `brand_rival_${index}`,
      name,
      relation: "direct" as const,
      claims: [],
      evidence_urls: [EVIDENCE[0]!],
      data_mode: "llm_estimated" as const,
      provenance: { source: "fixture", retrieved_at: "2026-12-01T00:00:00.000Z" },
    })),
    personas: [
      {
        schema_version: "2.0.0",
        persona_id: "persona_camper",
        brand_id: "brand_solix",
        archetype: "Weekend Camper",
        demographics: trait("camps most weekends"),
        core_frustrations: [trait("dead batteries")],
        cognitive_biases: [trait("trusts reviews")],
        decision_triggers: [trait("trip planning")],
        ai_language_fingerprint: trait("asks about fridge runtime in plain words"),
        data_mode: "llm_estimated",
        provenance: { source: "fixture", retrieved_at: "2026-12-01T00:00:00.000Z" },
        generated_at: "2026-12-01T00:00:00.000Z",
      },
    ],
    scenarios: [
      {
        schema_version: "2.0.0",
        scenario_id: "scenario_trip",
        persona_id: "persona_camper",
        brand_id: "brand_solix",
        scenario_type: "daily_pain",
        description: trait("keeping a fridge cold through a weekend trip"),
        data_mode: "llm_estimated",
        provenance: { source: "fixture", retrieved_at: "2026-12-01T00:00:00.000Z" },
        generated_at: "2026-12-01T00:00:00.000Z",
      },
    ],
    intent_topics: [],
    data_mode: "llm_estimated",
    provenance: { source: "fixture", retrieved_at: "2026-12-01T00:00:00.000Z" },
    generated_at: "2026-12-01T00:00:00.000Z",
  };
}

function testRecord(overrides?: Partial<IntentLibraryRecordV3>): IntentLibraryRecordV3 {
  return {
    ...exampleIntentLibraryRecordV3,
    persona_id: "persona_camper",
    scenario_id: "scenario_trip",
    evidence_urls: EVIDENCE,
    landing_urls: [PRODUCT_URL],
    ...overrides,
  };
}

/** The inventory title map the fixture landing URL resolves to. */
function titlesByUrl(): Map<string, string> {
  return new Map([[PRODUCT_URL, "S2000 Portable Power Station"]]);
}

/** A contract-abiding 5-prompt set for the fixture intent. */
function validSetResponse(suffix = ""): string {
  return JSON.stringify({
    prompts: [
      { funnel_stage: "category_discovery", text: `What should I look for in a portable power station for a weekend of camping${suffix}?` },
      { funnel_stage: "use_case_scenario", text: `How do I keep my camping fridge cold for two nights without hookups${suffix}?` },
      { funnel_stage: "use_case_scenario", text: `I need quiet power at a campground all day — what are my options${suffix}?` },
      { funnel_stage: "head_to_head_comparison", text: `Solix vs RivalOne for fridge runtime — which should I pick and why?` },
      { funnel_stage: "trust_support_purchase_validation", text: `Is Solix reliable before I buy — any warranty complaints I should know about?` },
    ],
    required_proof: "The S2000 page states the 1024Wh capacity and fridge runtime estimate",
  });
}

function validationContext(overrides?: Partial<PromptValidationContext>): PromptValidationContext {
  return {
    brandName: BRAND,
    brandAliases: [],
    competitorNames: COMPETITORS,
    productNames: ["S2000 Portable Power Station"],
    evidenceUrls: EVIDENCE,
    language: "en",
    existingPromptKeys: new Set(),
    similarPromptStages: [],
    ...overrides,
  };
}

function promptSet(raw: unknown): Parameters<typeof validateGeneratedPromptSet>[0] {
  return raw as Parameters<typeof validateGeneratedPromptSet>[0];
}

describe("the fixed 5-prompt composition", () => {
  it("accepts exactly 1/2/1/1 and rejects any other distribution", () => {
    const ok = validateGeneratedPromptSet(promptSet(JSON.parse(validSetResponse())), validationContext());
    expect(ok.ok).toBe(true);

    const sixPrompts = promptSet(JSON.parse(validSetResponse()));
    sixPrompts.prompts.push({ funnel_stage: "category_discovery", text: "One more discovery question I forgot?" });
    const rejected = validateGeneratedPromptSet(sixPrompts, validationContext());
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/composition is fixed/);
    }
  });

  it("mints unique prompt ids and bumps the version on the updated record", async () => {
    const record = testRecord();
    const adapter = new ScriptedAdapter([validSetResponse()]);
    const outcome = await runLibraryPromptGeneration(
      { records: [record], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter, clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const updated = outcome.records[0]!;
    expect(updated.intent_version).toBe(record.intent_version + 1);
    expect(updated.prompts).toHaveLength(5);
    expect(new Set(updated.prompts.map((prompt) => prompt.prompt_id)).size).toBe(5);
    expect(outcome.model).toBe("fixture-model");
    // Truthful provenance: the LLM-produced model id rides on the record.
    expect(updated.generation_model).toBe("fixture-model");
  });

  it("addresses the persona's AI-search language fingerprint to the model", () => {
    const user = buildPromptGenerationUserPrompt({
      brandName: BRAND,
      competitorNames: COMPETITORS,
      language: "en",
      personaName: "Weekend Camper",
      languageFingerprint: "asks about fridge runtime in plain words",
      scenarioType: "daily_pain",
      scenarioDescription: "keeping a fridge cold",
      intentName: "fridge runtime",
      painPoint: "dead batteries",
      evidenceUrls: EVIDENCE,
      productNames: ["S2000 Portable Power Station"],
    });
    expect(user).toContain("asks about fridge runtime in plain words");
    expect(user).toContain("RivalOne, RivalTwo");
    expect(user).toContain("S2000 Portable Power Station");
  });
});

describe("gotcha #1 — discovery and use-case prompts stay unbranded", () => {
  it("rejects a branded discovery prompt with the gotcha detail", () => {
    const branded = promptSet(JSON.parse(validSetResponse()));
    branded.prompts[0]!.text = `Which ${BRAND} power station should I buy for camping?`;
    const rejected = validateGeneratedPromptSet(branded, validationContext());
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/gotcha #1/);
    }
  });

  it("rejects a branded use-case prompt naming the product, not just the brand", () => {
    const branded = promptSet(JSON.parse(validSetResponse()));
    branded.prompts[1]!.text = "Will the S2000 Portable Power Station run my fridge for two nights?";
    expect(validateGeneratedPromptSet(branded, validationContext())).toMatchObject({ ok: false });
  });

  it("regenerates on a violating attempt and succeeds on the retry", async () => {
    const branded = JSON.parse(validSetResponse());
    branded.prompts[0].text = `Buy a ${BRAND} power station for discovery?`;
    const adapter = new ScriptedAdapter([JSON.stringify(branded), validSetResponse()]);
    const outcome = await runLibraryPromptGeneration(
      { records: [testRecord()], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter, clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.records[0]!.prompts.every((prompt) => !prompt.text.includes(BRAND) || prompt.funnel_stage.startsWith("head") || prompt.funnel_stage.startsWith("trust"))).toBe(true);
  });

  it("fails typed llm_invalid_output when every attempt violates gotcha #1", async () => {
    const branded = JSON.parse(validSetResponse());
    branded.prompts[0].text = `Is the ${BRAND} S2000 the best camping battery?`;
    const adapter = new ScriptedAdapter([JSON.stringify(branded), JSON.stringify(branded)]);
    const outcome = await runLibraryPromptGeneration(
      {
        records: [testRecord()],
        graph: testGraph(),
        brandName: BRAND,
        titlesByUrl: titlesByUrl(),
        generatedAt: "2026-12-01T00:00:00.000Z",
        retry: { max_attempts: 2 },
      },
      { adapter, clock: new FakeClock() },
    );
    expect(outcome).toMatchObject({ ok: false, reason: "llm_invalid_output" });
    if (!outcome.ok) {
      expect(outcome.detail).toMatch(/gotcha #1/);
    }
  });
});

describe("head-to-head prompts name the brand AND a competitor", () => {
  it("rejects a head-to-head prompt that names no competitor while competitors exist", () => {
    const missing = promptSet(JSON.parse(validSetResponse()));
    missing.prompts[3]!.text = `${BRAND} vs the other leading stations — which wins on fridge runtime and why?`;
    const rejected = validateGeneratedPromptSet(missing, validationContext());
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/names no competitor/);
    }
  });

  it("rejects a head-to-head prompt that never names the brand", () => {
    const missing = promptSet(JSON.parse(validSetResponse()));
    missing.prompts[3]!.text = "RivalOne vs RivalTwo for fridge runtime — which one wins and why?";
    const rejected = validateGeneratedPromptSet(missing, validationContext());
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/does not name the brand/);
    }
  });

  it("accepts a brand-naming head-to-head prompt when no competitors were resolved", () => {
    const noCompetitors = promptSet(JSON.parse(validSetResponse()));
    noCompetitors.prompts[3]!.text = `Should I pick ${BRAND} over the other stations campers compare — and why?`;
    const accepted = validateGeneratedPromptSet(
      noCompetitors,
      validationContext({ competitorNames: [] }),
    );
    expect(accepted.ok).toBe(true);
  });
});

describe("FIX-7 — brand aliases count as the brand", () => {
  it("a use_case prompt containing the alias SOLIX is detected as branded (gotcha #1)", () => {
    const aliasBranded = promptSet(JSON.parse(validSetResponse()));
    // The full name "Solix Demo" never appears — the alias does.
    aliasBranded.prompts[1]!.text = "A SOLIX power station for my campground fridge — what should I look at?";
    const rejected = validateGeneratedPromptSet(
      aliasBranded,
      validationContext({ brandName: "Solix Demo", brandAliases: ["Solix Demo", "Solix", "Demo"] }),
    );
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/gotcha #1/);
    }
  });

  it("a head-to-head prompt naming only the alias passes the brand-name rule", () => {
    const aliasHeadToHead = promptSet(JSON.parse(validSetResponse()));
    aliasHeadToHead.prompts[3]!.text = "Solix vs RivalOne for fridge runtime — which should I pick and why?";
    const accepted = validateGeneratedPromptSet(
      aliasHeadToHead,
      validationContext({ brandName: "Solix Demo", brandAliases: ["Solix Demo", "Solix", "Demo"] }),
    );
    expect(accepted.ok).toBe(true);
  });

  it("a prompt naming no alias and no brand still fails the head-to-head rule", () => {
    const unnamed = promptSet(JSON.parse(validSetResponse()));
    unnamed.prompts[3]!.text = "RivalOne vs RivalTwo for fridge runtime — which one wins and why?";
    const rejected = validateGeneratedPromptSet(
      unnamed,
      validationContext({ brandName: "Solix Demo", brandAliases: ["Solix Demo", "Solix", "Demo"] }),
    );
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/does not name the brand/);
    }
  });
});

describe("first-person buyer voice", () => {
  it("rejects a third-person prompt", () => {
    const third = promptSet(JSON.parse(validSetResponse()));
    third.prompts[1]!.text = "How does one keep a camping fridge cold for two nights without hookups?";
    const rejected = validateGeneratedPromptSet(third, validationContext());
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/first-person/);
    }
  });

  it("detects the marker across phrasings and falls back to English markers", () => {
    expect(isFirstPersonVoice("What should I look for?", "en")).toBe(true);
    expect(isFirstPersonVoice("My fridge dies overnight — why?", "en")).toBe(true);
    expect(isFirstPersonVoice("Best power stations ranked", "en")).toBe(false);
    expect(isFirstPersonVoice("Which station should I buy?", "fr")).toBe(true);
    expect(isFirstPersonVoice("我该选哪个电源站？", "zh")).toBe(true);
  });
});

describe("shop-wide prompt dedup by normalized text", () => {
  it("rejects a duplicate within one intent's set", () => {
    const duplicated = promptSet(JSON.parse(validSetResponse()));
    duplicated.prompts[2]!.text = duplicated.prompts[1]!.text;
    const rejected = validateGeneratedPromptSet(duplicated, validationContext());
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/within the intent's set/);
    }
  });

  it("rejects text already written for another intent in the same shop run", () => {
    const duplicated = promptSet(JSON.parse(validSetResponse()));
    const context = validationContext({
      existingPromptKeys: new Set([normalizePromptText(duplicated.prompts[1]!.text)]),
    });
    const rejected = validateGeneratedPromptSet(duplicated, context);
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/duplicates another intent's prompt/);
    }
  });

  it("normalizes case, punctuation and whitespace to the same key", () => {
    expect(normalizePromptText("What should I look for?")).toBe(normalizePromptText("what should I look for"));
  });

  it("fails only the second intent in the runner; the first keeps its new prompts (FIX-3)", async () => {
    const first = testRecord();
    const second = testRecord({ intent_id: "int_second", intent_name: "Another Intent" });
    const adapter = new ScriptedAdapter([validSetResponse(), validSetResponse()]);
    const saved: IntentLibraryRecordV3[] = [];
    const outcome = await runLibraryPromptGeneration(
      {
        records: [first, second],
        graph: testGraph(),
        brandName: BRAND,
        titlesByUrl: titlesByUrl(),
        generatedAt: "2026-12-01T00:00:00.000Z",
        retry: { max_attempts: 1 },
        onRecord: async (record) => {
          saved.push(record);
        },
      },
      { adapter, clock: new FakeClock() },
    );
    // FIX-3: the duplicate is per-intent — the run completes, the first
    // intent's prompts persist, the second's failure is reported.
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.report.failures).toHaveLength(1);
    expect(outcome.report.failures[0]).toMatchObject({ intent_id: "int_second", reason: "llm_invalid_output" });
    expect(saved.map((record) => record.intent_id)).toEqual([first.intent_id]);
    expect(outcome.records.map((record) => record.intent_id)).toEqual([first.intent_id]);
  });
});

describe("FIX-5 — the shop-wide near-duplicate bar (token-Jaccard ≥ 0.9 fails into retry)", () => {
  it("rejects a near-duplicate across intents of the same stage", () => {
    const set = promptSet(JSON.parse(validSetResponse()));
    const context = validationContext({
      similarPromptStages: [
        {
          funnel_stage: "use_case_scenario",
          text: "How do I keep my camping fridge cold for two nights without hookups?",
        },
      ],
    });
    // The generated text is not an exact-text duplicate — it only appends a
    // token (13 shared of 14 unioned = 0.93 ≥ 0.9).
    set.prompts[1]!.text = "How do I keep my camping fridge cold for two nights without hookups anyway?";
    expect(normalizePromptText(set.prompts[1]!.text)).not.toBe(
      normalizePromptText(context.similarPromptStages[0]!.text),
    );
    const rejected = validateGeneratedPromptSet(set, context);
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/near-duplicate prompt across intents/);
    }
  });

  it("ignores prompts of a different stage", () => {
    const set = promptSet(JSON.parse(validSetResponse()));
    const context = validationContext({
      similarPromptStages: [
        { funnel_stage: "head_to_head_comparison", text: "How do I keep my camping fridge cold for two nights without hookups?" },
      ],
    });
    expect(validateGeneratedPromptSet(set, context).ok).toBe(true);
  });

  it("rejects a near-duplicate between two prompts inside one intent's set", () => {
    const set = promptSet(JSON.parse(validSetResponse()));
    // "…what are my options?" vs "…what are my options anyway?" — different
    // exact keys, 13 shared tokens of a 14-token union.
    set.prompts[1]!.text = "I need quiet power at a campground all day — what are my options anyway?";
    const rejected = validateGeneratedPromptSet(set, validationContext());
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(rejected.detail).toMatch(/near-duplicate prompt within the intent's set/);
    }
  });

  it("a near-duplicate first attempt retries into a distinct stored set", async () => {
    const nearDuplicate = JSON.parse(validSetResponse());
    // The model's first attempt paraphrases the set's second use-case prompt.
    nearDuplicate.prompts[1].text =
      "I need quiet power at a campground all day — what are my options anyway?";
    const adapter = new ScriptedAdapter([JSON.stringify(nearDuplicate), validSetResponse()]);
    const outcome = await runLibraryPromptGeneration(
      {
        records: [testRecord()],
        graph: testGraph(),
        brandName: BRAND,
        titlesByUrl: titlesByUrl(),
        generatedAt: "2026-12-01T00:00:00.000Z",
      },
      { adapter, clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    // The retry's distinct prompt is what got stored — the near-duplicate
    // never reaches a record.
    const stored = outcome.records[0]!.prompts.map((prompt) => prompt.text);
    expect(stored).toContain("I need quiet power at a campground all day — what are my options?");
    expect(stored).not.toContain("I need quiet power at a campground all day — what are my options anyway?");
  });
});

describe("required_proof is evidence-grounded", () => {
  it("accepts a proof naming the product page it sits on", () => {
    expect(isGroundedRequiredProof("The S2000 page publishes the 1024Wh capacity", [], ["S2000 Portable Power Station"])).toBe(true);
  });

  it("accepts a proof citing an evidence URL directly", () => {
    expect(isGroundedRequiredProof(`Review count of 4.8/5 on ${EVIDENCE[0]}`, EVIDENCE, [])).toBe(true);
  });

  it("accepts the explicit absence marker with a create instruction", () => {
    expect(isGroundedRequiredProof("no on-page proof found — create: a runtime chart", [], [])).toBe(true);
    expect(isGroundedRequiredProof("no on-page proof found", [], [])).toBe(false);
  });

  it("rejects a generic claim anchored to nothing", () => {
    expect(isGroundedRequiredProof("Verified customer reviews and awards", [], ["S2000 Portable Power Station"])).toBe(false);
  });
});

describe("merchant-edited records are never overwritten", () => {
  it("skips them and reports the skip", async () => {
    const edited = testRecord({ merchant_edited: true });
    const adapter = new ScriptedAdapter([]);
    const outcome = await runLibraryPromptGeneration(
      { records: [edited], graph: testGraph(), brandName: BRAND, generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter, clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.records).toHaveLength(0);
    expect(outcome.report.merchant_edited_skipped).toBe(1);
    expect(adapter.remaining).toBe(0);
  });
});

describe("the system prompt names the pass for fixture dispatch", () => {
  it("is the buyer-voice writer contract", () => {
    expect(promptGenerationSystemPrompt()).toContain("buyer-voice prompt writer");
    expect(promptGenerationSystemPrompt()).toMatch(/head_to_head_comparison/);
  });
});

describe("FIX-3 — the prompt regeneration skip policy", () => {
  /** A record already carrying a generated, digest-stamped 5-prompt set. */
  async function generatedRecord(overrides?: Partial<IntentLibraryRecordV3>): Promise<IntentLibraryRecordV3> {
    const outcome = await runLibraryPromptGeneration(
      { records: [testRecord()], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter: new ScriptedAdapter([validSetResponse()]), clock: new FakeClock() },
    );
    if (!outcome.ok) {
      throw new Error("fixture generation failed");
    }
    // Overrides apply AFTER generation — an approved review_status in the
    // overrides must not make the helper's own run skip the record.
    return { ...outcome.records[0]!, ...overrides };
  }

  /** Expected digest for a record's own inputs. */
  function digestOf(record: IntentLibraryRecordV3): string {
    return promptsInputDigest({
      intentName: record.intent_name,
      painPoint: record.pain_point,
      scenarioId: record.scenario_id,
      scenarioType: record.scenario_type,
      competitorNames: COMPETITORS,
      landingUrls: record.landing_urls,
    });
  }

  /** An adapter that must never be called — proves the skip cost nothing. */
  function mustNotCall(): LlmAdapter & { calls: number } {
    const adapter = {
      calls: 0,
      complete: async () => {
        adapter.calls += 1;
        throw new LlmError("unreachable", "the skip policy must not call the LLM", false);
      },
    };
    return adapter;
  }

  it("skips an approved record under the default policy, LLM untouched", async () => {
    const record = await generatedRecord({ review_status: "approved" });
    const adapter = mustNotCall();
    const outcome = await runLibraryPromptGeneration(
      { records: [record], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter, clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.records).toHaveLength(0);
    expect(outcome.report.approved_skipped).toBe(1);
    expect(outcome.report.failures).toHaveLength(0);
    expect(adapter.calls).toBe(0);
  });

  it("skips a valid set whose inputs are unchanged, LLM untouched", async () => {
    const record = await generatedRecord();
    expect(record.prompts_input_digest).toBe(digestOf(record));
    const adapter = mustNotCall();
    const outcome = await runLibraryPromptGeneration(
      { records: [record], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter, clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.records).toHaveLength(0);
    expect(outcome.report.unchanged_skipped).toBe(1);
    expect(adapter.calls).toBe(0);
  });

  it("regenerates a valid set whose inputs changed since generation (digest mismatch)", async () => {
    const record = await generatedRecord();
    const stale = { ...record, intent_name: "why my fridge dies at the campsite" };
    const outcome = await runLibraryPromptGeneration(
      { records: [stale], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter: new ScriptedAdapter([validSetResponse()]), clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.records[0]!.prompts_input_digest).not.toBe(record.prompts_input_digest);
    expect(outcome.records[0]!.prompts_input_digest).toBe(
      promptsInputDigest({
        intentName: "why my fridge dies at the campsite",
        painPoint: stale.pain_point,
        scenarioId: stale.scenario_id,
        scenarioType: stale.scenario_type,
        competitorNames: COMPETITORS,
        landingUrls: stale.landing_urls,
      }),
    );
  });

  it("'all' regenerates an approved record and resets review_status to draft", async () => {
    const record = await generatedRecord({ review_status: "approved" });
    const outcome = await runLibraryPromptGeneration(
      { records: [record], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z", regenerate: "all" },
      { adapter: new ScriptedAdapter([validSetResponse()]), clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.records[0]!.review_status).toBe("draft");
    expect(outcome.records[0]!.intent_version).toBe(record.intent_version + 1);
  });

  it("'unapproved' re-consults the model for a non-approved record even when its inputs are unchanged", async () => {
    const record = await generatedRecord();
    const inner = new ScriptedAdapter([validSetResponse()]);
    let calls = 0;
    const counting: LlmAdapter = {
      complete: async (request) => {
        calls += 1;
        return inner.complete(request);
      },
    };
    const outcome = await runLibraryPromptGeneration(
      { records: [record], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z", regenerate: "unapproved" },
      { adapter: counting, clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    // The override lifts the digest protection — the model IS consulted.
    // But an identical regeneration writes no version (idempotence).
    expect(calls).toBe(1);
    expect(outcome.records).toHaveLength(0);
  });

  it("hasValidPromptComposition reads the fixed distribution, not just a count", async () => {
    const valid = await generatedRecord();
    expect(hasValidPromptComposition(valid)).toBe(true);
    // The example fixture's own record is a 1-seed-prompt draft — not the
    // fixed composition, exactly the shape the default policy regenerates.
    const draft = testRecord();
    expect(hasValidPromptComposition(draft)).toBe(false);
    const fourPrompts = { ...valid, prompts: valid.prompts.slice(0, 4) };
    expect(hasValidPromptComposition(fourPrompts)).toBe(false);
  });
});

describe("FIX-3 — per-intent failure isolation", () => {
  const BAD_INTENT = "why my camping battery dies before morning";

  /** Fails only buyer-voice calls for the named intent, every attempt. */
  function failingAdapterFor(intentName: string, inner: LlmAdapter): LlmAdapter {
    return {
      complete: async (request) => {
        if (request.system.includes("buyer-voice prompt writer") && request.user.includes(intentName)) {
          return { text: "not json at all", model: "fixture-model" };
        }
        return inner.complete(request);
      },
    };
  }

  it("one intent's exhausted retries fail only that intent; the other intent persists", async () => {
    const bad = testRecord({ intent_id: "int_bad", intent_name: BAD_INTENT });
    const good = testRecord({ intent_id: "int_good", intent_name: "Another Intent" });
    const saved: IntentLibraryRecordV3[] = [];
    const outcome = await runLibraryPromptGeneration(
      {
        records: [bad, good],
        graph: testGraph(),
        brandName: BRAND,
        titlesByUrl: titlesByUrl(),
        generatedAt: "2026-12-01T00:00:00.000Z",
        onRecord: async (record) => {
          saved.push(record);
        },
      },
      { adapter: failingAdapterFor(BAD_INTENT, new ScriptedAdapter([validSetResponse()])), clock: new FakeClock() },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.report.failures).toHaveLength(1);
    expect(outcome.report.failures[0]).toMatchObject({ intent_id: "int_bad", reason: "llm_invalid_output" });
    // The good intent's prompts were persisted even though the bad intent
    // shares the run — save-as-you-go, not at the end.
    expect(saved.map((record) => record.intent_id)).toEqual(["int_good"]);
    expect(outcome.records.map((record) => record.intent_id)).toEqual(["int_good"]);
  });

  it("a run where ZERO attempted intents succeed fails typed", async () => {
    const record = testRecord({ intent_id: "int_bad", intent_name: BAD_INTENT });
    const outcome = await runLibraryPromptGeneration(
      { records: [record], graph: testGraph(), brandName: BRAND, titlesByUrl: titlesByUrl(), generatedAt: "2026-12-01T00:00:00.000Z" },
      { adapter: failingAdapterFor(BAD_INTENT, new ScriptedAdapter([])), clock: new FakeClock() },
    );
    expect(outcome).toMatchObject({ ok: false, reason: "llm_invalid_output" });
    if (!outcome.ok) {
      expect(outcome.detail).toMatch(/int_bad/);
    }
  });
});
