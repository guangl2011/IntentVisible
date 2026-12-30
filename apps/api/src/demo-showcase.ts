/**
 * The showcase store: one coherent demo merchant for the hosted dashboard.
 *
 * The library side is not hand-written — the recorded pipelines run for
 * real through the public routes (KB upload → inventory → Marketing Map →
 * Intent Library → review → visibility run). The commercial side
 * (sessions, visits, orders, commissions) is then generated against the
 * resulting intent ids, so every module talks about the same intents.
 *
 * Everything is demo data: the composition stamps x-data-source: fixtures
 * and data_mode: llm_simulated on every response.
 */

import type { FastifyInstance } from "fastify";

import type { BuyerStage, IntentCategory, IntentLibraryRecordV3 } from "@intentvisible/core-schema";
import { migratePluginDb, openPluginDb, shops, type PluginDb } from "@intentvisible/plugin-schema";
import { buildDemoSeed, DEMO_SHOP_ID, seedPluginDb, type DemoSeed } from "@intentvisible/plugin-schema/seed";
import { eq } from "drizzle-orm";

import { recordedKb } from "./plugin/marketing-map/recorded-fixture.js";
import type { InventoryCrawlResult, ProductInventoryCrawler } from "./plugin/product-inventory/types.js";

const DAY = 86_400_000;

export function showcaseAsOf(): string {
  return new Date().toISOString().slice(0, 10);
}

/** `daysAgo` before now, at a fixed hour — never in the future. */
function at(daysAgo: number, hour: number): string {
  const day = new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);
  return `${day}T${String(hour).padStart(2, "0")}:15:00Z`;
}

/** An empty tenant row; fillShowcase writes the rest once the app exists. */
export async function openShowcaseDb(): Promise<PluginDb> {
  const db = openPluginDb(":memory:");
  await migratePluginDb(db);
  await seedPluginDb(db, emptySeed());
  return db;
}

function emptySeed(): DemoSeed {
  return {
    shop: { ...buildDemoSeed().shop, installedAt: at(45, 9) },
    intentUnits: [],
    promptsByIntent: {},
    visibilityByIntent: {},
    aiReferralSessions: [],
    orders: [],
    commissions: [],
    affiliateVisits: [],
  };
}

const PRODUCTS = [
  "S2000 Portable Power Station 12V Fridge",
  "S1000 Compact Power Station Van Work",
  "S3000 Home Backup Power Station",
  "SP200 Solar Panel Home Battery Charging",
  "SP400 Folding Solar Panel",
  "Expansion Battery Two Nights Capacity",
  "Sump Pump Backup Power Kit Storm",
  "Quiet Campground Power Station",
  "12V Fridge Cable",
  "Van Battery DC Charger Between Workdays",
  "Indoor Safe Backup Power No Fumes",
  "Deep Discharge LiFePO4 Battery",
];

/** Offline crawl of the demo storefront, through the real classifier. */
export class ShowcaseInventoryCrawler implements ProductInventoryCrawler {
  async crawl(siteUrl: string): Promise<InventoryCrawlResult> {
    const origin = new URL(siteUrl).origin;
    return {
      siteUrl,
      pages: PRODUCTS.map((title) => ({
        url: `${origin}/products/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        headers: { "x-shopid": "demo" },
        rawHtml: [
          `<html><head><title>${title} — Solix Demo</title>`,
          '<script src="https://cdn.shopify.com/s/files/1/0000/shop.js"></script>',
          `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"${title}"}</script>`,
          '</head><body><form action="/cart/add" method="post"><button name="add">Add to cart</button></form></body></html>',
        ].join(""),
        discoveredBy: "sitemap" as const,
        sitemapSource: `${origin}/sitemap_products.xml`,
      })),
      failures: [],
      robots: { rootAllowed: true, sitemaps: [`${origin}/sitemap.xml`] },
    };
  }
}

/** v3 → the Phase I unit vocabulary the read model still uses. */
const STAGE: Partial<Record<IntentLibraryRecordV3["buyer_stage"], BuyerStage>> = {
  Awareness: "Awareness",
  "Problem Discovery": "Awareness",
  "Solution Research": "Solution Research",
  "Vendor Evaluation": "Comparison",
  Purchase: "Purchase Decision",
};
const CATEGORY: Partial<Record<IntentLibraryRecordV3["intent_category"], IntentCategory>> = {
  "Solution Research": "Solution Research",
  "Vendor Comparison": "Comparison",
  Pricing: "Price",
  Technical: "Technical",
  Educational: "Category Question",
};

const PARTNERS = [
  { channel: "play", partner: "overland-digest", code: "OVL" },
  { channel: "play", partner: "vanlife-weekly", code: "VAN" },
  { channel: "ads", partner: "search-ads", code: "SRCH" },
  { channel: "play", partner: "storm-ready-tv", code: "STORM" },
  { channel: "ads", partner: "social-ads", code: "SOC" },
] as const;
/** Uneven on purpose: demand concentrates on a few intents, as it does in life. */
const DEMAND = [3, 0, 3, 8, 5, 3, 11, 7, 8, 0, 12, 3, 13, 1, 8, 14, 5, 9, 11];
const PRICES = [899, 499, 1299, 249, 649, 1899, 379];
const RATES = [0.08, 0.1, 0.12, 0.15];

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function buildShowcaseSeed(records: IntentLibraryRecordV3[]): DemoSeed {
  const seed = emptySeed() as { -readonly [K in keyof DemoSeed]: DemoSeed[K] };
  const approved = records.filter((record) => record.review_status === "approved");
  const pick = (index: number): IntentLibraryRecordV3 => approved[index % approved.length]!;

  seed.intentUnits = records.map((record) => ({
    intentId: record.intent_id,
    intentVersion: record.intent_version,
    scope: record.scope,
    intent_name: record.intent_name,
    buyer_stage: STAGE[record.buyer_stage] ?? "Consideration",
    intent_category: CATEGORY[record.intent_category] ?? "Scenario",
    persona: record.persona,
    pain_point: record.pain_point,
    status: record.review_status === "approved" ? ("active" as const) : ("pending_review" as const),
    confidence: record.confidence,
    evidence_urls: record.evidence_urls,
  }));
  seed.promptsByIntent = Object.fromEntries(
    records.map((record) => [
      record.intent_id,
      record.prompts.map((prompt, i) => ({ prompt_text: prompt.text, is_primary: i === 0 })),
    ]),
  );
  // Visibility is whatever the recorded monitoring run measured — an intent
  // outside the run has no snapshot and reads as not measured.
  seed.visibilityByIntent = Object.fromEntries(
    records
      .filter((record) => record.visibility_pct !== null)
      .map((record) => [
        record.intent_id,
        {
          measurement_status: "measured" as const,
          measurement_kind: "rolling" as const,
          source_engines: ["chatgpt.com" as const, "gemini" as const, "perplexity" as const],
          measurement_window_start: at(6, 0).slice(0, 10),
          measurement_window_end: showcaseAsOf(),
          visibility_pct: record.visibility_pct,
          measurement_source: "recorded-demo-run",
        },
      ]),
  );

  const sources = ["chatgpt.com", "perplexity", "chatgpt.com", "gemini"] as const;
  seed.aiReferralSessions = Array.from({ length: 96 }, (_, i) => {
    const source = sources[i % sources.length]!;
    const record = pick(DEMAND[i % DEMAND.length]!);
    return {
      session_id: `sess_ai_${String(i + 1).padStart(3, "0")}`,
      source,
      referrer_url: `https://${source === "gemini" ? "gemini.google.com" : source === "perplexity" ? "www.perplexity.ai" : source}/`,
      landed_url: record.landing_urls[0] ?? record.evidence_urls[0]!,
      landedIntentId: record.intent_id,
      utm_source: source.replace(".com", ""),
      utm_medium: "referral",
      utm_campaign: null,
      occurred_at: at(1 + ((i * 7) % 28), 8 + (i % 12)),
    };
  });

  const orders: DemoSeed["orders"][number][] = [];
  const commissions: DemoSeed["commissions"][number][] = [];
  const visits: DemoSeed["affiliateVisits"][number][] = [];
  for (let i = 0; i < 48; i += 1) {
    const partner = PARTNERS[(i * 3) % PARTNERS.length]!;
    // The third approved intent draws visits that never convert: the
    // drop-off the AI Insights page is there to find.
    const leak = i % 6 === 5;
    const record = leak ? pick(2) : pick(DEMAND[i % DEMAND.length]!);
    const daysAgo = 1 + ((i * 5) % 27);
    const trackingCode = `IV-${partner.channel.toUpperCase()}-${partner.code}`;
    const converts = !leak && (i * 7) % 9 < 4;
    const orderId = converts ? `ord_${2001 + orders.length}` : null;
    visits.push({
      visit_id: `visit_${String(i + 1).padStart(3, "0")}`,
      channel: partner.channel,
      partner: partner.partner,
      tracking_code: trackingCode,
      landed_intent_id: record.intent_id,
      orderId,
      landed_at: at(daysAgo, 9),
    });
    if (orderId === null) continue;

    const n = orders.length;
    const price = PRICES[n % PRICES.length]!;
    const rate = RATES[n % RATES.length]!;
    const refunded = n % 8 === 5;
    const day = at(daysAgo, 11);
    orders.push({
      orderId,
      orderNumber: `#${2001 + n}`,
      netSales: price,
      currency: "USD",
      attribution: {
        attribution_basis: n % 4 === 3 ? "discount_code" : "utm",
        utm_source: n % 4 === 3 ? null : partner.partner,
        utm_medium: n % 4 === 3 ? null : "affiliate",
        utm_campaign: null,
        click_id: null,
        discount_codes: n % 4 === 3 ? ["SOLIX10"] : [],
        channel_group: n % 4 === 3 ? "discount_code" : n % 3 === 0 ? "ai_referral" : `affiliate_${partner.channel}`,
      },
      isFirstOrder: n === 0,
      refundedAt: refunded ? at(Math.max(0, daysAgo - 1), 0) : null,
      orderedAt: day,
    });
    const entry = {
      rate,
      base_amount: price,
      orderId,
      intentId: record.intent_id,
      channel: partner.channel,
      trackingCode,
      billedPeriodStart: day.slice(0, 10),
      billedPeriodEnd: day.slice(0, 10),
    };
    commissions.push({
      ...entry,
      entry_type: "commission",
      status: daysAgo < 8 ? "pending" : "confirmed",
      amount: round2(price * rate),
      offsetsSeedIndex: null,
    });
    if (refunded) {
      commissions.push({
        ...entry,
        entry_type: "refund_offset",
        status: "refunded",
        amount: -round2(price * rate),
        // Index among all seed rows: the commission pushed just above.
        offsetsSeedIndex: commissions.filter((row) => row.entry_type === "commission").length - 1,
      });
    }
  }
  // Unattributed orders exist in every store and are never billed.
  for (let i = 0; i < 3; i += 1) {
    orders.push({
      orderId: `ord_${2101 + i}`,
      orderNumber: `#${2101 + i}`,
      netSales: PRICES[i + 2]!,
      currency: "USD",
      attribution: {
        attribution_basis: "unattributed",
        utm_source: null,
        utm_medium: null,
        utm_campaign: null,
        click_id: null,
        discount_codes: [],
        channel_group: "direct",
      },
      isFirstOrder: false,
      refundedAt: null,
      orderedAt: at(4 + i * 6, 16),
    });
  }
  seed.orders = orders;
  seed.commissions = commissions;
  seed.affiliateVisits = visits;
  return seed;
}

/** Runs the recorded journey through the app's own routes, then seeds commerce. */
export async function fillShowcase(app: FastifyInstance, db: PluginDb): Promise<void> {
  const call = async <T>(method: "GET" | "POST" | "PATCH", url: string, payload?: object): Promise<T> => {
    const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
    if (response.statusCode >= 300) {
      throw new Error(`showcase boot: ${method} ${url} → ${response.statusCode} ${response.body.slice(0, 300)}`);
    }
    return response.json() as T;
  };
  const until = async (what: string, done: () => Promise<boolean>): Promise<void> => {
    for (let i = 0; i < 400; i += 1) {
      if (await done()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`showcase boot: ${what} did not finish`);
  };
  const shop = { shop_id: DEMO_SHOP_ID };
  const library = async (): Promise<IntentLibraryRecordV3[]> =>
    (await call<{ intents: IntentLibraryRecordV3[] }>("GET", `/v1/plugin/shops/${DEMO_SHOP_ID}/intents`)).intents;

  await call("POST", "/v1/plugin/brand-knowledge/upload", {
    ...shop,
    filename: "brand-knowledge.md",
    content: recordedKb().markdown,
  });
  await call("POST", "/v1/plugin/products/inventory", shop);
  await call("POST", "/v1/plugin/marketing-map/generate", shop);
  const { job } = await call<{ job: { job_id: string } }>("POST", "/v1/plugin/intent-library/generate", shop);
  await until("library generation", async () => {
    const read = await call<{ job: { status: string } }>("GET", `/v1/plugin/intent-library/jobs/${job.job_id}`);
    if (read.job.status === "failed") throw new Error("showcase boot: library generation failed");
    return read.job.status === "complete";
  });

  // Four stay in the review queue, so the merchant has something to do.
  for (const [i, record] of (await library()).entries()) {
    if (i % 5 === 4) continue;
    await call("PATCH", `/v1/plugin/intent-library/${record.intent_id}?shop_id=${DEMO_SHOP_ID}`, {
      review_status: "approved",
    });
  }

  await call("POST", "/v1/plugin/visibility/prompts/generate", {
    ...shop,
    brand: "Solix Demo",
    competitors: ["EcoFlow", "Jackery"],
  });
  await call("POST", "/v1/plugin/visibility/run", shop);
  await until("visibility run", async () => {
    const read = await call<{ run: { status: string } }>("GET", `/v1/plugin/visibility/run?shop_id=${DEMO_SHOP_ID}`);
    if (read.run.status === "failed") throw new Error("showcase boot: visibility run failed");
    return read.run.status === "complete";
  });

  const seed = buildShowcaseSeed(await library());
  // seedPluginDb owns the shop insert too; clear the placeholder tenant row.
  await db.delete(shops).where(eq(shops.id, DEMO_SHOP_ID));
  await seedPluginDb(db, seed);
}
