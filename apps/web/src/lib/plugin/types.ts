/**
 * Wire shapes of the plugin Phase I read surface (apps/api/src/plugin/
 * compute.ts is the source of truth — these mirror its exported payload
 * types, since web must not import from the api app). If the API payloads
 * change, these types and the component tests are the net that catches it.
 */

export type RunDataMode = "llm_simulated" | "provider_measured";

export type AlertSeverity = "p0" | "p1" | "p2";

export type AlertReasonKind =
  | "first_intent_attributed_order"
  | "intent_pending_review"
  | "refund_offset_recorded"
  | "single_day_snapshot"
  | "visibility_not_measured";

export interface PluginAlert {
  alert_id: string;
  severity: AlertSeverity;
  reason_kind: AlertReasonKind;
  reason: string;
  intent_id?: string;
  order_id?: string;
}

export interface IntentHealthComponent {
  key: string;
  label: string;
  score: number;
  detail: string;
}

export interface IntentHealthScore {
  kind: "heuristic";
  score: number;
  note: string;
  components: IntentHealthComponent[];
}

export interface OverviewPayload {
  shop_id: string;
  as_of: string;
  todays_alerts: PluginAlert[];
  agentic_store_summary: {
    summary_text: string;
    key_numbers: {
      active_intent_count: number;
      persona_count: number;
      ai_referral_sessions_7d: number;
    };
    provenance: {
      generated_by: string;
      data_window_start: string;
      data_window_end: string;
    };
  };
  intent_health_score: IntentHealthScore;
}

export interface PromptRef {
  prompt_text: string;
  is_primary: boolean;
}

/**
 * Provenance-carrying visibility. A missing snapshot row normalizes to
 * not_measured server-side; the UI renders that as its own state and never
 * fills a number in.
 */
export interface VisibilityProvenance {
  measurement_status: "not_measured" | "imported" | "measured";
  measurement_kind: "rolling" | "single_day" | null;
  source_engines: string[] | null;
  measurement_window_start: string | null;
  measurement_window_end: string | null;
  visibility_pct: number | null;
  measurement_source: string | null;
}

export interface BuyerIntentPayload {
  intent_id: string;
  intent_version: number;
  scope: "brand" | "product";
  intent_name: string;
  buyer_stage: string;
  intent_category: string;
  persona: string;
  pain_point: string;
  status: "draft" | "pending_review" | "active";
  confidence: "low" | "medium" | "high";
  evidence_urls: string[];
  prompts: PromptRef[];
  visibility: VisibilityProvenance;
}

export type DemandGapBucket = "revenue_expansion" | "market_expansion" | "healthy" | "not_measured";

export interface IntentYieldRow {
  intent_id: string;
  intent_name: string;
  orders: number;
  gross_sales: number;
  refunded_sales: number;
  net_sales: number;
  share_of_attributed_orders: number;
}

export interface DemandGapRow {
  intent_id: string;
  demand: { tier: "low" | "medium" | "high"; basis: "llm_estimated" } | { tier: null; basis: "not_measured" };
  visibility_pct: number | null;
  visibility_provenance: {
    measurement_kind: "rolling" | "single_day" | null;
    source_engines: string[] | null;
    window_start: string | null;
    window_end: string | null;
  } | null;
  gap_pct: number | null;
  bucket: DemandGapBucket;
}

export interface ChannelQualityRow {
  channel: string;
  orders: number;
  gross_sales: number;
  net_sales: number;
  sessions: number | null;
  cvr: number | null;
}

export interface FunnelRow {
  intent_id: string;
  demand: { tier: "low" | "medium" | "high"; basis: "llm_estimated" } | { tier: null; basis: "not_measured" };
  traffic_sessions: number;
  attributed_orders: number;
  coverage: null;
  coverage_note: string;
}

export interface OpportunityScoreRow {
  intent_id: string;
  score: number | null;
  basis: "estimated";
  formula: string;
  note: string | null;
}

export interface AttributionPayload {
  intent_yield: IntentYieldRow[];
  demand_gap: DemandGapRow[];
  channel_quality: ChannelQualityRow[];
  funnel: FunnelRow[];
  opportunity_scores: OpportunityScoreRow[];
}

export interface CommissionEntryView {
  entry_id: number;
  order_id: string;
  order_number: string;
  intent_id: string | null;
  channel: string;
  tracking_code: string | null;
  billed_period_start: string;
  billed_period_end: string;
  entry: CommissionEntryAmount;
}

export interface CommissionEntryAmount {
  entry_type: "commission" | "refund_offset";
  amount: number;
  status: "pending" | "confirmed" | "refunded";
  base_amount?: number;
}

export interface PerOrderReconciliation {
  order_id: string;
  order_number: string;
  gross_commission: number;
  refund_offsets: number;
  net_commission: number;
  status: "pending" | "confirmed" | "refunded";
}

export interface CommissionLedgerPayload {
  entries: CommissionEntryView[];
  per_order: PerOrderReconciliation[];
  unbilled_order_ids: string[];
  totals: { gross: number; refunds: number; net: number };
}

export interface AffiliateVisitView {
  visit_id: string;
  channel: string;
  partner: string;
  tracking_code: string;
  landed_intent_id: string | null;
  order_id: string | null;
  order_number: string | null;
  landed_at: string;
}

export interface MatchPayload {
  affiliate_visits: AffiliateVisitView[];
  by_channel: { channel: string; visits: number; orders: number }[];
  by_partner: { partner: string; visits: number; orders: number }[];
  settlement:
    | { status: "withheld"; reason: string }
    | { status: "available"; per_tracking_code: { tracking_code: string; gross: number; refunds: number; net: number }[] };
}

export interface AuditPayload {
  readiness: {
    kind: "heuristic";
    note: string;
    per_intent: { intent_id: string; state: "ready" | "needs_measurement" | "pending_review"; score: number }[];
  };
  recommendations: { intent_id: string; priority: AlertSeverity; recommendation: string }[];
  performance_billing: {
    track_a: {
      model: "order_attribution_commission";
      rate_band: { min: number; max: number };
      entries_count: number;
      gross: number;
      refunds: number;
      net: number;
    };
    track_b: { status: "phase_2_stub"; reason: string };
  };
}

/**
 * Marketing Map wire shapes — mirrors apps/api/src/plugin/marketing-map/
 * graph.ts (the API app is the source of truth; web must not import from
 * it). Node fields the KB cannot support are Phase I simulated; the UI
 * labels them simulated and never presents them as measurements.
 */

export interface MarketingMapPersonaNode {
  persona_id: string;
  name: string;
  core_role: string;
  anxiety?: string;
  primary_focus?: string;
  cognition_level?: string;
  price_sensitivity?: string;
  data_mode: "llm_simulated";
  provenance: "generated_from_kb";
}

export interface MarketingMapScenarioNode {
  scenario_id: string;
  persona_id: string;
  name: string;
  key_constraint?: string;
  decision_window?: string;
  use_environment?: string;
  trigger_situation?: string;
  data_mode: "llm_simulated";
  provenance: "generated_from_kb";
}

export interface MarketingMapIntentNode {
  intent_id: string;
  scenario_id: string;
  name: string;
  core_need: string;
  intent_type?: string;
  purchase_intent?: string;
  implicit_comparison?: string;
  expected_answer_format?: string;
  data_mode: "llm_simulated";
  provenance: "generated_from_kb";
}

export interface MarketingMapGraphPayload {
  schema_version: string;
  shop_id: string;
  kb_id: string;
  kb_version: number;
  map_version: number;
  provenance: "generated_from_kb";
  data_mode: "llm_simulated";
  generated_at: string;
  personas: MarketingMapPersonaNode[];
  scenarios: MarketingMapScenarioNode[];
  intents: MarketingMapIntentNode[];
}

export interface MarketingMapResponse {
  shop_id: string;
  provenance: "generated_from_kb";
  data_mode: RunDataMode;
  map: MarketingMapGraphPayload;
}

/** One classified landing page in a persisted product-inventory run. */
export interface ProductInventoryPagePayload {
  url: string;
  title: string | null;
  platform: string;
  classification: "product_landing_page" | "likely_product" | "collection_or_other" | "uncertain";
  provenance: "crawl_measured" | "heuristic";
  evidence: Array<{ kind: string; detail: string; provenance: "crawl_measured" | "heuristic" }>;
}

/** The GET/POST /v1/plugin/products/inventory response body. */
export interface ProductInventoryPayload {
  run_id: string;
  shop_id: string;
  version: number;
  site_url: string;
  page_count: number;
  provenance: "site_crawl";
  platform: string;
  robots: { rootAllowed: boolean; sitemaps: string[] };
  created_at: string;
  pages: ProductInventoryPagePayload[];
}

/** One ranked landing page matched to a search intent (the run payload's page unit). */
export interface SiteIntentPageMatchPayload {
  url: string;
  title: string | null;
  rank: number;
  score: number;
  rationale: { product_alignment: string; persona_fit: string; scenario_fit: string };
  evidence: Array<{ kind: string; detail: string }>;
}

/** One search intent's match record — matched pages or the explicit unmatched state. */
export interface SiteIntentRecordPayload {
  intent_id: string;
  scenario_id: string;
  persona_id: string;
  status: "matched" | "unmatched";
  matches: SiteIntentPageMatchPayload[];
}

/** The run payload inside the site-intent responses — provenance is always `generated`. */
export interface SiteIntentRunPayload {
  run_id: string;
  shop_id: string;
  version: number;
  map_id: string;
  map_version: number;
  inventory_run_id: string;
  inventory_version: number;
  provenance: "generated";
  matching_mode: "deterministic" | "llm_assisted";
  intents: SiteIntentRecordPayload[];
  created_at: string;
}

/** The GET /v1/plugin/site-intent and POST .../match response body. */
export interface SiteIntentResponse {
  shop_id: string;
  provenance: "generated";
  run: SiteIntentRunPayload;
}


/**
 * Brand Knowledge wire shapes (mirror apps/api/src/plugin/brand-knowledge/
 * routes.ts — web must not import from the api app). Provenance is the
 * API's closed vocabulary: the KB came from evidence-first site research
 * or from a merchant upload, and the label always rides the payload.
 */

export type BrandKnowledgeProvenance = "generated_from_site" | "user_uploaded";


/** The typed failure vocabulary the KB surface fails with — never a silent error. */
export type BrandKnowledgeFailureReason =
  | "fetch_robots_disallowed"
  | "fetch_unreachable"
  | "extraction_empty"
  | "no_evidence"
  | "llm_unavailable"
  | "llm_invalid_output"
  | "generation_empty"
  | "invalid_request"
  | "not_found"
  | "internal_error"
  | "generation_in_progress";

export type BrandKnowledgeJobStatus = "queued" | "fetching" | "generating" | "complete" | "failed";



export interface BrandKnowledgeJobPayload {
  job_id: string;
  status: BrandKnowledgeJobStatus;
  error: { reason: BrandKnowledgeFailureReason; detail: string } | null;
}

/** Metadata for the current KB row — provenance always included. */
export interface BrandKnowledgeKbMetadata {
  id: string;
  version: number;
  provenance: BrandKnowledgeProvenance;
  source: string;
  char_count: number;
  created_at: string;
}

/** The GET /v1/plugin/brand-knowledge response body. */
export interface BrandKnowledgeStateResponse {
  shop_id: string;
  status: "generating" | "ready" | "missing";
  provenance: BrandKnowledgeProvenance | null;
  kb: BrandKnowledgeKbMetadata | null;
  markdown: string | null;
  job: BrandKnowledgeJobPayload | null;
}

/** The POST /v1/plugin/brand-knowledge/upload response body. */
export interface BrandKnowledgeUploadResponse {
  shop_id: string;
  provenance: BrandKnowledgeProvenance;
  kb: BrandKnowledgeKbMetadata;
  markdown: string;
}

/** The POST /v1/plugin/brand-knowledge/generate 202 body. */
export interface BrandKnowledgeJobResponse {
  job_id: string;
  shop_id: string;
  status: BrandKnowledgeJobStatus;
}

/** The DELETE /v1/plugin/brand-knowledge reset body. */
export interface BrandKnowledgeResetResponse {
  shop_id: string;
  deleted: true;
  versions_removed: number;
}
