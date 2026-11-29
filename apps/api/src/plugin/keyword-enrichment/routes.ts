/**
 * Site-research v2 keyword-enrichment route (task todo_e6CtedAg). Adds a
 * search-demand layer on top of the existing crawl/KB method — the input
 * keyword list comes from KB products/intents or direct input, the numbers
 * come from DataForSEO through treg.to. Follows the repo's plugin route
 * conventions: zod-validated input, typed error envelopes
 * ({ error: { reason, detail } }), structural tenant scoping, and the
 * `dataforseo_measured` provenance label on every response.
 *
 * Route:
 *   POST /v1/plugin/research/keywords/enrich → 201 run + per-keyword records
 *
 * The treg client is injected behind the TregKeywordEnrichmentClient seam,
 * so the route is deterministic and testable with a fake client — no
 * network in tests, ever.
 */

import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

import {
  TregInvalidResponseError,
  TregRateLimitedError,
  TregUnavailableError,
  TREG_SERP_MAX_BATCH,
  TREG_VOLUME_MAX_BATCH,
  type KeywordVolumeResponse,
  type OrganicSerpResponse,
} from "@intentvisible/plugin-logic";

import { chunkKeywords, mergeEnrichment } from "./service.js";
import type { KeywordEnrichmentStore } from "./store.js";
import {
  KEYWORD_ENRICHMENT_PROVENANCE,
  KEYWORD_ENRICHMENT_SOURCES,
  type EnrichedKeyword,
  type KeywordEnrichmentErrorBody,
  type KeywordEnrichmentErrorReason,
  type KeywordEnrichmentRun,
  type KeywordEnrichmentSource,
} from "./types.js";
import type { PluginReadStore } from "../store.js";

/** The seam the real TregDataForSeoClient satisfies; tests script a fake. */
export interface TregKeywordEnrichmentClient {
  fetchKeywordVolume(request: { keywords: string[] }): Promise<KeywordVolumeResponse>;
  fetchOrganicSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse>;
}

export interface KeywordEnrichmentDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: Pick<PluginReadStore, "getShop">;
  treg: TregKeywordEnrichmentClient;
  store: KeywordEnrichmentStore;
  /** Injected clock — deterministic createdAt in tests. */
  nowIso: () => string;
}

const ShopIdSchema = z.string().min(1);

const EnrichBodySchema = z.strictObject({
  shop_id: ShopIdSchema,
  keywords: z
    .array(z.string().min(1).max(512))
    .min(1, "keywords: at least one keyword is required")
    .max(10_000, "keywords: at most 10000 keywords per run"),
  source: z.enum(KEYWORD_ENRICHMENT_SOURCES).default("direct"),
  location_code: z.number().int().optional(),
  language_code: z.string().min(1).max(16).optional(),
});

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return error.message;
  }
  const path = issue.path.map(String).join(".");
  return `${path === "" ? "body" : path}: ${issue.message}`;
}

function fail(
  reply: FastifyReply,
  code: number,
  reason: KeywordEnrichmentErrorReason,
  detail: string,
): KeywordEnrichmentErrorBody {
  void reply.code(code);
  return { error: { reason, detail } };
}

/**
 * Registers the enrichment route. Shop lookup runs first: an unknown shop
 * id is a typed 404, never a silent write. A treg failure is a typed
 * error envelope — treg_unavailable / treg_invalid_response /
 * treg_rate_limited — and nothing is persisted for a failed run.
 */
export function registerKeywordEnrichmentRoutes(
  app: FastifyInstance,
  deps: KeywordEnrichmentDeps,
): void {
  app.post("/v1/plugin/research/keywords/enrich", async (request, reply) => {
    const body = EnrichBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }

    const keywords = body.data.keywords;
    let volume: KeywordVolumeResponse;
    let serp: OrganicSerpResponse;
    try {
      // Keyword volume accepts up to 1000 keywords per relay call; live
      // organic SERP up to 100. Batch in input order.
      volume = { items: [] };
      for (const batch of chunkKeywords(keywords, TREG_VOLUME_MAX_BATCH)) {
        const response = await deps.treg.fetchKeywordVolume({
          keywords: batch,
          ...(body.data.location_code !== undefined ? { location_code: body.data.location_code } : {}),
          ...(body.data.language_code !== undefined ? { language_code: body.data.language_code } : {}),
        });
        volume.items.push(...response.items);
      }
      serp = { items: [] };
      for (const batch of chunkKeywords(keywords, TREG_SERP_MAX_BATCH)) {
        const response = await deps.treg.fetchOrganicSerp({ keywords: batch });
        serp.items.push(...response.items);
      }
    } catch (error) {
      if (error instanceof TregRateLimitedError) {
        return fail(reply, 429, "treg_rate_limited", error.message);
      }
      if (error instanceof TregUnavailableError) {
        return fail(reply, 502, "treg_unavailable", error.message);
      }
      if (error instanceof TregInvalidResponseError) {
        return fail(reply, 502, "treg_invalid_response", error.message);
      }
      throw error;
    }

    const enriched: EnrichedKeyword[] = mergeEnrichment(keywords, volume, serp);
    const run: KeywordEnrichmentRun = {
      id: `kenr_${randomUUID()}`,
      shopId: shop.shopId,
      version: await deps.store.nextVersion(shop.shopId),
      source: body.data.source as KeywordEnrichmentSource,
      keywordCount: enriched.length,
      provenance: KEYWORD_ENRICHMENT_PROVENANCE,
      keywords: enriched,
      createdAt: deps.nowIso(),
    };
    await deps.store.save(run);
    return await reply.code(201).send({
      run_id: run.id,
      shop_id: run.shopId,
      version: run.version,
      source: run.source,
      keyword_count: run.keywordCount,
      provenance: run.provenance,
      created_at: run.createdAt,
      keywords: enriched,
    });
  });
}
