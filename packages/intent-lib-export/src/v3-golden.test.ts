/**
 * v3 golden tests (correction spec §4 T7): the Solix golden dataset (the
 * intent-importer fixture) → v3 records → export → byte-stable golden
 * files. Golden files live in src/__golden__; regenerate with
 * UPDATE_GOLDENS=1 pnpm test. Every golden file is compared byte for byte
 * (readFileSync utf8 === rendered string) — no normalization.
 *
 * The dataset path is the full legacy lift the spec names: Solix rows →
 * importer (v1 records) → v1→v2 lift → mapIntentRecordV2ToV3 → v3
 * records → render. The lift is deterministic, so the same dataset always
 * renders to the same bytes.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  IntentRecordV2Schema,
  mapIntentRecordV2ToV3,
  mapBuyerStageToV2,
  mapIntentCategoryToV2,
  type IntentLibraryRecordV3,
  type IntentRecordV2,
} from "@intentvisible/core-schema";
import { importSolixJson } from "@intentvisible/intent-importer";

import { renderV3CsvExport, renderV3JsonExport, renderV3YamlExport } from "./v3.js";

const GOLDEN_DIR = fileURLToPath(new URL("./__golden__", import.meta.url));
const UPDATE_GOLDENS = process.env.UPDATE_GOLDENS === "1";

function expectGolden(name: string, actual: string): void {
  const path = `${GOLDEN_DIR}/${name}`;
  if (UPDATE_GOLDENS) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(path, actual);
  }
  expect(existsSync(path), `golden file missing: ${name}`).toBe(true);
  expect(readFileSync(path, "utf8")).toBe(actual);
}

const solixFixture = (): string =>
  readFileSync(
    fileURLToPath(new URL("../../intent-importer/fixture/solix-sample.json", import.meta.url)),
    "utf8",
  );

/**
 * The v1→v2 lift the importer does not ship (its records are v1): the
 * same alias tables the legacy readers use, applied to the record —
 * deterministic, no data rewrite. The v2 schema validates the lift, so a
 * v1 field with no v2 home fails loudly here.
 */
function liftV1toV2(record: ReturnType<typeof importSolixJson>["records"][number]): IntentRecordV2 {
  return IntentRecordV2Schema.parse({
    ...record,
    // The later key overrides the v1 spread — same field, bumped major.
    schema_version: "2.0.0",
    buyer_stage: mapBuyerStageToV2(record.buyer_stage),
    intent_category: mapIntentCategoryToV2(record.intent_category),
  });
}

/** The full dataset path: Solix JSON → v1 → v2 → v3 records. */
function solixV3Records(): IntentLibraryRecordV3[] {
  const { records, report } = importSolixJson(solixFixture());
  expect(report.failedRows).toEqual([]);
  return records.map((record) => mapIntentRecordV2ToV3(liftV1toV2(record)));
}

const COMPETITORS = ["EcoFlow", "Jackery"];

/** Memoized once per run: the whole dataset path, asserted on first call. */
let cachedRecords: IntentLibraryRecordV3[] | null = null;
function solixRecords(): IntentLibraryRecordV3[] {
  cachedRecords ??= solixV3Records();
  return cachedRecords;
}

describe("v3 golden files — Solix dataset → v3 → export", () => {
  it("imports the whole Solix dataset into schema-valid v3 records", () => {
    const records = solixRecords();
    expect(records).toHaveLength(4); // 5 rows, two merged for the same intent
    for (const record of records) {
      expect(record.schema_version).toBe("3.0.0");
      expect(record.demand.status).toBe("not_requested");
      expect(record.priority.status).toBe("unscored");
    }
  });

  it("YAML export is byte-stable", () => {
    const records = solixRecords();
    expectGolden("v3-solix.golden.yaml", renderV3YamlExport({ records, competitors: COMPETITORS }));
  });

  it("JSON export is byte-stable", () => {
    const records = solixRecords();
    expectGolden("v3-solix.golden.json", renderV3JsonExport({ records }));
  });

  it("CSV export is byte-stable", () => {
    const records = solixRecords();
    expectGolden("v3-solix.golden.csv", renderV3CsvExport({ records }));
  });

  it("re-rendering the same dataset produces identical bytes (determinism)", () => {
    const records = solixRecords();
    const again = solixV3Records();
    expect(renderV3YamlExport({ records: again, competitors: COMPETITORS })).toBe(
      renderV3YamlExport({ records, competitors: COMPETITORS }),
    );
    expect(renderV3JsonExport({ records: again })).toBe(renderV3JsonExport({ records }));
  });

  it("no export contains a bare number without its provenance label (acceptance)", () => {
    const records = solixRecords();
    for (const render of [
      (input: Parameters<typeof renderV3YamlExport>[0]) => renderV3YamlExport(input),
      (input: Parameters<typeof renderV3JsonExport>[0]) => renderV3JsonExport(input),
      (input: Parameters<typeof renderV3CsvExport>[0]) => renderV3CsvExport(input),
    ]) {
      const text = render({ records, competitors: COMPETITORS });
      // Every Visibility value is either the not-measured label or carries
      // its provenance in parentheses; same for Monthly Volume.
      for (const match of text.matchAll(/Visibility: (.+)/g)) {
        expect(match[1]).toMatch(/not measured|\(\w/);
      }
      for (const match of text.matchAll(/Monthly Volume: (.+)/g)) {
        expect(match[1]).toMatch(/not measured|\(\w/);
      }
      // The JSON export's numbers live only inside the demand/measurement
      // blocks whose status/source fields sit beside them (the v3 schema's
      // own invariant, re-asserted on the export).
      for (const record of records) {
        if (record.demand.status === "measured") {
          expect(record.demand.source).toBe("dataforseo_measured");
          expect(record.demand.enrichment_run_id).not.toBeNull();
        } else {
          expect(record.demand.monthly_search_volume).toBeNull();
        }
        if (record.visibility_pct !== null) {
          expect(record.measurement_source).not.toBeNull();
        }
      }
    }
  });
});
