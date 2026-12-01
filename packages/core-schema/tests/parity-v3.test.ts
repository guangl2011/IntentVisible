import type { SchemaObject } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsDefault from "ajv-formats";
import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
  exampleIntentLibraryRecordV3,
  exampleLegacyIntentUnit,
  LEGACY_INTENT_UNIT_MARKET,
} from "../src/fixtures-v3.js";
import {
  IntentLibraryRecordV3Schema,
  mapLegacyIntentUnitToV3,
  type IntentLibraryRecordV3,
} from "../src/index.js";

import { ensureParsed } from "./helpers.js";

// ajv-formats ships a CJS module with an ESM-style declaration; under
// nodenext the default binding's type resolves to the module namespace,
// so pin the call signature we rely on. (Same shim as parity-v2.test.ts.)
type AddFormats = (ajv: Ajv2020) => void;
const addFormats = addFormatsDefault as unknown as AddFormats;

function loadSchema(file: string): SchemaObject {
  const raw = readFileSync(new URL(`../schemas/${file}`, import.meta.url), "utf8");
  return JSON.parse(raw) as SchemaObject;
}

function makeAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv;
}

type ValidateResult = { valid: true } | { valid: false };

function validateRecord(record: unknown): ValidateResult {
  const ajv = makeAjv();
  const validate = ajv.compile(loadSchema("intent-library-record-v3.schema.json"));
  return { valid: validate(record) as boolean } as ValidateResult;
}

/** Names of $defs present in both the v2 record and v3 record schemas. */
function sharedDefNames(): string[] {
  const v2 = loadSchema("intent-record-v2.schema.json");
  const v3 = loadSchema("intent-library-record-v3.schema.json");
  const v2Defs = (v2.$defs ?? {}) as Record<string, unknown>;
  const v3Defs = (v3.$defs ?? {}) as Record<string, unknown>;
  return Object.keys(v2Defs).filter((name) => name in v3Defs);
}

const record = exampleIntentLibraryRecordV3;

describe("JSON Schema parity with the Zod schema", () => {
  it("accepts the example library record", () => {
    expect(validateRecord(record)).toEqual({ valid: true });
  });

  it("rejects a v2 schema_version", () => {
    expect(validateRecord({ ...record, schema_version: "2.0.0" })).toEqual({ valid: false });
  });

  it("rejects a scored priority block with a null tier", () => {
    const scored = {
      ...record,
      demand: {
        ...record.demand,
        status: "measured",
        monthly_search_volume: 2400,
        source: "dataforseo_measured",
        enrichment_run_id: "kwe_2026q4_run1",
        enrichment_version: 3,
      },
      priority: { ...record.priority, tier: null, status: "scored" },
    };
    expect(validateRecord(scored)).toEqual({ valid: false });
  });

  it("rejects an unscored priority block without unscored_reason", () => {
    const priority: Record<string, unknown> = { ...record.priority };
    delete priority.unscored_reason;
    expect(validateRecord({ ...record, priority })).toEqual({ valid: false });
  });

  it("rejects a measured demand block without volume, source, or the run id", () => {
    for (const patch of [
      { monthly_search_volume: null },
      { source: null },
      { enrichment_run_id: null },
      { enrichment_version: null },
    ]) {
      const measured = {
        ...record,
        demand: {
          ...record.demand,
          status: "measured",
          ...patch,
        },
      };
      expect(validateRecord(measured)).toEqual({ valid: false });
    }
  });

  it("rejects a non-null volume when demand is not requested", () => {
    const unrequested = {
      ...record,
      demand: {
        ...record.demand,
        status: "not_requested",
        monthly_search_volume: 2400,
      },
    };
    expect(validateRecord(unrequested)).toEqual({ valid: false });
  });

  it("rejects a funnel stage drawn from the buyer-stage vocabulary", () => {
    const mislabelled = {
      ...record,
      prompts: [{ ...record.prompts[0]!, funnel_stage: "Solution Research" }],
    };
    expect(validateRecord(mislabelled)).toEqual({ valid: false });
  });

  it("rejects an llm_with_page_evidence record without generation_model", () => {
    const noModel = { ...record };
    delete noModel.generation_model;
    expect(validateRecord(noModel)).toEqual({ valid: false });
  });

  it("rejects a volume tier whose demand block is not requested (cross-block rule)", () => {
    const orphanTier = {
      ...record,
      priority: { ...record.priority, volume_tier: "high" },
    };
    expect(validateRecord(orphanTier)).toEqual({ valid: false });
  });

  it("rejects an unknown extra key", () => {
    expect(validateRecord({ ...record, title: "Dr" })).toEqual({ valid: false });
  });
});

describe("generated contract types", () => {
  it("accept the Zod-parsed example record (mutual assignability)", () => {
    const parsed = IntentLibraryRecordV3Schema.parse(record);
    expectTypeOf(parsed).toExtend<IntentLibraryRecordV3>();
    expectTypeOf<IntentLibraryRecordV3>().toExtend<typeof parsed>();
  });

  it("keep nullable priority tiers that json-schema-to-typescript could have dropped", () => {
    type Tier = IntentLibraryRecordV3["priority"]["tier"];
    type VolumeTier = IntentLibraryRecordV3["priority"]["volume_tier"];
    expectTypeOf<Tier>().toEqualTypeOf<"S" | "A" | "B" | null>();
    expectTypeOf<VolumeTier>().toEqualTypeOf<"high" | "medium" | "low" | null>();
  });
});

describe("shared $defs with the v2 schema", () => {
  it("reuse the v2 definitions verbatim (single source of shared types)", () => {
    const shared = sharedDefNames();
    // Both schemas share the canonical vocabulary + provenance defs.
    expect(shared.length).toBeGreaterThan(0);
    const v2Defs = (loadSchema("intent-record-v2.schema.json").$defs ?? {}) as Record<
      string,
      unknown
    >;
    const v3Defs = loadSchema("intent-library-record-v3.schema.json").$defs as Record<
      string,
      unknown
    >;
    for (const name of shared) {
      expect(v3Defs[name]).toEqual(v2Defs[name]);
    }
  });
});

describe("JSON Schema accepts the legacy mapper's output", () => {
  it("validates a plugin-seed record mapped to v3", () => {
    const v3 = mapLegacyIntentUnitToV3({ ...exampleLegacyIntentUnit }, LEGACY_INTENT_UNIT_MARKET);
    expect(validateRecord(v3)).toEqual({ valid: true });
    expect(() => ensureParsed(IntentLibraryRecordV3Schema, v3)).not.toThrow();
  });
});
