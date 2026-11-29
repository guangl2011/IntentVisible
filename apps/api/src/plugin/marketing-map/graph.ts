/**
 * The plugin Marketing Map graph (Phase I): the three-column board shape —
 * User Persona → Use Scenario → Search Intent — with every node field the
 * board renders (tryaivisible /marketing reference).
 *
 * This is the plugin's own presentational graph, not the pipeline v2
 * MarketingGraph (core-schema): the board's columns bind personas →
 * scenarios → intents, which the v2 graph (brand/competitor-centric,
 * Gate 1 artifact) does not model. The node vocabulary mirrors the v2
 * conventions though: Zod-validated on both write and read, every node
 * carrying data_mode + provenance.
 *
 * v1 → v2 migration (in place at read and write): schema 1.0.0 graphs
 * carried a fourth optimization_units column; the preprocess below strips
 * it and re-stamps 2.0.0, so a stored v1 map reads as a valid v2 graph —
 * no crash, no unknown-key rejection, no rewrite of the stored row.
 */

import { z } from "zod";

import { MARKETING_MAP_PROVENANCES } from "@intentvisible/plugin-schema";

/** Phase I maps are LLM-derived structure from the KB — never measured. */
export const MARKETING_MAP_DATA_MODES = ["llm_simulated"] as const;

/** The wire schema version derived maps carry. */
export const MARKETING_MAP_SCHEMA_VERSION = "2.0.0";

/** The retired schema version whose stored graphs the preprocess migrates. */
export const MARKETING_MAP_SCHEMA_VERSION_V1 = "1.0.0";

export type PersonaNode = z.output<typeof PersonaNodeSchema>;
export type ScenarioNode = z.output<typeof ScenarioNodeSchema>;
export type SearchIntentNode = z.output<typeof SearchIntentNodeSchema>;

const NonEmpty = z.string().min(1).max(500);
const OptionalField = z.string().max(500).optional();

export const PersonaNodeSchema = z.strictObject({
  persona_id: z.string().min(1).max(200),
  name: NonEmpty,
  /** The role the persona plays relative to the product. */
  core_role: NonEmpty,
  /** The worry that drives the purchase — Phase I: derived from KB constraints. */
  anxiety: OptionalField,
  primary_focus: OptionalField,
  cognition_level: OptionalField,
  price_sensitivity: OptionalField,
  data_mode: z.enum(MARKETING_MAP_DATA_MODES),
  provenance: z.enum(MARKETING_MAP_PROVENANCES),
});

export const ScenarioNodeSchema = z.strictObject({
  scenario_id: z.string().min(1).max(200),
  persona_id: z.string().min(1).max(200),
  name: NonEmpty,
  key_constraint: OptionalField,
  decision_window: OptionalField,
  use_environment: OptionalField,
  trigger_situation: OptionalField,
  data_mode: z.enum(MARKETING_MAP_DATA_MODES),
  provenance: z.enum(MARKETING_MAP_PROVENANCES),
});

export const SearchIntentNodeSchema = z.strictObject({
  intent_id: z.string().min(1).max(200),
  scenario_id: z.string().min(1).max(200),
  name: NonEmpty,
  core_need: NonEmpty,
  intent_type: OptionalField,
  purchase_intent: OptionalField,
  implicit_comparison: OptionalField,
  expected_answer_format: OptionalField,
  data_mode: z.enum(MARKETING_MAP_DATA_MODES),
  provenance: z.enum(MARKETING_MAP_PROVENANCES),
});

/**
 * v1 → v2 in-place migration: a stored 1.0.0 graph keeps its three node
 * columns but drops the retired optimization_units array and is re-stamped
 * 2.0.0. Applied on every read and write so old rows parse as valid v2 —
 * the board never sees a fourth column and nothing crashes on old data.
 */
export function migrateV1Graph(raw: unknown): unknown {
  if (
    typeof raw !== "object" ||
    raw === null ||
    (raw as { schema_version?: unknown }).schema_version !== MARKETING_MAP_SCHEMA_VERSION_V1
  ) {
    return raw;
  }
  const legacy = { ...(raw as Record<string, unknown>) };
  delete legacy.optimization_units;
  return { ...legacy, schema_version: MARKETING_MAP_SCHEMA_VERSION };
}

const MarketingMapGraphV2Schema = z
  .strictObject({
    schema_version: z.literal(MARKETING_MAP_SCHEMA_VERSION),
    shop_id: z.string().min(1).max(200),
    /** The Brand Knowledge base row this map was derived from. */
    kb_id: z.string().min(1).max(200),
    kb_version: z.number().int().min(1),
    map_version: z.number().int().min(1),
    provenance: z.enum(MARKETING_MAP_PROVENANCES),
    data_mode: z.enum(MARKETING_MAP_DATA_MODES),
    generated_at: z.string().min(1).max(40),
    personas: z.array(PersonaNodeSchema).min(0).max(10),
    scenarios: z.array(ScenarioNodeSchema).max(30),
    intents: z.array(SearchIntentNodeSchema).max(100),
  })
  .superRefine((graph, ctx) => {
    // Every column's edges must resolve — a dangling reference is a
    // generation bug, not a rendering concern.
    const personaIds = new Set(graph.personas.map((persona) => persona.persona_id));
    const scenarioIds = new Set(graph.scenarios.map((scenario) => scenario.scenario_id));

    graph.scenarios.forEach((scenario, index) => {
      if (!personaIds.has(scenario.persona_id)) {
        ctx.addIssue({
          code: "custom",
          path: ["scenarios", index, "persona_id"],
          message: `scenario references unknown persona_id ${scenario.persona_id}`,
        });
      }
    });
    graph.intents.forEach((intent, index) => {
      if (!scenarioIds.has(intent.scenario_id)) {
        ctx.addIssue({
          code: "custom",
          path: ["intents", index, "scenario_id"],
          message: `intent references unknown scenario_id ${intent.scenario_id}`,
        });
      }
    });

    // One node per id within each column.
    const assertUnique = (values: string[], path: (string | number)[]): void => {
      if (new Set(values).size !== values.length) {
        ctx.addIssue({ code: "custom", path, message: "node ids must be unique within a column" });
      }
    };
    assertUnique(graph.personas.map((p) => p.persona_id), ["personas"]);
    assertUnique(graph.scenarios.map((s) => s.scenario_id), ["scenarios"]);
    assertUnique(graph.intents.map((i) => i.intent_id), ["intents"]);
  });

export const MarketingMapGraphSchema = z.preprocess(
  migrateV1Graph,
  MarketingMapGraphV2Schema,
);

export type MarketingMapGraph = z.output<typeof MarketingMapGraphSchema>;
