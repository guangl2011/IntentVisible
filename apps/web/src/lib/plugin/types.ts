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
 * Marketing Map wire shapes — mirror apps/api/src/plugin/marketing-map/
 * graph.ts + routes.ts (the API app is the source of truth; web must not
 * import from it). The map is the core-schema MarketingGraph: every
 * modeled claim is a trait carrying evidence URLs or an explicit
 * assumption mark — never a silent derivation.
 */

/** One evidence-or-assumption trait — the shape every modeled claim shares. */
export interface MarketingMapTraitPayload {
  text: string;
  evidence_urls: string[];
  assumption: boolean;
}

export interface MarketingMapProvenancePayload {
  source: string;
  retrieved_at: string;
}

/** Persona record (core-schema PersonaRecordSchema) — archetype plus the five modeled fields. */
export interface MarketingMapPersonaPayload {
  schema_version: string;
  persona_id: string;
  brand_id: string;
  archetype: string;
  demographics: MarketingMapTraitPayload;
  core_frustrations: MarketingMapTraitPayload[];
  cognitive_biases: MarketingMapTraitPayload[];
  decision_triggers: MarketingMapTraitPayload[];
  ai_language_fingerprint: MarketingMapTraitPayload;
  data_mode: string;
  provenance: MarketingMapProvenancePayload;
  generated_at?: string;
}

export type ScenarioTypePayload = "daily_pain" | "acute_trigger" | "final_shelf_comparison";

/** Scenario record (core-schema ScenarioRecordSchema) — an edge from a persona. */
export interface MarketingMapScenarioPayload {
  schema_version: string;
  scenario_id: string;
  persona_id: string;
  brand_id: string;
  scenario_type: ScenarioTypePayload;
  description: MarketingMapTraitPayload;
  data_mode: string;
  provenance: MarketingMapProvenancePayload;
  generated_at?: string;
}

/** The board renders personas + scenarios; topics/competitors ride the graph for completeness. */
export interface MarketingMapGraphPayload {
  schema_version: string;
  graph_id: string;
  graph_version: number;
  brand_id: string;
  business_model: string;
  value_proposition: MarketingMapTraitPayload;
  moats: MarketingMapTraitPayload[];
  personas: MarketingMapPersonaPayload[];
  scenarios: MarketingMapScenarioPayload[];
  /** Intent topics are not scenario-bound and stay empty until measured gap inputs exist (Stage A.3/A.4). */
  intent_topics?: Array<{ intent_id: string; intent_name: string }>;
  data_mode: string;
  provenance: MarketingMapProvenancePayload;
  generated_at?: string;
}

/** The GET /v1/plugin/marketing-map envelope. A stored pre-T2 map rides as
 * legacy:true with its raw payload untouched — the board prompts
 * regeneration instead of faking fields. */
export interface MarketingMapResponse {
  shop_id: string;
  version: number;
  provenance: string;
  kb_id: string;
  kb_version: number;
  inventory_run_id: string | null;
  inventory_version: number | null;
  legacy: boolean;
  legacy_schema_version: string | null;
  map: MarketingMapGraphPayload;
}

/** The POST /v1/plugin/marketing-map/generate response — model id and warnings ride the body. */
export interface MarketingMapGenerateResponse {
  shop_id: string;
  version: number;
  provenance: "llm_generated";
  model: string;
  regenerated: boolean;
  warnings: Array<{ reason: string; detail: string }>;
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
  /** The PSI map's intent topics are not scenario-bound — both null on current maps, never a fabricated id. */
  scenario_id: string | null;
  persona_id: string | null;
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

/*
 * Site Audit (task todo_k5QzZwrY): the §00–§11 GEO audit report the
 * /v1/plugin/site-audit route serves — a structural mirror of the API
 * surface type (apps/api/src/plugin/site-audit/types.ts), kept in the
 * snake_case wire shape like every other payload mirror here. The
 * provenance discipline carries over verbatim: sections and fields with
 * no measured or KB-derived source are explicit `no_data`, never zeros.
 */

export type AuditProvenance = "measured" | "simulated" | "generated_from_kb" | "no_data";

export type AuditSectionStatus = "ok" | "no_data";

export interface SiteAuditCoverSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  shop_id: string;
  brand: string | null;
  market: string | null;
  round_label: string | null;
  run_version: number | null;
  window_start: string | null;
  window_end: string | null;
  engines: string[];
  prompt_count: number | null;
  sample_replies: string | null;
  data_mode: string | null;
}

export interface SiteAuditExecutiveSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  overall_visibility_pct: number | null;
  market_rank: number | null;
  brand_count: number | null;
  competitor_count: number | null;
  leader_gap_pp: number | null;
  sentiment_index: number | null;
  prompt_count: number | null;
  answer_count: number | null;
  distinct_citation_domains: number | null;
}

export interface SiteAuditScopeSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  optimization_units: null;
  tracked_prompt_count: number | null;
  platform_count: number | null;
  topic_count: number | null;
  engines: string[];
  note: string | null;
}

export interface SiteAuditMarketContextSection {
  status: "no_data";
  provenance: "no_data";
  reason: string;
}

export interface SiteAuditPersona {
  persona_id: string;
  name: string;
  core_role: string;
  anxiety: string | null;
  price_sensitivity: string | null;
  age_profile: null;
  example_prompts: string[];
  opportunity_note: null;
}

export interface SiteAuditPersonasSection {
  status: AuditSectionStatus;
  provenance: "generated_from_kb" | "no_data";
  personas: SiteAuditPersona[];
}

export interface SiteAuditTopic {
  intent_id: string;
  topic: string;
  representative_prompts: string[];
}

export interface SiteAuditTopicsSection {
  status: AuditSectionStatus;
  provenance: "generated_from_kb" | "no_data";
  topics: SiteAuditTopic[];
}

export interface SiteAuditBrandRow {
  brand: string;
  visibility_pct: number | null;
  is_own_brand: boolean;
}

export interface SiteAuditCompetitionSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  ranking: SiteAuditBrandRow[];
  tiers: {
    t1: SiteAuditBrandRow[];
    t2: SiteAuditBrandRow[];
    t3: SiteAuditBrandRow[];
  };
}

export interface SiteAuditPlatformRow {
  engine: string;
  engine_status: "measured" | "no_data";
  brand_visibility_pct: number | null;
  competitors: Array<{ competitor: string; visibility_pct: number | null }>;
}

export interface SiteAuditPlatformsSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  matrix: SiteAuditPlatformRow[];
}

export interface SiteAuditPerceptionSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  brand_sentiment_index: number | null;
  distribution: { positive: number | null; neutral: number | null; negative: number | null };
  competitors: Array<{ competitor: string; sentiment_index: null; state: "unmentioned_blank" }>;
}

export interface SiteAuditCitationRow {
  rank: number;
  domain: string;
  share_pct: number;
  citations: number;
  attribute: null;
}

export interface SiteAuditCitationsSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  top_domains: SiteAuditCitationRow[];
  top_domain_share_pct: number | null;
  top10_share_pct: number | null;
  insight: null;
}

export interface SiteAuditPriorityTopic {
  intent_id: string;
  topic: string;
  grade: "S" | "A" | "B" | null;
  topic_visibility_pct: number | null;
  visibility_gap_pct: number | null;
  evidence: {
    demand: null;
    business_fit: string | null;
    visibility_gap: string | null;
  };
  sample_prompt_ids: string[];
}

export interface SiteAuditPrioritiesSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  factors: {
    demand: { provenance: "no_data"; note: string };
    business_fit: { provenance: "generated_from_kb" | "no_data"; note: string };
    visibility_gap: { provenance: "measured" | "no_data"; note: string };
  };
  weighted_visibility_total: null;
  topics: SiteAuditPriorityTopic[];
}

export interface SiteAuditActionCard {
  code: "P0" | "P1" | "P2";
  name: string;
  actions: string[];
  evidence: string[];
  impact: "high" | "medium" | "low";
  cost: "high" | "medium" | "low";
}

export interface SiteAuditActionsSection {
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  campaigns: SiteAuditActionCard[];
}

/** The full §00–§11 report GET /v1/plugin/site-audit returns. */
export interface SiteAuditReport {
  shop_id: string;
  generated_at: string;
  spec: { skill: string; version: string };
  sections: {
    cover: SiteAuditCoverSection;
    executive: SiteAuditExecutiveSection;
    scope: SiteAuditScopeSection;
    marketContext: SiteAuditMarketContextSection;
    personas: SiteAuditPersonasSection;
    topics: SiteAuditTopicsSection;
    competition: SiteAuditCompetitionSection;
    platforms: SiteAuditPlatformsSection;
    perception: SiteAuditPerceptionSection;
    citations: SiteAuditCitationsSection;
    priorities: SiteAuditPrioritiesSection;
    actions: SiteAuditActionsSection;
  };
}
