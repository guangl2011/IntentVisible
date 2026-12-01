/**
 * Marketing Map routes — the AI-native tool surface the plugin board
 * calls (Deliverable 1). Same conventions as the brand-knowledge surface:
 * zod-validated inputs, typed error envelopes ({ error: { reason, detail
 * } }), structural tenant scoping, and provenance on every response.
 *
 * Routes:
 *   POST /v1/plugin/marketing-map/generate
 *     → 200 { map, regenerated, model, warnings }
 *     → 409 kb_missing | 502 llm_unavailable | 502 llm_invalid_output
 *     → 422 evidence_insufficient (the surviving map rides the body —
 *       never padded)
 *   GET   /v1/plugin/marketing-map
 *     → 200 { map, legacy } | 404 not_found
 *
 * Generation runs intent-engine's KB-adapted Stage A modeling through the
 * LLM adapter; failures are typed, never swallowed.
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

type MarketingMapErrorReason =
  | "invalid_request"
  | "not_found"
  | "kb_missing"
  | "llm_unavailable"
  | "llm_invalid_output"
  | "evidence_insufficient";

type MarketingMapErrorBody = { error: { reason: MarketingMapErrorReason; detail: string } };

const ERROR_STATUS: Record<
  Exclude<MarketingMapErrorReason, "invalid_request" | "not_found">,
  number
> = {
  kb_missing: 409,
  llm_unavailable: 502,
  llm_invalid_output: 502,
  evidence_insufficient: 422,
};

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
      if (outcome.reason === "evidence_insufficient") {
        void reply.code(ERROR_STATUS.evidence_insufficient);
        return { error: { reason: outcome.reason, detail: outcome.detail }, map: outcome.map ?? null };
      }
      return fail(reply, ERROR_STATUS[outcome.reason], outcome.reason, outcome.detail);
    }
    const insufficient = outcome.warnings.find((warning) => warning.reason === "evidence_insufficient");
    if (insufficient !== undefined) {
      // Below the persona floor: 422 with what survived — never padded,
      // and the map is stored so the merchant sees the real state.
      void reply.code(ERROR_STATUS.evidence_insufficient);
      return {
        error: { reason: "evidence_insufficient", detail: insufficient.detail },
        shop_id: shop.shopId,
        version: outcome.map.graph_version,
        provenance: "llm_generated",
        model: outcome.model,
        regenerated: outcome.regenerated,
        warnings: outcome.warnings,
        map: outcome.map,
      };
    }
    return await reply.send({
      shop_id: shop.shopId,
      version: outcome.map.graph_version,
      provenance: "llm_generated",
      model: outcome.model,
      regenerated: outcome.regenerated,
      warnings: outcome.warnings,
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
    const entry = await deps.pipeline.current(shop.shopId);
    if (entry === null) {
      return fail(
        reply,
        404,
        "not_found",
        "no marketing map for this shop yet — generate one from the brand knowledge base",
      );
    }
    const source =
      entry.map.kind === "core"
        ? {
            legacy: false,
            legacy_schema_version: null,
            map: entry.map.graph,
          }
        : {
            // A stored pre-T2 map: marked legacy, raw payload preserved —
            // the board prompts regeneration instead of faking fields.
            legacy: true,
            legacy_schema_version: entry.map.storedSchemaVersion,
            map: entry.map.raw,
          };
    return await reply.send({
      shop_id: shop.shopId,
      version: entry.version,
      provenance: entry.provenance,
      kb_id: entry.kbId,
      kb_version: entry.kbVersion,
      inventory_run_id: entry.inventoryRunId,
      inventory_version: entry.inventoryVersion,
      ...source,
    });
  });
}
