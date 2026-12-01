import type { BuyerStage, IntentCategory, ConfidenceLevel } from "./enums.js";
import type { BuyerStageV2, IntentCategoryV2 } from "./enums-v2.js";
import type { FunnelStage, ReviewStatus } from "./enums-v3.js";
import type { IntentRecordV2 } from "./intent-record-v2.js";
import {
  IntentLibraryRecordV3Schema,
  type IntentLibraryRecordV3,
  type PromptEntry,
} from "./intent-library-record-v3.js";
import { mapBuyerStageToV2, mapIntentCategoryToV2 } from "./legacy-mapping.js";
import { CountryCodeSchema, IntentIdSchema, LanguageCodeSchema } from "./primitives.js";
import { PersonaIdSchema, ScenarioIdSchema } from "./primitives-v2.js";
import { SCHEMA_VERSION_V3 } from "./version.js";

/**
 * Legacy readers for the Intent Library v3 record (correction spec §3:
 * "Add a legacy reader that maps v2 records (and the plugin seed's
 * intent_units) to v3 with priority.status = 'unscored',
 * demand.status = 'not_requested'").
 *
 * Read-time mapping, same discipline as legacy-mapping.ts: no stored data
 * is rewritten, the lossy direction is documented per rule, and mapped
 * records are always validated against the v3 schema before returning — a
 * mapping the schema rejects fails here, never downstream.
 *
 * Legacy sources carry no review lifecycle, no graph anchors, no demand
 * and no priority, so mapped records are conservative:
 *   - priority.status "unscored" with unscored_reason "volume_not_measured"
 *     (volume is scoring input #1 and demand.status is "not_requested");
 *   - demand.status "not_requested" — a v2 record's own monthly_search_volume,
 *     where one exists, is dropped from the v3 view (the v2 record remains
 *     its source; the v3 demand block only carries enrichment-run data);
 *   - review_status "draft" for v2 records (no review state existed);
 *   - merchant_edited false (no edit tracking existed);
 *   - graph anchors minted deterministically from the record's own fields —
 *     labeled, not invented semantics (see the helper tables below).
 */

/** Thrown when a legacy record cannot be represented in v3 without fabricating a required field. */
export class LegacyMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LegacyMappingError";
  }
}

/**
 * Funnel stage derived from the (canonical v2) buyer stage for legacy
 * prompts, which carry no funnel information. Best-effort and lossy:
 * "Acute Trigger"-style phrasing is not derivable from a stage alone, and
 * Expansion has no dedicated funnel stage — both land on use_case_scenario.
 */
export const BUYER_STAGE_V2_TO_FUNNEL_STAGE: Record<BuyerStageV2, FunnelStage> = {
  Awareness: "category_discovery",
  "Problem Discovery": "category_discovery",
  "Solution Research": "use_case_scenario",
  "Vendor Evaluation": "head_to_head_comparison",
  Purchase: "trust_support_purchase_validation",
  Expansion: "use_case_scenario",
};

/** Review status for mapped records. Legacy sources never passed merchant review except a live plugin unit. */
export const REVIEW_STATUS_BY_LEGACY_UNIT_STATUS: Record<
  "draft" | "pending_review" | "active",
  ReviewStatus
> = {
  draft: "draft",
  pending_review: "draft",
  active: "approved",
};

/**
 * Lowercases and collapses a free string into a slug segment for
 * deterministic id minting (persona_id/scenario_id/prompt_id). Empty or
 * stripped-clean inputs become "unknown" so the id patterns still match.
 */
export function legacyIdSlug(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "")
    .slice(0, 100);
  return slug === "" ? "unknown" : slug;
}

/** Mints unique prompt_<slug> ids for one record's prompt texts. */
function mintPromptIds(texts: string[]): string[] {
  const used = new Set<string>();
  return texts.map((text) => {
    let candidate = `prompt_${legacyIdSlug(text)}`;
    let n = 2;
    while (used.has(candidate)) {
      candidate = `prompt_${legacyIdSlug(text)}_${n}`;
      n += 1;
    }
    used.add(candidate);
    return candidate;
  });
}

/** A plugin intent_units row (+ its intent_prompts rows) in the shape the legacy reader maps. */
export interface LegacyIntentUnitInput {
  /** Free-form plugin row id; minted into the int_<slug> namespace when it does not already match. */
  intent_id: string;
  intent_version: number;
  scope: "brand" | "product";
  intent_name: string;
  /** v1 vocabulary — the plugin contracts import the v1 enums (finding: plugin data stuck a major behind). */
  buyer_stage: BuyerStage;
  intent_category: IntentCategory;
  persona: string;
  pain_point: string;
  status: "draft" | "pending_review" | "active";
  confidence: ConfidenceLevel;
  evidence_urls: string[];
  /** intent_prompts rows for the unit; a unit with none cannot be represented in v3. */
  prompts?: { prompt_text: string; is_primary: boolean }[];
}

/** Market context the plugin row does not carry; the caller supplies it rather than the mapper inventing it. */
export interface LegacyIntentUnitMarket {
  brand_id: string;
  country: string;
  language: string;
}

/**
 * Read-time mapping of a stored v2 record onto the v3 library record.
 * Throws LegacyMappingError when the v2 record omits persona or pain_point
 * (v3 requires both; inventing one would fabricate buyer context).
 */
export function mapIntentRecordV2ToV3(record: IntentRecordV2): IntentLibraryRecordV3 {
  if (record.persona === undefined || record.pain_point === undefined) {
    throw new LegacyMappingError(
      `v2 record ${record.intent_id} omits persona or pain_point; v3 requires both and the mapper does not fabricate buyer context`,
    );
  }
  return mapToV3(
    {
      intent_id: record.intent_id,
      scenario_slug: legacyIdSlug(record.intent_id.replace(/^int_/, "")),
      intent_version: record.intent_version,
      scope: record.scope,
      intent_name: record.intent_name,
      buyer_stage_v2: record.buyer_stage,
      intent_category_v2: record.intent_category,
      persona: record.persona,
      pain_point: record.pain_point,
      confidence: record.confidence,
      evidence_urls: record.evidence_urls,
      prompt_texts: record.prompts,
      review_status: "draft",
      generation_method: record.generation_method,
      generation_model: record.generation_model,
      generated_at: record.generated_at,
      measurement_status: record.measurement_status,
      measurement_source: record.measurement_source,
      measurement_provenance: record.measurement_provenance,
      visibility_pct: record.visibility_pct,
      opportunity_type: record.opportunity_type,
      recommended_content_angle: record.recommended_content,
      recommended_cta: record.recommended_cta,
      sku_ids: record.sku_ids,
      country: record.country,
      language: record.language,
      brand_id: record.brand_id,
    },
    record.persona,
  );
}

/**
 * Read-time mapping of a plugin intent_units row onto the v3 library
 * record. The v1 enum values map through the same alias tables the
 * importer uses (legacy-mapping.ts); the caller supplies the market
 * context the row does not carry.
 */
export function mapLegacyIntentUnitToV3(
  unit: LegacyIntentUnitInput,
  market: LegacyIntentUnitMarket,
): IntentLibraryRecordV3 {
  // The source id is minted into the int_<slug> namespace as-is — stripping a
  // leading "intent_" would collapse distinct rows onto the same v3 id.
  const intentId = IntentIdSchema.safeParse(unit.intent_id).success
    ? unit.intent_id
    : `int_legacy_${legacyIdSlug(unit.intent_id)}`;
  return mapToV3(
    {
      intent_id: intentId,
      scenario_slug: legacyIdSlug(unit.intent_id.replace(/^int_/, "").replace(/^intent_/, "")),
      intent_version: unit.intent_version,
      scope: unit.scope,
      intent_name: unit.intent_name,
      buyer_stage_v2: mapBuyerStageToV2(unit.buyer_stage),
      intent_category_v2: mapIntentCategoryToV2(unit.intent_category),
      persona: unit.persona,
      pain_point: unit.pain_point,
      confidence: unit.confidence,
      evidence_urls: unit.evidence_urls,
      prompt_texts: (unit.prompts ?? []).map((p) => p.prompt_text),
      review_status: REVIEW_STATUS_BY_LEGACY_UNIT_STATUS[unit.status],
      generation_method: "imported",
      generation_model: undefined,
      generated_at: undefined,
      measurement_status: "not_measured",
      measurement_source: null,
      measurement_provenance: undefined,
      visibility_pct: null,
      opportunity_type: undefined,
      recommended_content_angle: undefined,
      recommended_cta: undefined,
      sku_ids: [],
      country: market.country,
      language: market.language,
      brand_id: market.brand_id,
    },
    unit.persona,
  );
}

interface LegacyFields {
  intent_id: string;
  /** Slug for the minted scenario anchor, computed from the SOURCE id before any namespace minting. */
  scenario_slug: string;
  intent_version: number;
  scope: "brand" | "product";
  intent_name: string;
  buyer_stage_v2: BuyerStageV2;
  intent_category_v2: IntentCategoryV2;
  persona: string;
  pain_point: string;
  confidence: ConfidenceLevel;
  evidence_urls: string[];
  prompt_texts: string[];
  review_status: ReviewStatus;
  generation_method: "llm_with_page_evidence" | "deterministic_extraction" | "imported";
  generation_model: string | undefined;
  generated_at: string | undefined;
  measurement_status: "not_measured" | "imported" | "simulated" | "measured";
  measurement_source: string | null;
  measurement_provenance:
    | { source: string; model_id: string; date_range: { from: string; to: string } }
    | undefined;
  visibility_pct: number | null;
  opportunity_type: "hypothesis" | undefined;
  recommended_content_angle: string | undefined;
  recommended_cta: string | undefined;
  sku_ids: string[];
  country: string;
  language: string;
  brand_id: string;
}

/** Shared body of both readers; mints the v3-only fields legacy sources cannot carry. */
function mapToV3(fields: LegacyFields, persona: string): IntentLibraryRecordV3 {
  if (fields.prompt_texts.length === 0) {
    throw new LegacyMappingError(
      `legacy record ${fields.intent_id} carries no prompts; v3 requires at least one and the mapper does not fabricate buyer voice`,
    );
  }
  const promptIds = mintPromptIds(fields.prompt_texts);
  const prompts: PromptEntry[] = fields.prompt_texts.map((text, index) => ({
    prompt_id: promptIds[index]!,
    text,
    funnel_stage: BUYER_STAGE_V2_TO_FUNNEL_STAGE[fields.buyer_stage_v2],
    // Legacy prompts carry no branding flag; conservatively unbranded.
    branded: false,
    language: fields.language,
  }));

  const record = {
    schema_version: SCHEMA_VERSION_V3,
    intent_id: fields.intent_id,
    intent_version: fields.intent_version,
    scope: fields.scope,
    brand_id: fields.brand_id,
    intent_name: fields.intent_name,
    // Graph anchors minted from the record's own fields — deterministic,
    // resolvable-in-principle ids; no graph resolution is claimed.
    persona_id: PersonaIdSchema.parse(`persona_${legacyIdSlug(persona)}`),
    scenario_id: ScenarioIdSchema.parse(`scenario_legacy_${fields.scenario_slug}`),
    // Best-effort, lossy scenario typing: a legacy record's comparison
    // posture is visible in its stage/category, nothing else is. Legacy
    // data never yields "acute_trigger".
    scenario_type: (fields.buyer_stage_v2 === "Vendor Evaluation" ||
    fields.intent_category_v2 === "Vendor Comparison"
      ? "final_shelf_comparison"
      : "daily_pain") as "final_shelf_comparison" | "daily_pain",
    buyer_stage: fields.buyer_stage_v2,
    intent_category: fields.intent_category_v2,
    persona,
    pain_point: fields.pain_point,
    country: CountryCodeSchema.parse(fields.country),
    language: LanguageCodeSchema.parse(fields.language),
    prompts,
    // Labeled absence: legacy records carried no content recommendation or
    // carried it as free v2 strings; the fallback names the gap instead of
    // inventing content. When a v2 recommended_content/recommended_cta
    // exists it maps into angle/recommended_cta; required_proof never
    // existed before v3.
    recommended_content: {
      angle: fields.recommended_content_angle ?? "not specified in the legacy record",
      required_proof: "not specified in the legacy record",
      recommended_cta: fields.recommended_cta ?? "not specified in the legacy record",
    },
    landing_urls: [],
    sku_ids: fields.sku_ids,
    evidence_urls: fields.evidence_urls,
    generation_method: fields.generation_method,
    generation_model: fields.generation_model,
    measurement_status: fields.measurement_status,
    measurement_source: fields.measurement_source,
    measurement_provenance: fields.measurement_provenance,
    visibility_pct: fields.visibility_pct,
    confidence: fields.confidence,
    opportunity_type: fields.opportunity_type,
    demand: {
      keywords: [],
      monthly_search_volume: null,
      cpc: null,
      competition: null,
      status: "not_requested",
      source: null,
      enrichment_run_id: null,
      enrichment_version: null,
    },
    priority: {
      tier: null,
      volume_tier: null,
      fit_score: null,
      void_rate_pct: null,
      status: "unscored",
      unscored_reason: "volume_not_measured",
    },
    review_status: fields.review_status,
    merchant_edited: false,
    generated_at: fields.generated_at,
  };

  return IntentLibraryRecordV3Schema.parse(record);
}
