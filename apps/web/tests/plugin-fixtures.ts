import type {
  AttributionPayload,
  AuditPayload,
  BuyerIntentPayload,
  CommissionLedgerPayload,
  IntentLibraryRecordPayload,
  MarketingMapGraphPayload,
  MarketingMapResponse,
  MatchPayload,
  OverviewPayload,
  ProductInventoryPayload,
  SiteIntentRunPayload,
  VisibilityProvenance,
} from "../src/lib/plugin/types";

/**
 * Wire-shape fixtures for the plugin pages, mirroring the shapes the
 * plugin API's compute layer serves (apps/api/src/plugin/compute.ts) and
 * the deterministic demo seed (plugin-schema seed.ts: one rolling
 * measurement, one single-day snapshot, one not-measured unit).
 */

export const VISIBILITY_ROLLING: VisibilityProvenance = {
  measurement_status: "measured",
  measurement_kind: "rolling",
  source_engines: ["chatgpt.com", "perplexity"],
  measurement_window_start: "2026-11-16",
  measurement_window_end: "2026-11-22",
  visibility_pct: 41.2,
  measurement_source: "intentvisible-monitor",
};

export const VISIBILITY_SINGLE_DAY: VisibilityProvenance = {
  measurement_status: "measured",
  measurement_kind: "single_day",
  source_engines: ["chatgpt.com"],
  measurement_window_start: "2026-11-22",
  measurement_window_end: "2026-11-22",
  visibility_pct: 12.8,
  measurement_source: "intentvisible-monitor",
};

export const VISIBILITY_NOT_MEASURED: VisibilityProvenance = {
  measurement_status: "not_measured",
  measurement_kind: null,
  source_engines: null,
  measurement_window_start: null,
  measurement_window_end: null,
  visibility_pct: null,
  measurement_source: null,
};

export const BUYER_INTENTS: BuyerIntentPayload[] = [
  {
    intent_id: "intent_s2000_vs_rivals",
    intent_version: 1,
    scope: "product",
    intent_name: "S2000 vs rival power stations",
    buyer_stage: "Comparison",
    intent_category: "Comparison",
    persona: "Overlanding weekend planner",
    pain_point: "Cannot tell whether S2000 outlasts a competitor's unit on a 3-day trip",
    status: "active",
    confidence: "high",
    evidence_urls: ["https://solix-demo.example.com/products/s2000"],
    prompts: [
      { prompt_text: "S2000 vs EcoFlow River 3 which lasts longer camping", is_primary: true },
      { prompt_text: "best 2000w power station comparison for overlanding", is_primary: false },
    ],
    visibility: VISIBILITY_ROLLING,
  },
  {
    intent_id: "intent_how_long_fridge",
    intent_version: 1,
    scope: "product",
    intent_name: "How long the S2000 runs a 12V fridge",
    buyer_stage: "Solution Research",
    intent_category: "Feature",
    persona: "Van-life weekend cook",
    pain_point: "Needs runtime math for a 12V fridge before trusting the spec sheet",
    status: "active",
    confidence: "medium",
    evidence_urls: ["https://solix-demo.example.com/products/s2000#runtime"],
    prompts: [{ prompt_text: "how long will a power station run a 12v fridge", is_primary: true }],
    visibility: VISIBILITY_SINGLE_DAY,
  },
  {
    intent_id: "intent_solar_sizing",
    intent_version: 1,
    scope: "brand",
    intent_name: "Solar panel sizing for S2000",
    buyer_stage: "Solution Research",
    intent_category: "Compatibility",
    persona: "Off-grid cabin owner",
    pain_point: "Unsure which panel wattage recharges the S2000 in a day",
    status: "pending_review",
    confidence: "low",
    evidence_urls: ["https://solix-demo.example.com/pages/solar-guide"],
    prompts: [{ prompt_text: "what watt solar panel charges a s2000 in one day", is_primary: true }],
    visibility: VISIBILITY_NOT_MEASURED,
  },
];

export const OVERVIEW: OverviewPayload = {
  shop_id: "shop_solix_demo",
  as_of: "2026-11-22",
  todays_alerts: [
    {
      alert_id: "alert_intent_pending_review_intent_solar_sizing",
      severity: "p1",
      reason_kind: "intent_pending_review",
      reason: 'Intent "Solar panel sizing for S2000" is pending review and not yet active.',
      intent_id: "intent_solar_sizing",
    },
    {
      alert_id: "alert_single_day_snapshot_intent_how_long_fridge",
      severity: "p2",
      reason_kind: "single_day_snapshot",
      reason: 'Intent "How long the S2000 runs a 12V fridge" visibility is a single-day snapshot (2026-11-22); prefer a rolling window before treating it as steady state.',
      intent_id: "intent_how_long_fridge",
    },
  ],
  agentic_store_summary: {
    summary_text: "3 active intents across 4 personas; 3 AI-referral sessions in the last 7 days (as of 2026-11-22).",
    key_numbers: { active_intent_count: 3, persona_count: 4, ai_referral_sessions_7d: 3 },
    provenance: {
      generated_by: "fixture-seed",
      data_window_start: "2026-11-16",
      data_window_end: "2026-11-22",
    },
  },
  intent_health_score: {
    kind: "heuristic",
    score: 58.33,
    note: "Heuristic score over coverage components — not a conversion or revenue forecast.",
    components: [
      { key: "intent_coverage", label: "Intent coverage", score: 75, detail: "3 of 4 intent units active." },
      {
        key: "measurement_coverage",
        label: "Measurement coverage",
        score: 75,
        detail: "3 of 4 units carry a visibility measurement.",
      },
      { key: "attribution_health", label: "Attribution health", score: 25, detail: "1 of 4 orders carry an attribution basis." },
    ],
  },
};

export const ATTRIBUTION: AttributionPayload = {
  intent_yield: [
    {
      intent_id: "intent_s2000_vs_rivals",
      intent_name: "S2000 vs rival power stations",
      orders: 2,
      gross_sales: 518.0,
      refunded_sales: 259.0,
      net_sales: 259.0,
      share_of_attributed_orders: 0.5,
    },
  ],
  demand_gap: [
    {
      intent_id: "intent_s2000_vs_rivals",
      demand: { tier: "high", basis: "llm_estimated" },
      visibility_pct: 41.2,
      visibility_provenance: {
        measurement_kind: "rolling",
        source_engines: ["chatgpt.com", "perplexity"],
        window_start: "2026-11-16",
        window_end: "2026-11-22",
      },
      gap_pct: 58.8,
      bucket: "revenue_expansion",
    },
    {
      intent_id: "intent_camping_power_rec",
      demand: { tier: "medium", basis: "llm_estimated" },
      visibility_pct: 27.5,
      visibility_provenance: {
        measurement_kind: "rolling",
        source_engines: ["chatgpt.com", "gemini", "perplexity"],
        window_start: "2026-11-09",
        window_end: "2026-11-22",
      },
      gap_pct: 72.5,
      bucket: "revenue_expansion",
    },
    {
      intent_id: "intent_how_long_fridge",
      demand: { tier: "medium", basis: "llm_estimated" },
      visibility_pct: 12.8,
      visibility_provenance: {
        measurement_kind: "single_day",
        source_engines: ["chatgpt.com"],
        window_start: "2026-11-22",
        window_end: "2026-11-22",
      },
      gap_pct: 87.2,
      bucket: "revenue_expansion",
    },
    {
      intent_id: "intent_solar_sizing",
      demand: { tier: null, basis: "not_measured" },
      visibility_pct: null,
      visibility_provenance: null,
      gap_pct: null,
      bucket: "not_measured",
    },
  ],
  channel_quality: [
    { channel: "ai_referral", orders: 2, gross_sales: 518, net_sales: 259, sessions: 3, cvr: 0.67 },
    { channel: "direct", orders: 1, gross_sales: 89, net_sales: 89, sessions: null, cvr: null },
  ],
  funnel: [
    {
      intent_id: "intent_s2000_vs_rivals",
      demand: { tier: "high", basis: "llm_estimated" },
      traffic_sessions: 1,
      attributed_orders: 1,
      coverage: null,
      coverage_note:
        "Demand is held tier-only (no invented search volumes); numeric coverage is withheld rather than fabricated.",
    },
    {
      intent_id: "intent_solar_sizing",
      demand: { tier: null, basis: "not_measured" },
      traffic_sessions: 0,
      attributed_orders: 0,
      coverage: null,
      coverage_note: "Demand is not measured for this unit; no numeric coverage is computed rather than invented.",
    },
  ],
  opportunity_scores: [
    {
      intent_id: "intent_s2000_vs_rivals",
      score: 41.5,
      basis: "estimated",
      formula: "gap_pct × gross attributed sales (estimated)",
      note: null,
    },
    {
      intent_id: "intent_solar_sizing",
      score: null,
      basis: "estimated",
      formula: "gap_pct × gross attributed sales — not computable without a measurement",
      note: "Unit is not measured: opportunity score is withheld (null), never guessed.",
    },
  ],
};

export const AUDIT: AuditPayload = {
  readiness: {
    kind: "heuristic",
    note: "Heuristic readiness from review state and measurement shape — not a guarantee of performance.",
    per_intent: [
      { intent_id: "intent_s2000_vs_rivals", state: "ready", score: 100 },
      { intent_id: "intent_how_long_fridge", state: "ready", score: 50 },
      { intent_id: "intent_solar_sizing", state: "pending_review", score: 0 },
    ],
  },
  recommendations: [
    {
      intent_id: "intent_solar_sizing",
      priority: "p1",
      recommendation: 'Review and activate "Solar panel sizing for S2000" — it is pending review and excluded from active coverage.',
    },
    {
      intent_id: "intent_how_long_fridge",
      priority: "p2",
      recommendation: 'Re-measure "How long the S2000 runs a 12V fridge" with a rolling window — its current visibility is a single-day snapshot.',
    },
  ],
  performance_billing: {
    track_a: {
      model: "order_attribution_commission",
      rate_band: { min: 0.05, max: 0.2 },
      entries_count: 3,
      gross: 38.63,
      refunds: -19.31,
      net: 19.32,
    },
    track_b: {
      status: "phase_2_stub",
      reason:
        "Track B (ad-optimization performance fees) bills only after verified baselines exist; it is a Phase II stub and carries no entries.",
    },
  },
};

export const MATCH_WITHHELD: MatchPayload = {
  affiliate_visits: [
    {
      visit_id: "visit_play_001",
      channel: "play",
      partner: "ai-catalog-weekly",
      tracking_code: "TID-PLAY-001",
      landed_intent_id: "intent_s2000_vs_rivals",
      order_id: "order_1001",
      order_number: "#1001",
      landed_at: "2026-11-20T15:05:00Z",
    },
    {
      visit_id: "visit_play_002",
      channel: "play",
      partner: "ai-catalog-weekly",
      tracking_code: "TID-PLAY-002",
      landed_intent_id: "intent_how_long_fridge",
      order_id: null,
      order_number: null,
      landed_at: "2026-11-21T09:40:00Z",
    },
  ],
  by_channel: [{ channel: "play", visits: 2, orders: 1 }],
  by_partner: [{ partner: "ai-catalog-weekly", visits: 2, orders: 1 }],
  settlement: {
    status: "withheld",
    reason:
      "Settlement computes only over provider_measured data; this response is llm_simulated fixture data, so no settlement is derived from it.",
  },
};

export const MATCH_SETTLED: MatchPayload = {
  ...MATCH_WITHHELD,
  settlement: {
    status: "available",
    per_tracking_code: [{ tracking_code: "TID-PLAY-001", gross: 19.31, refunds: -9.66, net: 9.65 }],
  },
};

export const COMMISSION: CommissionLedgerPayload = {
  entries: [
    {
      entry_id: 1,
      order_id: "order_1001",
      order_number: "#1001",
      intent_id: "intent_s2000_vs_rivals",
      channel: "play",
      tracking_code: "TID-PLAY-001",
      billed_period_start: "2026-11-20",
      billed_period_end: "2026-11-20",
      entry: { entry_type: "commission", amount: 19.31, status: "confirmed", base_amount: 259 },
    },
    {
      entry_id: 2,
      order_id: "order_1001",
      order_number: "#1001",
      intent_id: "intent_s2000_vs_rivals",
      channel: "play",
      tracking_code: "TID-PLAY-001",
      billed_period_start: "2026-11-21",
      billed_period_end: "2026-11-21",
      entry: { entry_type: "refund_offset", amount: -19.31, status: "refunded", base_amount: 259 },
    },
    {
      entry_id: 3,
      order_id: "order_1002",
      order_number: "#1002",
      intent_id: "intent_how_long_fridge",
      channel: "direct",
      tracking_code: null,
      billed_period_start: "2026-11-21",
      billed_period_end: "2026-11-21",
      entry: { entry_type: "commission", amount: 19.32, status: "pending", base_amount: 258.9 },
    },
    {
      entry_id: 4,
      order_id: "order_1004",
      order_number: "#1004",
      intent_id: "intent_solar_sizing",
      channel: "play",
      tracking_code: "TID-ADS-001",
      billed_period_start: "2026-11-22",
      billed_period_end: "2026-11-22",
      entry: { entry_type: "commission", amount: 6.99, status: "confirmed", base_amount: 99.9 },
    },
  ],
  per_order: [
    {
      order_id: "order_1001",
      order_number: "#1001",
      ordered_at: "2026-11-19T11:25:00Z",
      order_total: 499,
      gross_commission: 19.31,
      refund_offsets: -19.31,
      net_commission: 0,
      status: "refunded",
    },
    {
      order_id: "order_1002",
      order_number: "#1002",
      ordered_at: "2026-11-21T15:10:00Z",
      order_total: 249,
      gross_commission: 19.32,
      refund_offsets: 0,
      net_commission: 19.32,
      status: "pending",
    },
    {
      order_id: "order_1004",
      order_number: "#1004",
      ordered_at: "2026-11-20T20:40:00Z",
      order_total: 899,
      gross_commission: 6.99,
      refund_offsets: 0,
      net_commission: 6.99,
      status: "confirmed",
    },
  ],
  unbilled_order_ids: ["order_1003"],
  totals: { gross: 45.62, refunds: -19.31, net: 26.31 },
};

/**
 * Marketing Map graph — mirrors the shape apps/api serves from
/**
 * Marketing Map graph — mirrors the core-schema MarketingGraph the API
 * serves from marketing_map storage: two personas (one with a full
 * scenario set, one bare), every trait evidence-or-assumption.
 */
export const MARKETING_MAP: MarketingMapGraphPayload = {
  schema_version: "intent-schema.v2",
  graph_id: "graph_solix_demo",
  graph_version: 2,
  brand_id: "brand_solix",
  business_model: "dtc",
  value_proposition: {
    text: "Portable power stations sized for 10+ hours of compressor cycling.",
    evidence_urls: ["https://solix-demo.example.com/pages/about"],
    assumption: false,
  },
  moats: [
    {
      text: "Verified capacity and runtime math, not marketing watt-hours.",
      evidence_urls: ["https://solix-demo.example.com/pages/about"],
      assumption: false,
    },
  ],
  personas: [
    {
      schema_version: "intent-schema.v2",
      persona_id: "persona_rv",
      brand_id: "brand_solix",
      archetype: "RV boondocker",
      demographics: {
        text: "Boondocks in an RV for weeks at a time",
        evidence_urls: ["https://solix-demo.example.com/pages/about"],
        assumption: false,
      },
      core_frustrations: [
        {
          text: "advertised runtime never survives a real 12V fridge overnight",
          evidence_urls: ["https://solix-demo.example.com/pages/faq"],
          assumption: false,
        },
      ],
      cognitive_biases: [
        { text: "assumes bigger watt-hours always mean longer runtime", evidence_urls: [], assumption: true },
      ],
      decision_triggers: [
        {
          text: "a dead house battery the morning after arrival",
          evidence_urls: ["https://solix-demo.example.com/pages/faq"],
          assumption: false,
        },
      ],
      ai_language_fingerprint: {
        text: "asks in plain urgent English about fridge runtime",
        evidence_urls: ["https://solix-demo.example.com/pages/about"],
        assumption: false,
      },
      data_mode: "llm_estimated",
      provenance: { source: "fixture-model-1", retrieved_at: "2026-11-29T12:00:00.000Z" },
    },
    {
      schema_version: "intent-schema.v2",
      persona_id: "persona_emergency",
      brand_id: "brand_solix",
      archetype: "Emergency-prep homeowner",
      demographics: {
        text: "Keeps essentials powered during outages",
        evidence_urls: ["https://solix-demo.example.com/pages/about"],
        assumption: false,
      },
      core_frustrations: [
        { text: "outage timing is unpredictable and batteries sit unused", evidence_urls: [], assumption: true },
      ],
      cognitive_biases: [
        { text: "overweights worst-case outage scenarios", evidence_urls: [], assumption: true },
      ],
      decision_triggers: [
        { text: "a storm forecast starts the same-week shopping cycle", evidence_urls: [], assumption: true },
      ],
      ai_language_fingerprint: {
        text: "asks about blackout runtime and device compatibility",
        evidence_urls: [],
        assumption: true,
      },
      data_mode: "llm_estimated",
      provenance: { source: "fixture-model-1", retrieved_at: "2026-11-29T12:00:00.000Z" },
    },
  ],
  scenarios: [
    {
      schema_version: "intent-schema.v2",
      scenario_id: "scenario_fridge",
      persona_id: "persona_rv",
      brand_id: "brand_solix",
      scenario_type: "daily_pain",
      description: {
        text: "running the 12V fridge through the second night without shore power",
        evidence_urls: ["https://solix-demo.example.com/pages/faq"],
        assumption: false,
      },
      data_mode: "llm_estimated",
      provenance: { source: "fixture-model-1", retrieved_at: "2026-11-29T12:00:00.000Z" },
    },
    {
      schema_version: "intent-schema.v2",
      scenario_id: "scenario_shelf",
      persona_id: "persona_rv",
      brand_id: "brand_solix",
      scenario_type: "final_shelf_comparison",
      description: {
        text: "comparing runtime-at-freezer specs across two stations",
        evidence_urls: ["https://solix-demo.example.com/products/s2000"],
        assumption: false,
      },
      data_mode: "llm_estimated",
      provenance: { source: "fixture-model-1", retrieved_at: "2026-11-29T12:00:00.000Z" },
    },
  ],
  intent_topics: [],
  data_mode: "llm_estimated",
  provenance: { source: "fixture-model-1", retrieved_at: "2026-11-29T12:00:00.000Z" },
  generated_at: "2026-11-29T12:00:00.000Z",
};

/** The GET /v1/plugin/marketing-map envelope around MARKETING_MAP. */
export const MARKETING_MAP_ENTRY = {
  shop_id: "shop_solix_demo",
  version: 2,
  provenance: "llm_generated",
  kb_id: "kb_01",
  kb_version: 3,
  inventory_run_id: "run_inv_01",
  inventory_version: 1,
  legacy: false,
  legacy_schema_version: null,
  map: MARKETING_MAP,
} satisfies MarketingMapResponse;

/**
 * Intent↔page match run — mirrors the shape
 * GET /v1/plugin/site-intent serves: one matched intent (with ranked
 * pages and evidence rationale) and one explicitly unmatched intent
 * (an optimization gap, never forced).
 */
export const SITE_INTENT_RUN: SiteIntentRunPayload = {
  run_id: "run_si_01",
  shop_id: "shop_solix_demo",
  version: 1,
  map_id: "map_01",
  map_version: 2,
  inventory_run_id: "run_inv_01",
  inventory_version: 1,
  matching_mode: "deterministic",
  provenance: "generated",
  created_at: "2026-11-29T14:00:00.000Z",
  intents: [
    {
      intent_id: "intent_fridge_runtime",
      scenario_id: null,
      persona_id: null,
      status: "matched",
      matches: [
        {
          url: "https://solix.example.com/products/solix-c1000",
          title: "Anker SOLIX C1000 Portable Power Station",
          rank: 1,
          score: 0.72,
          rationale: {
            product_alignment:
              "960Wh LFP capacity with a 12V/XT-60 output drives the fridge-runtime math the intent asks for",
            persona_fit: "RV boondockers comparing verified capacity across reviews",
            scenario_fit: "Overnight 12V fridge compression cycles on a multi-day trip",
          },
          evidence: [
            { kind: "url_pattern", detail: "/products/ path" },
            { kind: "json_ld", detail: "Product schema with offers" },
          ],
        },
        {
          url: "https://solix.example.com/products/solix-c800-plus",
          title: "Anker SOLIX C800 Plus Portable Power Station",
          rank: 2,
          score: 0.51,
          rationale: {
            product_alignment: "768Wh capacity with 12V output covers shorter fridge runtimes",
            persona_fit: "Budget-adjacent capacity seekers",
            scenario_fit: "Shorter overnight trips with lower loads",
          },
          evidence: [{ kind: "url_pattern", detail: "/products/ path" }],
        },
      ],
    },
    {
      intent_id: "intent_whole_home_backup",
      scenario_id: null,
      persona_id: null,
      status: "unmatched",
      matches: [],
    },
  ],
};

/**
 * Product landing-page inventory — mirrors the shape
 * GET /v1/plugin/products/inventory serves: one product landing page and
 * one collection page, each with classification evidence and provenance.
 */
export const PRODUCT_INVENTORY: ProductInventoryPayload = {
  run_id: "run_inv_01",
  version: 1,
  shop_id: "shop_solix_demo",
  site_url: "https://solix.example.com",
  page_count: 2,
  platform: "shopify",
  provenance: "site_crawl",
  robots: { rootAllowed: true, sitemaps: ["https://solix.example.com/sitemap.xml"] },
  created_at: "2026-11-29T13:00:00.000Z",
  pages: [
    {
      url: "https://solix.example.com/products/solix-c1000",
      title: "Anker SOLIX C1000 Portable Power Station",
      platform: "shopify",
      classification: "product_landing_page",
      provenance: "crawl_measured",
      evidence: [
        { kind: "url_pattern", detail: "/products/ path", provenance: "crawl_measured" },
        { kind: "json_ld", detail: "Product schema with offers", provenance: "crawl_measured" },
      ],
    },
    {
      url: "https://solix.example.com/collections/portable-power-stations",
      title: "Portable Power Stations",
      platform: "shopify",
      classification: "collection_or_other",
      provenance: "crawl_measured",
      evidence: [{ kind: "url_pattern", detail: "/collections/ path", provenance: "crawl_measured" }],
    },
  ],
};

/**
 * Three v3 library records (correction spec §3 shape) mirroring the
 * buyer intents above: one scored + approved + covered, one measured
 * demand but unscored visibility, one not-measured everywhere with an
 * explicit unscored reason and no landing pages (a coverage gap).
 */
export const INTENT_LIBRARY_RECORDS: IntentLibraryRecordPayload[] = [
  {
    schema_version: "3.0.0",
    intent_id: "intent_s2000_vs_rivals",
    intent_version: 1,
    scope: "product",
    brand_id: "brand_solix_demo",
    intent_name: "S2000 vs rival power stations",
    persona_id: "persona_rv",
    scenario_id: "scenario_shelf",
    scenario_type: "final_shelf_comparison",
    buyer_stage: "Comparison",
    intent_category: "Comparison",
    persona: "Overlanding weekend planner",
    pain_point: "Cannot tell whether S2000 outlasts a competitor's unit on a 3-day trip",
    country: "US",
    language: "en",
    prompts: [
      {
        prompt_id: "prompt_vs_1",
        text: "S2000 vs EcoFlow River 3 which lasts longer camping",
        funnel_stage: "head_to_head_comparison",
        branded: true,
        language: "en",
      },
      {
        prompt_id: "prompt_vs_2",
        text: "best 2000w power station comparison for overlanding",
        funnel_stage: "head_to_head_comparison",
        branded: false,
        language: "en",
      },
    ],
    recommended_content: {
      angle: "Side-by-side runtime table under 3-day loads",
      required_proof: "Measured Wh draw from the runtime log",
      recommended_cta: "Compare the full spec sheet",
    },
    landing_urls: ["https://solix-demo.example.com/products/s2000"],
    sku_ids: ["SKU-S2000"],
    evidence_urls: ["https://solix-demo.example.com/products/s2000"],
    generation_method: "llm",
    generation_model: "fixture-model-1",
    measurement_status: "measured",
    measurement_source: "chatgpt.com, perplexity",
    visibility_pct: 41.2,
    confidence: "high",
    demand: {
      keywords: ["s2000 vs ecoflow river 3"],
      monthly_search_volume: 880,
      cpc: 1.24,
      competition: 0.41,
      status: "measured",
      source: "dataforseo",
      enrichment_run_id: "enr_1",
      enrichment_version: 1,
    },
    priority: { tier: "S", volume_tier: "high", fit_score: 0.82, void_rate_pct: 58.8, status: "scored" },
    review_status: "draft",
    merchant_edited: false,
    generated_at: "2026-11-22T00:00:00Z",
  },
  {
    schema_version: "3.0.0",
    intent_id: "intent_how_long_fridge",
    intent_version: 1,
    scope: "product",
    brand_id: "brand_solix_demo",
    intent_name: "How long the S2000 runs a 12V fridge",
    persona_id: "persona_van",
    scenario_id: "scenario_fridge",
    scenario_type: "daily_pain",
    buyer_stage: "Solution Research",
    intent_category: "Feature",
    persona: "Van-life weekend cook",
    pain_point: "Needs runtime math for a 12V fridge before trusting the spec sheet",
    country: "US",
    language: "en",
    prompts: [
      {
        prompt_id: "prompt_fridge_1",
        text: "how long will a power station run a 12v fridge",
        funnel_stage: "use_case_scenario",
        branded: false,
        language: "en",
      },
    ],
    recommended_content: {
      angle: "Runtime calculator for common 12V fridges",
      required_proof: "Spec-sheet Wh capacity with duty-cycle assumption",
      recommended_cta: "Check your fridge's runtime",
    },
    landing_urls: [],
    sku_ids: ["SKU-S2000"],
    evidence_urls: ["https://solix-demo.example.com/products/s2000#runtime"],
    generation_method: "llm",
    generation_model: "fixture-model-1",
    measurement_status: "not_measured",
    measurement_source: null,
    visibility_pct: null,
    confidence: "medium",
    demand: {
      keywords: ["12v fridge power station runtime"],
      monthly_search_volume: 1300,
      cpc: 0.87,
      competition: 0.52,
      status: "measured",
      source: "dataforseo",
      enrichment_run_id: "enr_1",
      enrichment_version: 1,
    },
    priority: {
      tier: null,
      volume_tier: "high",
      fit_score: 0.6,
      void_rate_pct: null,
      status: "unscored",
      unscored_reason: "gap_not_measured",
    },
    review_status: "draft",
    merchant_edited: false,
    generated_at: "2026-11-22T00:00:00Z",
  },
  {
    schema_version: "3.0.0",
    intent_id: "intent_solar_sizing",
    intent_version: 1,
    scope: "brand",
    brand_id: "brand_solix_demo",
    intent_name: "Solar panel sizing for S2000",
    persona_id: "persona_cabin",
    scenario_id: "scenario_solar",
    scenario_type: "solution_fit",
    buyer_stage: "Solution Research",
    intent_category: "Compatibility",
    persona: "Off-grid cabin owner",
    pain_point: "Unsure which panel wattage recharges the S2000 in a day",
    country: "US",
    language: "en",
    prompts: [
      {
        prompt_id: "prompt_solar_1",
        text: "what watt solar panel charges a s2000 in one day",
        funnel_stage: "use_case_scenario",
        branded: true,
        language: "en",
      },
    ],
    recommended_content: {
      angle: "Solar sizing guide mapped to full-sun day hours",
      required_proof: "Solar input spec from the product page",
      recommended_cta: "See the solar guide",
    },
    landing_urls: [],
    sku_ids: [],
    evidence_urls: ["https://solix-demo.example.com/pages/solar-guide"],
    generation_method: "llm",
    generation_model: "fixture-model-1",
    measurement_status: "not_measured",
    measurement_source: null,
    visibility_pct: null,
    confidence: "low",
    demand: {
      keywords: ["solar panel size for s2000"],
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
      fit_score: 0.4,
      void_rate_pct: null,
      status: "unscored",
      unscored_reason: "volume_not_measured",
    },
    review_status: "approved",
    merchant_edited: false,
    generated_at: "2026-11-22T00:00:00Z",
  },
];
