/**
 * Site-intent matching routes (task todo_yRJ9nIDB, Deliverable 2). Same
 * conventions as the marketing-map and product-inventory surfaces:
 * zod-validated inputs, typed error envelopes ({ error: { reason, detail
 * } }), structural tenant scoping, and the `generated` provenance label
 * on every response.
 *
 * Routes:
 *   POST /v1/plugin/site-intent/match → 200 { run, regenerated } | 409 missing inputs
 *   GET  /v1/plugin/site-intent       → 200 { run } | 404 not_found
 *
 * Matching is synchronous (the deterministic matcher is a pure function;
 * the LLM-assisted mode is one adapter call), so there is no job id —
 * failures are typed. Unmatched intents are never an error: they are the
 * run's explicit `unmatched` state, an optimization gap for the merchant.
 */

import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { RunDataMode } from "@intentvisible/core-schema";

import type { PluginReadStore } from "../store.js";
import type { SiteIntentPipeline } from "./pipeline.js";
import { SITE_INTENT_MODES, type SiteIntentErrorBody, type SiteIntentErrorReason, type SiteIntentMatchRun } from "./types.js";

export interface SiteIntentDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: Pick<PluginReadStore, "getShop">;
  pipeline: SiteIntentPipeline;
  /** The mode of the served data — the `data_mode` header the web reads. */
  dataMode: RunDataMode;
}

type MatchErrorReason = Extract<SiteIntentErrorReason, "invalid_request" | "not_found" | "map_missing" | "inventory_missing" | "llm_unavailable" | "llm_invalid_output">;

function fail(
  reply: FastifyReply,
  code: number,
  reason: MatchErrorReason,
  detail: string,
): SiteIntentErrorBody {
  void reply.code(code);
  return { error: { reason, detail } };
}

const ShopIdSchema = z.string().min(1);

const MatchBodySchema = z.strictObject({
  shop_id: ShopIdSchema,
  mode: z.enum(SITE_INTENT_MODES).default("deterministic"),
});

const ShopQuerySchema = z.strictObject({ shop_id: ShopIdSchema });

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return error.message;
  }
  const path = issue.path.map(String).join(".");
  return `${path === "" ? "body" : path}: ${issue.message}`;
}

/** Missing-input reasons are conflicts (the prerequisite surface must run first). */
function reasonToCode(reason: MatchErrorReason): number {
  if (reason === "map_missing" || reason === "inventory_missing") {
    return 409;
  }
  if (reason === "llm_unavailable" || reason === "llm_invalid_output") {
    return 502;
  }
  return 400;
}

function runResponse(run: SiteIntentMatchRun): unknown {
  return {
    run_id: run.id,
    shop_id: run.shopId,
    version: run.version,
    map_id: run.mapId,
    map_version: run.mapVersion,
    inventory_run_id: run.inventoryRunId,
    inventory_version: run.inventoryVersion,
    provenance: run.provenance,
    matching_mode: run.matchingMode,
    intents: run.intents,
    created_at: run.createdAt,
  };
}

/**
 * Registers the site-intent surface. The shop lookup runs first on every
 * route: an unknown shop id is a typed 404, never a silent write.
 */
export function registerSiteIntentRoutes(app: FastifyInstance, deps: SiteIntentDeps): void {
  app.post("/v1/plugin/site-intent/match", async (request, reply) => {
    reply.header("data_mode", deps.dataMode);
    const body = MatchBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    const outcome = await deps.pipeline.run(shop.shopId, body.data.mode);
    if (!outcome.ok) {
      return fail(reply, reasonToCode(outcome.reason), outcome.reason, outcome.detail);
    }
    return await reply.send({
      shop_id: shop.shopId,
      regenerated: outcome.regenerated,
      run: runResponse(outcome.run),
    });
  });

  app.get("/v1/plugin/site-intent", async (request, reply) => {
    reply.header("data_mode", deps.dataMode);
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const run = await deps.pipeline.current(shop.shopId);
    if (run === null) {
      return fail(
        reply,
        404,
        "not_found",
        "no intent-page match run for this shop yet — POST /v1/plugin/site-intent/match first",
      );
    }
    return await reply.send({
      shop_id: shop.shopId,
      provenance: run.provenance,
      run: runResponse(run),
    });
  });
}
