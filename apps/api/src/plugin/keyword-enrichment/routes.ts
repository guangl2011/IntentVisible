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

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

import { createEnrichmentRun, type KeywordEnrichmentDeps } from "./service.js";
import {
  KEYWORD_ENRICHMENT_SOURCES,
  type KeywordEnrichmentErrorBody,
  type KeywordEnrichmentErrorReason,
} from "./types.js";

// The seams live in the service now; re-exported for the route's consumers.
export type { KeywordEnrichmentDeps, TregKeywordEnrichmentClient } from "./service.js";

/** The typed failure vocabulary, mapped onto HTTP status codes. */
const ENRICHMENT_ERROR_STATUS: Record<KeywordEnrichmentErrorReason, number> = {
  invalid_request: 400,
  not_found: 404,
  treg_unavailable: 502,
  treg_invalid_response: 502,
  treg_rate_limited: 429,
  internal_error: 500,
};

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

    const result = await createEnrichmentRun(deps, {
      shopId: body.data.shop_id,
      keywords: body.data.keywords,
      source: body.data.source,
      ...(body.data.location_code !== undefined ? { location_code: body.data.location_code } : {}),
      ...(body.data.language_code !== undefined ? { language_code: body.data.language_code } : {}),
    });
    if (!result.ok) {
      return fail(reply, ENRICHMENT_ERROR_STATUS[result.reason], result.reason, result.detail);
    }
    const run = result.run;
    return await reply.code(201).send({
      run_id: run.id,
      shop_id: run.shopId,
      version: run.version,
      source: run.source,
      keyword_count: run.keywordCount,
      provenance: run.provenance,
      created_at: run.createdAt,
      keywords: run.keywords,
    });
  });
}
