/**
 * The plugin pages' only data path: typed reads against the plugin Phase I
 * endpoints (apps/api/src/plugin/routes.ts). In dev the Next.js rewrite
 * proxies /plugin-api/* to the API server (default port 4310); in production
 * the base URL comes from the environment. No Prisma, no direct DB access —
 * the same hard constraint the Shopify and pipeline pages run under.
 *
 * Every response carries a `data_mode` header naming the mode of the served
 * data; this client reads it and hands it back with the payload, so every
 * page can render the simulated/measured separation next to the numbers.
 */

import { NetworkError, NotFoundError, UnexpectedStatusError } from "@intentvisible/client";

import type {
  AttributionPayload,
  AuditPayload,
  BrandKnowledgeJobResponse,
  BrandKnowledgeResetResponse,
  BrandKnowledgeStateResponse,
  BrandKnowledgeUploadResponse,
  BuyerIntentPayload,
  CommissionLedgerPayload,
  MarketingMapGenerateResponse,
  MarketingMapResponse,
  MatchPayload,
  OverviewPayload,
  ProductInventoryPayload,
  RunDataMode,
  SiteIntentResponse,
  SiteAuditReport,
} from "./types";

/** A payload plus the data mode the API served it in. */
export interface PluginRead<T> {
  dataMode: RunDataMode;
  payload: T;
}

export interface PluginApiClient {
  overview(shopId: string): Promise<PluginRead<OverviewPayload>>;
  intents(shopId: string): Promise<PluginRead<BuyerIntentPayload[]>>;
  intent(shopId: string, intentId: string): Promise<PluginRead<BuyerIntentPayload>>;
  attribution(shopId: string): Promise<PluginRead<AttributionPayload>>;
  audit(shopId: string): Promise<PluginRead<AuditPayload>>;
  match(shopId: string): Promise<PluginRead<MatchPayload>>;
  commission(shopId: string): Promise<PluginRead<CommissionLedgerPayload>>;
  /** The shop's current Marketing Map — 404 (NotFoundError) when none exists yet. */
  marketingMap(shopId: string): Promise<PluginRead<MarketingMapResponse>>;
  /** Regenerates the Marketing Map from the shop's Brand Knowledge base — the generate envelope carries the model id. */
  generateMarketingMap(shopId: string): Promise<PluginRead<MarketingMapGenerateResponse>>;
  /** The shop's latest product landing-page inventory run (GET), if any. */
  productInventory(shopId: string): Promise<PluginRead<ProductInventoryPayload>>;
  /** Runs a new product landing-page inventory crawl (POST). */
  generateProductInventory(shopId: string): Promise<PluginRead<ProductInventoryPayload>>;
  /** The shop's latest intent↔page match run (GET) — 404 (NotFoundError) when none exists yet. */
  siteIntent(shopId: string): Promise<PluginRead<SiteIntentResponse>>;
  /** Runs (or idempotently returns) the intent↔page match (POST). */
  runSiteIntentMatch(shopId: string): Promise<PluginRead<SiteIntentResponse>>;
  /** The shop's Brand Knowledge state — status, current version, provenance, markdown. */
  brandKnowledge(shopId: string): Promise<PluginRead<BrandKnowledgeStateResponse>>;
  /** The §00–§11 initial AI-search-visibility audit report (always 200 with per-section no_data when monitoring has not run). */
  siteAudit(shopId: string): Promise<PluginRead<SiteAuditReport>>;
  /** Starts an async site-research KB generation — 202 with the job record. */
  generateBrandKnowledge(shopId: string): Promise<PluginRead<BrandKnowledgeJobResponse>>;
  /** Uploads merchant KB content (markdown/text) — the new version, provenance user_uploaded. */
  uploadBrandKnowledge(
    shopId: string,
    upload: { filename: string; content: string },
  ): Promise<PluginRead<BrandKnowledgeUploadResponse>>;
  /** Resets the shop's KB (all versions) so generation can re-run from scratch. */
  resetBrandKnowledge(shopId: string): Promise<PluginRead<BrandKnowledgeResetResponse>>;
}

interface ErrorEnvelope {
  error: { reason: string; detail: string };
}

function isErrorEnvelope(body: unknown): body is ErrorEnvelope {
  return (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof (body as ErrorEnvelope).error?.detail === "string"
  );
}

function dataModeFrom(headers: Headers): RunDataMode {
  const raw = headers.get("data_mode");
  return raw === "provider_measured" ? "provider_measured" : "llm_simulated";
}

/**
 * One fetch + guard for every read: parse the data_mode header, map the
 * route's typed error envelope onto the shared client error hierarchy.
 */
async function pluginFetch<T>(baseUrl: string, path: string, init: RequestInit): Promise<PluginRead<T>> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, init);
  } catch (cause) {
    throw new NetworkError("connection failed", { cause });
  }
  if (response.ok) {
    return { dataMode: dataModeFrom(response.headers), payload: (await response.json()) as T };
  }
  const body: unknown = await response.json().catch(() => null);
  const detail = isErrorEnvelope(body) ? `${body.error.reason}: ${body.error.detail}` : `status ${response.status}`;
  if (response.status === 404) {
    throw new NotFoundError(response.status, "not_found", body, detail);
  }
  throw new UnexpectedStatusError(response.status, "plugin_error", body, detail);
}

function pluginGet<T>(baseUrl: string, path: string): Promise<PluginRead<T>> {
  return pluginFetch<T>(baseUrl, path, {});
}

export function createPluginClient(baseUrl: string): PluginApiClient {
  const get = <T>(path: string) => () => pluginGet<T>(baseUrl, path);
  return {
    overview: (shopId) => get<OverviewPayload>(`/v1/plugin/shops/${shopId}/overview`)(),
    // The list route is the one enveloped body ({ shop_id, intents }); unwrap
    // it here so pages receive the bare array like every other read.
    intents: async (shopId) => {
      const read = await get<{ shop_id: string; intents: BuyerIntentPayload[] }>(
        `/v1/plugin/shops/${shopId}/intents`,
      )();
      return { dataMode: read.dataMode, payload: read.payload.intents };
    },
    intent: (shopId, intentId) => get<BuyerIntentPayload>(`/v1/plugin/shops/${shopId}/intents/${intentId}`)(),
    attribution: (shopId) => get<AttributionPayload>(`/v1/plugin/shops/${shopId}/attribution`)(),
    audit: (shopId) => get<AuditPayload>(`/v1/plugin/shops/${shopId}/audit`)(),
    match: (shopId) => get<MatchPayload>(`/v1/plugin/shops/${shopId}/match`)(),
    commission: (shopId) => get<CommissionLedgerPayload>(`/v1/plugin/shops/${shopId}/commission`)(),
    marketingMap: (shopId) => get<MarketingMapResponse>(`/v1/plugin/marketing-map?shop_id=${shopId}`)(),
    productInventory: (shopId) => get<ProductInventoryPayload>(`/v1/plugin/products/inventory?shop_id=${shopId}`)(),
    siteIntent: (shopId) => get<SiteIntentResponse>(`/v1/plugin/site-intent?shop_id=${shopId}`)(),
    runSiteIntentMatch: (shopId) =>
      pluginFetch<SiteIntentResponse>(baseUrl, "/v1/plugin/site-intent/match", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId }),
      }),
    brandKnowledge: (shopId) => get<BrandKnowledgeStateResponse>(`/v1/plugin/brand-knowledge?shop_id=${shopId}`)(),
    siteAudit: (shopId) => get<SiteAuditReport>(`/v1/plugin/site-audit?shop_id=${shopId}`)(),
    generateBrandKnowledge: (shopId) =>
      pluginFetch<BrandKnowledgeJobResponse>(baseUrl, "/v1/plugin/brand-knowledge/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId }),
      }),
    uploadBrandKnowledge: (shopId, upload) =>
      pluginFetch<BrandKnowledgeUploadResponse>(baseUrl, "/v1/plugin/brand-knowledge/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId, filename: upload.filename, content: upload.content }),
      }),
    resetBrandKnowledge: (shopId) =>
      pluginFetch<BrandKnowledgeResetResponse>(baseUrl, `/v1/plugin/brand-knowledge?shop_id=${shopId}`, {
        method: "DELETE",
      }),
    generateProductInventory: (shopId) =>
      pluginFetch<ProductInventoryPayload>(baseUrl, "/v1/plugin/products/inventory", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId }),
      }),
    generateMarketingMap: (shopId) => {
      const post = (path: string, body: unknown) =>
        pluginFetch<MarketingMapGenerateResponse>(baseUrl, path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      return post("/v1/plugin/marketing-map/generate", { shop_id: shopId });
    },
  };
}
