/**
 * The recorded Intent Library expansion fixture (correction spec §4 test
 * rules: every LLM call in tests replays a recorded response — never the
 * network). The expansion responses pair with the T2 recorded Solix
 * fixture: each cites only the recorded evidence registry (the KB's cited
 * URLs plus the inventory page URLs), so replaying them against any other
 * KB fails evidence validation by design.
 *
 * The recorded graph from the T2 fixture carries nine scenarios (three
 * personas × three MECE types), in Stage A flattening order. One recorded
 * expansion response per scenario, same order — 20 intents total,
 * spanning all six canonical buyer stages and nine categories.
 */

import type { LlmAdapter, LlmRequest } from "@intentvisible/intent-engine";
import { LlmError } from "@intentvisible/intent-engine";

import type { EnrichedKeyword } from "../keyword-enrichment/types.js";

import type { IntentLibraryPipelineDeps } from "./pipeline.js";

import {
  recordedAdapter as mapAdapter,
  RECORDED_ABOUT_URL as ABOUT_URL,
  RECORDED_FAQ_URL as FAQ_URL,
  RECORDED_MODEL,
  RECORDED_S2000_URL as S2000_URL,
} from "../marketing-map/recorded-fixture.js";

export const RECORDED_EVIDENCE_REGISTRY: readonly string[] = [ABOUT_URL, FAQ_URL, S2000_URL];

/** One recorded expansion candidate — the model's raw envelope entry. */
interface RecordedIntent {
  intent_name: string;
  topic: string;
  buyer_stage: string;
  intent_category: string;
  pain_point: string;
  evidence_urls: string[];
  demand_keywords: string[];
  fit_score: number;
  confidence: "low" | "medium" | "high";
  seed_prompt: string;
  recommended_content: { angle: string; required_proof: string; recommended_cta: string };
}

function intent(spec: RecordedIntent): RecordedIntent {
  return spec;
}

const rvDailyPain: RecordedIntent[] = [
  intent({
    intent_name: "how long a power station runs a 12v fridge overnight",
    topic: "fridge runtime overnight",
    buyer_stage: "Problem Discovery",
    intent_category: "Educational",
    pain_point: "advertised runtime never survives a real 12v fridge overnight",
    evidence_urls: [ABOUT_URL, S2000_URL],
    demand_keywords: ["12v fridge power station runtime", "fridge overnight camping battery"],
    fit_score: 0.9,
    confidence: "high",
    seed_prompt: "how long will a power station run my 12v camping fridge overnight",
    recommended_content: {
      angle: "published compressor-cycle runtime math for the S2000",
      required_proof: "the Wh capacity and compressor draw figures on the S2000 page",
      recommended_cta: "see the runtime chart",
    },
  }),
  intent({
    intent_name: "why my camping battery dies before morning",
    topic: "battery dies overnight",
    buyer_stage: "Problem Discovery",
    intent_category: "Pain Point",
    pain_point: "a dead house battery the morning after arrival ends the trip",
    evidence_urls: [FAQ_URL],
    demand_keywords: ["camping battery dies overnight"],
    fit_score: 0.7,
    confidence: "medium",
    seed_prompt: "why does my camping battery keep dying before morning",
    recommended_content: {
      angle: "the common causes of overnight battery death and sizing fixes",
      required_proof: "no on-page proof found — create: a sizing worksheet",
      recommended_cta: "size my setup",
    },
  }),
  intent({
    intent_name: "what capacity covers two nights of fridge plus lights",
    topic: "capacity for two nights",
    buyer_stage: "Solution Research",
    intent_category: "Educational",
    pain_point: "capacity math for a multi-day trip is opaque and guesswork",
    evidence_urls: [ABOUT_URL, S2000_URL],
    demand_keywords: ["power station capacity two nights", "wh calculator camping"],
    fit_score: 0.85,
    confidence: "high",
    seed_prompt: "what capacity power station covers two nights of fridge and lights",
    recommended_content: {
      angle: "a two-night worked example with the S2000's spec sheet",
      required_proof: "the published capacity figures on the S2000 page",
      recommended_cta: "read the worked example",
    },
  }),
];

const rvAcuteTrigger: RecordedIntent[] = [
  intent({
    intent_name: "quiet power station for a campground fridge",
    topic: "quiet campground fridge power",
    buyer_stage: "Solution Research",
    intent_category: "Solution Research",
    pain_point: "loud generators break campground quiet hours",
    evidence_urls: [FAQ_URL],
    demand_keywords: ["quiet camping fridge power", "silent power station campground"],
    fit_score: 0.8,
    confidence: "medium",
    seed_prompt: "which quiet power station keeps a campground fridge running",
    recommended_content: {
      angle: "silent operation vs generator noise, with measured dB",
      required_proof: "no on-page proof found — create: a dB measurement note",
      recommended_cta: "hear the difference",
    },
  }),
  intent({
    intent_name: "spoiled food after a warm night what should I buy instead",
    topic: "spoiled food replacement",
    buyer_stage: "Awareness",
    intent_category: "Pain Point",
    pain_point: "a cooler of spoiled food after a warm night",
    evidence_urls: [FAQ_URL, ABOUT_URL],
    demand_keywords: ["keep food cold camping no ice"],
    fit_score: 0.6,
    confidence: "low",
    seed_prompt: "how do I keep camp food cold for days without ice",
    recommended_content: {
      angle: "fridge-vs-cooler reliability for multi-day trips",
      required_proof: "no on-page proof found — create: a trip-length guide",
      recommended_cta: "plan my trip",
    },
  }),
];

const rvShelfComparison: RecordedIntent[] = [
  intent({
    intent_name: "runtime at freezer temperature compared across two stations",
    topic: "freezer runtime comparison",
    buyer_stage: "Vendor Evaluation",
    intent_category: "Vendor Comparison",
    pain_point: "runtime-at-freezer specs are not comparable across brands",
    evidence_urls: [S2000_URL, ABOUT_URL],
    demand_keywords: ["freezer runtime comparison power station"],
    fit_score: 0.75,
    confidence: "medium",
    seed_prompt: "compare freezer runtime between the leading power stations",
    recommended_content: {
      angle: "a like-for-like freezer runtime table",
      required_proof: "the published discharge curves on the S2000 page",
      recommended_cta: "see the comparison table",
    },
  }),
  intent({
    intent_name: "which station survives daily deep discharges longest",
    topic: "cycle life endurance",
    buyer_stage: "Vendor Evaluation",
    intent_category: "Technical",
    pain_point: "cycle-life claims are unverifiable marketing numbers",
    evidence_urls: [S2000_URL],
    demand_keywords: ["lifepo4 cycle life comparison"],
    fit_score: 0.7,
    confidence: "medium",
    seed_prompt: "which power station survives daily deep discharges the longest",
    recommended_content: {
      angle: "chemistry and cycle ratings explained honestly",
      required_proof: "the LiFePO4 cycle rating on the S2000 page",
      recommended_cta: "check the chemistry",
    },
  }),
];

const vanDailyPain: RecordedIntent[] = [
  intent({
    intent_name: "working a full day from a van on one charge",
    topic: "full workday van power",
    buyer_stage: "Problem Discovery",
    intent_category: "Educational",
    pain_point: "the van's power dies mid-workday and leaves them offline",
    evidence_urls: [ABOUT_URL],
    demand_keywords: ["van life laptop power all day"],
    fit_score: 0.8,
    confidence: "medium",
    seed_prompt: "can I work a full day from my van on one charge",
    recommended_content: {
      angle: "a laptop-hour estimate for a real workday load",
      required_proof: "no on-page proof found — create: a laptop-hour calculator",
      recommended_cta: "estimate my workday",
    },
  }),
  intent({
    intent_name: "silent power for client calls from the van",
    topic: "silent client call power",
    buyer_stage: "Solution Research",
    intent_category: "Solution Research",
    pain_point: "generator noise is unacceptable on client calls",
    evidence_urls: [FAQ_URL, ABOUT_URL],
    demand_keywords: ["silent van power station"],
    fit_score: 0.75,
    confidence: "medium",
    seed_prompt: "what silent power source works for client calls from my van",
    recommended_content: {
      angle: "silent power options for mobile professionals",
      required_proof: "no on-page proof found — create: a noise comparison",
      recommended_cta: "compare options",
    },
  }),
];

const vanAcuteTrigger: RecordedIntent[] = [
  intent({
    intent_name: "power failure in the middle of a client call",
    topic: "mid call power failure",
    buyer_stage: "Awareness",
    intent_category: "Pain Point",
    pain_point: "a power failure in the middle of a client call costs credibility",
    evidence_urls: [ABOUT_URL],
    demand_keywords: ["backup power remote work van"],
    fit_score: 0.65,
    confidence: "low",
    seed_prompt: "how do I stop losing power mid call in my van office",
    recommended_content: {
      angle: "uninterrupted power for mobile offices",
      required_proof: "no on-page proof found — create: an uptime story",
      recommended_cta: "stay online",
    },
  }),
  intent({
    intent_name: "recharging the van battery between workdays",
    topic: "workday recharge cadence",
    buyer_stage: "Solution Research",
    intent_category: "Technical",
    pain_point: "recharge cadence between workdays is unplanned",
    evidence_urls: [S2000_URL, FAQ_URL],
    demand_keywords: ["power station recharge time solar"],
    fit_score: 0.7,
    confidence: "medium",
    seed_prompt: "how fast can I recharge a power station between workdays",
    recommended_content: {
      angle: "recharge times by input method",
      required_proof: "the recharge spec on the S2000 page",
      recommended_cta: "see recharge times",
    },
  }),
];

const vanShelfComparison: RecordedIntent[] = [
  intent({
    intent_name: "choosing between two stations at checkout by charge cycles",
    topic: "checkout decision by cycles",
    buyer_stage: "Vendor Evaluation",
    intent_category: "Pricing",
    pain_point: "price per usable charge cycle is nowhere published",
    evidence_urls: [S2000_URL, ABOUT_URL],
    demand_keywords: ["power station cost per cycle"],
    fit_score: 0.72,
    confidence: "medium",
    seed_prompt: "which power station gives more charge cycles per dollar",
    recommended_content: {
      angle: "cost-per-cycle math across the lineup",
      required_proof: "the cycle rating and price on the S2000 page",
      recommended_cta: "run the math",
    },
  }),
  intent({
    intent_name: "is the capacity per dollar worth it for weekend work",
    topic: "capacity per dollar value",
    buyer_stage: "Purchase",
    intent_category: "Pricing",
    pain_point: "capacity per dollar comparisons hide real usable capacity",
    evidence_urls: [S2000_URL],
    demand_keywords: ["power station value for money"],
    fit_score: 0.68,
    confidence: "low",
    seed_prompt: "is the capacity per dollar worth it for weekend work trips",
    recommended_content: {
      angle: "usable capacity per dollar, not sticker capacity",
      required_proof: "the rated capacity on the S2000 page",
      recommended_cta: "compare value",
    },
  }),
];

const homeDailyPain: RecordedIntent[] = [
  intent({
    intent_name: "keeping a fridge and radio alive through an ordinary week",
    topic: "weeklong essentials power",
    buyer_stage: "Problem Discovery",
    intent_category: "Educational",
    pain_point: "outage timing is unpredictable and batteries sit unused",
    evidence_urls: [FAQ_URL],
    demand_keywords: ["home backup battery fridge radio"],
    fit_score: 0.8,
    confidence: "high",
    seed_prompt: "what keeps a fridge and radio alive through a week of outages",
    recommended_content: {
      angle: "weekly essentials load planning",
      required_proof: "no on-page proof found — create: an essentials load sheet",
      recommended_cta: "plan my essentials",
    },
  }),
  intent({
    intent_name: "indoor safe backup power with no fumes",
    topic: "indoor safe no fumes",
    buyer_stage: "Solution Research",
    intent_category: "Pain Point",
    pain_point: "gas generators cannot run indoors and kill people with fumes",
    evidence_urls: [ABOUT_URL, FAQ_URL],
    demand_keywords: ["indoor safe backup power", "battery generator no fumes"],
    fit_score: 0.85,
    confidence: "high",
    seed_prompt: "is there indoor safe backup power with no fumes",
    recommended_content: {
      angle: "battery vs generator indoor safety",
      required_proof: "the zero-emission battery chemistry on the S2000 page",
      recommended_cta: "see safety data",
    },
  }),
  intent({
    intent_name: "adding solar to keep a home battery topped up",
    topic: "solar top up home backup",
    buyer_stage: "Expansion",
    intent_category: "Implementation",
    pain_point: "a home battery that never recharges during a long outage",
    evidence_urls: [S2000_URL, FAQ_URL],
    demand_keywords: ["solar panel home battery charging"],
    fit_score: 0.7,
    confidence: "medium",
    seed_prompt: "can I add solar to keep a home battery topped up during outages",
    recommended_content: {
      angle: "solar input compatibility for extended outages",
      required_proof: "the solar input spec on the S2000 page",
      recommended_cta: "check solar input",
    },
  }),
];

const homeAcuteTrigger: RecordedIntent[] = [
  intent({
    intent_name: "storm blackout knocked the fridge out at dinner",
    topic: "storm blackout fridge",
    buyer_stage: "Awareness",
    intent_category: "Educational",
    pain_point: "a storm blackout at dinner spoils a fridge of food",
    evidence_urls: [FAQ_URL],
    demand_keywords: ["what to do in a blackout fridge"],
    fit_score: 0.6,
    confidence: "low",
    seed_prompt: "the storm knocked my power out — how do I keep the fridge cold",
    recommended_content: {
      angle: "first-hour blackout actions for the kitchen",
      required_proof: "no on-page proof found — create: a blackout checklist",
      recommended_cta: "get the checklist",
    },
  }),
  intent({
    intent_name: "same week backup power before the next storm",
    topic: "same week storm purchase",
    buyer_stage: "Purchase",
    intent_category: "Pricing",
    pain_point: "backup power must arrive before the next storm lands",
    evidence_urls: [S2000_URL, ABOUT_URL],
    demand_keywords: ["backup power fast shipping"],
    fit_score: 0.7,
    confidence: "medium",
    seed_prompt: "where can I get backup power delivered this week",
    recommended_content: {
      angle: "availability and delivery promise before storm season",
      required_proof: "no on-page proof found — create: a delivery promise page",
      recommended_cta: "order before the storm",
    },
  }),
];

const homeShelfComparison: RecordedIntent[] = [
  intent({
    intent_name: "capacity per dollar across two backup units",
    topic: "backup capacity per dollar",
    buyer_stage: "Vendor Evaluation",
    intent_category: "Vendor Comparison",
    pain_point: "capacity per dollar comparisons hide usable outage capacity",
    evidence_urls: [S2000_URL, ABOUT_URL],
    demand_keywords: ["home battery capacity per dollar"],
    fit_score: 0.74,
    confidence: "medium",
    seed_prompt: "compare capacity per dollar across home backup units",
    recommended_content: {
      angle: "usable outage capacity per dollar table",
      required_proof: "the rated capacity on the S2000 page",
      recommended_cta: "see the table",
    },
  }),
  intent({
    intent_name: "will it power my sump pump during a storm",
    topic: "sump pump compatibility",
    buyer_stage: "Vendor Evaluation",
    intent_category: "Technical",
    pain_point: "high-draw appliances like sump pumps are a compatibility gamble",
    evidence_urls: [S2000_URL, FAQ_URL],
    demand_keywords: ["power station for sump pump"],
    fit_score: 0.78,
    confidence: "high",
    seed_prompt: "will a power station run my sump pump during a storm",
    recommended_content: {
      angle: "surge vs running watts for pumps",
      required_proof: "the surge wattage on the S2000 page",
      recommended_cta: "check the wattage",
    },
  }),
];

/** One response per recorded graph scenario, in Stage A flattening order:
 * RV (daily_pain, acute_trigger, final_shelf_comparison), Van (…), Homeowner (…). */
export function recordedExpansionResponses(): string[] {
  return [rvDailyPain, rvAcuteTrigger, rvShelfComparison, vanDailyPain, vanAcuteTrigger, vanShelfComparison, homeDailyPain, homeAcuteTrigger, homeShelfComparison].map(
    (intents) => JSON.stringify({ intents }),
  );
}

/**
 * The recorded buyer-voice prompt-set response (correction spec §4 T5):
 * a deterministic derivation from the intent name the user prompt carries
 * — recorded-fixture semantics (no network, replay-stable), with the
 * per-intent variation the shop-wide text dedup requires. The five-prompt
 * composition obeys the validators: unbranded top-of-funnel, a
 * Solix-vs-RivalOne head-to-head, first-person voice, and the explicit
 * absence marker for the required proof (the recorded records carry no
 * landing-page product names to anchor a citation to).
 */
export function recordedPromptSetResponse(userPrompt: string): string {
  const intentName = /INTENT: "([^"]+)"/.exec(userPrompt)?.[1] ?? "this purchase";
  const topic = intentName.replace(/[?!.]/g, "").trim();
  const proofTopic = topic.length > 60 ? `${topic.slice(0, 60).trim()}…` : topic;
  return JSON.stringify({
    prompts: [
      { funnel_stage: "category_discovery", text: `I'm new to ${topic} — what should I look for before I pick anything?` },
      { funnel_stage: "use_case_scenario", text: `How do I handle ${topic} without overspending on features I'll never use?` },
      { funnel_stage: "use_case_scenario", text: `My situation keeps running into ${topic} — what setup would actually work for me?` },
      { funnel_stage: "head_to_head_comparison", text: `Solix vs RivalOne for ${topic} — which should I pick and why?` },
      { funnel_stage: "trust_support_purchase_validation", text: `Is Solix reliable before I buy for ${topic} — any warranty or support complaints I should know about?` },
    ],
    required_proof: `no on-page proof found — create: a ${proofTopic} proof page`,
  });
}

export const RECORDED_EXPANSION_INTENT_COUNT: number =
  rvDailyPain.length +
  rvAcuteTrigger.length +
  rvShelfComparison.length +
  vanDailyPain.length +
  vanAcuteTrigger.length +
  vanShelfComparison.length +
  homeDailyPain.length +
  homeAcuteTrigger.length +
  homeShelfComparison.length;

/**
 * The replay adapter for the whole live chain: Stage A modeling (the
 * recorded entity + personas responses in pass order), one recorded
 * expansion response per scenario call, and the recorded buyer-voice
 * prompt-set response for each T5 call (dispatched by system prompt,
 * derived from the intent the user prompt carries) — cycling forever so
 * repeated generates and re-runs replay deterministically.
 */
export function recordedLibraryAdapter(options?: { mutation?: RecordedExpansionMutation }): LlmAdapter {
  const expansions = recordedExpansionResponses().map((text) => {
    if (options?.mutation === undefined) {
      return text;
    }
    // The mutation stands in for a KB change between two generations —
    // the recorded responses themselves stay byte-identical.
    const parsed = JSON.parse(text) as { intents: RecordedIntent[] };
    return JSON.stringify({ intents: applyMutation(parsed.intents, options.mutation) });
  });
  // The map adapter cycles entity → personas forever; expansion and
  // prompt-generation responses are slotted in by system-prompt dispatch.
  const map = mapAdapter();
  let expansionCall = 0;
  return {
    complete: async (request: LlmRequest) => {
      if (request.system.includes("expanding a usage scenario")) {
        const text = expansions[expansionCall % expansions.length];
        expansionCall += 1;
        if (text === undefined) {
          throw new LlmError("unreachable", "no recorded expansion responses", false);
        }
        return { text, model: RECORDED_MODEL };
      }
      if (request.system.includes("buyer-voice prompt writer")) {
        return { text: recordedPromptSetResponse(request.user), model: RECORDED_MODEL };
      }
      return map.complete(request);
    },
  };
}

// ── FIX-2 test mutations ───────────────────────────────────────────────────

/**
 * A controlled change to the recorded expansion output, applied by
 * `recordedLibraryAdapter({ mutation })` on a second generation — the
 * fixture-level stand-in for a KB change between runs. Rewrites keep the
 * intent's name and topic (so dedup reuses the stored intent_id and bumps
 * the version) and change exactly the named field.
 */
export type RecordedExpansionMutation =
  | { kind: "rewrite_pain_point"; intent_name: string; pain_point: string }
  | { kind: "rewrite_keywords"; intent_name: string; demand_keywords: string[] }
  /** The regeneration no longer produces these intents at all. */
  | { kind: "drop_intents"; intent_names: string[] };

function applyMutation(intents: RecordedIntent[], mutation: RecordedExpansionMutation): RecordedIntent[] {
  switch (mutation.kind) {
    case "rewrite_pain_point":
      return intents.map((spec) =>
        spec.intent_name === mutation.intent_name ? { ...spec, pain_point: mutation.pain_point } : spec,
      );
    case "rewrite_keywords":
      return intents.map((spec) =>
        spec.intent_name === mutation.intent_name
          ? { ...spec, demand_keywords: [...mutation.demand_keywords] }
          : spec,
      );
    case "drop_intents":
      return intents.filter((spec) => !mutation.intent_names.includes(spec.intent_name));
  }
}

// ── Recorded T4 demand enrichment ─────────────────────────────────────────

/** A measured keyword row the way the enrichment relay records it. */
function measuredRow(keyword: string, searchVolume: number, cpc: number, competition: number): EnrichedKeyword {
  return {
    keyword,
    status: "measured",
    volume: { search_volume: searchVolume, cpc, competition, monthly_history: [] },
    serp: [],
  };
}

/** The relay's "no row for this keyword" answer — an answer, never a zero. */
function noDataRow(keyword: string): EnrichedKeyword {
  return { keyword, status: "no_data", volume: null, serp: [] };
}

/**
 * The recorded DataForSEO answers for the recorded expansion's demand
 * keywords (correction spec §4 T4 test rules: the treg call replays a
 * recorded response, never the network). Keywords absent here come back
 * no_data, exactly as the relay does. The S/A/B demo outcome this table
 * produces: one S (fridge runtime — high volume, strong fit, open gap),
 * several A and B tiers, and at least one unscored record (all keywords
 * no_data → volume_not_measured).
 */
export const RECORDED_T4_VOLUMES = new Map<string, EnrichedKeyword>([
  // "how long a power station runs a 12v fridge overnight" (fit 0.9):
  // two measured keywords, the higher volume wins → S when the gap is open.
  ["12v fridge power station runtime", measuredRow("12v fridge power station runtime", 1500, 0.85, 0.42)],
  ["fridge overnight camping battery", measuredRow("fridge overnight camping battery", 220, 0.5, 0.3)],
  ["camping battery dies overnight", measuredRow("camping battery dies overnight", 220, 0.5, 0.3)],
  // Long-tail measured rows — the B tier's volume cases.
  ["power station capacity two nights", noDataRow("power station capacity two nights")],
  ["wh calculator camping", measuredRow("wh calculator camping", 40, 0.2, 0.1)],
  // High-volume rows for fit-driven B cases and the gap_not_measured case.
  ["quiet camping fridge power", measuredRow("quiet camping fridge power", 5000, 0.9, 0.5)],
  ["silent power station campground", noDataRow("silent power station campground")],
]);

/**
 * The recorded T4 enrichment runner the live-mode test server passes as
 * `runDemandEnrichment` — replay only, no network, stable run id/version.
 * Keywords absent from the recorded table come back no_data, exactly as
 * the real relay answers.
 */
export function recordedDemandEnrichment(): IntentLibraryPipelineDeps["runDemandEnrichment"] {
  return async (_shopId, keywords) => ({
    ok: true,
    runId: "kenr_recorded_t4",
    runVersion: 1,
    keywords: keywords.map((keyword) => RECORDED_T4_VOLUMES.get(keyword) ?? noDataRow(keyword)),
  });
}
