/**
 * Dev fixture entrypoint: the full composed API (analyze + Shopify
 * merchant surfaces) backed entirely by fixture data — a pre-connected
 * merchant, a repeating routed Admin GraphQL fake carrying derivable
 * catalog material, in-memory SQLite. No Shopify credentials, no
 * outbound network, no LLM calls (the analyze surface is unused by the
 * merchant dashboard dogfood).
 *
 * Start: pnpm --filter @intentvisible/api dev:fixtures  (PORT defaults
 * to 4310). The seeded store id is store_acme_fixtures.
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
import { DrizzlePluginReadStore, openSeededPluginDb } from "./plugin/store.js";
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
import { MarketingMapPipeline } from "./plugin/marketing-map/pipeline.js";
import { DrizzleMarketingMapStore } from "./plugin/marketing-map/store.js";
import { DrizzleIntentLibraryStore } from "./plugin/intent-library/store.js";
import { libraryPromptReader } from "./plugin/intent-library/prompt-source.js";
import { recordedAdapter } from "./plugin/marketing-map/recorded-fixture.js";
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
import type {
  InventoryCrawlResult,
  ProductInventoryCrawler,
} from "./plugin/product-inventory/types.js";
import { DEMO_SHOP_ID, SEED_AS_OF } from "@intentvisible/plugin-schema/seed";
import {
  TEST_ACCESS_TOKEN,
  TEST_CLIENT_SECRET,
  TEST_SHOP_DOMAIN,
  TEST_STORE_ID,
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

/**
 * The fixture product-inventory crawler: a deterministic offline stand-in
 * for the real robots-aware crawler. Returns the same shape the real
 * crawl produces (Shopify product pages with schema.org + add-to-cart
 * evidence, a home page, robots allowed) so the demo/e2e inventory run
 * exercises the genuine classification and persistence path with zero
 * network. Never mounted outside the fixture server.
 */
class FixtureInventoryCrawler implements ProductInventoryCrawler {
  async crawl(siteUrl: string): Promise<InventoryCrawlResult> {
    const origin = new URL(siteUrl).origin;
    const productPage = (title: string): string =>
      [
        `<html><head><title>${title}</title>`,
        '<script src="https://cdn.shopify.com/s/files/1/0000/shop.js"></script>',
        `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"${title}"}</script>`,
        '</head><body><form action="/cart/add" method="post"><button name="add">Add to cart</button></form></body></html>',
      ].join("");
    return {
      siteUrl,
      pages: [
        {
          url: `${origin}/products/s2000-portable-power-station`,
          headers: { "x-shopid": "demo" },
          rawHtml: productPage("S2000 Portable Power Station — Solix Demo"),
          discoveredBy: "sitemap",
          sitemapSource: `${origin}/sitemap_products.xml`,
        },
        {
          url: `${origin}/products/merino-camp-blanket`,
          headers: { "x-shopid": "demo" },
          rawHtml: productPage("Merino Camp Blanket — Solix Demo"),
          discoveredBy: "sitemap",
          sitemapSource: `${origin}/sitemap_products.xml`,
        },
        {
          url: `${origin}/`,
          headers: { "x-shopid": "demo" },
          rawHtml: '<html><head><title>Solix Demo</title><script src="https://cdn.shopify.com/theme.js"></script></head><body>Home</body></html>',
          discoveredBy: "seed",
          sitemapSource: null,
        },
      ],
      failures: [],
      robots: { rootAllowed: true, sitemaps: [`${origin}/sitemap.xml`] },
    };
  }
}

async function main(): Promise<void> {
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

  const pluginDb = await openSeededPluginDb();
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

  const app = buildApp({
    pipeline,
    jobStore,
    libraryStore,
    shopifyStore: deps.store,
    plugin: {
      store: new DrizzlePluginReadStore(pluginDb),
      dataMode: "llm_simulated",
      asOf: SEED_AS_OF,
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
      crawler: new FixtureInventoryCrawler(),
      store: productInventoryStore,
      nowIso: () => clock.isoNow(),
    },

    // Site-intent matching: deterministic by default (no provider, no
    // network); each run pins the map row and inventory run it matched.
    siteIntent: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: new SiteIntentPipeline({
        store: new DrizzleSiteIntentStore(pluginDb),
        readMarketingMap: (shopId) => marketingMapStore.current(shopId),
        readInventory: (shopId) => productInventoryStore.latest(shopId),
        clock,
      }),
    },

    // Site-visibility: prompt generation from the Marketing Map and the
    // treg.to AI-engine monitoring runner. Mounted like keyword enrichment
    // — the pay-per-call runner never mounts without a real token.
    ...(process.env.TREG_TOKEN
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
              treg: new TregAiSearchClient(process.env.TREG_TOKEN),
              queue: deps.queue,
              clock,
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

  const port = Number(process.env.PORT ?? 4310);
  await app.listen({ port, host: "127.0.0.1" });
  console.log(`intent-visible fixture api listening on :${port}`);
  console.log(`  store id:     ${TEST_STORE_ID} (${TEST_SHOP_DOMAIN})`);
  console.log(`  access token: ${TEST_ACCESS_TOKEN} / client secret: ${TEST_CLIENT_SECRET} (fixtures only)`);
  console.log("  catalog fake: 2 derivable products; sync/generate jobs run in-process.");
  console.log(`  plugin demo:  /v1/plugin/shops/${DEMO_SHOP_ID}/… (data_mode: llm_simulated, as of ${SEED_AS_OF})`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
