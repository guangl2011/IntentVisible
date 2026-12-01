/**
 * Intent Schema v3 vocabularies (correction spec §3,
 * docs/spec/intent-library-correction-spec.md). Only vocabularies new to
 * v3 live here; buyer stages, intent categories, scenario types, demand
 * tiers and priority tiers are the canonical v2 lists (enums-v2.ts) and are
 * re-exported from there — one taxonomy, never a parallel one.
 */

/**
 * The four prompt funnel stages a library prompt set covers (correction
 * spec §3). Deliberately a separate field from buyer_stage: a prompt's
 * funnel stage describes where the phrasing operates (discovery vs
 * head-to-head), while buyer_stage classifies the intent's buying moment —
 * conflating them was finding F5.
 */
export const FUNNEL_STAGES = [
  "category_discovery",
  "use_case_scenario",
  "head_to_head_comparison",
  "trust_support_purchase_validation",
] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

/** Demand-block status: measured or explicitly absent — never 0 as a filler. */
export const DEMAND_STATUSES = ["measured", "no_data", "not_requested"] as const;
export type DemandStatus = (typeof DEMAND_STATUSES)[number];

/** Whether the priority tier was derived (scored) or withheld (unscored, with a reason). */
export const PRIORITY_STATUSES = ["scored", "unscored"] as const;
export type PriorityStatus = (typeof PRIORITY_STATUSES)[number];

/**
 * Merchant review lifecycle (design §2.3 Gate 2/3): generation produces
 * drafts; merchant approval flips to approved; rejected and retired keep
 * history instead of deleting.
 */
export const REVIEW_STATUSES = ["draft", "approved", "rejected", "retired"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
