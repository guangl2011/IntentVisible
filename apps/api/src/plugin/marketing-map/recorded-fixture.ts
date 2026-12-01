/**
 * The recorded Solix Stage A fixture — the single source of recorded
 * model outputs for every offline surface (unit tests, the dev fixture
 * server, e2e). Spec §4 test rules: all LLM calls in tests use recorded
 * fixtures, never the network. The URLs in the KB are the evidence
 * registry every non-assumption claim must cite, so the recorded KB and
 * the recorded responses travel together — replaying responses against
 * any other KB would fail evidence validation by design.
 */

import type { LlmAdapter, LlmRequest } from "@intentvisible/intent-engine";
import { LlmError } from "@intentvisible/intent-engine";

import type { BrandKnowledgeContent } from "../brand-knowledge/types.js";
import type { ProductInventoryRun } from "../product-inventory/types.js";

export const RECORDED_SHOP = "shop_map_test";
export const RECORDED_MODEL = "fixture-model-1";
export const RECORDED_NOW = "2026-11-29T12:00:00.000Z";
export const RECORDED_SITE = "https://solix-demo.example.com";
export const RECORDED_ABOUT_URL = `${RECORDED_SITE}/pages/about`;
export const RECORDED_FAQ_URL = `${RECORDED_SITE}/pages/faq`;
export const RECORDED_S2000_URL = `${RECORDED_SITE}/products/s2000`;

/** The recorded Solix KB — evidence-cited markdown in brand-knowledge shape. */
export function recordedKb(): BrandKnowledgeContent {
  return {
    kb_id: "kb_map_test",
    version: 3,
    provenance: "user_uploaded",
    source: RECORDED_SITE,
    char_count: 600,
    created_at: "2026-11-29T00:00:00.000Z",
    markdown: [
      "# Brand Profile",
      `Solix Demo — portable power stations for camping and home backup (evidence: ${RECORDED_ABOUT_URL}).`,
      "",
      "## Audiences",
      `- RV boondocker — runs a 12V fridge off a portable power station overnight (evidence: ${RECORDED_FAQ_URL}).`,
      "- Weekend van worker — works from a converted van and needs a full workday of power.",
      "- Backup-prepared homeowner — keeps essentials powered during outages.",
      "",
      "## Products & Offerings",
      `- S2000 portable power station — 12V fridge runtime for multi-day trips (evidence: ${RECORDED_S2000_URL}).`,
      "",
      "## Key Constraints",
      `- Wh capacity must cover 10+ hours of compressor cycling (evidence: ${RECORDED_ABOUT_URL}).`,
    ].join("\n"),
  };
}

/** The inventory run the recorded map pins. */
export function recordedInventory(): ProductInventoryRun {
  return {
    id: "inv_map_test",
    shopId: RECORDED_SHOP,
    version: 2,
    siteUrl: RECORDED_SITE,
    pageCount: 3,
    provenance: "site_crawl",
    platform: "shopify",
    robots: { rootAllowed: true, sitemaps: [`${RECORDED_SITE}/sitemap.xml`] },
    pages: [
      {
        url: RECORDED_S2000_URL,
        title: "S2000 Portable Power Station",
        classification: "product_landing_page",
        platform: "shopify",
        evidence: [{ kind: "add_to_cart", detail: "Add-to-cart button in fetched HTML", provenance: "crawl_measured" }],
        provenance: "crawl_measured",
      },
      {
        url: RECORDED_FAQ_URL,
        title: "FAQ",
        classification: "collection_or_other",
        platform: "shopify",
        evidence: [{ kind: "path_pattern", detail: "/pages/ path", provenance: "heuristic" }],
        provenance: "heuristic",
      },
      {
        url: RECORDED_ABOUT_URL,
        title: "About",
        classification: "collection_or_other",
        platform: "shopify",
        evidence: [{ kind: "path_pattern", detail: "/pages/ path", provenance: "heuristic" }],
        provenance: "heuristic",
      },
    ],
    createdAt: "2026-11-29T06:00:00.000Z",
  };
}

/** The recorded entity-resolution pass output — cites only registry URLs. */
function entityResponse(): string {
  return JSON.stringify({
    business_model: "dtc",
    value_proposition: {
      text: "Portable power stations sized for 10+ hours of compressor cycling.",
      evidence_urls: [RECORDED_ABOUT_URL],
      assumption: false,
    },
    moats: [
      { text: "Long-runtime LiFePO4 units with published capacity math.", evidence_urls: [RECORDED_ABOUT_URL], assumption: false },
    ],
    competitors: [
      {
        name: "RivalOne",
        relation: "direct",
        claims: [{ text: "The incumbent brand campers compare with.", evidence_urls: [RECORDED_FAQ_URL], assumption: false }],
        evidence_urls: [RECORDED_FAQ_URL],
      },
      {
        name: "RivalTwo",
        relation: "direct",
        claims: [{ text: "Competes on price in the same catalog.", evidence_urls: [RECORDED_S2000_URL], assumption: false }],
        evidence_urls: [RECORDED_S2000_URL],
      },
    ],
    spot_check_prompts: Array.from({ length: 10 }, (_, index) => `spot check prompt ${index + 1}`),
  });
}

/** The recorded personas-modeling pass output — three personas, six fields each. */
function personasResponse(): string {
  const persona = (
    archetype: string,
    demographics: string,
    frustration: string,
    bias: string,
    trigger: string,
    fingerprint: string,
    scenarioFrustration: string,
    scenarioTrigger: string,
    scenarioShelf: string,
  ) => ({
    archetype,
    demographics: { text: demographics, evidence_urls: [RECORDED_ABOUT_URL], assumption: false },
    core_frustrations: [{ text: frustration, evidence_urls: [RECORDED_FAQ_URL], assumption: false }],
    cognitive_biases: [{ text: bias, evidence_urls: [RECORDED_ABOUT_URL], assumption: true }],
    decision_triggers: [{ text: trigger, evidence_urls: [RECORDED_FAQ_URL], assumption: false }],
    ai_language_fingerprint: { text: fingerprint, evidence_urls: [RECORDED_ABOUT_URL], assumption: false },
    scenarios: [
      { scenario_type: "daily_pain", description: { text: scenarioFrustration, evidence_urls: [RECORDED_FAQ_URL], assumption: false } },
      { scenario_type: "acute_trigger", description: { text: scenarioTrigger, evidence_urls: [RECORDED_ABOUT_URL], assumption: false } },
      { scenario_type: "final_shelf_comparison", description: { text: scenarioShelf, evidence_urls: [RECORDED_S2000_URL], assumption: false } },
    ],
  });
  const personas = [
    persona(
      "RV Boondocker",
      "Boondocks in an RV for weeks at a time",
      "advertised runtime never survives a real 12V fridge overnight",
      "assumes bigger watt-hours always mean longer runtime",
      "a dead house battery the morning after arrival",
      "asks in plain urgent English about fridge runtime",
      "running the 12V fridge through the second night without shore power",
      "a cooler of spoiled food after a warm night",
      "comparing runtime-at-freezer specs across two stations",
    ),
    persona(
      "Weekend Van Worker",
      "Works from a converted van on multi-day trips",
      "the van's power dies mid-workday and leaves them offline",
      "trusts owner reviews over spec sheets",
      "an overnight low battery with a full workday ahead",
      "asks about laptop-hour estimates in plain language",
      "working a full day from the van on one charge",
      "a power failure in the middle of a client call",
      "choosing between two stations at checkout by charge cycles",
    ),
    persona(
      "Backup-Prepared Homeowner",
      "Keeps a suburban household powered during outages",
      "outage timing is unpredictable and batteries sit unused",
      "overweights worst-case outage scenarios",
      "a storm forecast starts the same-week shopping cycle",
      "asks about blackout runtime and device compatibility",
      "keeping a fridge and radio alive through a normal week",
      "a storm blackout knocking the fridge out at dinner",
      "weighing capacity per dollar across two backup units",
    ),
  ];
  return JSON.stringify({ personas, intent_topics: [] });
}

/** The recorded entity response, pass order 1. */
export function recordedEntityResponse(): string {
  return entityResponse();
}

/** The recorded personas array — three personas, six fields each. */
export function recordedPersonas(): unknown[] {
  return (JSON.parse(personasResponse()) as { personas: unknown[] }).personas;
}

/** A personas-pass response envelope over a (possibly mutated) personas array. */
export function recordedPersonasEnvelope(personas: unknown[]): string {
  return JSON.stringify({ personas, intent_topics: [] });
}

/** The two recorded responses, in pass order: entity resolution, then personas. */
export function recordedStageAResponses(): [string, string] {
  return [entityResponse(), personasResponse()];
}

/** Replay adapter: the recorded responses in pass order, cycling forever —
 *  each modeling pass pair (entity, personas) replays deterministically
 *  regardless of how many generates run in a process (e2e regenerates
 *  against a long-lived fixture server). */
export function recordedAdapter(): LlmAdapter {
  const responses = recordedStageAResponses();
  let call = 0;
  return {
    complete: async (_request: LlmRequest) => {
      const text = responses[call % responses.length];
      call += 1;
      if (text === undefined) {
        throw new LlmError("unreachable", "no recorded responses", false);
      }
      return { text, model: RECORDED_MODEL };
    },
  };
}
