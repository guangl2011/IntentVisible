import { describe, expect, it } from "vitest";

import { IntentLibraryRecordV3Schema } from "./index.js";
import { exampleIntentLibraryRecordV3 } from "./fixtures-v3.js";

import { ensureParsed, isRejected, issuePaths } from "../tests/helpers.js";

/**
 * Zod-side v3 library-record validation (correction spec §3 field table).
 * Rules expressible in JSON Schema too are parity-checked in
 * tests/parity-v3.test.ts; the volume_tier ⇔ demand cross-block invariant
 * is expressed in both but the record-level shape here is the source.
 */

/** A fully measured/scored demand + priority pair to patch into the example. */
const measuredDemand = {
  keywords: ["camping fridge power station"],
  monthly_search_volume: 2400,
  cpc: 0.85,
  competition: 0.62,
  status: "measured",
  source: "dataforseo_measured",
  enrichment_run_id: "kwe_2026q4_run1",
  enrichment_version: 3,
};
const scoredPriority = {
  tier: "S",
  volume_tier: "high",
  fit_score: 0.9,
  void_rate_pct: 30,
  status: "scored",
};

/** A mutable view of the example record, for tests that remove required fields. */
function mutableExample(): Record<string, unknown> {
  return { ...exampleIntentLibraryRecordV3 };
}

describe("IntentLibraryRecordV3Schema", () => {
  it("parses the example library record", () => {
    const record = ensureParsed(IntentLibraryRecordV3Schema, exampleIntentLibraryRecordV3);
    expect(record.schema_version).toBe("3.0.0");
    expect(record.scenario_type).toBe("daily_pain");
    expect(record.buyer_stage).toBe("Solution Research");
    expect(record.intent_category).toBe("Technical");
    expect(record.review_status).toBe("draft");
    expect(record.merchant_edited).toBe(false);
  });

  it("rejects a v2 or v1 schema_version (major-gated readers)", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        schema_version: "2.0.0",
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        schema_version: "1.0.0",
      }),
    ).toBe(true);
  });

  it("requires persona_id and scenario_id with resolvable-in-principle shapes", () => {
    const noPersona = mutableExample();
    delete noPersona.persona_id;
    expect(issuePaths(IntentLibraryRecordV3Schema, noPersona)).toContain("persona_id");
    const noScenario = mutableExample();
    delete noScenario.scenario_id;
    expect(issuePaths(IntentLibraryRecordV3Schema, noScenario)).toContain("scenario_id");
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        persona_id: "weekend_camper",
      }),
    ).toBe(true);
  });

  it("rejects an unknown scenario_type", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        scenario_type: "final_compare",
      }),
    ).toBe(true);
  });

  it("rejects legacy v1 taxonomy values (canonical v2 vocabulary only)", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        buyer_stage: "Consideration",
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        intent_category: "Feature",
      }),
    ).toBe(true);
  });

  it("requires persona and pain_point (optional in v2, required in v3)", () => {
    const noPersona = mutableExample();
    delete noPersona.persona;
    expect(issuePaths(IntentLibraryRecordV3Schema, noPersona)).toContain("persona");
    const noPain = mutableExample();
    delete noPain.pain_point;
    expect(issuePaths(IntentLibraryRecordV3Schema, noPain)).toContain("pain_point");
  });
});

describe("v3 prompts: PromptEntry with funnel stages separate from buyer_stage", () => {
  it("rejects an empty prompt set and more than 10 prompts", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        prompts: [],
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        prompts: Array.from({ length: 11 }, (_, i) => ({
          prompt_id: `prompt_entry_${i}`,
          text: `Buyer prompt number ${i} about runtime`,
          funnel_stage: "use_case_scenario",
          branded: false,
          language: "en",
        })),
      }),
    ).toBe(true);
  });

  it("keeps funnel_stage a separate field from buyer_stage (finding F5)", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        prompts: [
          {
            prompt_id: "prompt_mislabeled_stage",
            text: "Which portable power station runs a fridge overnight?",
            funnel_stage: "Solution Research",
            branded: false,
            language: "en",
          },
        ],
      }),
    ).toBe(true);
  });

  it("requires the full prompt entry shape", () => {
    const entry = {
      prompt_id: "prompt_shaped_entry",
      text: "Is there a power station that runs a 12V fridge all night?",
      funnel_stage: "category_discovery",
      branded: false,
      language: "en",
    };
    expect(isRejected(IntentLibraryRecordV3Schema, { ...exampleIntentLibraryRecordV3, prompts: [entry] })).toBe(
      false,
    );
    for (const key of ["prompt_id", "text", "funnel_stage", "branded", "language"] as const) {
      const broken: Record<string, unknown> = { ...entry };
      delete broken[key];
      expect(
        issuePaths(IntentLibraryRecordV3Schema, {
          ...exampleIntentLibraryRecordV3,
          prompts: [broken],
        }),
      ).toContain(`prompts.0.${key}`);
    }
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        prompts: [{ ...entry, branded: "no" }],
      }),
    ).toBe(true);
  });
});

describe("v3 demand block: measured or absent, never 0 as a filler", () => {
  it("accepts a measured demand block with volume, source and the enrichment run", () => {
    const record = {
      ...exampleIntentLibraryRecordV3,
      demand: measuredDemand,
    };
    expect(isRejected(IntentLibraryRecordV3Schema, record)).toBe(false);
  });

  it("requires volume, source and the run id + version when measured", () => {
    for (const field of [
      "monthly_search_volume",
      "source",
      "enrichment_run_id",
      "enrichment_version",
    ] as const) {
      const broken = { ...measuredDemand, [field]: null };
      expect(
        issuePaths(IntentLibraryRecordV3Schema, { ...exampleIntentLibraryRecordV3, demand: broken }),
      ).toContain(`demand.${field}`);
    }
  });

  it("requires a null volume when demand is no_data or not_requested", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: { ...measuredDemand, status: "no_data" },
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: { ...measuredDemand, status: "not_requested" },
      }),
    ).toBe(true);
  });

  it("rejects negative cpc or competition values", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: { ...measuredDemand, cpc: -1 },
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: { ...measuredDemand, competition: -0.1 },
      }),
    ).toBe(true);
  });

  it("caps the keyword list", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: {
          ...measuredDemand,
          keywords: Array.from({ length: 21 }, (_, i) => `keyword number ${i}`),
        },
      }),
    ).toBe(true);
  });

  it("decouples demand from visibility measurement (the F6 fix)", () => {
    // A not_measured-visibility record may still carry a measured volume —
    // impossible under the v2 coupling.
    const record = ensureParsed(IntentLibraryRecordV3Schema, {
      ...exampleIntentLibraryRecordV3,
      demand: measuredDemand,
    });
    expect(record.measurement_status).toBe("not_measured");
    expect(record.demand.monthly_search_volume).toBe(2400);
  });

  it("never carries monthly_search_volume at the top level (moved into demand)", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        monthly_search_volume: 2400,
      }),
    ).toBe(true);
  });
});

describe("v3 priority block: tier derived only, unscored with a reason", () => {
  it("accepts a fully scored record", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: measuredDemand,
        priority: scoredPriority,
      }),
    ).toBe(false);
  });

  it("requires every scoring input to be non-null when scored", () => {
    for (const field of ["tier", "volume_tier", "fit_score", "void_rate_pct"] as const) {
      const broken = { ...scoredPriority, [field]: null };
      expect(
        issuePaths(IntentLibraryRecordV3Schema, {
          ...exampleIntentLibraryRecordV3,
          demand: measuredDemand,
          priority: broken,
        }),
      ).toContain(`priority.${field}`);
    }
  });

  it("forbids unscored_reason on a scored record", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: measuredDemand,
        priority: { ...scoredPriority, unscored_reason: "volume_not_measured" },
      }),
    ).toBe(true);
  });

  it("requires tier null and a reason when unscored", () => {
    const unscored = { ...scoredPriority, tier: null, status: "unscored" as const };
    delete (unscored as Record<string, unknown>).unscored_reason;
    expect(
      issuePaths(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: measuredDemand,
        priority: unscored,
      }),
    ).toContain("priority.unscored_reason");
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: measuredDemand,
        priority: { ...unscored, tier: "A" },
      }),
    ).toBe(true);
  });

  it("bounds fit_score to [0, 1] and void_rate to [0, 100]", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: measuredDemand,
        priority: { ...scoredPriority, fit_score: 1.1 },
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        demand: measuredDemand,
        priority: { ...scoredPriority, void_rate_pct: 100.1 },
      }),
    ).toBe(true);
  });

  it("never allows a volume tier without measured demand (cross-block invariant)", () => {
    expect(
      issuePaths(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        priority: scoredPriority,
      }),
    ).toContain("priority.volume_tier");
  });
});

describe("v3 measurement family: visibility semantics as v2, minus volume", () => {
  it("keeps the v2 not_measured invariant for visibility fields", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        visibility_pct: 12,
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        measurement_source: "gemini-2.5-pro",
      }),
    ).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        measurement_provenance: {
          source: "gemini-2.5-pro",
          model_id: "gemini-2.5-pro",
          date_range: { from: "2026-11-01T00:00:00Z", to: "2026-11-01T00:00:00Z" },
        },
      }),
    ).toBe(true);
  });

  it("requires provenance, source and visibility on simulated/measured records", () => {
    const published = {
      ...exampleIntentLibraryRecordV3,
      measurement_status: "simulated",
      measurement_source: "gemini-2.5-pro",
      measurement_provenance: {
        source: "gemini-2.5-pro",
        model_id: "gemini-2.5-pro",
        date_range: { from: "2026-11-01T00:00:00Z", to: "2026-11-01T00:00:00Z" },
      },
      visibility_pct: 42.5,
    };
    expect(isRejected(IntentLibraryRecordV3Schema, published)).toBe(false);
    expect(
      isRejected(IntentLibraryRecordV3Schema, { ...published, visibility_pct: null }),
    ).toBe(true);
    const noProvenance: Record<string, unknown> = { ...published };
    delete noProvenance.measurement_provenance;
    expect(isRejected(IntentLibraryRecordV3Schema, noProvenance)).toBe(true);
  });
});

describe("v3 generation, review and lifecycle fields", () => {
  it("requires generation_model and generated_at for llm_with_page_evidence", () => {
    const noModel = { ...exampleIntentLibraryRecordV3 };
    delete noModel.generation_model;
    expect(issuePaths(IntentLibraryRecordV3Schema, noModel)).toContain("generation_model");
    const noTimestamp = { ...exampleIntentLibraryRecordV3 };
    delete noTimestamp.generated_at;
    expect(issuePaths(IntentLibraryRecordV3Schema, noTimestamp)).toContain("generated_at");
  });

  it("does not require model or timestamp for deterministic_extraction", () => {
    const deterministic = { ...exampleIntentLibraryRecordV3 };
    delete deterministic.generation_model;
    delete deterministic.generated_at;
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...deterministic,
        generation_method: "deterministic_extraction",
      }),
    ).toBe(false);
  });

  it("requires recommended_content with all three parts", () => {
    const noContent = mutableExample();
    delete noContent.recommended_content;
    expect(issuePaths(IntentLibraryRecordV3Schema, noContent)).toContain("recommended_content");
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        recommended_content: { angle: "x", recommended_cta: "y" },
      }),
    ).toBe(true);
  });

  it("accepts empty landing_urls (a coverage gap is explicit) but rejects non-http schemes", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        landing_urls: ["ftp://example.com/page"],
      }),
    ).toBe(true);
  });

  it("requires review_status from the lifecycle vocabulary and merchant_edited", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        review_status: "pending",
      }),
    ).toBe(true);
    const noEdited = mutableExample();
    delete noEdited.merchant_edited;
    expect(issuePaths(IntentLibraryRecordV3Schema, noEdited)).toContain("merchant_edited");
  });

  it("rejects unknown extra keys (strict objects)", () => {
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        title: "Dr",
      }),
    ).toBe(true);
  });

  it("keeps prompts_input_digest optional (FIX-3: the T5 skip-policy input)", () => {
    const bare = IntentLibraryRecordV3Schema.parse(exampleIntentLibraryRecordV3);
    expect(bare.prompts_input_digest).toBeUndefined();

    const digested = IntentLibraryRecordV3Schema.parse({
      ...exampleIntentLibraryRecordV3,
      prompts_input_digest: "a".repeat(64),
    });
    expect(digested.prompts_input_digest).toBe("a".repeat(64));

    expect(() =>
      IntentLibraryRecordV3Schema.parse({ ...exampleIntentLibraryRecordV3, prompts_input_digest: 42 }),
    ).toThrow();
  });

  it("keeps stale optional and boolean (FIX-2: the merchant-retire flag)", () => {
    // Absent on every record that was never flagged — not a required field.
    const bare = IntentLibraryRecordV3Schema.parse(mutableExample());
    expect(bare.stale).toBeUndefined();
    // A flagged merchant-edited record parses and keeps the flag.
    const flagged = IntentLibraryRecordV3Schema.parse({
      ...mutableExample(),
      merchant_edited: true,
      stale: true,
    });
    expect(flagged.stale).toBe(true);
    expect(
      isRejected(IntentLibraryRecordV3Schema, {
        ...exampleIntentLibraryRecordV3,
        stale: "yes",
      }),
    ).toBe(true);
  });
});
