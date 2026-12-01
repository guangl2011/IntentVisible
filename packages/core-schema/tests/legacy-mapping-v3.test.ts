import { describe, expect, expectTypeOf, it } from "vitest";

import {
  IntentLibraryRecordV3Schema,
  IntentRecordV2Schema,
  LegacyMappingError,
  legacyIdSlug,
  mapIntentRecordV2ToV3,
  mapLegacyIntentUnitToV3,
  type IntentLibraryRecordV3,
  type LegacyIntentUnitInput,
} from "../src/index.js";
import { exampleIntentRecordV2 } from "../src/fixtures-v2.js";
import {
  LEGACY_INTENT_UNIT_MARKET,
  exampleLegacyIntentUnit,
} from "../src/fixtures-v3.js";

import { ensureParsed, isRejected } from "./helpers.js";

describe("mapIntentRecordV2ToV3", () => {
  const v2 = () => ensureParsed(IntentRecordV2Schema, exampleIntentRecordV2);

  it("maps a published v2 record onto the v3 library shape", () => {
    const v3 = mapIntentRecordV2ToV3(v2());
    expect(v3.schema_version).toBe("3.0.0");
    // Carried through unchanged.
    expect(v3.intent_id).toBe("int_camping_fridge_runtime");
    expect(v3.buyer_stage).toBe("Solution Research");
    expect(v3.intent_category).toBe("Technical");
    expect(v3.confidence).toBe("high");
    expect(v3.evidence_urls).toEqual(["https://www.example.com/products/s2000"]);
    expect(v3.measurement_status).toBe("simulated");
    expect(v3.visibility_pct).toBe(42.5);
    expect(v3.measurement_provenance?.model_id).toBe("gemini-2.5-pro");
    expect(v3.generation_method).toBe("llm_with_page_evidence");
    // The spec-mandated conservative blocks.
    expect(v3.demand.status).toBe("not_requested");
    expect(v3.demand.monthly_search_volume).toBe(null);
    expect(v3.priority.status).toBe("unscored");
    expect(v3.priority.tier).toBe(null);
    expect(v3.priority.unscored_reason).toBe("volume_not_measured");
    expect(v3.review_status).toBe("draft");
    expect(v3.merchant_edited).toBe(false);
    expect(v3.landing_urls).toEqual([]);
    // Still a valid v3 record.
    expect(isRejected(IntentLibraryRecordV3Schema, v3)).toBe(false);
  });

  it("upgrades v2 string prompts to PromptEntry with derived funnel stages", () => {
    const v3 = mapIntentRecordV2ToV3(v2());
    expect(v3.prompts).toHaveLength(1);
    const prompt = v3.prompts[0]!;
    expect(prompt.text).toBe("Which portable power station can run my camping fridge for two nights?");
    expect(prompt.prompt_id).toBe(
      "prompt_which_portable_power_station_can_run_my_camping_fridge_for_two_nights",
    );
    expect(prompt.funnel_stage).toBe("use_case_scenario");
    expect(prompt.branded).toBe(false);
    expect(prompt.language).toBe("en");
  });

  it("mints deterministic persona and scenario anchors from the record's own fields", () => {
    const v3 = mapIntentRecordV2ToV3(v2());
    expect(v3.persona_id).toBe("persona_weekend_camper");
    expect(v3.scenario_id).toBe("scenario_legacy_camping_fridge_runtime");
    expect(v3.scenario_type).toBe("daily_pain");
    expect(mapIntentRecordV2ToV3(v2())).toEqual(v3);
  });

  it("maps a comparison-stage v2 record onto the shelf-comparison scenario", () => {
    const comparison = {
      ...v2(),
      intent_id: "int_rival_head_to_head",
      buyer_stage: "Vendor Evaluation" as const,
      intent_category: "Vendor Comparison" as const,
    };
    const v3 = mapIntentRecordV2ToV3(comparison);
    expect(v3.scenario_type).toBe("final_shelf_comparison");
    expect(v3.prompts[0]!.funnel_stage).toBe("head_to_head_comparison");
  });

  it("throws instead of fabricating when the v2 record omits persona or pain_point", () => {
    const anonymous = { ...v2() };
    delete anonymous.persona;
    expect(() => mapIntentRecordV2ToV3(anonymous)).toThrow(LegacyMappingError);
  });

  it("produces a value mutually assignable with the generated contract type", () => {
    const v3 = mapIntentRecordV2ToV3(v2());
    expectTypeOf(v3).toExtend<IntentLibraryRecordV3>();
    expectTypeOf<IntentLibraryRecordV3>().toExtend<typeof v3>();
  });
});

describe("mapLegacyIntentUnitToV3", () => {
  const unit = (): LegacyIntentUnitInput => ({ ...exampleLegacyIntentUnit });

  it("maps a plugin seed intent unit onto the v3 library shape", () => {
    const v3 = mapLegacyIntentUnitToV3(unit(), LEGACY_INTENT_UNIT_MARKET);
    // v1 vocabulary maps through the canonical alias tables.
    expect(v3.buyer_stage).toBe("Vendor Evaluation");
    expect(v3.intent_category).toBe("Vendor Comparison");
    // The seed's free-form id ("intent_…", not "int_") is minted into the
    // int_ namespace, keeping the source id distinct.
    expect(v3.intent_id).toBe("int_legacy_intent_s2000_vs_rivals");
    expect(v3.scope).toBe("product");
    expect(v3.persona).toBe("Overlanding weekend planner");
    // An active unit is live — the only legacy state that maps to approved.
    expect(v3.review_status).toBe("approved");
    // The spec-mandated conservative blocks.
    expect(v3.generation_method).toBe("imported");
    expect(v3.measurement_status).toBe("not_measured");
    expect(v3.visibility_pct).toBe(null);
    expect(v3.demand.status).toBe("not_requested");
    expect(v3.priority.status).toBe("unscored");
    expect(v3.priority.unscored_reason).toBe("volume_not_measured");
    // Comparison stage ⇒ shelf-comparison scenario, head-to-head prompts.
    expect(v3.scenario_type).toBe("final_shelf_comparison");
    expect(v3.prompts[0]!.funnel_stage).toBe("head_to_head_comparison");
    expect(isRejected(IntentLibraryRecordV3Schema, v3)).toBe(false);
  });

  it("maps draft and pending_review units to the draft review state", () => {
    for (const status of ["draft", "pending_review"] as const) {
      const v3 = mapLegacyIntentUnitToV3({ ...unit(), status }, LEGACY_INTENT_UNIT_MARKET);
      expect(v3.review_status).toBe("draft");
    }
  });

  it("mints an int_ id for free-form plugin ids outside the namespace", () => {
    const v3 = mapLegacyIntentUnitToV3(
      { ...unit(), intent_id: "S2000 vs Rivals!" },
      LEGACY_INTENT_UNIT_MARKET,
    );
    expect(v3.intent_id).toBe("int_legacy_s2000_vs_rivals");
  });

  it("mints persona and scenario anchors from the plugin row's own fields", () => {
    const v3 = mapLegacyIntentUnitToV3(unit(), LEGACY_INTENT_UNIT_MARKET);
    expect(v3.scenario_id).toBe("scenario_legacy_s2000_vs_rivals");
    expect(v3.persona_id).toBe("persona_overlanding_weekend_planner");
  });

  it("throws when the unit carries no prompts", () => {
    const silent: LegacyIntentUnitInput = { ...unit(), prompts: undefined };
    expect(() => mapLegacyIntentUnitToV3(silent, LEGACY_INTENT_UNIT_MARKET)).toThrow(
      LegacyMappingError,
    );
  });
});

describe("legacyIdSlug", () => {
  it("is deterministic and pattern-safe", () => {
    expect(legacyIdSlug("S2000 vs Rivals!")).toBe("s2000_vs_rivals");
    expect(legacyIdSlug("  --__--  ")).toBe("unknown");
    expect(legacyIdSlug("x".repeat(300))).toHaveLength(100);
  });
});
