/**
 * Site-visibility routes (task todo_tYZCGQRd). Same conventions as the
 * marketing-map surface: zod-validated inputs, typed error envelopes
 * ({ error: { reason, detail } }), structural tenant scoping, provenance
 * on every response.
 *
 * Routes:
 *   POST /v1/plugin/visibility/prompts/generate → 200 { prompt_set, generated }
 *   POST /v1/plugin/visibility/run              → 202 { run } (async job)
 *   GET  /v1/plugin/visibility/run              → 200 { run } | 404 (job polling)
 *   GET  /v1/plugin/visibility/results          → 200 { results } | 404
 *   GET  /v1/plugin/visibility/report           → 200 text/markdown | 404
 *
 * Every number in results/report carries engine, run count, window date,
 * and data-mode provenance — measured treg answers or typed no_data, never
 * fabricated.
 */

import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { PluginReadStore } from "../store.js";
import { buildSiteVisibilityReport } from "./report.js";
import {
  competitorVisibilityPct,
  domainCitationShare,
  hasHighDifferentiationOpportunity,
  leaderGap,
  measuredAttempts,
  OPPORTUNITY_VOID_TAG,
  opportunityVoidPct,
  sampleCount,
  sentimentIndex,
  visibilityPct,
} from "./scoring.js";
import { MAX_ATTEMPTS, MIN_ATTEMPTS } from "./pipeline.js";
import type { VisibilityPromptsPipeline, VisibilityRunPipeline } from "./pipeline.js";
import type { VisibilityPromptSetStore, VisibilityRunStore } from "./store.js";

export interface VisibilityDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: Pick<PluginReadStore, "getShop">;
  promptsPipeline: VisibilityPromptsPipeline;
  runPipeline: VisibilityRunPipeline;
  promptSetStore: VisibilityPromptSetStore;
  runStore: VisibilityRunStore;
}

type VisibilityErrorReason =
  | "invalid_request"
  | "not_found"
  | "map_missing"
  | "intents_empty"
  | "intent_unknown"
  | "prompts_missing"
  | "job_conflict";

type VisibilityErrorBody = { error: { reason: VisibilityErrorReason; detail: string } };

function fail(
  reply: FastifyReply,
  code: number,
  reason: VisibilityErrorReason,
  detail: string,
): VisibilityErrorBody {
  void reply.code(code);
  return { error: { reason, detail } };
}

const ShopIdSchema = z.string().min(1);

const GenerateBodySchema = z.strictObject({
  shop_id: ShopIdSchema,
  brand: z.string().min(1),
  competitors: z.array(z.string().min(1)).default([]),
  language: z.string().min(2).max(16).default("en"),
  intent_ids: z.array(z.string().min(1)).optional(),
});

const RunBodySchema = z.strictObject({
  shop_id: ShopIdSchema,
  engines: z.array(z.string().min(1)).min(1).optional(),
  attempts: z.number().int().min(MIN_ATTEMPTS).max(MAX_ATTEMPTS).optional(),
  brand_domain: z.string().min(1).nullable().optional(),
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

function generateReasonToCode(reason: "intents_empty" | "intent_unknown"): number {
  // An empty library is a readiness conflict (run the buyer-intent job
  // first); unknown intent ids are a bad request.
  return reason === "intents_empty" ? 409 : 400;
}

/**
 * Registers the site-visibility surface. The shop lookup runs first on
 * every route: an unknown shop id is a typed 404, never a silent write.
 */
export function registerVisibilityRoutes(app: FastifyInstance, deps: VisibilityDeps): void {
  app.post("/v1/plugin/visibility/prompts/generate", async (request, reply) => {
    const body = GenerateBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    const outcome = await deps.promptsPipeline.generate({
      shopId: shop.shopId,
      brand: body.data.brand,
      competitors: body.data.competitors,
      language: body.data.language,
      ...(body.data.intent_ids !== undefined ? { intentIds: body.data.intent_ids } : {}),
    });
    if (!outcome.ok) {
      return fail(reply, generateReasonToCode(outcome.reason), outcome.reason, outcome.detail);
    }
    return await reply.send({
      shop_id: shop.shopId,
      generated: outcome.generated,
      provenance: outcome.set.provenance,
      source_scope: outcome.set.sourceScope,
      generation_model: outcome.set.generationModel,
      prompt_set: outcome.set,
    });
  });

  app.post("/v1/plugin/visibility/run", async (request, reply) => {
    const body = RunBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    const outcome = await deps.runPipeline.start({
      shopId: shop.shopId,
      ...(body.data.engines !== undefined ? { engines: body.data.engines } : {}),
      ...(body.data.attempts !== undefined ? { attempts: body.data.attempts } : {}),
      ...(body.data.brand_domain !== undefined ? { brandDomain: body.data.brand_domain } : {}),
    });
    if (!outcome.ok) {
      return fail(reply, 409, outcome.reason, outcome.detail);
    }
    return await reply.code(202).send({
      shop_id: shop.shopId,
      provenance: outcome.run.provenance,
      run: outcome.run,
    });
  });

  app.get("/v1/plugin/visibility/run", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const run = await deps.runStore.latestForShop(shop.shopId);
    if (run === null) {
      return fail(reply, 404, "not_found", "no monitoring run for this shop yet — POST /v1/plugin/visibility/run first");
    }
    return await reply.send({
      shop_id: shop.shopId,
      provenance: run.provenance,
      status: run.status,
      run,
    });
  });

  app.get("/v1/plugin/visibility/results", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const run = await deps.runStore.latestCompletedForShop(shop.shopId);
    if (run === null) {
      return fail(
        reply,
        404,
        "not_found",
        "no completed monitoring run for this shop yet — POST /v1/plugin/visibility/run and wait for it to finish",
      );
    }
    const promptSet = await deps.promptSetStore.current(shop.shopId);
    if (promptSet === null) {
      return fail(reply, 404, "not_found", "no visibility prompt set for this shop — generate prompts first");
    }

    const brand = promptSet.prompts[0]?.brand ?? "";
    const competitors = promptSet.prompts[0]?.competitors ?? [];
    const attempts = measuredAttempts(run.attempts);
    const samples = attempts.flatMap((attempt) => (attempt.parsed ? [attempt.parsed] : []));
    const voidPct = opportunityVoidPct(samples, competitors);
    const provenance = {
      run_id: run.id,
      run_version: run.version,
      prompt_set_id: run.promptSetId,
      prompt_set_version: run.promptSetVersion,
      window_start: run.windowStart,
      window_end: run.windowEnd,
      data_mode: run.provenance,
      // The drift-denoise run count (same for every prompt×engine cell of a
      // run — the runner executes a fixed attempts-per-prompt grid).
      attempts_per_prompt: attempts.length > 0 ? Math.max(...attempts.map((a) => a.attempt)) : 0,
    };

    return await reply.send({
      shop_id: shop.shopId,
      provenance,
      sample_count: sampleCount(samples),
      overall: {
        visibility_pct: visibilityPct(samples, brand),
        leader_gap_pp: leaderGap(samples, brand, competitors),
        opportunity_void_pct: voidPct,
        high_differentiation_opportunity: hasHighDifferentiationOpportunity(voidPct) ? OPPORTUNITY_VOID_TAG : null,
        sentiment_index: sentimentIndex(samples),
        competitor_visibility: competitorVisibilityPct(samples, competitors),
        domain_citation_share: domainCitationShare(samples),
      },
      prompts: promptSet.prompts,
    });
  });

  app.get("/v1/plugin/visibility/report", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const run = await deps.runStore.latestCompletedForShop(shop.shopId);
    if (run === null) {
      return fail(
        reply,
        404,
        "not_found",
        "no completed monitoring run for this shop yet — POST /v1/plugin/visibility/run and wait for it to finish",
      );
    }
    const promptSet = await deps.promptSetStore.current(shop.shopId);
    if (promptSet === null) {
      return fail(reply, 404, "not_found", "no visibility prompt set for this shop — generate prompts first");
    }
    const brand = promptSet.prompts[0]?.brand ?? "";
    const competitors = promptSet.prompts[0]?.competitors ?? [];
    const report = buildSiteVisibilityReport(
      {
        run,
        promptSet,
        brand,
        brandDomain: run.brandDomain,
        competitors,
      },
      { shopId: shop.shopId },
    );
    void reply.header("content-type", "text/markdown; charset=utf-8");
    return await reply.send(report);
  });
}
