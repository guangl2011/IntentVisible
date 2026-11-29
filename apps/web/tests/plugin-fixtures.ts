import type {
  AttributionPayload,
  AuditPayload,
  BuyerIntentPayload,
  CommissionLedgerPayload,
  MarketingMapGraphPayload,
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
      formula: "gap_pct × gross attributed commission (estimated)",
      note: null,
    },
    {
      intent_id: "intent_solar_sizing",
      score: null,
      basis: "estimated",
      formula: "gap_pct × gross attributed commission — not computable without a measurement",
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
      gross_commission: 19.31,
      refund_offsets: -19.31,
      net_commission: 0,
      status: "refunded",
    },
    {
      order_id: "order_1002",
      order_number: "#1002",
      gross_commission: 19.32,
      refund_offsets: 0,
      net_commission: 19.32,
      status: "pending",
    },
    {
      order_id: "order_1004",
      order_number: "#1004",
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
 * marketing_map storage: one full persona chain (scenario → intent)
 * plus a bare persona.
 */
export const MARKETING_MAP: MarketingMapGraphPayload = {
  schema_version: "marketing-map.v2",
  shop_id: "shop_solix_demo",
  kb_id: "kb_01",
  kb_version: 3,
  map_version: 2,
  provenance: "generated_from_kb",
  data_mode: "llm_simulated",
  generated_at: "2026-11-29T12:00:00.000Z",
  personas: [
    {
      persona_id: "persona_rv",
      name: "RV boondocker",
      core_role: "Runs appliances off a portable power station while camping off-grid",
      anxiety: "Running out of power mid-trip with no recharge option",
      primary_focus: "Capacity and recharge flexibility",
      cognition_level: "Researcher — compares specs across reviews",
      price_sensitivity: "Mid — pays for verified capacity",
      data_mode: "llm_simulated",
      provenance: "generated_from_kb",
    },
    {
      persona_id: "persona_emergency",
      name: "Emergency-prep homeowner",
      core_role: "Keeps essentials powered during outages",
      data_mode: "llm_simulated",
      provenance: "generated_from_kb",
    },
  ],
  scenarios: [
    {
      scenario_id: "scenario_fridge",
      persona_id: "persona_rv",
      name: "Running a 12V fridge off a portable power station overnight",
      key_constraint: "Wh capacity must cover 10+ hours of compressor cycling",
      decision_window: "Days — compares before a trip",
      use_environment: "Off-grid campsite",
      trigger_situation: "Planning a first multi-day boondocking trip",
      data_mode: "llm_simulated",
      provenance: "generated_from_kb",
    },
  ],
  intents: [
    {
      intent_id: "intent_fridge_runtime",
      scenario_id: "scenario_fridge",
      name: "How long will a 1000Wh power station run a 12V fridge?",
      core_need: "A concrete runtime estimate for a specific fridge class",
      intent_type: "informational — comparison math",
      purchase_intent: "medium",
      implicit_comparison: "EcoFlow / Jackery capacity per dollar",
      expected_answer_format: "Short runtime table with assumptions stated",
      data_mode: "llm_simulated",
      provenance: "generated_from_kb",
    },
    {
      intent_id: "intent_whole_home_backup",
      scenario_id: "scenario_fridge",
      name: "Which power station can back up my whole home during an outage?",
      core_need: "Whole-home backup coverage during multi-day grid outages",
      intent_type: "informational — capability question",
      purchase_intent: "high",
      implicit_comparison: "Fixed home batteries vs portable stations",
      expected_answer_format: "Coverage answer with transfer-switch requirements",
      data_mode: "llm_simulated",
      provenance: "generated_from_kb",
    },
  ],
};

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
      scenario_id: "scenario_fridge",
      persona_id: "persona_rv",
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
      scenario_id: "scenario_fridge",
      persona_id: "persona_rv",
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
