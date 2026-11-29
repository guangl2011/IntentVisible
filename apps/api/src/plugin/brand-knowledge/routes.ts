/**
 * Brand Knowledge routes — the AI-native tool surface agents and skills
 * call (Deliverable 1). Follows the repo's plugin route conventions:
 * zod-validated inputs, typed error envelopes
 * ({ error: { reason, detail } }), and structural tenant scoping (every
 * path resolves one shop id). Every KB response carries the provenance
 * label: generated_from_site or user_uploaded.
 *
 * Routes:
 *   POST   /v1/plugin/brand-knowledge/generate  → 202 { job_id } (async)
 *   POST   /v1/plugin/brand-knowledge/upload    → 201 KB metadata + markdown
 *   GET    /v1/plugin/brand-knowledge           → 200 status + KB + latest job
 *   DELETE /v1/plugin/brand-knowledge           → 200 reset (re-run generation)
 */

import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";

import { KB_UPLOAD_EXTENSIONS, KB_UPLOAD_MAX_BYTES, isActiveBrandKnowledgeJob } from "./types.js";
import { type BrandKnowledgePipeline } from "./pipeline.js";
import type { BrandKnowledgeEntry } from "./store.js";
import { BrandKnowledgeConflictError } from "./types.js";
import type { PluginReadStore } from "../store.js";
import type { BrandKnowledgeFailureReason, BrandKnowledgeStatus } from "./types.js";

export interface BrandKnowledgeDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: Pick<PluginReadStore, "getShop">;
  pipeline: BrandKnowledgePipeline;
}

type BrandKnowledgeErrorReason = BrandKnowledgeFailureReason;

type BrandKnowledgeErrorBody = { error: { reason: BrandKnowledgeErrorReason; detail: string } };

function fail(
  reply: FastifyReply,
  code: number,
  reason: BrandKnowledgeErrorReason,
  detail: string,
): BrandKnowledgeErrorBody {
  void reply.code(code);
  return { error: { reason, detail } };
}

const ShopIdSchema = z.string().min(1);

const GenerateBodySchema = z.strictObject({
  shop_id: ShopIdSchema,
  /**
   * Optional competitor-analysis inputs (site-research 竞品分析): merchant-
   * listed competitors, core keywords for SERP identification, and the
   * model-inference opt-in. The rendered Competitors section labels each
   * record's provenance — merchant_provided / research_derived /
   * llm_simulated — and never invents a record the inputs do not support.
   */
  competitors: z
    .strictObject({
      merchant_provided: z.array(z.string().min(1).max(256)).max(50).optional(),
      serp_keywords: z.array(z.string().min(1).max(128)).max(100).optional(),
      infer_candidates: z.boolean().optional(),
    })
    .optional(),
});

/**
 * Knowledge base upload: text only (.md/.markdown/.txt), size-capped,
 * never empty. Content rides as a UTF-8 JSON string — the UI's file
 * input reads the text and posts it, no multipart dependency.
 */
const UploadBodySchema = z.strictObject({
  shop_id: ShopIdSchema,
  filename: z
    .string()
    .min(1)
    .regex(
      new RegExp(`(${KB_UPLOAD_EXTENSIONS.map((extension) => extension.replace(".", "\\.")).join("|")})$`, "i"),
      `filename must end in ${KB_UPLOAD_EXTENSIONS.join(", ")}`,
    ),
  content: z
    .string()
    .max(KB_UPLOAD_MAX_BYTES)
    .refine((value) => value.trim().length > 0, "content must not be empty")
    .refine(
      (value) => Buffer.byteLength(value, "utf8") <= KB_UPLOAD_MAX_BYTES,
      `content exceeds the ${KB_UPLOAD_MAX_BYTES}-byte limit`,
    ),
});

const ShopQuerySchema = z.strictObject({
  shop_id: ShopIdSchema,
});

/** Metadata for the current KB row — provenance always included. */
function kbMetadata(entry: BrandKnowledgeEntry): {
  id: string;
  version: number;
  provenance: BrandKnowledgeEntry["provenance"];
  source: string;
  char_count: number;
  created_at: string;
} {
  return {
    id: entry.id,
    version: entry.version,
    provenance: entry.provenance,
    source: entry.source,
    char_count: entry.charCount,
    created_at: entry.createdAt,
  };
}

/** Status derivation: an active job wins, then the KB row, then missing. */
function deriveStatus(
  job: { status: "queued" | "fetching" | "generating" | "complete" | "failed" } | null,
  entry: BrandKnowledgeEntry | null,
): BrandKnowledgeStatus {
  if (job && isActiveBrandKnowledgeJob(job.status)) {
    return "generating";
  }
  return entry ? "ready" : "missing";
}

/** The store's public site — crawl seed for site research. */
function siteUrlFor(shopDomain: string): string {
  return `https://${shopDomain}`;
}

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return error.message;
  }
  const path = issue.path.map(String).join(".");
  return `${path === "" ? "body" : path}: ${issue.message}`;
}

/**
 * Registers the brand-knowledge surface. The shop lookup runs first on
 * every route: an unknown shop id is a typed 404, never a silent write.
 */
export function registerBrandKnowledgeRoutes(app: FastifyInstance, deps: BrandKnowledgeDeps): void {
  app.post("/v1/plugin/brand-knowledge/generate", async (request, reply) => {
    const body = GenerateBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    try {
      const job = await deps.pipeline.generate(
        {
          shopId: shop.shopId,
          siteUrl: siteUrlFor(shop.shopDomain),
        },
        body.data.competitors,
      );
      return await reply.code(202).send({ job_id: job.job_id, shop_id: shop.shopId, status: job.status });
    } catch (error) {
      if (error instanceof BrandKnowledgeConflictError) {
        return fail(reply, 409, "generation_in_progress", error.message);
      }
      throw error;
    }
  });

  app.post("/v1/plugin/brand-knowledge/upload", async (request, reply) => {
    const body = UploadBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    try {
      const content = await deps.pipeline.upload(
        { shopId: shop.shopId, siteUrl: siteUrlFor(shop.shopDomain) },
        { filename: body.data.filename, content: body.data.content },
      );
      return await reply.code(201).send({
        shop_id: shop.shopId,
        provenance: content.provenance,
        kb: {
          id: content.kb_id,
          version: content.version,
          provenance: content.provenance,
          source: content.source,
          char_count: content.char_count,
          created_at: content.created_at,
        },
        markdown: content.markdown,
      });
    } catch (error) {
      if (error instanceof BrandKnowledgeConflictError) {
        return fail(reply, 409, "generation_in_progress", error.message);
      }
      throw error;
    }
  });

  app.get("/v1/plugin/brand-knowledge", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const { job, entry } = await deps.pipeline.state(shop.shopId);
    const content = await deps.pipeline.readContent(shop.shopId);
    return await reply.send({
      shop_id: shop.shopId,
      status: deriveStatus(job, entry),
      provenance: entry?.provenance ?? null,
      kb: entry ? kbMetadata(entry) : null,
      markdown: content?.markdown ?? null,
      job: job ? { job_id: job.job_id, status: job.status, error: job.error } : null,
    });
  });

  app.delete("/v1/plugin/brand-knowledge", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    try {
      const versionsRemoved = await deps.pipeline.reset(shop.shopId);
      return await reply.send({ shop_id: shop.shopId, deleted: true, versions_removed: versionsRemoved });
    } catch (error) {
      if (error instanceof BrandKnowledgeConflictError) {
        return fail(reply, 409, "generation_in_progress", error.message);
      }
      throw error;
    }
  });
}
