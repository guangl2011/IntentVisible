/**
 * v3 renderers (correction spec §4 T7): the Intent Library record
 * (`IntentLibraryRecordV3`) rendered for downstream GEO consumers.
 *
 * Three deterministic projections of the same records — no LLM, no
 * network, no I/O, no recomputation:
 *   - YAML per docs/skills/references/psi-framework.md §3: one record
 *     per prompt, `Visibility`/`Monthly Volume` printed WITH their
 *     provenance or as "not measured" — never a bare number (spec §2
 *     principle 3, the T7 acceptance rule).
 *   - JSON per plan §4.1: the canonical v3 records themselves — the
 *     plan's example record fields (intent_id, scope, buyer_stage,
 *     intent_category, persona, pain_point, prompts, recommended
 *     content, evidence_urls, measurement_status, visibility_pct,
 *     confidence) are all carried by the v3 record, so the export is
 *     the records' serialization, not a re-projection that could drift.
 *   - CSV: the PSI §3 fields flattened, one row per prompt (RFC 4180).
 *
 * The measured-or-absent rule is structural here: Visibility and
 * Monthly Volume are rendered only through the provenance-labeling
 * helpers, whose every output either carries its provenance in
 * parentheses or is the "not measured" label. A bare number cannot be
 * emitted without bypassing the type.
 *
 * Legacy honesty: records mapped from v2/legacy sources carry
 * `demand.status = "not_requested"` (correction spec §3 locked
 * decision) — the source record keeps any historical volume, but the
 * v3 demand block only carries enrichment-run data, so the export
 * prints "not measured (not_requested)" for them.
 */

import { z } from "zod";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { IntentLibraryRecordV3 } from "@intentvisible/core-schema";
import { IntentLibraryRecordV3Schema, SCHEMA_VERSION_V3 } from "@intentvisible/core-schema";

import { formatVisibilityPct } from "./build.js";
import { LibInputError, LibValidationError } from "./errors.js";

/** Spec name stamped on every v3 export so consumers can pin the contract. */
export const V3_EXPORT_SPEC_NAME = "Buyer Intent Library Export v3";

/** The label every unmeasured Visibility/Monthly Volume renders as. */
export const NOT_MEASURED_LABEL = "not measured";

/** Renderer input: stored library records only. */
export interface V3ExportInput {
  records: readonly IntentLibraryRecordV3[];
  /**
   * Competitor names for the PSI §3 Competitor Benchmarks field — the
   * v3 record does not carry competitors (they live in the pinned
   * Marketing Graph), so the caller pins them at export time. Unranked.
   */
  competitors?: readonly string[];
  /**
   * The brand's human display name (FIX-8) — the graph's FIX-7
   * `brand_name`. When omitted the export falls back to the records'
   * `brand_id`: honest, but a raw id where a label exists.
   */
  brandName?: string;
  /**
   * Scenario descriptions by scenario_id (FIX-8) — from the pinned
   * Marketing Graph's scenario nodes. A record whose id is absent here
   * (legacy imports mint ids no graph carries) renders its id with the
   * legacy fallback label, never an invented sentence.
   */
  scenarioDescriptions?: Readonly<Record<string, string>>;
}

/** One PSI §3 prompt record — every measured value carries its provenance inline. */
export interface V3YamlRecord {
  Prompt: string;
  Visibility: string;
  "Monthly Volume": string;
  "Buyer Stage": string;
  "Intent Category": string;
  "Pain Point": string;
  Persona: string;
  "Scenario Context": string;
  "Funnel Stage": string;
  Language: string;
  /** The prompt's branded-detection flag (gotcha #1 status, FIX-8). */
  Branded: boolean;
  Country: string;
  Brand: string;
  "Competitor Benchmarks": string[];
  Source: string;
  Date: string;
  Priority: string;
  "Recommended Content Strategy": {
    Angle: string;
    "Required Proof": string;
    "Recommended CTA": string;
  };
}

export interface V3YamlExport {
  export_spec: typeof V3_EXPORT_SPEC_NAME;
  schema_version: typeof SCHEMA_VERSION_V3;
  /** The library's brand id; null for an empty library. */
  brand: string | null;
  competitors: string[];
  record_count: number;
  records: V3YamlRecord[];
}

export const V3_YamlRecordSchema = z.strictObject({
  Prompt: z.string().min(1),
  /** `84% (measured: Visible GEO panel)` or `not measured` — never a bare number. */
  Visibility: z.string().min(1),
  /** `1220 (dataforseo_measured, enrichment run … v1)` or `not measured (…)`. */
  "Monthly Volume": z.string().min(1),
  "Buyer Stage": z.string().min(1),
  "Intent Category": z.string().min(1),
  "Pain Point": z.string().min(1),
  Persona: z.string().min(1),
  "Scenario Context": z.string().min(1),
  "Funnel Stage": z.string().min(1),
  Language: z.string().min(1),
  Branded: z.boolean(),
  Country: z.string().min(1),
  Brand: z.string().min(1),
  "Competitor Benchmarks": z.array(z.string()),
  Source: z.string().min(1),
  Date: z.string().min(1),
  Priority: z.string().min(1),
  "Recommended Content Strategy": z.strictObject({
    Angle: z.string().min(1),
    "Required Proof": z.string().min(1),
    "Recommended CTA": z.string().min(1),
  }),
});

export const V3_YamlExportSchema = z.strictObject({
  export_spec: z.string().min(1),
  schema_version: z.string().min(1),
  brand: z.string().nullable(),
  competitors: z.array(z.string()),
  record_count: z.number().int().min(0),
  records: z.array(V3_YamlRecordSchema),
});

export type V3ParsedYamlExport = z.output<typeof V3_YamlExportSchema>;

/** The plan §4.1 JSON export envelope: the canonical v3 records, verbatim. */
export interface V3JsonExport {
  export_spec: typeof V3_EXPORT_SPEC_NAME;
  schema_version: typeof SCHEMA_VERSION_V3;
  brand_id: string | null;
  count: number;
  records: IntentLibraryRecordV3[];
}

/** The provenance label for a visibility measurement, or "not measured". */
export function visibilityWithProvenance(record: IntentLibraryRecordV3): string {
  if (record.measurement_status === "not_measured" || record.visibility_pct === null) {
    return NOT_MEASURED_LABEL;
  }
  const source =
    record.measurement_provenance?.source ?? record.measurement_source ?? "unknown source";
  // simulated | measured | imported — the label names what actually happened.
  return `${formatVisibilityPct(record.visibility_pct)} (${record.measurement_status}: ${source})`;
}

/** The provenance label for the measured search volume, or "not measured (reason)". */
export function monthlyVolumeWithProvenance(record: IntentLibraryRecordV3): string {
  const demand = record.demand;
  const run =
    demand.enrichment_run_id !== null
      ? `, enrichment run ${demand.enrichment_run_id} v${demand.enrichment_version}`
      : "";
  if (demand.status === "measured" && demand.monthly_search_volume !== null) {
    return `${demand.monthly_search_volume} (${demand.source}${run})`;
  }
  if (demand.status === "no_data") {
    return `not measured (no_data${run ? ` — enrichment run ${demand.enrichment_run_id} v${demand.enrichment_version}` : ""})`;
  }
  return "not measured (not_requested)";
}

/** `S`, `A`, `B`, or `Unscored (reason)` — a tier is never guessed here. */
export function priorityLabel(record: IntentLibraryRecordV3): string {
  if (record.priority.status === "scored" && record.priority.tier !== null) {
    return record.priority.tier;
  }
  return `Unscored (${record.priority.unscored_reason ?? "unscored"})`;
}

/** The visibility measuring system (PSI §3 Source), or "not measured". */
function sourceLabel(record: IntentLibraryRecordV3): string {
  return record.measurement_source ?? NOT_MEASURED_LABEL;
}

/** The measurement date (PSI §3 Date), or "not measured" — never the generation time. */
function measurementDate(record: IntentLibraryRecordV3): string {
  const to = record.measurement_provenance?.date_range.to;
  return to === undefined ? NOT_MEASURED_LABEL : to.slice(0, 10);
}

/**
 * The scenario's situation sentence (FIX-8): the pinned graph scenario's
 * own description — `"<type>: <description>"` — resolved through the
 * caller-supplied lookup. A legacy record's minted id resolves to no
 * graph scenario, so it prints its id with the legacy label instead of
 * an invented sentence.
 */
function scenarioContextLabel(
  record: IntentLibraryRecordV3,
  descriptions: Readonly<Record<string, string>>,
): string {
  const description = descriptions[record.scenario_id];
  if (description === undefined) {
    return `${record.scenario_id} (${record.scenario_type}) (legacy — no scenario description)`;
  }
  return `${record.scenario_type}: ${description}`;
}

/**
 * Pure projection of the library records onto the PSI §3 YAML view.
 * Records sort by intent_id, prompts by prompt_id — the same records
 * always render to the same bytes.
 */
export function toV3YamlView(input: V3ExportInput): V3YamlExport {
  const records = [...input.records].sort((a, b) => (a.intent_id < b.intent_id ? -1 : 1));
  const brands = [...new Set(records.map((record) => record.brand_id))];
  if (brands.length > 1) {
    throw new LibInputError(
      `a v3 export is one brand's library; found: ${brands.sort().join(", ")}`,
    );
  }
  const descriptions = input.scenarioDescriptions ?? {};
  const view: V3YamlExport = {
    export_spec: V3_EXPORT_SPEC_NAME,
    schema_version: SCHEMA_VERSION_V3,
    brand: brands[0] ?? null,
    competitors: [...(input.competitors ?? [])],
    record_count: 0,
    records: [],
  };
  for (const record of records) {
    const prompts = [...record.prompts].sort((a, b) => (a.prompt_id < b.prompt_id ? -1 : 1));
    for (const prompt of prompts) {
      view.records.push({
        Prompt: prompt.text,
        Visibility: visibilityWithProvenance(record),
        "Monthly Volume": monthlyVolumeWithProvenance(record),
        "Buyer Stage": record.buyer_stage,
        "Intent Category": record.intent_category,
        "Pain Point": record.pain_point,
        Persona: record.persona,
        "Scenario Context": scenarioContextLabel(record, descriptions),
        "Funnel Stage": prompt.funnel_stage,
        Language: prompt.language,
        Branded: prompt.branded,
        Country: record.country,
        Brand: input.brandName ?? record.brand_id,
        "Competitor Benchmarks": [...view.competitors],
        Source: sourceLabel(record),
        Date: measurementDate(record),
        Priority: priorityLabel(record),
        "Recommended Content Strategy": {
          Angle: record.recommended_content.angle,
          "Required Proof": record.recommended_content.required_proof,
          "Recommended CTA": record.recommended_content.recommended_cta,
        },
      });
    }
  }
  view.record_count = view.records.length;
  return view;
}

/** Render the machine YAML export: header block first, then one record per prompt. */
export function renderV3YamlExport(input: V3ExportInput): string {
  // lineWidth 0: never fold a prompt line — prompt wording is preserved verbatim.
  return stringifyYaml(toV3YamlView(input), { lineWidth: 0 });
}

/** The plan §4.1 JSON view: the canonical v3 records, verbatim. */
export function toV3JsonView(input: V3ExportInput): V3JsonExport {
  const records = [...input.records].sort((a, b) => (a.intent_id < b.intent_id ? -1 : 1));
  const brands = [...new Set(records.map((record) => record.brand_id))];
  if (brands.length > 1) {
    throw new LibInputError(
      `a v3 export is one brand's library; found: ${brands.sort().join(", ")}`,
    );
  }
  return {
    export_spec: V3_EXPORT_SPEC_NAME,
    schema_version: SCHEMA_VERSION_V3,
    brand_id: brands[0] ?? null,
    count: records.length,
    records,
  };
}

/** Render the JSON export (plan §4.1): stable 2-space serialization, newline-terminated. */
export function renderV3JsonExport(input: V3ExportInput): string {
  return `${JSON.stringify(toV3JsonView(input), null, 2)}\n`;
}

const V3_CSV_COLUMNS = [
  "Prompt",
  "Visibility",
  "Monthly Volume",
  "Buyer Stage",
  "Intent Category",
  "Pain Point",
  "Persona",
  "Scenario Context",
  "Funnel Stage",
  "Language",
  "Branded",
  "Country",
  "Brand",
  "Competitor Benchmarks",
  "Source",
  "Date",
  "Priority",
  "Recommended Angle",
  "Required Proof",
  "Recommended CTA",
] as const;

/** RFC 4180 field escaping: quote when the field carries a comma, quote, or newline. */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Render the CSV export: the PSI §3 fields flattened, one row per prompt (RFC 4180, CRLF). */
export function renderV3CsvExport(input: V3ExportInput): string {
  const view = toV3YamlView(input);
  const rows = view.records.map((record) => [
    record.Prompt,
    record.Visibility,
    record["Monthly Volume"],
    record["Buyer Stage"],
    record["Intent Category"],
    record["Pain Point"],
    record.Persona,
    record["Scenario Context"],
    record["Funnel Stage"],
    record.Language,
    record.Branded ? "true" : "false",
    record.Country,
    record.Brand,
    record["Competitor Benchmarks"].join("; "),
    record.Source,
    record.Date,
    record.Priority,
    record["Recommended Content Strategy"].Angle,
    record["Recommended Content Strategy"]["Required Proof"],
    record["Recommended Content Strategy"]["Recommended CTA"],
  ]);
  return (
    [V3_CSV_COLUMNS, ...rows]
      .map((row) => row.map(csvField).join(","))
      .join("\r\n") + "\r\n"
  );
}

/**
 * Parse and validate a machine YAML v3 export. An export whose header is
 * missing (or whose spec name differs) fails here — the export is
 * rejected, never silently accepted.
 */
export function parseV3YamlExport(text: string): V3ParsedYamlExport {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (error) {
    throw new LibValidationError(`v3 export is not parseable YAML: ${String(error)}`);
  }
  if (parsed !== null && typeof parsed === "object" && "export_spec" in parsed) {
    const spec = (parsed as { export_spec: unknown }).export_spec;
    if (spec !== V3_EXPORT_SPEC_NAME) {
      throw new LibValidationError(
        `v3 export carries export_spec ${JSON.stringify(spec)}, expected ${JSON.stringify(V3_EXPORT_SPEC_NAME)}`,
      );
    }
  } else {
    throw new LibValidationError("v3 export is missing its export_spec header");
  }
  const result = V3_YamlExportSchema.safeParse(parsed);
  if (!result.success) {
    throw new LibValidationError(
      `export fails v3 conformance: ${result.error.issues
        .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
        .join("; ")}`,
    );
  }
  return result.data;
}

/**
 * Parse and validate a JSON v3 export: the envelope is checked and every
 * record is validated against the canonical v3 schema — a hand-edited
 * export that drops a provenance rule fails here, never downstream.
 */
export function parseV3JsonExport(text: string): V3JsonExport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new LibValidationError(`v3 export is not parseable JSON: ${String(error)}`);
  }
  if (typeof parsed !== "object" || parsed === null || !("export_spec" in parsed)) {
    throw new LibValidationError("v3 export is missing its export_spec header");
  }
  const spec = (parsed as { export_spec: unknown }).export_spec;
  if (spec !== V3_EXPORT_SPEC_NAME) {
    throw new LibValidationError(
      `v3 export carries export_spec ${JSON.stringify(spec)}, expected ${JSON.stringify(V3_EXPORT_SPEC_NAME)}`,
    );
  }
  const envelope = parsed as { records?: unknown; brand_id?: unknown; count?: unknown };
  if (!Array.isArray(envelope.records)) {
    throw new LibValidationError("v3 export carries no records array");
  }
  const records = envelope.records.map((record) => IntentLibraryRecordV3Schema.parse(record));
  return {
    export_spec: V3_EXPORT_SPEC_NAME,
    schema_version: SCHEMA_VERSION_V3,
    brand_id: envelope.brand_id === null ? null : z.string().parse(envelope.brand_id),
    count: z.number().int().parse(envelope.count),
    records,
  };
}
