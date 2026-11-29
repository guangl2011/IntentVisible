/**
 * Marketing Map routes — the AI-native tool surface the plugin board
 * calls (Deliverable 1). Same conventions as the brand-knowledge surface:
 * zod-validated inputs, typed error envelopes ({ error: { reason, detail
 * } }), structural tenant scoping, and provenance on every response.
 *
 * Routes:
 *   POST /v1/plugin/marketing-map/generate  → 200 { map, regenerated }
 *   GET   /v1/plugin/marketing-map          → 200 { map } | 404 not_found
 *
 * Generation is synchronous (a deterministic derivation over the KB —
 * no crawl, no LLM pass), so there is no job id here; failures are typed.
 */

import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { PluginReadStore } from "../store.js";
import type { MarketingMapPipeline } from "./pipeline.js";

export interface MarketingMapDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: Pick<PluginReadStore, "getShop">;
  pipeline: MarketingMapPipeline;
}

type MarketingMapErrorReason = "invalid_request" | "not_found" | "kb_missing" | "kb_empty";

type MarketingMapErrorBody = { error: { reason: MarketingMapErrorReason; detail: string } };

function fail(
  reply: FastifyReply,
  code: number,
  reason: MarketingMapErrorReason,
  detail: string,
): MarketingMapErrorBody {
  void reply.code(code);
  return { error: { reason, detail } };
}

const ShopIdSchema = z.string().min(1);

const GenerateBodySchema = z.strictObject({ shop_id: ShopIdSchema });

const ShopQuerySchema = z.strictObject({ shop_id: ShopIdSchema });

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return error.message;
  }
  const path = issue.path.map(String).join(".");
  return `${path === "" ? "body" : path}: ${issue.message}`;
}

/**
 * Registers the marketing-map surface. The shop lookup runs first on
 * every route: an unknown shop id is a typed 404, never a silent write.
 */
export function registerMarketingMapRoutes(app: FastifyInstance, deps: MarketingMapDeps): void {
  app.post("/v1/plugin/marketing-map/generate", async (request, reply) => {
    const body = GenerateBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    const outcome = await deps.pipeline.generate(shop.shopId);
    if (!outcome.ok) {
      return fail(reply, 409, outcome.reason, outcome.detail);
    }
    return await reply.send({
      shop_id: shop.shopId,
      regenerated: outcome.regenerated,
      provenance: outcome.map.provenance,
      data_mode: outcome.map.data_mode,
      map: outcome.map,
    });
  });

  app.get("/v1/plugin/marketing-map", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const map = await deps.pipeline.current(shop.shopId);
    if (map === null) {
      return fail(
        reply,
        404,
        "not_found",
        "no marketing map for this shop yet — generate one from the brand knowledge base",
      );
    }
    return await reply.send({
      shop_id: shop.shopId,
      provenance: map.provenance,
      data_mode: map.data_mode,
      map,
    });
  });
}
