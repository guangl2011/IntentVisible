/**
 * Live-mode test server (correction spec §4 T6): the full plugin surface
 * over an UNSEEDED plugin database — no fixture intent rows anywhere —
 * with every LLM and treg call replayed from the recorded fixtures. The
 * T6 Playwright journey runs against this server: upload a KB, generate
 * the library from the recorded expansion, review and edit records, and
 * watch the site-intent match write landing urls back. Spec §2: live
 * mode never shows fixtures — the recorded adapters stand in for the
 * providers, never for the data the surfaces read.
 *
 * Not a production entrypoint — production composes in server.ts.
 *
 * FIX-6: every /v1/plugin response carries `x-data-source: live`, and the
 * library routes send no response-level data_mode (per-record/per-field
 * provenance only — never a response-wide llm_simulated stamp).
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FetchChatAdapter } from "@intentvisible/intent-engine";
import { LocalFileSnapshotStore, SystemClock, UrlExtractor } from "@intentvisible/url-extractor";
import { migratePluginDb, openPluginDb, shops } from "@intentvisible/plugin-schema";

import { AnalyzePipeline } from "./pipeline.js";
import { MemoryJobStore, MemoryLibraryStore } from "./store.js";
import { buildApp } from "./app.js";
import { registerShopifyRoutes } from "./shopify/routes.js";
import { DrizzlePluginReadStore, DrizzlePluginShopMarketWriter } from "./plugin/store.js";
import { BrandKnowledgePipeline } from "./plugin/brand-knowledge/pipeline.js";
import {
  DrizzleBrandKnowledgeStore,
  MemoryBrandKnowledgeJobStore,
} from "./plugin/brand-knowledge/store.js";
import { KnowledgeFileStore } from "./plugin/brand-knowledge/knowledge-file-store.js";
import { MarketingMapPipeline } from "./plugin/marketing-map/pipeline.js";
import { DrizzleMarketingMapStore } from "./plugin/marketing-map/store.js";
import { recordedAdapter } from "./plugin/marketing-map/recorded-fixture.js";
import { DrizzleIntentLibraryStore } from "./plugin/intent-library/store.js";
import { IntentLibraryPipeline } from "./plugin/intent-library/pipeline.js";
import { DrizzleIntentLibraryJobStore } from "./plugin/intent-library/job-store-drizzle.js";
import { libraryPromptReader } from "./plugin/intent-library/prompt-source.js";
import { recordedLibraryAdapter, recordedDemandEnrichment } from "./plugin/intent-library/recorded-fixture.js";
import { SiteIntentPipeline } from "./plugin/site-intent/pipeline.js";
import { DrizzleSiteIntentStore } from "./plugin/site-intent/store.js";
import { DrizzleProductInventoryStore } from "./plugin/product-inventory/store.js";
import { FixtureInventoryCrawler } from "./plugin/product-inventory/fixture-crawler.js";
import {
  DrizzleVisibilityPromptSetStore,
  DrizzleVisibilityRunStore,
} from "./plugin/site-visibility/store.js";
import {
  VisibilityPromptsPipeline,
  VisibilityRunPipeline,
} from "./plugin/site-visibility/pipeline.js";
import { recordedAiSearchClient } from "./plugin/site-visibility/recorded-fixture.js";
import { DEMO_SHOP_ID } from "@intentvisible/plugin-schema/seed";
import {
  TEST_ACCESS_TOKEN,
  TEST_CLIENT_SECRET,
  TEST_SHOP_DOMAIN,
  TEST_STORE_ID,
  makeDeps,
  routedGraphQLPost,
  seedMerchant,
} from "./shopify/test-helpers.js";

async function main(): Promise<void> {
  const deps = await makeDeps({
    graphQLPost: routedGraphQLPost([]).post,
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
        mkdtempSync(join(tmpdir(), "iv-live-snapshots-")),
      ),
    },
    llmAdapter: new FetchChatAdapter({
      baseUrl: "http://127.0.0.1:9/not-a-provider",
      apiKey: "fixture-not-used",
      model: "fixture-not-used",
    }),
  });

  // Unseeded plugin database: one live tenant row so the surface's shop
  // scoping resolves, and nothing else — every library/map/intent table
  // starts empty (spec §2: live mode never shows fixture rows).
  const pluginDb = openPluginDb(":memory:");
  await migratePluginDb(pluginDb);
  await pluginDb.insert(shops).values({
    id: DEMO_SHOP_ID,
    shopDomain: "solix-demo.myshopify.com",
    isDemo: false,
    installedAt: new Date().toISOString(),
  });
  const clock = new SystemClock();

  // Brand Knowledge: upload/reset/GET are fully usable without a provider
  // (the journey uploads the recorded KB markdown); generation would fail
  // typed (llm_unavailable) — the journey never generates the KB.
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
    llmAdapter: new FetchChatAdapter({
      baseUrl: "http://127.0.0.1:9/not-a-provider",
      apiKey: "fixture-not-used",
      model: "fixture-not-used",
    }),
    queue: deps.queue,
    clock,
  });

  const marketingMapStore = new DrizzleMarketingMapStore(pluginDb);
  const productInventoryStore = new DrizzleProductInventoryStore(pluginDb);
  const visibilityPromptSetStore = new DrizzleVisibilityPromptSetStore(pluginDb);
  const visibilityRunStore = new DrizzleVisibilityRunStore(pluginDb);
  // Marketing Map generation replays the recorded Stage A responses — no
  // network, deterministic graph, every citation validated against the
  // uploaded KB's evidence registry by the recorded adapter itself.
  const marketingMapPipeline = new MarketingMapPipeline({
    mapStore: marketingMapStore,
    readBrandKnowledge: (shopId) => brandKnowledgePipeline.readContent(shopId),
    readProductInventory: (shopId) => productInventoryStore.latest(shopId),
    adapter: recordedAdapter(),
    clock,
  });

  const intentLibraryStore = new DrizzleIntentLibraryStore(pluginDb);
  // FIX-3: the generation chain runs the site-intent match itself (in
  // deterministic mode), so landing_urls exist before T4/T5. The pipeline
  // is constructed below — the holder resolves it lazily.
  // FIX-10: jobs persist like production (and the boot sweep fails jobs a
  // dead process left active) so the restart journey is honest.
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
    adapter: recordedLibraryAdapter(),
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

  siteIntentRef.current = new SiteIntentPipeline({
    store: new DrizzleSiteIntentStore(pluginDb),
    readMarketingMap: (shopId) => marketingMapStore.current(shopId),
    readInventory: (shopId) => productInventoryStore.latest(shopId),
    readLibraryRecords: (shopId) => intentLibraryStore.currentRecords(shopId),
    afterRun: async (shopId, run) => {
      await intentLibraryPipeline.syncLandingUrls(shopId, run);
    },
    clock,
    log: (...parts) => console.log(...parts),
  });

  // FIX-4: the monitoring runner replays the recorded AI-search answers —
  // no treg token, no network — and a completed run writes the measured
  // visibility straight back into the library records through the afterRun
  // seam, exactly as the production wiring does.
  const siteVisibility = {
    shops: new DrizzlePluginReadStore(pluginDb),
    promptsPipeline: new VisibilityPromptsPipeline({
      promptSetStore: visibilityPromptSetStore,
      // T5: prompts are read from the shop's Intent Library — approved
      // intents only, or all with the flagged fallback.
      readLibraryPrompts: libraryPromptReader(intentLibraryStore),
      readMarketingMap: (shopId) => marketingMapStore.current(shopId),
      clock,
    }),
    runPipeline: new VisibilityRunPipeline({
      promptSetStore: visibilityPromptSetStore,
      runStore: visibilityRunStore,
      treg: recordedAiSearchClient(),
      queue: deps.queue,
      clock,
      log: (event) => console.log(event),
      afterRun: async (run) => {
        const promptSet = await visibilityPromptSetStore.get(run.promptSetId);
        if (promptSet !== null) {
          await intentLibraryPipeline.applyVisibilityRun(run.shopId, run, promptSet);
        }
      },
    }),
    promptSetStore: visibilityPromptSetStore,
    runStore: visibilityRunStore,
  };

  const app = buildApp({
    pipeline,
    jobStore,
    libraryStore,
    shopifyStore: deps.store,
    // FIX-6: the live-mode test server — every /v1/plugin response names
    // its data source live (never a demo banner, never a fixture seed).
    pluginDataSource: "live",
    plugin: {
      store: new DrizzlePluginReadStore(pluginDb),
      dataMode: "provider_measured",
      asOf: clock.isoNow(),
      // FIX-7: the Settings market field writes through to the shops row.
      shopMarketWriter: new DrizzlePluginShopMarketWriter(pluginDb),
      // The seed-backed intents pair is omitted: the library surface's
      // live read owns /v1/plugin/shops/:shop_id/intents here.
      omitIntentsRoutes: true,
    },
    brandKnowledge: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: brandKnowledgePipeline,
    },
    marketingMap: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: marketingMapPipeline,
    },
    productInventory: {
      shops: new DrizzlePluginReadStore(pluginDb),
      crawler: new FixtureInventoryCrawler(),
      store: productInventoryStore,
      nowIso: () => clock.isoNow(),
    },
    intentLibrary: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: intentLibraryPipeline,
      readMap: (shopId) => marketingMapStore.current(shopId),
      readEnrichmentRun: async () => null,
    },
    siteIntent: {
      shops: new DrizzlePluginReadStore(pluginDb),
      pipeline: siteIntentRef.current,
      dataMode: "provider_measured",
    },
    // Site-audit read: the §00–§11 GEO report read over the same visibility
    // monitoring rows and the Marketing Map. Read-only and free — it mounts
    // unconditionally; sections without a completed run render no_data.
    // FIX-4: the monitoring runner itself now mounts below with the
    // recorded AI-search client (the live test server has no treg token by
    // design — the T4 enrichment and the visibility run replay fixtures).
    siteAudit: {
      shops: new DrizzlePluginReadStore(pluginDb),
      runStore: visibilityRunStore,
      promptSetStore: visibilityPromptSetStore,
      readMarketingMap: (shopId) => marketingMapStore.current(shopId),
      nowIso: () => clock.isoNow(),
    },
    siteVisibility,
  });
  registerShopifyRoutes(app, deps);

  const port = Number(process.env.PORT ?? 4310);
  await app.listen({ port, host: "127.0.0.1" });
  console.log(`intent-visible live test api listening on :${port}`);
  console.log(`  store id:     ${TEST_STORE_ID} (${TEST_SHOP_DOMAIN})`);
  console.log(`  access token: ${TEST_ACCESS_TOKEN} / client secret: ${TEST_CLIENT_SECRET} (fixtures only)`);
  console.log(`  live tenant:  /v1/plugin/shops/${DEMO_SHOP_ID}/… (unseeded — generate the library first)`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
