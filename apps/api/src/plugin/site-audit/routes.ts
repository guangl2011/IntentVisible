/**
 * Site-audit routes (task todo_k5QzZwrY). Read-only over the site-visibility
 * stores and the Marketing Map store: GET /v1/plugin/site-audit?shop_id=…
 * returns the §00–§11 GEO audit report. Same conventions as the
 * site-visibility surface: zod-validated inputs, typed error envelopes
 * ({ error: { reason, detail } }), structural tenant scoping, provenance on
 * every section. A shop without monitoring returns 200 with per-section
 * no_data — a missing measurement is a state, not an error and not a zero.
 */

import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { PluginReadStore } from "../store.js";
import type { MarketingMapGraph } from "../marketing-map/graph.js";
import type { VisibilityPromptSetStore, VisibilityRunStore } from "../site-visibility/store.js";
import { buildSiteAuditReport, type SiteAuditInput } from "./builder.js";
import type { SiteAuditErrorBody, SiteAuditErrorReason } from "./types.js";

/**
 * The marketing map graph read — structural on the graph only, so both the
 * DrizzleMarketingMapStore (MarketingMapEntry) and test doubles satisfy it.
 */
export type ReadMarketingMap = (shopId: string) => Promise<{ graph: MarketingMapGraph } | null>;

export interface SiteAuditDeps {
  shops: Pick<PluginReadStore, "getShop">;
  runStore: VisibilityRunStore;
  promptSetStore: VisibilityPromptSetStore;
  readMarketingMap: ReadMarketingMap;
  /** Fixed clock for the generated_at stamp (the fixture server's clock). */
  nowIso: () => string;
}

const ShopQuerySchema = z.strictObject({ shop_id: z.string().min(1) });

function fail(
  reply: FastifyReply,
  code: number,
  reason: SiteAuditErrorReason,
  detail: string,
): SiteAuditErrorBody {
  void reply.code(code);
  return { error: { reason, detail } };
}

/**
 * Registers the site-audit read surface. The shop lookup runs first: an
 * unknown shop id is a typed 404, never a silent empty report.
 */
export function registerSiteAuditRoutes(app: FastifyInstance, deps: SiteAuditDeps): void {
  app.get("/v1/plugin/site-audit", async (request, reply) => {
    const query = ShopQuerySchema.safeParse(request.query);
    if (!query.success) {
      const issue = query.error.issues[0];
      return fail(reply, 400, "invalid_request", issue ? `${issue.path.map(String).join(".")}: ${issue.message}` : query.error.message);
    }
    const shopId = query.data.shop_id;
    const shop = await deps.shops.getShop(shopId);
    if (!shop) {
      return fail(reply, 404, "not_found", `unknown shop id ${shopId}`);
    }

    const [run, promptSet, mapEntry] = await Promise.all([
      deps.runStore.latestCompletedForShop(shop.shopId),
      deps.promptSetStore.current(shop.shopId),
      deps.readMarketingMap(shop.shopId),
    ]);

    const input: SiteAuditInput = {
      shopId: shop.shopId,
      run,
      promptSet,
      graph: mapEntry?.graph ?? null,
      generatedAt: deps.nowIso(),
    };
    return await reply.send(buildSiteAuditReport(input));
  });
}
