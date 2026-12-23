/**
 * The minimal REST surface (spec art_KGYzMB5Z, API table). Analyze POSTs
 * return { job_id } immediately; failure reasons surface through the job
 * state machine with typed payloads, never as untyped 500s. Endpoints the
 * plan reserves for later packages (matching, diagnosis, Visible import)
 * are deliberately absent here.
 */

import { z } from "zod";
import type {
  FastifyError,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import fastify from "fastify";

import {
  BUYER_STAGES,
  BrandIdSchema,
  CountryCodeSchema,
  INTENT_CATEGORIES,
  LanguageCodeSchema,
  UrlSchema,
} from "@intentvisible/core-schema";

import type { IntentFilters, JobStore, LibraryStore } from "./store.js";
import type { AnalyzePipeline } from "./pipeline.js";
import type { JobFailureReason } from "./types.js";
import { registerRawBodyParser } from "./raw-body.js";
import type { ShopifyStore } from "./shopify/store.js";
import {
  registerOrchestrationRoutes,
  type OrchestrationDeps,
} from "./orchestration/routes.js";
import { registerPluginRoutes, type PluginDeps } from "./plugin/routes.js";
import {
  registerBrandKnowledgeRoutes,
  type BrandKnowledgeDeps,
} from "./plugin/brand-knowledge/routes.js";
import {
  registerKeywordEnrichmentRoutes,
  type KeywordEnrichmentDeps,
} from "./plugin/keyword-enrichment/routes.js";
import {
  registerMarketingMapRoutes,
  type MarketingMapDeps,
} from "./plugin/marketing-map/routes.js";
import {
  registerVisibilityRoutes,
  type VisibilityDeps,
} from "./plugin/site-visibility/routes.js";
import {
  registerSiteAuditRoutes,
  type SiteAuditDeps,
} from "./plugin/site-audit/routes.js";
import {
  registerProductInventoryRoutes,
  type ProductInventoryDeps,
} from "./plugin/product-inventory/routes.js";
import {
  registerSiteIntentRoutes,
  type SiteIntentDeps,
} from "./plugin/site-intent/routes.js";
import {
  registerIntentLibraryRoutes,
  type IntentLibraryDeps,
} from "./plugin/intent-library/routes.js";

export interface ApiDeps {
  pipeline: AnalyzePipeline;
  jobStore: JobStore;
  libraryStore: LibraryStore;
  /**
   * When the Shopify surfaces are composed into the same app, the shared
   * /v1/jobs/:job_id route falls back to the merchant store when the
   * analyze store has no such job.
   */
  shopifyStore?: ShopifyStore;
  /**
   * When the Pipeline v2 orchestrator is composed, the /v2 surface mounts:
   * install-triggered pipelines, gates, monitoring schedules, publishes.
   */
  orchestration?: OrchestrationDeps;
  /**
   * When the plugin Phase I surface is composed, the /v1/plugin routes
   * mount: overview, buyer intents, attribution, audit, match, commission
   * — read-only, shop-scoped, data_mode-headered.
   */
  plugin?: PluginDeps;
  /**
   * When the Brand Knowledge surface is composed, /v1/plugin/brand-knowledge
   * mounts: site-research KB generation (async), KB upload, GET + reset.
   */
  brandKnowledge?: BrandKnowledgeDeps;
  /**
   * When the site-research v2 enrichment surface is composed (a treg.to
   * token is configured), POST /v1/plugin/research/keywords/enrich mounts.
   */
  keywordEnrichment?: KeywordEnrichmentDeps;

  /**
   * FIX-6: which data source the composed plugin surfaces serve —
   * "fixtures" (the dev-fixture-server demo composition) or "live"
   * (server.ts and dev-live-server: real reads over real stores).
   * Stamped as the `x-data-source` response header on every /v1/plugin
   * route, error responses included; the web Demo banner keys on exactly
   * this flag. Required whenever any plugin surface is composed — a
   * composition that mounts one without naming its data source is a
   * build-time error, never a silently unbannered demo.
   */
  pluginDataSource?: "fixtures" | "live";

  /**
   * When the Intent Library surface is composed (live mode), the
   * /v1/plugin/intent-library routes mount: async T2→T3 generation,
   * filtered library reads with facets and pinned versions, the evidence
   * chain, the merchant PATCH — and the live read of
   * /v1/plugin/shops/:shop_id/intents replaces the seed-backed route.
   * The seed-backed plugin surface and this surface both claim that URL:
   * an app composes one or the other, never both.
   */
  intentLibrary?: IntentLibraryDeps;

  /**
   * When the Marketing Map surface is composed, /v1/plugin/marketing-map
   * mounts: deterministic map generation from the Brand Knowledge base
   * (synchronous, idempotent) and the GET read for the board.
   */
  marketingMap?: MarketingMapDeps;

  /**
   * When the site-visibility surface is composed, /v1/plugin/visibility
   * mounts: prompt-set generation from the Marketing Map (versioned,
   * idempotent), the async treg.to monitoring runner across AI engines,
   * measured results, and the site-visibility-report.md generator.
   */
  siteVisibility?: VisibilityDeps;

  /**
   * When the site-audit surface is composed, GET /v1/plugin/site-audit
   * mounts: the §00–§11 GEO audit report read over the site-visibility
   * monitoring results and the Marketing Map (read-only, per-section
   * no_data provenance — never fabricated).
   */
  siteAudit?: SiteAuditDeps;

  /**
   * When the Product & SKU inventory surface is composed, the
   * /v1/plugin/products/inventory pair mounts: a robots-aware bounded
   * crawl (sitemap + internal-link discovery) that classifies each
   * discovered landing page conservatively and persists the run
   * versioned per shop, plus the GET read for the latest run.
   */
  productInventory?: ProductInventoryDeps;

  /**
   * When the site-intent surface is composed, /v1/plugin/site-intent
   * mounts: intent↔page matching over the shop's Marketing Map and
   * product inventory (synchronous, idempotent, versioned), with the
   * optional LLM-assisted mode through the provider adapter.
   */
  siteIntent?: SiteIntentDeps;
}

const MarketsSchema = z
  .array(z.strictObject({ country: CountryCodeSchema, language: LanguageCodeSchema }))
  .min(1)
  .max(10);

const BrandAnalyzeBodySchema = z.strictObject({
  url: UrlSchema,
  markets: MarketsSchema.optional(),
});

const ProductAnalyzeBodySchema = BrandAnalyzeBodySchema.extend({
  brand_id: BrandIdSchema.optional(),
});

const IntentFiltersQuerySchema = z.strictObject({
  buyer_stage: z.enum(BUYER_STAGES).optional(),
  intent_category: z.enum(INTENT_CATEGORIES).optional(),
  country: CountryCodeSchema.optional(),
  language: LanguageCodeSchema.optional(),
});

/** One typed failure shape for every error response the API emits. */
export interface TypedErrorBody {
  error: { reason: JobFailureReason; detail: string };
}

type ParsedBody<T> = { ok: true; data: T } | { ok: false; error: TypedErrorBody };

/**
 * Body validation as a discriminated union. Validation runs on untrusted
 * input, and a schema refinement can itself throw on malformed values
 * (the core-schema UrlSchema refine calls `new URL`) — any error raised
 * while validating a request body is a validation failure, so it
 * surfaces as a typed 400 rather than a 500.
 */
function parseBody<T>(schema: z.ZodType<T>, body: unknown): ParsedBody<T> {
  try {
    const result = schema.safeParse(body);
    if (!result.success) {
      return { ok: false, error: failBody("invalid_request", firstIssue(result.error)) };
    }
    return { ok: true, data: result.data };
  } catch (error) {
    return {
      ok: false,
      error: failBody("invalid_request", error instanceof Error ? error.message : String(error)),
    };
  }
}

export function buildApp(deps: ApiDeps): FastifyInstance {
  const app = fastify();

  // Raw-byte-preserving JSON parsing: the webhook route verifies HMACs
  // over the exact bytes received; analyze routes see the same parsed
  // objects as before.
  registerRawBodyParser(app);

  app.setNotFoundHandler((_request, reply) => {
    return fail(reply, 404, "not_found", "unknown route");
  });

  // FIX-6: every /v1/plugin response names its data source — `x-data-source:
  // fixtures | live` — so a client can tell the demo composition from a real
  // deployment without inferring it from payload shapes. Stamped onSend so
  // error responses carry it too. Mounting a plugin surface without naming
  // the source is a composition bug: fail loudly here, never silently serve
  // an unbannered demo.
  const pluginSurfaceComposed =
    deps.plugin !== undefined ||
    deps.brandKnowledge !== undefined ||
    deps.marketingMap !== undefined ||
    deps.siteVisibility !== undefined ||
    deps.siteAudit !== undefined ||
    deps.productInventory !== undefined ||
    deps.siteIntent !== undefined ||
    deps.keywordEnrichment !== undefined ||
    deps.intentLibrary !== undefined;
  if (pluginSurfaceComposed) {
    if (deps.pluginDataSource === undefined) {
      throw new Error(
        "buildApp: a plugin surface is composed but pluginDataSource is unset — " +
          'pass "fixtures" or "live" so every /v1/plugin response names its data source',
      );
    }
    const pluginDataSource = deps.pluginDataSource;
    app.addHook("onSend", async (request, reply, payload) => {
      if (request.url.startsWith("/v1/plugin/")) {
        reply.header("x-data-source", pluginDataSource);
      }
      return payload;
    });
  }

  // Last resort: an escaped error must still be typed, never a raw 500.
  // Parser errors arrive with a statusCode (400 for malformed JSON) —
  // client mistakes are invalid_request, everything else internal_error.
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    const status = typeof error.statusCode === "number" ? error.statusCode : 500;
    return fail(
      reply,
      status,
      status < 500 ? "invalid_request" : "internal_error",
      error instanceof Error ? error.message : String(error),
    );
  });

  app.post("/v1/brands/analyze", async (request, reply) => {
    const body = parseBody(BrandAnalyzeBodySchema, request.body);
    if (!body.ok) {
      return sendError(reply, body.error, 400);
    }
    const job = await deps.pipeline.createJob("brand", body.data.url);
    return await reply.code(202).send({ job_id: job.job_id });
  });

  app.post("/v1/products/analyze", async (request, reply) => {
    const body = parseBody(ProductAnalyzeBodySchema, request.body);
    if (!body.ok) {
      return sendError(reply, body.error, 400);
    }
    const job = await deps.pipeline.createJob("product", body.data.url, body.data.brand_id);
    return await reply.code(202).send({ job_id: job.job_id });
  });

  app.get("/v1/jobs/:job_id", async (request, reply) => {
    const jobId = param(request, "job_id");
    // The shared job route: the analyze store first, then the composed
    // Shopify store (sync/generation jobs live there).
    const job = (await deps.jobStore.getJob(jobId)) ?? (await deps.shopifyStore?.getJob(jobId));
    if (!job) {
      return sendError(reply, failBody("not_found", `unknown job id ${jobId}`), 404);
    }
    return await reply.send(job);
  });

  app.get("/v1/brands/:brand_id/intents", async (request, reply) => {
    return await serveIntents(deps, request, reply, "brand");
  });

  app.get("/v1/products/:product_id/intents", async (request, reply) => {
    return await serveIntents(deps, request, reply, "product");
  });

  if (deps.orchestration) {
    registerOrchestrationRoutes(app, deps.orchestration);
  }

  if (deps.plugin) {
    registerPluginRoutes(app, deps.plugin);
  }

  if (deps.brandKnowledge) {
    registerBrandKnowledgeRoutes(app, deps.brandKnowledge);
  }
  if (deps.marketingMap) {
    registerMarketingMapRoutes(app, deps.marketingMap);
  }

  if (deps.siteVisibility) {
    registerVisibilityRoutes(app, deps.siteVisibility);
  }

  if (deps.siteAudit) {
    registerSiteAuditRoutes(app, deps.siteAudit);
  }

  if (deps.productInventory) {
    registerProductInventoryRoutes(app, deps.productInventory);
  }

  if (deps.siteIntent) {
    registerSiteIntentRoutes(app, deps.siteIntent);
  }

  if (deps.keywordEnrichment) {
    registerKeywordEnrichmentRoutes(app, deps.keywordEnrichment);
  }

  if (deps.intentLibrary) {
    registerIntentLibraryRoutes(app, deps.intentLibrary);
  }

  return app;
}

/**
 * Shared read path: 404 for unknown ids; otherwise the available intents
 * (possibly empty while a job is still running) with the latest job's
 * state visible — the partially-complete read (spec Flow, Read row).
 */
async function serveIntents(
  deps: ApiDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  kind: "brand" | "product",
): Promise<unknown> {
  const id = param(request, kind === "brand" ? "brand_id" : "product_id");

  const filtersResult = IntentFiltersQuerySchema.safeParse(request.query);
  if (!filtersResult.success) {
    return sendError(reply, failBody("invalid_request", firstIssue(filtersResult.error)), 400);
  }
  const filters: IntentFilters = filtersResult.data;

  const profile =
    kind === "brand"
      ? await deps.libraryStore.getBrandProfile(id)
      : await deps.libraryStore.getProductProfile(id);
  if (!profile) {
    return sendError(reply, failBody("not_found", `unknown ${kind} id ${id}`), 404);
  }

  // Partially complete: profiles register at extraction time, so a brand
  // can be readable while its job is still generating or has failed.
  const job =
    kind === "brand"
      ? await deps.jobStore.latestJobForBrand(id)
      : await deps.jobStore.latestJobForProduct(id);

  const intents =
    kind === "brand"
      ? await deps.libraryStore.listBrandIntents(id, filters)
      : await deps.libraryStore.listProductIntents(id, filters);

  return await reply.send({ [`${kind}_id`]: id, job, intents });
}

/** Route params are guaranteed by the route pattern; a miss is a bug. */
function param(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string>)[name];
  if (value === undefined) {
    throw new Error(`route param ${name} missing on ${request.url}`);
  }
  return value;
}

function failBody(reason: JobFailureReason, detail: string): TypedErrorBody {
  return { error: { reason, detail } };
}

/** Builds a typed body with the status code set on the reply. */
function fail(
  reply: FastifyReply,
  code: number,
  reason: JobFailureReason,
  detail: string,
): TypedErrorBody {
  return sendError(reply, failBody(reason, detail), code);
}

function sendError(reply: FastifyReply, body: TypedErrorBody, code: number): TypedErrorBody {
  void reply.code(code);
  return body;
}

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return error.message;
  }
  const path = issue.path.map(String).join(".");
  return `${path === "" ? "body" : path}: ${issue.message}`;
}
