import { z } from "zod";

import {
  BUYER_STAGES_V2,
  DEMAND_TIERS,
  INTENT_CATEGORIES_V2,
  MEASUREMENT_STATUSES_V2,
  PRIORITY_TIERS,
  SCENARIO_TYPES,
} from "./enums-v2.js";
import { DEMAND_STATUSES, FUNNEL_STAGES, PRIORITY_STATUSES, REVIEW_STATUSES } from "./enums-v3.js";
import { MeasurementProvenanceSchema } from "./intent-record-v2.js";
import {
  BrandIdSchema,
  CountryCodeSchema,
  EvidenceUrlsSchema,
  IntentIdSchema,
  IsoDateTimeSchema,
  LanguageCodeSchema,
  SkuIdSchema,
  UrlSchema,
} from "./primitives.js";
import { PersonaIdSchema, PromptIdSchema, ScenarioIdSchema } from "./primitives-v2.js";
import { SchemaVersionV3Schema } from "./primitives-v3.js";

/**
 * Canonical Intent Library record, v3 (correction spec §3,
 * docs/spec/intent-library-correction-spec.md): the v2 record's fields
 * under the library's review lifecycle, with the F6 coupling removed —
 * `monthly_search_volume` moves out of the record into the `demand` block,
 * because measurement_status describes AI VISIBILITY, and search volume is
 * an independent measurement. The v2 not_measured⇒volume-null rule stays
 * v2-only; v3's measurement_status/visibility_pct describe visibility only.
 *
 * Where a v2 record was written by the pipeline's lib publish and never
 * reviewed, a v3 record is the library's unit of merchant review
 * (review_status, merchant_edited) and of downstream consumption: every
 * Library surface (Buyer Intent Report, Marketing Map view, Product
 * Landing Pages, site-visibility prompt reads) reads this one record.
 *
 * Invariants carried forward and new:
 *   - visibility (v2 family, minus volume): a `not_measured` record carries
 *     no visibility values and no measurement provenance; a
 *     `simulated`/`measured` record always carries its provenance and a
 *     non-null visibility — a number without its provenance fails
 *     validation, never downstream.
 *   - demand: `measured` requires a non-null volume, the dataforseo source
 *     label and the enrichment run id + version; any other status requires
 *     a null volume — missing demand is null + status, rendered "not
 *     measured", never 0 and never an LLM number.
 *   - priority: `tier` is derived only by intent-engine's
 *     derivePriorityTier (Stage A.4) — producers never author it. A record
 *     missing any scoring input (measured volume tier, fit score, void
 *     rate) is `unscored` with tier null and a machine-readable
 *     unscored_reason; a `scored` record carries every input and its tier.
 */

/** One buyer-voice prompt inside a library record (v2's string[] was lossy — F5). */
export const PromptEntrySchema = z.strictObject({
  prompt_id: PromptIdSchema,
  text: z.string().min(1).max(1000),
  funnel_stage: z.enum(FUNNEL_STAGES),
  /** True when the prompt names the brand or a product — discovery/use-case prompts must not. */
  branded: z.boolean(),
  language: LanguageCodeSchema,
});

/**
 * Search-demand block (correction spec §3): volume lives here, not on the
 * record — decoupling demand from visibility measurement was the F6 fix.
 * All numbers come from a keyword-enrichment run (DataForSEO via treg.to);
 * `llm_estimated` demand is consumed as tiers only (DemandEstimateSchema
 * rule) and never lands here as a number.
 */
export const DemandBlockSchema = z
  .strictObject({
    /** Demand keywords submitted to the enrichment run (T3: 1–3 per intent; legacy records carry none). */
    keywords: z.array(z.string().min(1).max(200)).max(20),
    monthly_search_volume: z.number().int().min(0).nullable(),
    /** Measured cost-per-click in the market currency; null when the relay returned none. */
    cpc: z.number().min(0).nullable(),
    /** DataForSEO competition score; upper bound not pinned — the schema records what was measured. */
    competition: z.number().min(0).nullable(),
    status: z.enum(DEMAND_STATUSES),
    source: z.enum(["dataforseo_measured"]).nullable(),
    enrichment_run_id: z.string().min(1).max(200).nullable(),
    enrichment_version: z.number().int().min(1).nullable(),
  })
  .superRefine((demand, ctx) => {
    if (demand.status === "measured") {
      const requiredFields = [
        ["monthly_search_volume", demand.monthly_search_volume],
        ["source", demand.source],
        ["enrichment_run_id", demand.enrichment_run_id],
        ["enrichment_version", demand.enrichment_version],
      ] as const;
      for (const [field, value] of requiredFields) {
        if (value === null) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: `demand status "measured" requires a non-null ${field}: a measured number without its run is a fabrication`,
          });
        }
      }
      return;
    }
    // no_data | not_requested — absence is explicit, never 0.
    if (demand.monthly_search_volume !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["monthly_search_volume"],
        message: `demand status "${demand.status}" requires monthly_search_volume to be null — no measured run, no volume`,
      });
    }
  });

/**
 * Priority block: the three raw scoring dimensions plus the derived tier.
 * `tier` is derived only by intent-engine derivePriorityTier — a record
 * missing any input stays `unscored` with tier null and a reason; never a
 * guessed tier and never a default score.
 */
export const PriorityBlockSchema = z
  .strictObject({
    tier: z.enum(PRIORITY_TIERS).nullable(),
    /** Volume input as a tier, from the measured volume thresholds; null when volume is not measured. */
    volume_tier: z.enum(DEMAND_TIERS).nullable(),
    /** Product fit in [0, 1] as LLM-estimated from page evidence (llm_estimated — never measured). */
    fit_score: z.number().min(0).max(1).nullable(),
    void_rate_pct: z.number().min(0).max(100).nullable(),
    status: z.enum(PRIORITY_STATUSES),
    /** Required when unscored (e.g. "volume_not_measured", "gap_not_measured"); must be absent when scored. */
    unscored_reason: z.string().min(1).max(100).optional(),
  })
  .superRefine((priority, ctx) => {
    if (priority.status === "scored") {
      const requiredFields = [
        ["tier", priority.tier],
        ["volume_tier", priority.volume_tier],
        ["fit_score", priority.fit_score],
        ["void_rate_pct", priority.void_rate_pct],
      ] as const;
      for (const [field, value] of requiredFields) {
        if (value === null) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: `priority status "scored" requires a non-null ${field} — derivePriorityTier ran with every input present`,
          });
        }
      }
      if (priority.unscored_reason !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["unscored_reason"],
          message: 'a "scored" priority must not carry unscored_reason',
        });
      }
      return;
    }
    // unscored — the tier is withheld, never guessed.
    if (priority.tier !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["tier"],
        message: 'priority status "unscored" requires tier to be null',
      });
    }
    if (priority.unscored_reason === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["unscored_reason"],
        message: 'priority status "unscored" requires unscored_reason naming the missing input',
      });
    }
  });

/** PSI §3 recommended content, per record. `required_proof` must reference the intent's own on-page evidence, not boilerplate. */
export const RecommendedContentV3Schema = z.strictObject({
  angle: z.string().min(1).max(500),
  required_proof: z.string().min(1).max(500),
  recommended_cta: z.string().min(1).max(200),
});

export const IntentLibraryRecordV3Schema = z
  .strictObject({
    schema_version: SchemaVersionV3Schema,
    intent_id: IntentIdSchema,
    intent_version: z.number().int().min(1),
    scope: z.enum(["brand", "product"]),
    brand_id: BrandIdSchema,
    intent_name: z.string().min(1).max(200),
    /**
     * Graph anchors: both must resolve in the pinned Marketing Graph
     * version the record was generated from. Single-record schemas cannot
     * express cross-record resolution — that guarantee is enforced by the
     * producer (Stage A.2) and by library-store referential checks, not
     * here; the id patterns keep them resolvable-in-principle.
     */
    persona_id: PersonaIdSchema,
    scenario_id: ScenarioIdSchema,
    scenario_type: z.enum(SCENARIO_TYPES),
    buyer_stage: z.enum(BUYER_STAGES_V2),
    intent_category: z.enum(INTENT_CATEGORIES_V2),
    persona: z.string().min(1).max(200),
    pain_point: z.string().min(1).max(500),
    country: CountryCodeSchema,
    language: LanguageCodeSchema,
    prompts: z.array(PromptEntrySchema).min(1).max(10),
    recommended_content: RecommendedContentV3Schema,
    /** Landing pages matched by the site-intent run; empty means a coverage gap, rendered as such. */
    landing_urls: z.array(UrlSchema).max(100),
    sku_ids: z.array(SkuIdSchema).max(100),
    evidence_urls: EvidenceUrlsSchema,
    generation_method: z.enum(["llm_with_page_evidence", "deterministic_extraction", "imported"]),
    generation_model: z.string().min(1).max(200).optional(),
    measurement_status: z.enum(MEASUREMENT_STATUSES_V2),
    measurement_source: z.string().min(1).max(200).nullable(),
    measurement_provenance: MeasurementProvenanceSchema.optional(),
    visibility_pct: z.number().min(0).max(100).nullable(),
    confidence: z.enum(["low", "medium", "high"]),
    opportunity_type: z.enum(["hypothesis"]).optional(),
    demand: DemandBlockSchema,
    priority: PriorityBlockSchema,
    review_status: z.enum(REVIEW_STATUSES),
    /** True once a merchant edits text; regeneration must not overwrite edited fields. */
    merchant_edited: z.boolean(),
    /**
     * FIX-2: a regeneration stopped producing this intent, but it is
     * merchant-edited so it is never auto-retired — the flag surfaces it
     * for the merchant's own retire/approve decision. Absent (false) on
     * every other record; reset when a regeneration produces it again.
     */
    stale: z.boolean().optional(),
    /**
     * FIX-3: the digest of the T5 prompt-generation inputs (intent name,
     * pain point, scenario anchors, competitor names, landing URLs) taken
     * when the record's prompts were last generated. Absent on records
     * whose prompts predate the field. A stored digest that differs from
     * the current inputs' digest means the prompts may be stale — the
     * skip policy consults it; nothing else reads it.
     */
    prompts_input_digest: z.string().min(1).max(200).optional(),
    generated_at: IsoDateTimeSchema.optional(),
  })
  .superRefine((record, ctx) => {
    if (record.measurement_status === "not_measured") {
      const measuredFields = [
        ["measurement_source", record.measurement_source],
        ["visibility_pct", record.visibility_pct],
      ] as const;
      for (const [field, value] of measuredFields) {
        if (value !== null) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: `measurement_status "not_measured" requires ${field} to be null: unmeasured records carry no visibility values`,
          });
        }
      }
      if (record.measurement_provenance !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["measurement_provenance"],
          message:
            'measurement_status "not_measured" must not carry measurement provenance — provenance belongs to visibility measurements only',
        });
      }
    } else if (record.measurement_status !== "imported") {
      // simulated | measured — visibility always names where it came from.
      if (record.measurement_provenance === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["measurement_provenance"],
          message: `measurement_status "${record.measurement_status}" requires measurement_provenance (source, model_id, date range)`,
        });
      }
      if (record.measurement_source === null) {
        ctx.addIssue({
          code: "custom",
          path: ["measurement_source"],
          message: `measurement_status "${record.measurement_status}" requires a non-null measurement_source`,
        });
      }
      if (record.visibility_pct === null) {
        ctx.addIssue({
          code: "custom",
          path: ["visibility_pct"],
          message: `measurement_status "${record.measurement_status}" requires a non-null visibility_pct`,
        });
      }
    }

    // An LLM-produced record always names its model and generation time —
    // provenance labels tell the truth (correction spec §2 principle 4).
    if (record.generation_method === "llm_with_page_evidence") {
      if (record.generation_model === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["generation_model"],
          message: 'generation_method "llm_with_page_evidence" requires generation_model',
        });
      }
      if (record.generated_at === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["generated_at"],
          message: 'generation_method "llm_with_page_evidence" requires generated_at',
        });
      }
    }

    // A volume tier exists only when demand was measured — the tier is
    // derived from the measured volume's thresholds, never estimated.
    if (record.priority.volume_tier !== null && record.demand.status !== "measured") {
      ctx.addIssue({
        code: "custom",
        path: ["priority", "volume_tier"],
        message: 'priority.volume_tier requires demand.status "measured" — tiers come from measured volume only',
      });
    }
  });

export type IntentLibraryRecordV3 = z.output<typeof IntentLibraryRecordV3Schema>;
export type PromptEntry = z.output<typeof PromptEntrySchema>;
export type DemandBlock = z.output<typeof DemandBlockSchema>;
export type PriorityBlock = z.output<typeof PriorityBlockSchema>;
export type RecommendedContentV3 = z.output<typeof RecommendedContentV3Schema>;
