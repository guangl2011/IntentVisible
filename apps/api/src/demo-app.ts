/**
 * Demo composition: the full composed API (analyze + Shopify
 * merchant surfaces) backed entirely by fixture data — a pre-connected
 * merchant, a repeating routed Admin GraphQL fake carrying derivable
 * catalog material, in-memory SQLite. No Shopify credentials, no
 * outbound network, no LLM calls (the analyze surface is unused by the
 * merchant dashboard dogfood).
 *
 * Two worlds share it. Default: the small deterministic seed the e2e
 * suite runs on (dev-fixture-server.ts). `showcase: true`: the hosted
 * demo store — demo-showcase.ts runs the recorded pipelines at boot, so
 * every page has consistent content. The store id is store_acme_fixtures.
 *
 * FIX-6: every /v1/plugin response carries `x-data-source: fixtures` —
 * the Demo banner's flag, separate from the data_mode provenance labels.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FetchChatAdapter, resolveProviderConfig } from "@intentvisible/intent-engine";
import { LocalFileSnapshotStore, SystemClock, UrlExtractor } from "@intentvisible/url-extractor";

import { AnalyzePipeline } from "./pipeline.js";
import { MemoryJobStore, MemoryLibraryStore } from "./store.js";
import { buildApp } from "./app.js";
import { registerShopifyRoutes } from "./shopify/routes.js";
import {
  DrizzlePluginReadStore,
  DrizzlePluginShopMarketWriter,
  openSeededPluginDb,
} from "./plugin/store.js";
import {
  BrandKnowledgePipeline,
} from "./plugin/brand-knowledge/pipeline.js";
import {
  DrizzleBrandKnowledgeStore,
  MemoryBrandKnowledgeJobStore,
} from "./plugin/brand-knowledge/store.js";
import { KnowledgeFileStore } from "./plugin/brand-knowledge/knowledge-file-store.js";
import { TregDataForSeoClient, TregAiSearchClient } from "@intentvisible/plugin-logic";
import { DrizzleKeywordEnrichmentStore } from "./plugin/keyword-enrichment/store.js";
import { IntentLibraryPipeline } from "./plugin/intent-library/pipeline.js";
import { DrizzleIntentLibraryJobStore } from "./plugin/intent-library/job-store-drizzle.js";
import { MarketingMapPipeline } from "./plugin/marketing-map/pipeline.js";
import { DrizzleMarketingMapStore } from "./plugin/marketing-map/store.js";
import { DrizzleIntentLibraryStore } from "./plugin/intent-library/store.js";
import { libraryPromptReader } from "./plugin/intent-library/prompt-source.js";
import { recordedAdapter } from "./plugin/marketing-map/recorded-fixture.js";
import {
  recordedDemandEnrichment,
  recordedLibraryAdapter,
} from "./plugin/intent-library/recorded-fixture.js";
import {
  VisibilityPromptsPipeline,
  VisibilityRunPipeline,
} from "./plugin/site-visibility/pipeline.js";
import {
  DrizzleVisibilityPromptSetStore,
  DrizzleVisibilityRunStore,
} from "./plugin/site-visibility/store.js";
import { SiteIntentPipeline } from "./plugin/site-intent/pipeline.js";
import { DrizzleSiteIntentStore } from "./plugin/site-intent/store.js";
import { DrizzleProductInventoryStore } from "./plugin/product-inventory/store.js";
import {
  ShowcaseInventoryCrawler,
  fillShowcase,
  openShowcaseDb,
  showcaseAsOf,
} from "./demo-showcase.js";
import { recordedAiSearchClient } from "./plugin/site-visibility/recorded-fixture.js";
import { FixtureInventoryCrawler } from "./plugin/product-inventory/fixture-crawler.js";
import {
  intentPrompts,
  intentUnits,
} from "@intentvisible/plugin-schema";
import {
  mapLegacyIntentUnitToV3,
  type LegacyIntentUnitInput,
} from "@intentvisible/core-schema";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { SEED_AS_OF } from "@intentvisible/plugin-schema/seed";
import {
  TEST_SHOP_DOMAIN,
  makeDeps,
  routedGraphQLPost,
  seedMerchant,
  type RoutedResponse,
} from "./shopify/test-helpers.js";

/** A shop resource whose description carries derivable brand material. */
const shopFixture: RoutedResponse = {
  match: /\bshop\s*\{/,
  text: JSON.stringify({
    data: {
      shop: {
        name: "Acme Fixtures Outfitters",
        description:
          "Portable LiFePO4 power stations and merino camp goods for overlanders and cold-weather campers",
        currencyCode: "USD",
        myshopifyDomain: TEST_SHOP_DOMAIN,
        url: "https://acme-fixtures.myshopify.com",
        primaryDomain: {
          host: "www.acme-fixtures-outfitters.com",
          url: "https://www.acme-fixtures-outfitters.com",
        },
      },
    },
  }),
};

/** One catalog page whose option names and prices are engine-derivable. */
const catalogPageFixture: RoutedResponse = {
  match: /\bproducts\s*\(/,
  text: JSON.stringify({
    data: {
      products: {
        nodes: [
          {
            id: "gid://shopify/Product/98765432100",
            legacyResourceId: "98765432100",
            title: "SunBeam 1000 Portable Power Station",
            handle: "sunbeam-1000-portable-power-station",
            description:
              "A 993Wh LiFePO4 portable power station with a 1000W pure sine AC inverter and MPPT solar input.",
            onlineStoreUrl:
              "https://www.acme-fixtures-outfitters.com/products/sunbeam-1000-portable-power-station",
            onlineStorePreviewUrl:
              "https://preview.acme-fixtures-outfitters.com/products/sunbeam-1000-portable-power-station",
            options: [
              { name: "993Wh LiFePO4 battery capacity" },
              { name: "1000W pure sine AC inverter" },
            ],
            variants: {
              nodes: [
                {
                  id: "gid://shopify/ProductVariant/111000111",
                  legacyResourceId: "111000111",
                  title: "Standard",
                  price: { amount: "999.00", currencyCode: "USD" },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
          {
            id: "gid://shopify/Product/98765432101",
            legacyResourceId: "98765432101",
            title: "Merino Camp Blanket",
            handle: "merino-camp-blanket",
            description:
              "A lightweight merino wool camp blanket rated for cold nights in the field.",
            onlineStoreUrl:
              "https://www.acme-fixtures-outfitters.com/products/merino-camp-blanket",
            onlineStorePreviewUrl:
              "https://preview.acme-fixtures-outfitters.com/products/merino-camp-blanket",
            options: [{ name: "Lightweight merino wool for cold nights" }],
            variants: {
              nodes: [
                {
                  id: "gid://shopify/ProductVariant/222000111",
                  legacyResourceId: "222000111",
                  title: "One size",
                  price: { amount: "89.99", currencyCode: "USD" },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        ],
        pageInfo: { hasNextPage: false, endCursor: null },
      },
    },
  }),
};


export async function buildDemoApp(options: { showcase?: boolean } = {}): Promise<FastifyInstance> {
  const showcase = options.showcase === true;
  const deps = await makeDeps({
    graphQLPost: routedGraphQLPost([shopFixture, catalogPageFixture]).post,
  });
  await seedMerchant(deps.store);

  // The analyze surface is not part of the merchant dogfood; a dummy
  // adapter keeps it constructible without any provider credentials.
  const jobStore = new MemoryJobStore();
  const libraryStore = new MemoryLibraryStore();
  const pipeline = new AnalyzePipeline({
    jobStore,
    libraryStore,
    queue: deps.queue,
    extractorDeps: {
      clock: new SystemClock(),
      fetchImpl: fetch,
      snapshotStore: new LocalFileSnapshotStore(
        mkdtempSync(join(tmpdir(), "iv-fixture-snapshots-")),
      ),
    },
    llmAdapter: new FetchChatAdapter({
      baseUrl: "http://127.0.0.1:9/not-a-provider",
      apiKey: "fixture-not-used",
      model: "fixture-not-used",
    }),
  });

  const pluginDb = showcase ? await openShowcaseDb() : await openSeededPluginDb();
  const clock = new SystemClock();

  // Brand Knowledge: real provider adapter when the runtime secret is
  // present; otherwise generation fails typed (llm_unavailable) while the
  // upload/reset/GET paths stay fully usable on fixture data.
  const kbProvider = process.env.LLM_MODEL
    ? resolveProviderConfig(process.env, process.env.LLM_MODEL)
    : null;
  const brandKnowledgePipeline = new BrandKnowledgePipeline({
    kbStore: new DrizzleBrandKnowledgeStore(pluginDb),
    jobStore: new MemoryBrandKnowledgeJobStore(),
    fileStore: new KnowledgeFileStore(
      new LocalFileSnapshotStore(mkdtempSync(join(tmpdir(), "iv-knowledge-files-"))),
      clock,
    ),
    extractor: new UrlExtractor(
      {},
      {
        clock,
        fetchImpl: fetch,
        snapshotStore: new LocalFileSnapshotStore(
          mkdtempSync(join(tmpdir(), "iv-kb-snapshots-")),
        ),
      },
    ),
    llmAdapter: kbProvider?.ok
      ? new FetchChatAdapter({
          baseUrl: kbProvider.config.baseUrl,
          apiKey: kbProvider.config.apiKey,
          model: kbProvider.config.model,
        })
      : new FetchChatAdapter({
          baseUrl: "http://127.0.0.1:9/not-a-provider",
          apiKey: "fixture-not-used",
          model: "fixture-not-used",
        }),
    queue: deps.queue,
    clock,
  });

  const marketingMapStore = new DrizzleMarketingMapStore(pluginDb);
  const productInventoryStore = new DrizzleProductInventoryStore(pluginDb);
  // Shared visibility stores: the site-visibility pipelines (when the treg
  // token is configured) and the site-audit report read over the same rows.
  const visibilityPromptSetStore = new DrizzleVisibilityPromptSetStore(pluginDb);
  const visibilityRunStore = new DrizzleVisibilityRunStore(pluginDb);
  const marketingMapPipeline = new MarketingMapPipeline({
    mapStore: marketingMapStore,
    readBrandKnowledge: (shopId) => brandKnowledgePipeline.readContent(shopId),
    readProductInventory: (shopId) => productInventoryStore.latest(shopId),
    // Adapter policy on the fixture surface: real provider when the
    // runtime secret is present; otherwise the recorded Stage A fixture
    // replay — no network, deterministic graphs for demo/e2e. Live
    // (non-fixture) deployments never use this server.
    adapter: kbProvider?.ok
      ? new FetchChatAdapter({
          baseUrl: kbProvider.config.baseUrl,
          apiKey: kbProvider.config.apiKey,
          model: kbProvider.config.model,
        })
      : recordedAdapter(),
    clock,
  });

  // Intent Library: same pipeline the live server runs, on the recorded
  // adapters — the seeded demo library is served by real reads, and the
  // demo/e2e generate/regenerate journey exercises the genuine async
  // chain with zero network.
  const intentLibraryStore = new DrizzleIntentLibraryStore(pluginDb);
  // FIX-3: the generation chain runs the site-intent match itself (in
  // deterministic mode), so landing_urls exist before T4/T5. The demo
  // SiteIntentPipeline is constructed in the returned composition below —
  // the holder resolves it lazily.
  // FIX-10: jobs persist like production; the boot sweep fails jobs a
  // dead process left active.
  const intentLibraryJobStore = new DrizzleIntentLibraryJobStore(pluginDb);
  const swept = await intentLibraryJobStore.failInterrupted(clock.isoNow());
  if (swept.length > 0) {
    console.log(`[intent-library] boot sweep: failed interrupted job(s) ${swept.join(", ")}`);
  }
  const siteIntentRef: { current?: SiteIntentPipeline } = {};
  const intentLibraryPipeline = new IntentLibraryPipeline({
    mapPipeline: marketingMapPipeline,
    readBrandKnowledge: (shopId) => brandKnowledgePipeline.readContent(shopId),
    readProductInventory: (shopId) => productInventoryStore.latest(shopId),
    store: intentLibraryStore,
    adapter: kbProvider?.ok
      ? new FetchChatAdapter({
          baseUrl: kbProvider.config.baseUrl,
          apiKey: kbProvider.config.apiKey,
          model: kbProvider.config.model,
        })
      : recordedLibraryAdapter(),
    clock,
    log: (...parts) => console.log(...parts),
    runDemandEnrichment: recordedDemandEnrichment(),
    runSiteIntentMatch: (shopId) =>
      siteIntentRef.current === undefined
        ? Promise.resolve({
            ok: false as const,
            reason: "map_missing" as const,
            detail: "site-intent pipeline not constructed yet",
          })
        : siteIntentRef.current.run(shopId, "deterministic"),
    jobs: intentLibraryJobStore,
  });

  // The demo shop's seeded rows are pre-v3 intent_units (correction spec
  // §3's legacy reader): the library reads map them read-time to
  // conservative v3 records — unscored, demand not_requested, review
  // status per the legacy mapping — until a generation writes real v3
  // rows for the shop. Read-time only: no stored data is rewritten.
  const legacyUnitRecords = async (shopId: string) => {
    const [units, prompts] = await Promise.all([
      pluginDb.select().from(intentUnits).where(eq(intentUnits.shopId, shopId)),
      pluginDb.select().from(intentPrompts).where(eq(intentPrompts.shopId, shopId)),
    ]);
    return units.map((unit) =>
      // The seed writes each row through IntentUnitContract.parse, so the
      // string columns carry exactly the mapper's v1 vocabulary — the
      // cast narrows the drizzle column types to that contract.
      mapLegacyIntentUnitToV3(
        {
          intent_id: unit.intentId,
          intent_version: unit.intentVersion,
          scope: unit.scope,
          intent_name: unit.intentName,
          buyer_stage: unit.buyerStage,
          intent_category: unit.intentCategory,
          persona: unit.persona,
          pain_point: unit.painPoint,
          status: unit.status,
          confidence: unit.confidence,
          evidence_urls: unit.evidenceUrls,
          prompts: prompts
            .filter((p) => p.intentId === unit.intentId)
            .map((p) => ({ prompt_text: p.promptText, is_primary: p.isPrimary })),
        } as LegacyIntentUnitInput,
        // Demo market context, supplied not invented: the seeded demo
        // storefront is the Solix-shaped US/EN brand.
        { brand_id: "brand_solix", country: "US", language: "en" },
      ),
    );
  };
  const demoLibraryPipeline = Object.create(intentLibraryPipeline) as IntentLibraryPipeline;
  demoLibraryPipeline.current = async (shopId: string) => {
    const v3 = await intentLibraryPipeline.current(shopId);
    return v3.length > 0 ? v3 : legacyUnitRecords(shopId);
  };
  demoLibraryPipeline.record = async (shopId: string, intentId: string) =>
    (await intentLibraryPipeline.record(shopId, intentId)) ??
    ((await legacyUnitRecords(shopId)).find((r) => r.intent_id === intentId) ?? null);

  const app = buildApp({
    pipeline,
    jobStore,
    libraryStore,
    shopifyStore: deps.store,
    // FIX-6: the demo/e2e composition — every /v1/plugin response names
    // its data source fixtures (the Demo banner's honest flag).
    pluginDataSource: "fixtures",
    plugin: {
      store: new DrizzlePluginReadStore(pluginDb),
      dataMode: "llm_simulated",
      asOf: showcase ? showcaseAsOf() : SEED_AS_OF,
      // FIX-7: the Settings market field writes through to the shops row.
      shopMarketWriter: new DrizzlePluginShopMarketWriter(pluginDb),
      // The seed-backed intents pair is omitted: the library surface
      // owns /v1/plugin/shops/:shop_id/intents here, same as the live
      // server.
      omitIntentsRoutes: true,
    },
    brandKnowledge: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: brandKnowledgePipeline,
    },
    // Site-research v2 enrichment: mounted only when the treg.to token is
    // configured (SECRET_TREG_TOKEN as TREG_TOKEN in the hosted runtime);
    // the pay-per-call surface never mounts without a real key.
    ...(process.env.TREG_TOKEN
      ? {
          keywordEnrichment: {
            shops: new DrizzlePluginReadStore(pluginDb),
            treg: new TregDataForSeoClient(process.env.TREG_TOKEN),
            store: new DrizzleKeywordEnrichmentStore(pluginDb),
            nowIso: () => clock.isoNow(),
          },
        }
      : {}),

    marketingMap: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: marketingMapPipeline,
    },

    // Product & SKU inventory on the fixture crawler: the genuine
    // classification + persistence path over deterministic offline pages
    // (no network — the demo/e2e surface stays fixture-bound).
    productInventory: {
      shops: new DrizzlePluginReadStore(pluginDb),
      crawler: showcase ? new ShowcaseInventoryCrawler() : new FixtureInventoryCrawler(),
      store: productInventoryStore,
      nowIso: () => clock.isoNow(),
    },

    intentLibrary: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: demoLibraryPipeline,
      readMap: (shopId) => marketingMapStore.current(shopId),
      readEnrichmentRun: async () => null,
    },

    // Site-intent matching: deterministic by default (no provider, no
    // network); each run pins the map row and inventory run it matched.
    // T7 parity with the live composition: records come from the shop's
    // Intent Library and matched URLs sync back onto the records.
    siteIntent: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: (siteIntentRef.current = new SiteIntentPipeline({
        store: new DrizzleSiteIntentStore(pluginDb),
        readMarketingMap: (shopId) => marketingMapStore.current(shopId),
        readInventory: (shopId) => productInventoryStore.latest(shopId),
        readLibraryRecords: (shopId) => intentLibraryStore.currentRecords(shopId),
        afterRun: async (shopId, run) => {
          await intentLibraryPipeline.syncLandingUrls(shopId, run);
        },
        clock,
      })),
      dataMode: "llm_simulated",
    },

    // Site-visibility: prompt generation from the Marketing Map and the
    // treg.to AI-engine monitoring runner. Mounted like keyword enrichment
    // — the pay-per-call runner never mounts without a real token.
    ...(showcase || process.env.TREG_TOKEN
      ? {
          siteVisibility: {
            shops: new DrizzlePluginReadStore(pluginDb),
            promptsPipeline: new VisibilityPromptsPipeline({
              promptSetStore: visibilityPromptSetStore,
              // T5: prompts are read from the shop's Intent Library —
              // approved intents only, or all with the flagged fallback.
              readLibraryPrompts: libraryPromptReader(new DrizzleIntentLibraryStore(pluginDb)),
              readMarketingMap: (shopId) => marketingMapStore.current(shopId),
              clock,
            }),
            runPipeline: new VisibilityRunPipeline({
              promptSetStore: visibilityPromptSetStore,
              runStore: visibilityRunStore,
              // The showcase always replays recorded answers: a hosted demo
              // must never spend a real key.
              treg: showcase
                ? recordedAiSearchClient()
                : new TregAiSearchClient(process.env.TREG_TOKEN ?? ""),
              queue: deps.queue,
              clock,
              afterRun: async (run) => {
                const promptSet = await visibilityPromptSetStore.get(run.promptSetId);
                if (promptSet !== null) {
                  await intentLibraryPipeline.applyVisibilityRun(run.shopId, run, promptSet);
                }
              },
            }),
            promptSetStore: visibilityPromptSetStore,
            runStore: visibilityRunStore,
          },
        }
      : {}),

    // Site-audit: the §00–§11 GEO report read over the same visibility
    // monitoring rows and the Marketing Map. Read-only and free — it mounts
    // unconditionally; sections without a completed run render no_data.
    siteAudit: {
      shops: new DrizzlePluginReadStore(pluginDb),
      runStore: visibilityRunStore,
      promptSetStore: visibilityPromptSetStore,
      readMarketingMap: (shopId) => marketingMapStore.current(shopId),
      nowIso: () => clock.isoNow(),
    },
  });
  registerShopifyRoutes(app, deps);

  if (showcase) {
    await fillShowcase(app, pluginDb);
  }
  return app;
}
