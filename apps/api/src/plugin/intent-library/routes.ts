/**
 * Intent Library routes (correction spec §4 T3). Same conventions as the
 * marketing-map surface: zod-validated inputs, typed error envelopes
 * ({ error: { reason, detail } }), structural tenant scoping.
 *
 * Routes:
 *   POST /v1/plugin/intent-library/generate {shop_id}
 *     → 202 { job } (async: T2 map → T3 expansion → planned T4/T5)
 *     → 409 generation_in_progress
 *   GET /v1/plugin/intent-library/jobs/:job_id
 *     → 200 job (with warnings[] for degraded-but-completed steps) | 404
 *   GET /v1/plugin/intent-library?shop_id&stage&category&persona_id&priority&review_status
 *     → 200 { shop_id, records, facet_counts, pinned }
 *       Retired records are excluded by default (FIX-2); passing
 *       ?review_status=retired lists them. Facet counts always cover the
 *       whole library, retired records included.
 *   GET /v1/plugin/intent-library/:intent_id?shop_id
 *     → 200 { record, chain } | 404
 *   PATCH /v1/plugin/intent-library/:intent_id
 *     → 200 { record } | 404 | 400 invalid_request
 *   POST /v1/plugin/intent-library/rescore {shop_id}
 *     → 200 { shop_id, versions_written, scored } | 404
 *       FIX-4: re-derives every record's priority from stored demand/fit/
 *       visibility — deterministic code, no LLM and no treg call.
 *
 * The shop lookup runs first on every route: an unknown shop id is a
 * typed 404, never a silent read or write. Live data only — this surface
 * never serves the fixture seed (spec §2: live mode never shows fixtures).
 *
 * Data-mode contract (FIX-6): these routes send NO response-level
 * `data_mode` header. The library is LLM-generated, with measured demand
 * per field (demand.source), visibility provenance per record, and
 * generation_method/model per record — no single mode truthfully
 * describes a whole response. Omitting the header (rather than widening
 * RUN_DATA_MODES with a "mixed" value) keeps data_mode meaning exactly
 * what RUN_DATA_MODES says; each record's own provenance fields are the
 * truthful per-field labels, and the transport answers the separate
 * "fixtures or live?" question via the app-level `x-data-source` header
 * (apps/api/src/app.ts). Web clients read that flag for the Demo banner.
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import {
  type IntentCategoryV2,
  type BuyerStageV2,
  INTENT_CATEGORIES_V2,
  BUYER_STAGES_V2,
  PRIORITY_TIERS,
  REVIEW_STATUSES,
  SCHEMA_VERSION_V3,
} from "@intentvisible/core-schema";
import {
  renderV3CsvExport,
  renderV3JsonExport,
  renderV3YamlExport,
} from "@intentvisible/intent-lib-export";
import { z } from "zod";

import type { PluginReadStore } from "../store.js";
import type { MarketingMapEntry } from "../marketing-map/store.js";
import type { IntentLibraryPipeline } from "./pipeline.js";
import type { IntentLibraryAuditEntry } from "./store.js";
import { INTENT_LIBRARY_REGENERATE_PROMPTS } from "./job-store.js";

export interface IntentLibraryDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: Pick<PluginReadStore, "getShop">;
  pipeline: IntentLibraryPipeline;
  /** The shop's pinned map — evidence-chain source and pinned versions. */
  readMap: (shopId: string) => Promise<MarketingMapEntry | null>;
  readEnrichmentRun: (shopId: string) => Promise<{ id: string; version: number } | null>;
  // FIX-6: no dataMode here — the library's provenance is per record and
  // per field (generation_method/model, demand.source, visibility run), so
  // no response-level data_mode header is sent; see the file-header
  // Data-mode contract note.
}

type IntentLibraryErrorReason =
  | "invalid_request"
  | "not_found"
  | "generation_in_progress"
  | "kb_missing"
  | "map_llm_unavailable"
  | "map_llm_invalid_output"
  | "map_evidence_insufficient"
  | "llm_unavailable"
  | "llm_invalid_output"
  | "expansion_empty"
  | "internal_error";

const ERROR_STATUS: Record<IntentLibraryErrorReason, number> = {
  invalid_request: 400,
  not_found: 404,
  generation_in_progress: 409,
  kb_missing: 409,
  map_llm_unavailable: 502,
  map_llm_invalid_output: 502,
  map_evidence_insufficient: 422,
  llm_unavailable: 502,
  llm_invalid_output: 502,
  expansion_empty: 422,
  internal_error: 500,
};

function fail(
  reply: FastifyReply,
  reason: IntentLibraryErrorReason,
  detail: string,
): { error: { reason: IntentLibraryErrorReason; detail: string } } {
  void reply.code(ERROR_STATUS[reason]);
  return { error: { reason, detail } };
}

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return error.message;
  }
  const path = issue.path.map(String).join(".");
  return `${path === "" ? "body" : path}: ${issue.message}`;
}

const ShopIdSchema = z.string().min(1);

const GenerateBodySchema = z.strictObject({
  shop_id: ShopIdSchema,
  /**
   * FIX-3: the prompt-regeneration override. "missing" (default)
   * regenerates only missing/invalid/stale sets; "unapproved" regenerates
   * every non-approved record; "all" also regenerates approved records
   * and resets their review_status to "draft".
   */
  regenerate_prompts: z.enum(INTENT_LIBRARY_REGENERATE_PROMPTS).optional(),
});

const ListQuerySchema = z.strictObject({
  shop_id: ShopIdSchema,
  stage: z.enum(BUYER_STAGES_V2).optional(),
  category: z.enum(INTENT_CATEGORIES_V2).optional(),
  persona_id: z.string().min(1).optional(),
  // A priority tier (S/A/B) or "unscored" — tier-null records.
  priority: z.union([z.enum(PRIORITY_TIERS), z.literal("unscored")]).optional(),
  review_status: z.enum(REVIEW_STATUSES).optional(),
});

const RecordQuerySchema = z.strictObject({ shop_id: ShopIdSchema });

/** FIX-4: the re-score call — the shop id is the whole body. */
const RescoreBodySchema = z.strictObject({ shop_id: ShopIdSchema });

const EXPORT_FORMATS = ["yaml", "json", "csv"] as const;

const ExportQuerySchema = z.strictObject({
  shop_id: ShopIdSchema,
  format: z.enum(EXPORT_FORMATS),
});

/** Content type per export format — the download contract the client pins. */
const EXPORT_CONTENT_TYPE: Record<(typeof EXPORT_FORMATS)[number], string> = {
  yaml: "application/yaml; charset=utf-8",
  json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8",
};

const PatchBodySchema = z
  .strictObject({
    intent_name: z.string().min(1).max(200).optional(),
    pain_point: z.string().min(1).max(2000).optional(),
    prompts: z
      .array(
        z.strictObject({
          text: z.string().min(1).max(500),
          funnel_stage: z.string().min(1).max(60).optional(),
        }),
      )
      .min(1)
      .max(50)
      .optional(),
    recommended_content: z
      .strictObject({
        angle: z.string().max(2000).optional(),
        required_proof: z.string().max(2000).optional(),
        recommended_cta: z.string().max(500).optional(),
      })
      .optional(),
    review_status: z.enum(REVIEW_STATUSES).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "the patch carries no editable field",
  });

/** One facet dimension: value → count over the shop's unfiltered library. */
function facet(records: { value: string | null | undefined }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of records) {
    const key = entry.value ?? "unscored";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function facetBy<T extends string>(records: readonly { key: T }[]): Record<T, number> {
  return facet(records.map((record) => ({ value: record.key }))) as Record<T, number>;
}

/** Registers the Intent Library surface. Live data only — never the seed. */
export function registerIntentLibraryRoutes(app: FastifyInstance, deps: IntentLibraryDeps): void {
  app.post("/v1/plugin/intent-library/generate", async (request, reply) => {
    const body = GenerateBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    const start = await deps.pipeline.start(shop.shopId, {
      regeneratePrompts: body.data.regenerate_prompts,
    });
    if (!start.ok) {
      return fail(reply, "generation_in_progress", start.detail);
    }
    return await reply.code(202).send({ job: start.job });
  });

  // FIX-4: re-derive every record's priority from stored demand/fit/visibility
  // — deterministic code, no LLM and no treg call (spec amendment 2026-12-23).
  app.post("/v1/plugin/intent-library/rescore", async (request, reply) => {
    const body = RescoreBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, "invalid_request", firstIssue(body.error));
    }
    const shop = await deps.shops.getShop(body.data.shop_id);
    if (!shop) {
      return fail(reply, "not_found", `unknown shop id ${body.data.shop_id}`);
    }
    const result = await deps.pipeline.rescore(shop.shopId);
    return await reply.send({
      shop_id: shop.shopId,
      versions_written: result.written,
      scored: result.scored,
    });
  });

  app.get("/v1/plugin/intent-library/jobs/:job_id", async (request, reply) => {
    const jobId = (request.params as Record<string, string>).job_id ?? "";
    const job = await deps.pipeline.job(jobId);
    if (job === null) {
      return fail(reply, "not_found", `unknown job id ${jobId}`);
    }
    return await reply.send({ job });
  });

  app.get("/v1/plugin/intent-library", async (request, reply) => {
    const query = ListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const all = await deps.pipeline.current(shop.shopId);
    const records = all.filter((record) => {
      if (query.data.stage !== undefined && record.buyer_stage !== query.data.stage) {
        return false;
      }
      if (query.data.category !== undefined && record.intent_category !== query.data.category) {
        return false;
      }
      if (query.data.persona_id !== undefined && record.persona_id !== query.data.persona_id) {
        return false;
      }
      if (query.data.priority !== undefined) {
        const tier = record.priority.tier;
        if (query.data.priority === "unscored" ? tier !== null : tier !== query.data.priority) {
          return false;
        }
      }
      if (query.data.review_status !== undefined) {
        if (record.review_status !== query.data.review_status) {
          return false;
        }
      } else if (record.review_status === "retired") {
        // FIX-2: retired records leave the default list — the merchant
        // reads them back with ?review_status=retired. Facets still
        // count them below (they describe the whole library).
        return false;
      }
      return true;
    });
    // Facets count the shop's whole library, not the filtered slice — a
    // filter narrows rows, the counts tell the merchant what exists.
    const [map, enrichment] = await Promise.all([
      deps.readMap(shop.shopId),
      deps.readEnrichmentRun(shop.shopId),
    ]);
    return await reply.send({
      shop_id: shop.shopId,
      schema_version: SCHEMA_VERSION_V3,
      count: records.length,
      records,
      facet_counts: {
        buyer_stage: facetBy<BuyerStageV2>(all.map((record) => ({ key: record.buyer_stage }))),
        intent_category: facetBy<IntentCategoryV2>(
          all.map((record) => ({ key: record.intent_category })),
        ),
        priority: facet(all.map((record) => ({ value: record.priority.tier }))),
        review_status: facetBy(all.map((record) => ({ key: record.review_status }))),
        persona: facet(all.map((record) => ({ value: record.persona_id }))),
      },
      pinned: {
        map_id: map?.id ?? null,
        map_version: map?.version ?? null,
        kb_id: map?.kbId ?? null,
        kb_version: map?.kbVersion ?? null,
        inventory_run_id: map?.inventoryRunId ?? null,
        inventory_version: map?.inventoryVersion ?? null,
        enrichment_run_id: enrichment?.id ?? null,
        enrichment_version: enrichment?.version ?? null,
      },
    });
  });

  app.get("/v1/plugin/intent-library/:intent_id", async (request, reply) => {
    const query = RecordQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const intentId = (request.params as Record<string, string>).intent_id ?? "";
    const record = await deps.pipeline.record(shop.shopId, intentId);
    if (record === null) {
      return fail(
        reply,
        "not_found",
        `no intent ${intentId} for shop ${shop.shopId}`,
      );
    }
    // The full evidence chain: the pinned map, the record's persona and
    // scenario as modeled there, the record's own prompts and landing
    // URLs. A pre-T2 map pins nothing (note, never an invented anchor).
    const map = await deps.readMap(shop.shopId);
    const graph = map?.map.kind === "core" ? map.map.graph : null;
    const persona =
      graph?.personas.find((entry) => entry.persona_id === record.persona_id) ?? null;
    const scenario =
      graph?.scenarios.find((entry) => entry.scenario_id === record.scenario_id) ?? null;
    const audit = await deps.pipeline.audit(shop.shopId, intentId);
    const chain = {
      map: map
        ? { map_id: map.id, map_version: map.version, provenance: map.provenance }
        : null,
      map_note: map === null ? "no marketing map pinned for this shop" : undefined,
      persona,
      scenario,
      prompts: record.prompts,
      landing_urls: record.landing_urls,
      audit: audit as readonly IntentLibraryAuditEntry[],
    };
    return await reply.send({ record, chain });
  });

  app.patch("/v1/plugin/intent-library/:intent_id", async (request, reply) => {
    const query = RecordQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const body = PatchBodySchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, "invalid_request", firstIssue(body.error));
    }
    const intentId = (request.params as Record<string, string>).intent_id ?? "";
    const outcome = await deps.pipeline.patch(shop.shopId, intentId, body.data);
    if (!outcome.ok) {
      return fail(reply, outcome.reason, outcome.detail);
    }
    return await reply.send({ record: outcome.record });
  });

  // ── The v3 export (correction spec §4 T7) ──
  // GET /v1/plugin/intent-library/export?shop_id&format=yaml|json|csv —
  // the shop's current library records rendered by the deterministic v3
  // renderers (no LLM, no network, no recomputation). Every measured
  // number carries its provenance label; absence renders "not measured".
  // Competitors, the brand display name (FIX-7's graph field), and the
  // scenario descriptions (FIX-8) come from the pinned map's graph — the
  // record does not carry them; no map means the ids fall back, never an
  // invented name or sentence.
  app.get("/v1/plugin/intent-library/export", async (request, reply) => {
    const query = ExportQuerySchema.safeParse(request.query);
    if (!query.success) {
      return fail(reply, "invalid_request", firstIssue(query.error));
    }
    const shop = await deps.shops.getShop(query.data.shop_id);
    if (!shop) {
      return fail(reply, "not_found", `unknown shop id ${query.data.shop_id}`);
    }
    const [records, map] = await Promise.all([
      deps.pipeline.current(shop.shopId),
      deps.readMap(shop.shopId),
    ]);
    const graph = map?.map.kind === "core" ? map.map.graph : null;
    const input = {
      records,
      competitors: graph?.competitors.map((competitor) => competitor.name) ?? [],
      // FIX-8: human labels over raw ids — the graph's resolved brand_name
      // and each scenario's own description text. Legacy records whose
      // minted scenario ids resolve to no graph scenario fall back inside
      // the renderer, labeled.
      ...(graph?.brand_name !== undefined ? { brandName: graph.brand_name } : {}),
      scenarioDescriptions: Object.fromEntries(
        (graph?.scenarios ?? []).map((scenario) => [scenario.scenario_id, scenario.description.text]),
      ),
    };
    const format = query.data.format;
    reply.header("content-type", EXPORT_CONTENT_TYPE[format]);
    reply.header("content-disposition", `attachment; filename="intent-library-${shop.shopId}.${format}"`);
    switch (format) {
      case "yaml":
        return await reply.send(renderV3YamlExport(input));
      case "json":
        return await reply.send(renderV3JsonExport(input));
      case "csv":
        return await reply.send(renderV3CsvExport(input));
    }
  });

  // ── The compat read (correction spec §4 T3) ──
  // GET /v1/plugin/shops/:shop_id/intents keeps its URL in live mode but
  // reads the intent_library_records — never the fixture seed (spec §2).
  // The v1 BuyerIntentPayload shape is NOT reproduced: the v2 vocabulary
  // (Problem Discovery, Expansion) has no lossless v1 mapping, and a
  // silent back-mapping would break the one-intent-model rule. The
  // response is mode-tagged so a client cannot mistake the shape.
  // Registering this surface and the seed-backed plugin surface into one
  // app is a duplicate-route error — never compose both.
  app.get("/v1/plugin/shops/:shop_id/intents", async (request, reply) => {
    const shopId = (request.params as Record<string, string>).shop_id ?? "";
    const shop = await deps.shops.getShop(shopId);
    if (!shop) {
      return fail(reply, "not_found", `unknown shop id ${shopId}`);
    }
    const records = await deps.pipeline.current(shop.shopId);
    return await reply.send({
      shop_id: shop.shopId,
      data_mode: "live",
      schema_version: SCHEMA_VERSION_V3,
      count: records.length,
      intents: records,
    });
  });
}
