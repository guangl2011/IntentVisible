/**
 * Real-dependency entrypoint: Gemini adapter from the injected runtime
 * secret, system clock, local snapshot storage, global fetch. Fixture
 * tests never run this module — they script the seams directly.
 *
 * The Shopify merchant surfaces compose into the same app when their
 * configuration is present (SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET +
 * INTENTVISIBLE_TOKEN_KEY + DATABASE_PATH); without them the API runs
 * the analyze surface only, unchanged.
 */

import { openSync, closeSync } from "node:fs";

import { FetchChatAdapter, resolveProviderConfig } from "@intentvisible/intent-engine";
import { TregAiSearchClient, TregDataForSeoClient } from "@intentvisible/plugin-logic";
import { LocalFileSnapshotStore, SystemClock, UrlExtractor } from "@intentvisible/url-extractor";
import {
  migratePluginDb,
  openPluginDb,
} from "@intentvisible/plugin-schema";

import { AnalyzePipeline } from "./pipeline.js";
import { InProcessQueue } from "./queue.js";
import { MemoryJobStore, MemoryLibraryStore } from "./store.js";
import { buildApp, type ApiDeps } from "./app.js";
import { openShopifyDb, migrateShopifyDb } from "./shopify/db/client.js";
import { DrizzleShopifyStore } from "./shopify/store.js";
import { registerShopifyRoutes } from "./shopify/routes.js";
import { decodeTokenKey } from "./shopify/secrets.js";
import type { ShopifyApiConfig, ShopifyApiDeps } from "./shopify/runner.js";
import { DrizzlePluginReadStore } from "./plugin/store.js";
import { BrandKnowledgePipeline } from "./plugin/brand-knowledge/pipeline.js";
import {
  DrizzleBrandKnowledgeStore,
  MemoryBrandKnowledgeJobStore,
} from "./plugin/brand-knowledge/store.js";
import { KnowledgeFileStore } from "./plugin/brand-knowledge/knowledge-file-store.js";
import { MarketingMapPipeline } from "./plugin/marketing-map/pipeline.js";
import { DrizzleMarketingMapStore } from "./plugin/marketing-map/store.js";
import { DrizzleProductInventoryStore } from "./plugin/product-inventory/store.js";
import {
  DEFAULT_INVENTORY_CRAWLER_OPTIONS,
  RobotsAwareInventoryCrawler,
} from "./plugin/product-inventory/crawler.js";
import { DrizzleKeywordEnrichmentStore } from "./plugin/keyword-enrichment/store.js";
import { createEnrichmentRun } from "./plugin/keyword-enrichment/service.js";
import { IntentLibraryPipeline } from "./plugin/intent-library/pipeline.js";
import { DrizzleIntentLibraryJobStore } from "./plugin/intent-library/job-store-drizzle.js";
import { DrizzleIntentLibraryStore } from "./plugin/intent-library/store.js";
import { libraryPromptReader } from "./plugin/intent-library/prompt-source.js";
import { latestIntentVoidRates } from "./plugin/intent-library/visibility-void.js";
import { SiteIntentPipeline } from "./plugin/site-intent/pipeline.js";
import { DrizzleSiteIntentStore } from "./plugin/site-intent/store.js";
import {
  DrizzleVisibilityPromptSetStore,
  DrizzleVisibilityRunStore,
} from "./plugin/site-visibility/store.js";
import {
  VisibilityPromptsPipeline,
  VisibilityRunPipeline,
} from "./plugin/site-visibility/pipeline.js";

async function main(): Promise<void> {
  const model = process.env.LLM_MODEL;
  if (!model) {
    console.error("Set LLM_MODEL to the Gemini deployment to use.");
    process.exit(1);
  }
  const provider = resolveProviderConfig(process.env, model);
  if (!provider.ok) {
    console.error(`LLM provider unavailable: ${provider.reason}`);
    process.exit(1);
  }

  const snapshotRoot = process.env.SNAPSHOT_DIR ?? "/tmp/intentvisible-snapshots";
  const jobStore = new MemoryJobStore();
  const libraryStore = new MemoryLibraryStore();
  const queue = new InProcessQueue(1);
  const llmAdapter = new FetchChatAdapter({
    baseUrl: provider.config.baseUrl,
    apiKey: provider.config.apiKey,
    model: provider.config.model,
  });
  const pipeline = new AnalyzePipeline({
    jobStore,
    libraryStore,
    queue,
    extractorDeps: {
      clock: new SystemClock(),
      fetchImpl: fetch,
      snapshotStore: new LocalFileSnapshotStore(snapshotRoot),
    },
    llmAdapter,
  });

  // ── Shopify surfaces (composed when fully configured) ──
  const shopifyDeps = await shopifyDepsFromEnv(queue);
  if (shopifyDeps === null) {
    console.log(
      "shopify surfaces disabled (set SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, " +
        "INTENTVISIBLE_TOKEN_KEY, and DATABASE_PATH to enable)",
    );
  } else {
    console.log(`shopify surfaces enabled (Admin API ${shopifyDeps.config.apiVersion})`);
  }

  // ── Live plugin research stack (mounted when PLUGIN_DATABASE_PATH is set) ──
  const livePluginDeps = await livePluginDepsFromEnv(queue, llmAdapter, snapshotRoot);
  if (livePluginDeps !== null) {
    console.log("plugin research stack enabled (PLUGIN_DATABASE_PATH set)");
  } else {
    console.log("plugin research stack disabled (set PLUGIN_DATABASE_PATH to enable)");
  }

  const app = buildApp({
    pipeline,
    jobStore,
    libraryStore,
    shopifyStore: shopifyDeps?.store,
    ...livePluginDeps,
    // FIX-6: the real entrypoint — every /v1/plugin response names itself live.
    pluginDataSource: "live",
  });
  if (shopifyDeps !== null) {
    registerShopifyRoutes(app, shopifyDeps);
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: "0.0.0.0" });
  console.log(`intent-visible api listening on :${port}`);
}

/**
 * Builds the live plugin research stack (correction spec §4 T3): the
 * Brand Knowledge → Marketing Map → Intent Library chain over one plugin
 * database, plus the live compat read of /v1/plugin/shops/:shop_id/intents
 * (mounted by buildApp through the returned deps). Null when
 * PLUGIN_DATABASE_PATH is unset — the plugin surfaces then do not mount
 * at all, and no fixture seed exists on this entrypoint ever.
 */
async function livePluginDepsFromEnv(
  queue: InProcessQueue,
  llmAdapter: FetchChatAdapter,
  snapshotRoot: string,
): Promise<
  Pick<ApiDeps, "brandKnowledge" | "marketingMap" | "productInventory" | "intentLibrary" | "siteIntent" | "siteVisibility"> | null
> {
  const dbPath = process.env.PLUGIN_DATABASE_PATH;
  if (dbPath === undefined) {
    return null;
  }
  const filePath = dbPath.startsWith("file:") ? dbPath.slice("file:".length) : null;
  if (filePath !== null) {
    closeSync(openSync(filePath, "a"));
  }
  const clock = new SystemClock();
  const pluginDb = openPluginDb(dbPath);
  await migratePluginDb(pluginDb);

  const shops = new DrizzlePluginReadStore(pluginDb);
  const brandKnowledgePipeline = new BrandKnowledgePipeline({
    kbStore: new DrizzleBrandKnowledgeStore(pluginDb),
    jobStore: new MemoryBrandKnowledgeJobStore(),
    fileStore: new KnowledgeFileStore(
      new LocalFileSnapshotStore(`${snapshotRoot}-kb-files`),
      clock,
    ),
    extractor: new UrlExtractor(
      {},
      {
        clock,
        fetchImpl: fetch,
        snapshotStore: new LocalFileSnapshotStore(`${snapshotRoot}-kb-snapshots`),
      },
    ),
    llmAdapter,
    queue,
    clock,
  });
  const inventoryStore = new DrizzleProductInventoryStore(pluginDb);
  const mapStore = new DrizzleMarketingMapStore(pluginDb);
  const marketingMapPipeline = new MarketingMapPipeline({
    mapStore,
    readBrandKnowledge: (shopId) => brandKnowledgePipeline.readContent(shopId),
    readProductInventory: (shopId) => inventoryStore.latest(shopId),
    adapter: llmAdapter,
    clock,
  });
  const enrichmentStore = new DrizzleKeywordEnrichmentStore(pluginDb);
  // T4 demand enrichment: the enrichment route's own service, called with
  // source "brand_knowledge". The pay-per-call relay never mounts without
  // a token — the pipeline then completes the job with a typed warning and
  // every record stays not_requested (spec §4 T4).
  const tregClient =
    process.env.TREG_TOKEN === undefined ? null : new TregDataForSeoClient(process.env.TREG_TOKEN);
  const intentLibraryStore = new DrizzleIntentLibraryStore(pluginDb);
  // FIX-3: the generation chain runs the site-intent match itself (in
  // deterministic mode), so landing_urls exist before T4/T5. The pipeline
  // is constructed below — the holder resolves it lazily.
  // FIX-10: jobs persist in the plugin DB — a job id survives a restart —
  // and the boot sweep fails jobs a dead process left active.
  const jobStore = new DrizzleIntentLibraryJobStore(pluginDb);
  const swept = await jobStore.failInterrupted(clock.isoNow());
  if (swept.length > 0) {
    console.log(`[intent-library] boot sweep: failed interrupted job(s) ${swept.join(", ")}`);
  }
  const siteIntentRef: { current?: SiteIntentPipeline } = {};
  const intentLibraryPipeline = new IntentLibraryPipeline({
    mapPipeline: marketingMapPipeline,
    readBrandKnowledge: (shopId) => brandKnowledgePipeline.readContent(shopId),
    readProductInventory: (shopId) => inventoryStore.latest(shopId),
    store: intentLibraryStore,
    adapter: llmAdapter,
    clock,
    log: (...parts) => console.log(...parts),
    runDemandEnrichment: async (shopId, keywords) => {
      if (tregClient === null) {
        return {
          ok: false,
          reason: "treg_unavailable",
          detail: "TREG_TOKEN is not configured — keyword enrichment is unavailable",
        };
      }
      const result = await createEnrichmentRun(
        {
          shops,
          treg: tregClient,
          store: enrichmentStore,
          nowIso: () => clock.isoNow(),
        },
        { shopId, keywords, source: "brand_knowledge" },
      );
      return result.ok
        ? {
            ok: true,
            runId: result.run.id,
            runVersion: result.run.version,
            keywords: result.run.keywords,
          }
        : { ok: false, reason: result.reason, detail: result.detail };
    },
    readVisibilityIntentVoid: (shopId) =>
      latestIntentVoidRates(
        {
          runs: new DrizzleVisibilityRunStore(pluginDb),
          promptSets: new DrizzleVisibilityPromptSetStore(pluginDb),
        },
        shopId,
      ),
    runSiteIntentMatch: (shopId) =>
      siteIntentRef.current === undefined
        ? Promise.resolve({
            ok: false as const,
            reason: "map_missing" as const,
            detail: "site-intent pipeline not constructed yet",
          })
        : siteIntentRef.current.run(shopId, "deterministic"),
    jobs: jobStore,
  });
  // Site-intent matching (correction spec §2 diagram): the library is the
  // canonical intent source once it exists — the match runs over its
  // records, and each regenerated run writes the matched urls back into
  // the records' landing_urls (the coverage data the products page reads).
  siteIntentRef.current = new SiteIntentPipeline({
    store: new DrizzleSiteIntentStore(pluginDb),
    readMarketingMap: (shopId) => mapStore.current(shopId),
    readInventory: (shopId) => inventoryStore.latest(shopId),
    readLibraryRecords: (shopId) => intentLibraryStore.currentRecords(shopId),
    afterRun: async (shopId, run) => {
      await intentLibraryPipeline.syncLandingUrls(shopId, run);
    },
    clock,
    log: (...parts) => console.log(...parts),
  });

  // FIX-4: the site-visibility surface mounts with the pay-per-call treg
  // token (like keyword enrichment — the monitoring runner never mounts
  // without one). A completed run writes the measured visibility straight
  // back into the library records through the afterRun seam.
  const visibilityPromptSetStore = new DrizzleVisibilityPromptSetStore(pluginDb);
  const visibilityRunStore = new DrizzleVisibilityRunStore(pluginDb);
  const siteVisibility =
    process.env.TREG_TOKEN === undefined
      ? undefined
      : {
          shops: new DrizzlePluginReadStore(pluginDb),
          promptsPipeline: new VisibilityPromptsPipeline({
            promptSetStore: visibilityPromptSetStore,
            // T5: prompts are read from the shop's Intent Library —
            // approved intents only, or all with the flagged fallback.
            readLibraryPrompts: libraryPromptReader(intentLibraryStore),
            readMarketingMap: (shopId) => mapStore.current(shopId),
            clock,
          }),
          runPipeline: new VisibilityRunPipeline({
            promptSetStore: visibilityPromptSetStore,
            runStore: visibilityRunStore,
            treg: new TregAiSearchClient(process.env.TREG_TOKEN),
            queue,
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

  return {
    brandKnowledge: { shops, pipeline: brandKnowledgePipeline },
    marketingMap: { shops, pipeline: marketingMapPipeline },
    productInventory: {
      shops,
      crawler: new RobotsAwareInventoryCrawler(DEFAULT_INVENTORY_CRAWLER_OPTIONS, {
        clock,
        fetchImpl: fetch,
      }),
      store: inventoryStore,
      nowIso: () => clock.isoNow(),
    },
    intentLibrary: {
      shops,
      pipeline: intentLibraryPipeline,
      readMap: (shopId) => mapStore.current(shopId),
      readEnrichmentRun: async (shopId) => {
        const run = await enrichmentStore.latest(shopId);
        return run === null ? null : { id: run.id, version: run.version };
      },
    },
    siteIntent: {
      shops,
      pipeline: siteIntentRef.current,
      dataMode: "provider_measured",
    },
    siteVisibility,
  };
}

/**
 * Builds the Shopify deps from the environment; null disables the
 * surfaces. DATABASE_PATH is a libsql URL — the file is created if
 * missing so first-run dev is `export` + start.
 */
async function shopifyDepsFromEnv(queue: InProcessQueue): Promise<ShopifyApiDeps | null> {
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  const tokenKey = process.env.INTENTVISIBLE_TOKEN_KEY;
  const dbPath = process.env.DATABASE_PATH;
  if (clientId === undefined || clientSecret === undefined || tokenKey === undefined) {
    return null;
  }
  if (dbPath === undefined) {
    console.error("SHOPIFY_* variables set but DATABASE_PATH is missing — shopify surfaces disabled.");
    return null;
  }

  const filePath = dbPath.startsWith("file:") ? dbPath.slice("file:".length) : null;
  if (filePath !== null) {
    // openShopifyDb requires an existing file for file: URLs — create it.
    closeSync(openSync(filePath, "a"));
  }
  const db = openShopifyDb(dbPath);
  await migrateShopifyDb(db);

  const config: ShopifyApiConfig = {
    clientId,
    clientSecret,
    redirectUri: process.env.SHOPIFY_REDIRECT_URI ?? "http://localhost:3000/v1/install/callback",
    apiVersion: process.env.SHOPIFY_API_VERSION ?? "2026-10",
    tokenKey: decodeTokenKey(tokenKey),
  };
  return { store: new DrizzleShopifyStore(db), queue, config };
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
