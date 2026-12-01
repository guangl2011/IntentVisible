/**
 * Shared test fixtures for the site-visibility feature (task todo_tYZCGQRd
 * deliverable 5): a deterministic Marketing Map graph, in-memory stores, a
 * scriptable fake treg client, a controllable queue, and a fixed clock —
 * the fake-client rule: no test ever touches the network or TREG_TOKEN.
 */

import type { IntentLibraryRecordV3, MarketingGraph } from "@intentvisible/core-schema";

import { promptIdFor } from "./library-projection.js";
import type {
  VisibilityPrompt,
  VisibilityPromptSet,
  VisibilityRun,
} from "./types.js";
import type { VisibilityPromptSetStore, VisibilityRunStore } from "./store.js";
import type { TregAiSearch } from "./pipeline.js";
import type { AnalyzeQueue } from "../../queue.js";

export const SHOP = "shop_demo";
export const BRAND = "VoltWay";
export const BRAND_DOMAIN = "voltway.com";
export const COMPETITORS = ["EcoFlow", "Bluetti"];

/** The fixture graph's production timestamp — before any test-fixed now. */
export const FIXED_NOW_EARLIER = "2026-11-29T00:00:00.000Z";

/**
 * A valid two-persona Marketing Graph in core-schema shape (correction
 * spec §4 T2): six-field personas, three scenarios per persona (one per
 * MECE type), traits that cite the fixture registry or carry the explicit
 * assumption flag, and an empty intent-topic set — no measurement exists
 * to fill it with.
 */
export function testGraph(): MarketingGraph {
  const provenance = { source: "fixture-model", retrieved_at: FIXED_NOW_EARLIER };
  const trait = (text: string, evidenceUrls: string[]): MarketingGraph["personas"][number]["demographics"] => ({
    text,
    assumption: evidenceUrls.length === 0,
    evidence_urls: evidenceUrls,
  });
  const persona = (
    personaId: string,
    archetype: string,
    demographics: string,
    frustration: string,
    bias: string,
    trigger: string,
  ): MarketingGraph["personas"][number] => ({
    schema_version: "2.0.0",
    persona_id: personaId,
    brand_id: "brand_voltway",
    archetype,
    demographics: trait(demographics, ["https://voltway.com/about"]),
    core_frustrations: [trait(frustration, [])],
    cognitive_biases: [trait(bias, ["https://voltway.com/reviews"])],
    decision_triggers: [trait(trigger, [])],
    ai_language_fingerprint: trait(`asks about ${archetype.toLowerCase()} needs in plain language`, []),
    data_mode: "llm_estimated",
    provenance,
    generated_at: FIXED_NOW_EARLIER,
  });
  const scenario = (
    scenarioId: string,
    personaId: string,
    scenarioType: MarketingGraph["scenarios"][number]["scenario_type"],
    description: string,
  ): MarketingGraph["scenarios"][number] => ({
    schema_version: "2.0.0",
    scenario_id: scenarioId,
    persona_id: personaId,
    brand_id: "brand_voltway",
    scenario_type: scenarioType,
    description: trait(description, ["https://voltway.com/products"]),
    data_mode: "llm_estimated",
    provenance,
    generated_at: FIXED_NOW_EARLIER,
  });
  return {
    schema_version: "2.0.0",
    graph_id: "graph_voltway",
    graph_version: 1,
    brand_id: "brand_voltway",
    business_model: "dtc",
    value_proposition: trait("verified capacity math for portable power", ["https://voltway.com/about"]),
    moats: [trait("published third-party test data", ["https://voltway.com/tests"])],
    competitors: [
      {
        brand_id: "brand_ecoflow",
        name: "EcoFlow",
        relation: "direct",
        claims: [],
        evidence_urls: ["https://ecoflow.com/compare"],
        data_mode: "llm_estimated",
        provenance,
      },
    ],
    personas: [
      persona(
        "persona_vanlife",
        "Vanlife traveler",
        "Runs a small office from a converted van",
        "the power station dies mid-trip and leaves them offline",
        "trusts owner reviews over spec sheets",
        "books a week of camping and plans power around it",
      ),
      persona(
        "persona_prep",
        "Emergency-prep homeowner",
        "Keeps essentials powered during outages",
        "outage timing is unpredictable and batteries sit unused",
        "overweights worst-case outage scenarios",
        "a storm forecast starts the shopping cycle",
      ),
    ],
    scenarios: [
      scenario("scenario_vanlife_daily", "persona_vanlife", "daily_pain", "Working a full day from the van on one charge"),
      scenario("scenario_vanlife_storm", "persona_vanlife", "acute_trigger", "Multi-day cloud cover with no solar recharge"),
      scenario("scenario_vanlife_shelf", "persona_vanlife", "final_shelf_comparison", "Choosing between two stations at checkout"),
      scenario("scenario_prep_daily", "persona_prep", "daily_pain", "Keeping a fridge and radio alive through a normal week"),
      scenario("scenario_prep_storm", "persona_prep", "acute_trigger", "An outage warning 48 hours before landfall"),
      scenario("scenario_prep_shelf", "persona_prep", "final_shelf_comparison", "Picking a standby unit during the outage itself"),
    ],
    intent_topics: [],
    data_mode: "llm_estimated",
    provenance,
    generated_at: FIXED_NOW_EARLIER,
  };
}

export const FIXED_NOW = "2026-11-29T12:00:00.000Z";

export const testClock = {
  nowMs: () => Date.parse(FIXED_NOW),
  isoNow: () => FIXED_NOW,
  sleep: async () => {},
};

/** Queue that never starts work on its own — tests drain it deterministically. */
export class TestQueue implements AnalyzeQueue {
  private readonly works: Array<() => Promise<void>> = [];

  enqueue(work: () => Promise<void>): void {
    this.works.push(work);
  }

  /** Runs every queued job to completion — tests drive this explicitly. */
  async drain(): Promise<void> {
    while (this.works.length > 0) {
      const work = this.works.shift();
      if (work) {
        await work();
      }
    }
  }
}

export class MemoryPromptSetStore implements VisibilityPromptSetStore {
  private readonly entries = new Map<string, VisibilityPromptSet>();
  /** Save order — the tie-break when two sets share a version. */
  private readonly savedOrder = new Map<string, number>();
  private sequence = 0;

  async current(shopId: string): Promise<VisibilityPromptSet | null> {
    const all = [...this.entries.values()]
      .filter((entry) => entry.shopId === shopId)
      .sort(
        (a, b) =>
          b.version - a.version || (this.savedOrder.get(b.id) ?? 0) - (this.savedOrder.get(a.id) ?? 0),
      );
    return all[0] ?? null;
  }

  async get(id: string): Promise<VisibilityPromptSet | null> {
    return this.entries.get(id) ?? null;
  }

  async nextVersion(shopId: string): Promise<number> {
    const current = await this.current(shopId);
    return current === null ? 1 : current.version + 1;
  }

  async save(entry: VisibilityPromptSet): Promise<void> {
    this.entries.set(entry.id, entry);
    this.savedOrder.set(entry.id, this.sequence);
    this.sequence += 1;
  }
}

export class MemoryRunStore implements VisibilityRunStore {
  private readonly entries = new Map<string, VisibilityRun>();

  async get(id: string): Promise<VisibilityRun | null> {
    return [...this.entries.values()].find((run) => run.id === id) ?? null;
  }

  async latestForShop(shopId: string): Promise<VisibilityRun | null> {
    const all = [...this.entries.values()]
      .filter((run) => run.shopId === shopId)
      .sort((a, b) => b.version - a.version);
    return all[0] ?? null;
  }

  async latestCompletedForShop(shopId: string): Promise<VisibilityRun | null> {
    const all = [...this.entries.values()]
      .filter((run) => run.shopId === shopId && run.status === "complete")
      .sort((a, b) => b.version - a.version);
    return all[0] ?? null;
  }

  async activeForShop(shopId: string): Promise<VisibilityRun | null> {
    const all = [...this.entries.values()]
      .filter((run) => run.shopId === shopId && (run.status === "queued" || run.status === "running"))
      .sort((a, b) => b.version - a.version);
    return all[0] ?? null;
  }

  async nextVersion(shopId: string): Promise<number> {
    const latest = await this.latestForShop(shopId);
    return latest === null ? 1 : latest.version + 1;
  }

  async save(run: VisibilityRun): Promise<void> {
    this.entries.set(run.id, run);
  }

  async update(run: VisibilityRun): Promise<void> {
    this.entries.set(run.id, run);
  }
}

/**
 * Scriptable fake treg AI search client. The script maps "engine::prompt"
 * (or the wildcard "engine::*") to an answer: a text, null (a miss), an
 * Error (an engine failure), or { text, cited_urls }. Prompts not scripted
 * throw a scripted missing-script error so a runner bug cannot pass
 * unnoticed.
 */
export type FakeAnswer = string | null | Error | { text: string; cited_urls?: string[] };

export class FakeTreg implements TregAiSearch {
  readonly script = new Map<string, FakeAnswer>();
  readonly calls: Array<{ engine: string; prompt: string }> = [];

  ask(engine: "chatgpt_search" | "claude" | "perplexity" | "gemini" | "google_ai_overviews", request: { prompt: string }) {
    this.calls.push({ engine, prompt: request.prompt });
    // Explicit has() checks: a scripted null (a provider miss) must not fall
    // through to the wildcard via ?? — null is a scripted value, not absence.
    const exactKey = `${engine}::${request.prompt}`;
    const wildcardKey = `${engine}::*`;
    const scripted = this.script.has(exactKey)
      ? this.script.get(exactKey)
      : this.script.get(wildcardKey);
    if (scripted === undefined) {
      return Promise.reject(new Error(`FakeTreg: no scripted answer for ${engine}::${request.prompt}`));
    }
    if (scripted instanceof Error) {
      return Promise.reject(scripted);
    }
    // A scripted null is a provider miss: the engine answered with nothing.
    if (scripted === null) {
      return Promise.resolve({
        answer_text: null,
        cited_urls: [],
        data_mode: "provider_measured" as const,
      });
    }
    if (typeof scripted === "string") {
      return Promise.resolve({
        answer_text: scripted,
        cited_urls: [],
        data_mode: "provider_measured" as const,
      });
    }
    return Promise.resolve({
      answer_text: scripted.text,
      cited_urls: scripted.cited_urls ?? [],
      data_mode: "provider_measured" as const,
    });
  }
}

/**
 * A recorded prompt fixture — the set the pre-T2 template generator
 * produced for the demo shop. The T2 generator cannot derive prompt sets
 * from the PSI map (its intent topics are not scenario-bound), so tests
 * that exercise monitoring and audit flows over a stored prompt set use
 * this recording, exactly as stored. Generation behavior itself is
 * covered by generate.test.ts's typed-empty assertions.
 */
export function testPrompts(overrides?: { brand?: string; competitors?: string[] }): VisibilityPrompt[] {
  const brand = overrides?.brand ?? BRAND;
  const competitors = overrides?.competitors ?? COMPETITORS;
  const prompts = [
    {
      buyer_stage: "category_discovery" as const,
      prompt: "I'm trying to figure out portable power stations for van life. What are the best options out there, and what should I look for beyond the price tag?",
    },
    {
      buyer_stage: "use_case_scenario" as const,
      prompt: "Planning a week of national-park camping with a laptop and a fridge. I need a portable power station for van life — which option would actually work for me, and why?",
    },
    {
      buyer_stage: "use_case_scenario" as const,
      prompt: "My situation: a week of national-park camping with a laptop and a fridge. Budget and constraints: not fixed yet. What should I pick to handle a portable power station for van life without overpaying?",
    },
    {
      buyer_stage: "head_to_head_comparison" as const,
      prompt: `${brand} vs its main competitors for a portable power station for van life — compare them head to head and tell me which one you'd choose and why.`,
    },
    {
      buyer_stage: "trust_support_purchase_validation" as const,
      prompt: `Is ${brand} actually reliable for a portable power station for van life? Before I buy, are there any real complaints about support, warranty, or post-purchase experience I should know about?`,
    },
    {
      buyer_stage: "category_discovery" as const,
      prompt: "I'm trying to figure out the longest-lasting fast-charging portable power station. What are the best options out there, and what should I look for beyond the price tag?",
    },
    {
      buyer_stage: "use_case_scenario" as const,
      prompt: "Planning a week of national-park camping with a laptop and a fridge. I need the longest-lasting fast-charging portable power station — which option would actually work for me, and why?",
    },
    {
      buyer_stage: "use_case_scenario" as const,
      prompt: "My situation: a week of national-park camping with a laptop and a fridge. Budget and constraints: not fixed yet. What should I pick to handle the longest-lasting fast-charging portable power station without overpaying?",
    },
    {
      buyer_stage: "head_to_head_comparison" as const,
      prompt: `${brand} vs its main competitors for the longest-lasting fast-charging portable power station — compare them head to head and tell me which one you'd choose and why.`,
    },
    {
      buyer_stage: "trust_support_purchase_validation" as const,
      prompt: `Is ${brand} actually reliable for the longest-lasting fast-charging portable power station? Before I buy, are there any real complaints about support, warranty, or post-purchase experience I should know about?`,
    },
  ];
  return prompts.map((variant, index) => {
    // The first five prompts belong to the discovery intent, the rest to
    // the comparison intent — the recorded set's grouping.
    const intentId = index < 5 ? "intent_discover" : "intent_compare";
    return {
      prompt_id: promptIdFor(variant.prompt),
      prompt: variant.prompt,
      buyer_stage: variant.buyer_stage,
      intent_category: intentId === "intent_discover" ? "category_discovery" : "head_to_head_comparison",
      pain_point: "the power station dies mid-trip and leaves them offline",
      persona: "Vanlife traveler",
      scenario_context: "planning a week of national-park camping with a laptop and a fridge",
      language: "en",
      brand,
      competitors,
      recommended_proof: "verified customer reviews, published spec tables, and third-party test data",
      intent_id: intentId,
    };
  });
}

export function testPromptSet(): VisibilityPromptSet {
  return {
    id: "vps_demo",
    shopId: SHOP,
    version: 1,
    provenance: "generated_from_kb",
    mapId: "mm_demo",
    mapVersion: 1,
    language: "en",
    prompts: testPrompts(),
    generationModel: null,
    sourceScope: null,
    createdAt: FIXED_NOW,
  };
}

const LIBRARY_PROMPTS: Record<"intent_discover" | "intent_compare", { funnel_stage: IntentLibraryRecordV3["prompts"][number]["funnel_stage"]; text: string }[]> = {
  intent_discover: [
    { funnel_stage: "category_discovery", text: "I'm trying to figure out portable power stations for van life — what should I look for beyond the price tag?" },
    { funnel_stage: "use_case_scenario", text: "How do I run a small office out of my van for a full day without hookups?" },
    { funnel_stage: "use_case_scenario", text: "I camp off-grid for a week at a time — what power setup keeps my laptop and fridge going?" },
    { funnel_stage: "head_to_head_comparison", text: "VoltWay vs EcoFlow for running a van office all day — which should I pick and why?" },
    { funnel_stage: "trust_support_purchase_validation", text: "Is VoltWay reliable before I buy — are there real complaints about warranty or support I should know about?" },
  ],
  intent_compare: [
    { funnel_stage: "category_discovery", text: "I'm comparing fast-charging portable power stations — what actually separates the good ones?" },
    { funnel_stage: "use_case_scenario", text: "My van loses shore power mid-trip — how much fast-charging capacity do I need to recover in an hour?" },
    { funnel_stage: "use_case_scenario", text: "I need to recharge during a lunch stop — which charging speed is realistic for a van-life setup?" },
    { funnel_stage: "head_to_head_comparison", text: "VoltWay vs EcoFlow on charge speed for a van conversion — which one recovers faster and why?" },
    { funnel_stage: "trust_support_purchase_validation", text: "Does VoltWay honor its warranty in practice — what do verified owners say about fast-charge degradation?" },
  ],
};

/**
 * The library records the T5 projection reads: two intents, each holding
 * the fixed five-prompt buyer-voice composition an LLM pass wrote (recorded
 * fixture content — no test touches the network). `testLibraryRecord`
 * clones one so tests can flip review_status or merchant_edited without
 * cross-test mutation.
 */
export function testLibraryRecord(intentId: keyof typeof LIBRARY_PROMPTS): IntentLibraryRecordV3 {
  const category = intentId === "intent_discover" ? "Educational" : "Vendor Comparison";
  return {
    schema_version: "3.0.0",
    intent_id: intentId,
    intent_version: 1,
    scope: "brand",
    brand_id: "brand_voltway",
    intent_name: intentId === "intent_discover" ? "Van-life power discovery" : "Fast-charge comparison",
    persona_id: "persona_vanlife",
    scenario_id: "scenario_vanlife_daily",
    scenario_type: "daily_pain",
    buyer_stage: "Solution Research",
    intent_category: category,
    persona: "Vanlife traveler",
    pain_point: "the power station dies mid-trip and leaves them offline",
    country: "US",
    language: "en",
    prompts: LIBRARY_PROMPTS[intentId]!.map((prompt, index) => ({
      prompt_id: `prompt_${intentId}_${index}`,
      text: prompt.text,
      funnel_stage: prompt.funnel_stage,
      branded: prompt.funnel_stage === "head_to_head_comparison" || prompt.funnel_stage === "trust_support_purchase_validation",
      language: "en",
    })),
    recommended_content: {
      angle: "Capacity math for a van office day",
      required_proof: "The VoltWay product page publishes the 512Wh spec table and the 4.6-star review count",
      recommended_cta: "See the capacity calculator",
    },
    landing_urls: ["https://voltway.com/products/voltcore"],
    sku_ids: [],
    evidence_urls: ["https://voltway.com/about", "https://voltway.com/products/voltcore"],
    generation_method: "llm_with_page_evidence",
    generation_model: "gemini-2.5-pro",
    measurement_status: "not_measured",
    measurement_source: null,
    visibility_pct: null,
    confidence: "high",
    demand: {
      keywords: ["van life power station"],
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
    review_status: "approved",
    merchant_edited: false,
    generated_at: FIXED_NOW_EARLIER,
  };
}

/** The approved-only library view the projection pipeline reads by default. */
export function testLibraryRecords(): IntentLibraryRecordV3[] {
  return [testLibraryRecord("intent_discover"), testLibraryRecord("intent_compare")];
}
