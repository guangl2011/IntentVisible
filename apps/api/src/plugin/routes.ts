/**
 * Plugin Phase I REST surface (design v1.4 §2, testing plan Layer 4).
 * Serves the plugin UI's five modules from the plugin-schema tables over
 * the `PluginReadStore` seam. Follows the repo's route conventions: zod-
 * validated inputs, typed error envelopes ({ error: { reason, detail } }),
 * and structural tenant scoping (every read is bound to one shop id).
 *
 * Data-mode contract (Export Spec v2 conventions): every response carries
 * a `data_mode` header naming the mode of the served data. A client that
 * sends a `data_mode` header gets the data only in that mode — a request
 * for a different mode, or for more than one mode at once, is a typed
 * 400, never a silent cross-mode serving.
 */

import type { IncomingHttpHeaders } from "node:http";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { RUN_DATA_MODES, type RunDataMode } from "@intentvisible/core-schema";

import {
  buildAttribution,
  buildAudit,
  buildBuyerIntents,
  buildCommissionLedger,
  buildMatchView,
  buildOverview,
} from "./compute.js";
import type { PluginReadStore, PluginShopMarketWriter } from "./store.js";

export interface PluginDeps {
  store: PluginReadStore;
  /** The data mode this store serves — llm_simulated for the fixture seed. */
  dataMode: RunDataMode;
  /** Fixed as-of date for deterministic windows (the seed's SEED_AS_OF). */
  asOf: string;
  /**
   * The Settings market write seam (FIX-7). When composed, GET/PUT
   * /v1/plugin/shops/:shop_id/market mount; without it the Settings
   * market field is absent, never a silently unbacked control.
   */
  shopMarketWriter?: PluginShopMarketWriter;
  /**
   * Omit the seed-backed GET /v1/plugin/shops/:shop_id/intents pair — the
   * Intent Library surface's live read registers the same URL, and one
   * app composes one or the other, never both (Fastify refuses a
   * duplicate route). Set it when the app also composes the library
   * surface; the remaining seed reads (overview, attribution, audit,
   * match, commission) keep serving their — unit-backed — views.
   */
  omitIntentsRoutes?: boolean;
}

type PluginErrorReason = "invalid_request" | "not_found" | "data_mode_mismatch";

const DataModeHeaderSchema = z.enum(RUN_DATA_MODES);

type DataModeParse =
  | { ok: true; requested: RunDataMode | null }
  | { ok: false; detail: string };

function parseDataModeHeader(headers: IncomingHttpHeaders): DataModeParse {
  const raw = headers["data_mode"];
  if (raw === undefined) {
    return { ok: true, requested: null };
  }
  if (Array.isArray(raw)) {
    return {
      ok: false,
      detail: "multiple data_mode headers: one request carries one data mode, never a mix",
    };
  }
  const parsed = DataModeHeaderSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      detail: `data_mode header must be one of: ${RUN_DATA_MODES.join(", ")}`,
    };
  }
  return { ok: true, requested: parsed.data };
}

function pluginFail(
  reply: FastifyReply,
  code: number,
  reason: PluginErrorReason,
  detail: string,
): { error: { reason: PluginErrorReason; detail: string } } {
  void reply.code(code);
  return { error: { reason, detail } };
}

/** Route params are guaranteed by the route pattern; a miss is a bug. */
function param(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string>)[name];
  if (value === undefined) {
    throw new Error(`route param ${name} missing on ${request.url}`);
  }
  return value;
}

/** First zod issue as a one-line detail — the plugin routes' convention. */
function firstZodIssue(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(body)"}: ${issue.message}`)
    .join("; ");
}

/**
 * Registers the plugin read surface. Every handler runs the same guard:
 * data-mode check → tenant lookup → compute → send with the data_mode
 * header always set, including on error responses.
 */
export function registerPluginRoutes(app: FastifyInstance, deps: PluginDeps): void {
  const guard = (
    request: FastifyRequest,
    reply: FastifyReply,
  ): { ok: true } | { ok: false; body: ReturnType<typeof pluginFail> } => {
    reply.header("data_mode", deps.dataMode);
    const parsed = parseDataModeHeader(request.headers);
    if (!parsed.ok) {
      return { ok: false, body: pluginFail(reply, 400, "invalid_request", parsed.detail) };
    }
    if (parsed.requested !== null && parsed.requested !== deps.dataMode) {
      return {
        ok: false,
        body: pluginFail(
          reply,
          400,
          "data_mode_mismatch",
          `requested data_mode "${parsed.requested}" but this store serves "${deps.dataMode}" — mixed modes are never served`,
        ),
      };
    }
    return { ok: true };
  };

  app.get("/v1/plugin/shops/:shop_id/overview", async (request, reply) => {
    const g = guard(request, reply);
    if (!g.ok) {
      return g.body;
    }
    const shopId = param(request, "shop_id");
    const shop = await deps.store.getShop(shopId);
    if (!shop) {
      return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
    }
    const [units, sessions, orders, commissions] = await Promise.all([
      deps.store.listIntentUnits(shopId),
      deps.store.listAiReferralSessions(shopId),
      deps.store.listOrders(shopId),
      deps.store.listCommissionEntries(shopId),
    ]);
    return await reply.send(buildOverview({ shopId, units, sessions, orders, commissions, asOf: deps.asOf }));
  });

  // FIX-7: the Settings market field — the shop's configured
  // country/language, read back and written through the market writer.
  // Absent writer → 404, never a silently unbacked control.
  if (deps.shopMarketWriter !== undefined) {
    const MarketBodySchema = z.object({
      country: z.string().regex(/^[A-Z]{2}$/, "country must be an ISO 3166-1 alpha-2 code"),
      language: z.string().regex(/^[a-z]{2}$/, "language must be an ISO 639-1 code"),
    });
    const MarketPatchBodySchema = z.object({
      country: MarketBodySchema.shape.country.nullable().optional(),
      language: MarketBodySchema.shape.language.nullable().optional(),
    });

    app.get("/v1/plugin/shops/:shop_id/market", async (request, reply) => {
      const g = guard(request, reply);
      if (!g.ok) {
        return g.body;
      }
      const shopId = param(request, "shop_id");
      const shop = await deps.store.getShop(shopId);
      if (!shop) {
        return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
      }
      return await reply.send({ shop_id: shop.shopId, country: shop.country, language: shop.language });
    });

    app.put("/v1/plugin/shops/:shop_id/market", async (request, reply) => {
      const g = guard(request, reply);
      if (!g.ok) {
        return g.body;
      }
      const shopId = param(request, "shop_id");
      const body = MarketBodySchema.safeParse(request.body);
      if (!body.success) {
        return pluginFail(reply, 400, "invalid_request", firstZodIssue(body.error));
      }
      const shop = await deps.shopMarketWriter!.updateShopMarket(shopId, body.data);
      if (!shop) {
        return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
      }
      return await reply.send({ shop_id: shop.shopId, country: shop.country, language: shop.language });
    });

    app.patch("/v1/plugin/shops/:shop_id/market", async (request, reply) => {
      const g = guard(request, reply);
      if (!g.ok) {
        return g.body;
      }
      const shopId = param(request, "shop_id");
      const body = MarketPatchBodySchema.safeParse(request.body);
      if (!body.success) {
        return pluginFail(reply, 400, "invalid_request", firstZodIssue(body.error));
      }
      const current = await deps.store.getShop(shopId);
      if (!current) {
        return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
      }
      // A market is a pair: a patch that nulls either half clears both —
      // never a half-configured row.
      const nextCountry = body.data.country === undefined ? current.country : body.data.country;
      const nextLanguage = body.data.language === undefined ? current.language : body.data.language;
      const market = nextCountry !== null && nextLanguage !== null ? { country: nextCountry, language: nextLanguage } : null;
      const shop = await deps.shopMarketWriter!.updateShopMarket(shopId, market);
      if (!shop) {
        return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
      }
      return await reply.send({ shop_id: shop.shopId, country: shop.country, language: shop.language });
    });
  }

  // The seed-backed intents pair — omitted when the app composes the
  // Intent Library surface, whose live read registers the same URL.
  if (deps.omitIntentsRoutes !== true) {
    app.get("/v1/plugin/shops/:shop_id/intents", async (request, reply) => {
      const g = guard(request, reply);
      if (!g.ok) {
        return g.body;
      }
      const shopId = param(request, "shop_id");
      const shop = await deps.store.getShop(shopId);
      if (!shop) {
        return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
      }
      const units = await deps.store.listIntentUnits(shopId);
      return await reply.send({ shop_id: shopId, intents: buildBuyerIntents(units) });
    });

    app.get("/v1/plugin/shops/:shop_id/intents/:intent_id", async (request, reply) => {
      const g = guard(request, reply);
      if (!g.ok) {
        return g.body;
      }
      const shopId = param(request, "shop_id");
      const intentId = param(request, "intent_id");
      const shop = await deps.store.getShop(shopId);
      if (!shop) {
        return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
      }
      const intents = buildBuyerIntents(await deps.store.listIntentUnits(shopId));
      const intent = intents.find((unit) => unit.intent_id === intentId);
      if (!intent) {
        return pluginFail(reply, 404, "not_found", `unknown intent id ${intentId} for shop ${shopId}`);
      }
      return await reply.send(intent);
    });
  }

  app.get("/v1/plugin/shops/:shop_id/attribution", async (request, reply) => {
    const g = guard(request, reply);
    if (!g.ok) {
      return g.body;
    }
    const shopId = param(request, "shop_id");
    const shop = await deps.store.getShop(shopId);
    if (!shop) {
      return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
    }
    const [units, sessions, orders, commissions] = await Promise.all([
      deps.store.listIntentUnits(shopId),
      deps.store.listAiReferralSessions(shopId),
      deps.store.listOrders(shopId),
      deps.store.listCommissionEntries(shopId),
    ]);
    return await reply.send(buildAttribution({ units, sessions, orders, commissions }));
  });

  app.get("/v1/plugin/shops/:shop_id/audit", async (request, reply) => {
    const g = guard(request, reply);
    if (!g.ok) {
      return g.body;
    }
    const shopId = param(request, "shop_id");
    const shop = await deps.store.getShop(shopId);
    if (!shop) {
      return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
    }
    const [units, commissions] = await Promise.all([
      deps.store.listIntentUnits(shopId),
      deps.store.listCommissionEntries(shopId),
    ]);
    return await reply.send(buildAudit({ units, commissions }));
  });

  app.get("/v1/plugin/shops/:shop_id/match", async (request, reply) => {
    const g = guard(request, reply);
    if (!g.ok) {
      return g.body;
    }
    const shopId = param(request, "shop_id");
    const shop = await deps.store.getShop(shopId);
    if (!shop) {
      return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
    }
    const [visits, orders, commissions] = await Promise.all([
      deps.store.listAffiliateVisits(shopId),
      deps.store.listOrders(shopId),
      deps.store.listCommissionEntries(shopId),
    ]);
    return await reply.send(buildMatchView({ visits, orders, commissions, dataMode: deps.dataMode }));
  });

  app.get("/v1/plugin/shops/:shop_id/commission", async (request, reply) => {
    const g = guard(request, reply);
    if (!g.ok) {
      return g.body;
    }
    const shopId = param(request, "shop_id");
    const shop = await deps.store.getShop(shopId);
    if (!shop) {
      return pluginFail(reply, 404, "not_found", `unknown shop id ${shopId}`);
    }
    const [orders, commissions] = await Promise.all([
      deps.store.listOrders(shopId),
      deps.store.listCommissionEntries(shopId),
    ]);
    return await reply.send(buildCommissionLedger({ orders, commissions }));
  });
}
