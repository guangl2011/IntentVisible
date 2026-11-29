/**
 * The plugin Marketing Map graph (Phase I): the four-column board shape —
 * User Persona → Use Scenario → Search Intent → Optimization Unit — with
 * every node field the board renders (tryaivisible /marketing reference).
 *
 * This is the plugin's own presentational graph, not the pipeline v2
 * MarketingGraph (core-schema): the board's columns bind personas →
 * scenarios → intents → landing-page optimization units, which the v2
 * graph (brand/competitor-centric, Gate 1 artifact) does not model. The
 * node vocabulary mirrors the v2 conventions though: Zod-validated on
 * both write and read, every node carrying data_mode + provenance, and
 * derived fields (optimization status) never authored.
 */

import { z } from "zod";

import { MARKETING_MAP_PROVENANCES } from "@intentvisible/plugin-schema";

/** Phase I maps are LLM-derived structure from the KB — never measured. */
export const MARKETING_MAP_DATA_MODES = ["llm_simulated"] as const;

/** The three status banners the Optimization Unit column renders. */
export const OPTIMIZATION_UNIT_STATUSES = [
  "needs_urgent_optimization",
  "needs_optimization",
  "performing_well",
] as const;

export type OptimizationUnitStatus = (typeof OPTIMIZATION_UNIT_STATUSES)[number];

export type PersonaNode = z.output<typeof PersonaNodeSchema>;
export type ScenarioNode = z.output<typeof ScenarioNodeSchema>;
export type SearchIntentNode = z.output<typeof SearchIntentNodeSchema>;
export type OptimizationUnitNode = z.output<typeof OptimizationUnitNodeSchema>;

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

export const OptimizationUnitNodeSchema = z.strictObject({
  unit_id: z.string().min(1).max(200),
  intent_id: z.string().min(1).max(200),
  /** The landing page the unit monitors — the site root when the KB names none. */
  landing_page_url: z.string().min(1).max(2000),
  /**
   * Phase I simulated visibility share (0–100): how visible the page is
   * for the intent's prompts. Never a measurement, never a forecast —
   * the board labels it simulated (common.dataModeSimulated).
   */
  visibility_pct: z.number().min(0).max(100),
  /** Phase I simulated count of prompts the intent tracks. */
  prompt_count: z.number().int().min(0),
  /** Phase I simulated count of supporting articles on the page. */
  articles_count: z.number().int().min(0),
  /** Derived from visibility_pct — never authored (deriveOptimizationStatus). */
  status: z.enum(OPTIMIZATION_UNIT_STATUSES),
  data_mode: z.enum(MARKETING_MAP_DATA_MODES),
  provenance: z.enum(MARKETING_MAP_PROVENANCES),
});

/**
 * Status bands, deterministic: a page barely visible for its intent needs
 * urgent work, a mid-band page needs optimization, a visible page performs.
 * The single source for both the generator and the tests.
 */
export const URGENT_VISIBILITY_BELOW_PCT = 25;
export const NEEDS_WORK_VISIBILITY_BELOW_PCT = 60;

export function deriveOptimizationStatus(visibilityPct: number): OptimizationUnitStatus {
  if (visibilityPct < URGENT_VISIBILITY_BELOW_PCT) {
    return "needs_urgent_optimization";
  }
  if (visibilityPct < NEEDS_WORK_VISIBILITY_BELOW_PCT) {
    return "needs_optimization";
  }
  return "performing_well";
}

export const MarketingMapGraphSchema = z
  .strictObject({
    schema_version: z.literal("1.0.0"),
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
    optimization_units: z.array(OptimizationUnitNodeSchema).max(100),
  })
  .superRefine((graph, ctx) => {
    // Every column's edges must resolve — a dangling reference is a
    // generation bug, not a rendering concern.
    const personaIds = new Set(graph.personas.map((persona) => persona.persona_id));
    const scenarioIds = new Set(graph.scenarios.map((scenario) => scenario.scenario_id));
    const intentIds = new Set(graph.intents.map((intent) => intent.intent_id));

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
    graph.optimization_units.forEach((unit, index) => {
      if (!intentIds.has(unit.intent_id)) {
        ctx.addIssue({
          code: "custom",
          path: ["optimization_units", index, "intent_id"],
          message: `optimization unit references unknown intent_id ${unit.intent_id}`,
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
    assertUnique(graph.optimization_units.map((u) => u.unit_id), ["optimization_units"]);
  });

export type MarketingMapGraph = z.output<typeof MarketingMapGraphSchema>;
