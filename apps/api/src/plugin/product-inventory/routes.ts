/**
 * Product & SKU inventory routes (task todo_XHxuMtD9, Deliverables 1–2).
 * Enumerates the merchant's public product landing pages through the
 * robots-aware bounded crawl (sitemap + internal-link discovery), then
 * classifies each page conservatively and persists the run versioned per
 * shop. Follows the repo's plugin route conventions: zod-validated
 * inputs, typed error envelopes ({ error: { reason, detail } }),
 * structural tenant scoping, and the `site_crawl` provenance label on
 * every response.
 *
 * Routes:
 *   POST /v1/plugin/products/inventory → 201 run + per-page records
 *   GET  /v1/plugin/products/inventory → 200 latest run | 404 not_found
 *
 * The crawler is injected behind the ProductInventoryCrawler seam, so the
 * routes are deterministic and testable with a fake crawl client — no
 * network in tests, ever. The crawl reads only the shop's public site:
 * no merchant-private data enters this path, and the public-intel
 * boundary (assertNotMerchantPrivate on the treg connectors) is
 * untouched — nothing here routes through treg.to.
 */

import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

import type { PluginReadStore } from "../store.js";
import { buildInventoryPages } from "./classify.js";
import type { ProductInventoryStore } from "./store.js";
import type {
  InventoryCrawlResult,
  ProductInventoryCrawler,
  ProductInventoryErrorBody,
  ProductInventoryErrorReason,
  ProductInventoryRun,
} from "./types.js";
import { PRODUCT_INVENTORY_PROVENANCE } from "./types.js";

export interface ProductInventoryDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: Pick<PluginReadStore, "getShop">;
  crawler: ProductInventoryCrawler;
  store: ProductInventoryStore;
  /** Injected clock — deterministic createdAt in tests. */
  nowIso: () => string;
}

const ShopIdSchema = z.string().min(1);

const ShopBodySchema = z.strictObject({ shop_id: ShopIdSchema });

const ShopQuerySchema = z.strictObject({ shop_id: ShopIdSchema });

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
  reason: ProductInventoryErrorReason,
  detail: string,
): ProductInventoryErrorBody {
  void reply.code(code);
  return { error: { reason, detail } };
}

/**
 * Maps a failed crawl onto the typed error vocabulary. A seed the site
 * denied (robots) is terminal — nothing is persisted and the merchant is
 * told which permission failed; anything else that yields zero pages is
 * unreachable-or-empty.
 */
function crawlFailure(
  reply: FastifyReply,
  crawl: { failures: Array<{ url: string; reason: string; detail: string }> },
): ProductInventoryErrorBody {
  const seedFailure = crawl.failures[0];
  const detail =
    crawl.failures.length === 0
      ? "the crawl returned no pages"
      : `${crawl.failures[0]!.url}: ${crawl.failures[0]!.reason} — ${crawl.failures[0]!.detail}`;
  if (seedFailure !== undefined && crawl.failures.every((failure) => failure.reason === "fetch_robots_disallowed")) {
    return fail(reply, 403, "crawl_robots_disallowed", detail);
  }
  return fail(reply, 502, "crawl_unreachable", detail);
}

function runResponse(run: ProductInventoryRun): unknown {
  return {
    run_id: run.id,
    shop_id: run.shopId,
    version: run.version,
    site_url: run.siteUrl,
    page_count: run.pageCount,
    provenance: run.provenance,
    platform: run.platform,
    robots: run.robots,
    created_at: run.createdAt,
    pages: run.pages,
  };
}

/**
 * Registers the inventory surface. The shop lookup runs first on every
 * route: an unknown shop id is a typed 404, never a silent write. A
 * failed crawl persists nothing and returns a typed error envelope.
 */
export function registerProductInventoryRoutes(
  app: FastifyInstance,
  deps: ProductInventoryDeps,
): void {
  app.post("/v1/plugin/products/inventory", async (request, reply) => {
    const body = ShopBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${body.data.shop_id}`);
    }

    const siteUrl = `https://${shop.shopDomain}`;
    let crawl: InventoryCrawlResult;
    try {
      crawl = await deps.crawler.crawl(siteUrl);
    } catch (error) {
      // A crawler that cannot complete the crawl at all (robots fetch
      // hard-failure, network outage) is a typed 502 — never a 500.
      return fail(
        reply,
        502,
        "crawl_unreachable",
        error instanceof Error ? error.message : String(error),
      );
    }
    if (crawl.pages.length === 0) {
      return crawlFailure(reply, crawl);
    }

    const pages = buildInventoryPages(crawl);
    const run: ProductInventoryRun = {
      id: `pinv_${randomUUID()}`,
      shopId: shop.shopId,
      version: await deps.store.nextVersion(shop.shopId),
      siteUrl,
      pageCount: pages.length,
      provenance: PRODUCT_INVENTORY_PROVENANCE,
      platform: pages[0]?.platform ?? "unknown",
      robots: crawl.robots,
      pages,
      createdAt: deps.nowIso(),
    };
    await deps.store.save(run);
    return await reply.code(201).send(runResponse(run));
  });

  app.get("/v1/plugin/products/inventory", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, 400, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const run = await deps.store.latest(shop.shopId);
    if (run === null) {
      return fail(
        reply,
        404,
        "not_found",
        "no product inventory for this shop yet — run a discovery pass first",
      );
    }
    return await reply.send(runResponse(run));
  });
}
