/**
 * Shared v3 test fixtures (Intent Library correction spec §3). All values
 * are placeholder data — nothing here is measured; provenance sources name
 * their origin, never a real provider call.
 */

import { V2_TIMESTAMP } from "./fixtures-v2.js";
import type { IntentLibraryRecordV3 } from "./intent-library-record-v3.js";
import type { LegacyIntentUnitInput } from "./legacy-mapping-v3.js";

export const exampleIntentLibraryRecordV3: IntentLibraryRecordV3 = {
  schema_version: "3.0.0",
  intent_id: "int_camping_fridge_runtime",
  intent_version: 1,
  scope: "brand",
  brand_id: "brand_solix",
  intent_name: "Camping Fridge Runtime",
  persona_id: "persona_weekend_camper",
  scenario_id: "scenario_weekend_trip_planning",
  scenario_type: "daily_pain",
  buyer_stage: "Solution Research",
  intent_category: "Technical",
  persona: "Weekend Camper",
  pain_point: "Cannot tell which power station runs a camping fridge overnight",
  country: "US",
  language: "en",
  prompts: [
    {
      prompt_id: "prompt_fridge_runtime_overnight",
      text: "Which portable power station can run my camping fridge for two nights?",
      funnel_stage: "use_case_scenario",
      branded: false,
      language: "en",
    },
  ],
  recommended_content: {
    angle: "Runtime math for a 12V fridge off the spec sheet",
    required_proof: "The product page states the 1024Wh capacity and fridge runtime estimate",
    recommended_cta: "See the runtime calculator",
  },
  landing_urls: [],
  sku_ids: [],
  evidence_urls: ["https://www.example.com/products/s2000"],
  generation_method: "llm_with_page_evidence",
  generation_model: "gemini-2.5-pro",
  measurement_status: "not_measured",
  measurement_source: null,
  visibility_pct: null,
  confidence: "high",
  demand: {
    keywords: ["camping fridge power station"],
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
    fit_score: 0.9,
    void_rate_pct: null,
    status: "unscored",
    unscored_reason: "volume_not_measured",
  },
  review_status: "draft",
  merchant_edited: false,
  generated_at: V2_TIMESTAMP,
};

/**
 * The plugin seed's intent_units shape (LegacyIntentUnitInput), mirroring
 * the seed fixtures — v1 vocabulary, free-form intent id, no market
 * context. The market the mapper maps against is supplied by the caller.
 */
export const exampleLegacyIntentUnit: LegacyIntentUnitInput = {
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
    {
      prompt_text: "How does the S2000 compare with rival power stations on a 3-day trip?",
      is_primary: true,
    },
  ],
};

export const LEGACY_INTENT_UNIT_MARKET = {
  brand_id: "brand_solix",
  country: "US",
  language: "en",
};
