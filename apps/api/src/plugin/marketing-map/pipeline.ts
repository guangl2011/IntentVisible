/**
 * The Marketing Map pipeline (correction spec §4 T2): synchronous
 * generation through intent-engine's KB-adapted Stage A modeling —
 * A.1 entity resolution and A.2 persona/scenario modeling over the
 * shop's Brand Knowledge base and latest product inventory, through the
 * existing LLM adapter. No job state machine: a generate call either
 * returns the map (new or unchanged) or fails typed.
 *
 * Honesty contract (spec §2): every trait cites a KB/inventory URL or is
 * flagged assumption; graph provenance carries the modeling model id —
 * never llm_simulated; intent topics stay empty because no demand
 * measurement exists at this step; a missing inventory run is a typed
 * warning (inventory_run_id null), not an invented input.
 */

import { randomUUID } from "node:crypto";

import type { MarketingGraph } from "@intentvisible/core-schema";
import { runKbStageA, type KbEvidenceInput } from "@intentvisible/intent-engine";
import type { LlmAdapter } from "@intentvisible/intent-engine";
import type { Clock } from "@intentvisible/url-extractor";

import type { BrandKnowledgeContent } from "../brand-knowledge/types.js";
import type { ProductInventoryRun } from "../product-inventory/types.js";
import { brandAliases, readKbBrandName } from "./generate.js";
import { DEFAULT_MARKET, resolveMarket } from "./market.js";
import type { MarketingMapStore } from "./store.js";

/** The shop's stable KB read — the BrandKnowledgePipeline.readContent seam. */
export type BrandKnowledgeReader = (shopId: string) => Promise<BrandKnowledgeContent | null>;

/** The shop's latest inventory read — the ProductInventoryStore.latest seam. */
export type ProductInventoryReader = (shopId: string) => Promise<ProductInventoryRun | null>;

/** The shop row read — the market configuration source (FIX-7). */
export type ShopMarketReader = (shopId: string) => Promise<{ country: string | null; language: string | null } | null>;

export interface MarketingMapPipelineDeps {
  mapStore: MarketingMapStore;
  readBrandKnowledge: BrandKnowledgeReader;
  readProductInventory: ProductInventoryReader;
  /** FIX-7: the shop's configured market. Unwired means unconfigured — the US/en fallback logs. */
  readShopMarket?: ShopMarketReader;
  adapter: LlmAdapter;
  clock: Clock;
  log?: (event: string) => void;
}

/** Typed warn-only states a successful generate can carry. */
export type MarketingMapWarningReason = "inventory_missing" | "evidence_insufficient";

export interface MarketingMapWarning {
  reason: MarketingMapWarningReason;
  detail: string;
}

export type MarketingMapGenerateOutcome =
  | {
      ok: true;
      map: MarketingGraph;
      regenerated: boolean;
      warnings: MarketingMapWarning[];
      /** The A.2 modeling model id — the graph's provenance source. */
      model: string;
      /** FIX-7: the market the map was modeled for — the library chain copies it. */
      market: { country: string; language: string };
      /** FIX-7: the resolved brand name's alias list for the branded detectors. */
      brandAliases: string[];
    }
  | {
      ok: false;
      reason: "kb_missing" | "llm_unavailable" | "llm_invalid_output" | "evidence_insufficient";
      detail: string;
      /** With evidence_insufficient: the 1–2 personas that survived. Never padded. */
      map?: MarketingGraph;
    };

/** Below this many surviving personas the map is typed evidence_insufficient (422). */
const MIN_SURVIVING_PERSONAS = 3;

function inventoryEvidence(run: ProductInventoryRun): KbEvidenceInput["inventoryPages"] {
  return run.pages.map((page) => ({
    url: page.url,
    title: page.title,
    classification: page.classification,
    evidence: page.evidence,
  }));
}

export class MarketingMapPipeline {
  private readonly mapStore: MarketingMapStore;
  private readonly readBrandKnowledge: BrandKnowledgeReader;
  private readonly readProductInventory: ProductInventoryReader;
  private readonly readShopMarket: ShopMarketReader | null;
  private readonly adapter: LlmAdapter;
  private readonly clock: Clock;
  private readonly log: (event: string) => void;

  constructor(deps: MarketingMapPipelineDeps) {
    this.mapStore = deps.mapStore;
    this.readBrandKnowledge = deps.readBrandKnowledge;
    this.readProductInventory = deps.readProductInventory;
    this.readShopMarket = deps.readShopMarket ?? null;
    this.adapter = deps.adapter;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
  }

  /**
   * The shop's current map. Returns the stored payload as parsed by the
   * read-time migrator — current core graphs and legacy plugin maps are
   * distinguishable, never merged.
   */
  async current(shopId: string) {
    return this.mapStore.current(shopId);
  }

  /**
   * Generates the map through the KB-adapted Stage A passes. Idempotent:
   * a regeneration over an unchanged KB + inventory returns the stored
   * map untouched (same version, no new row); a materially changed
   * result advances the version.
   */
  async generate(shopId: string): Promise<MarketingMapGenerateOutcome> {
    const kb = await this.readBrandKnowledge(shopId);
    if (kb === null) {
      return {
        ok: false,
        reason: "kb_missing",
        detail: "no brand knowledge base for this shop yet — run site research or upload one first",
      };
    }

    const currentEntry = await this.mapStore.current(shopId);
    const currentGraph = currentEntry?.map.kind === "core" ? currentEntry.map.graph : null;

    const inventoryRun = await this.readProductInventory(shopId);
    const inventoryRunId = inventoryRun === null ? null : inventoryRun.id;
    const inventoryVersion = inventoryRun === null ? null : inventoryRun.version;

    // Idempotency keys on the source pins, not the model output: an
    // unchanged KB + inventory cannot produce a materially new map (the
    // passes are temperature-0 deterministic), so the stored graph returns
    // without spending an LLM call. A changed pin is a materially new
    // source and always re-models into a new version.
    if (
      currentEntry !== null &&
      currentGraph !== null &&
      currentEntry.kbId === kb.kb_id &&
      currentEntry.kbVersion === kb.version &&
      currentEntry.inventoryRunId === inventoryRunId &&
      currentEntry.inventoryVersion === inventoryVersion
    ) {
      return {
        ok: true,
        map: currentGraph,
        regenerated: false,
        warnings: [],
        model: currentGraph.provenance.source,
        // The cached map's own market and the aliases of its stored
        // brand_name — re-derived, not re-modeled.
        market: {
          country: currentEntry.country ?? DEFAULT_MARKET.country,
          language: currentEntry.language ?? DEFAULT_MARKET.language,
        },
        brandAliases: brandAliases(
          currentGraph !== null && currentGraph.brand_name !== undefined
            ? currentGraph.brand_name
            : readKbBrandName(kb.markdown, kb.source),
        ),
      };
    }

    const warnings: MarketingMapWarning[] = [];
    if (inventoryRun === null) {
      // Warn-only: modeling proceeds without the inventory; the stored
      // row records inventory_run_id null so the gap stays visible.
      warnings.push({
        reason: "inventory_missing",
        detail:
          "no product inventory run for this shop yet — the map was modeled from the knowledge base alone; run the inventory crawl and regenerate to pin product pages",
      });
    }

    const siteRoot = /^https?:\/\//.test(kb.source) ? kb.source : `https://${kb.source}`;
    const brandName = readKbBrandName(kb.markdown, siteRoot);
    // FIX-7: the market comes from the shop's Settings configuration; an
    // unconfigured shop falls back to US/en with a logged warning — never
    // a silent default. The KB carries no market field.
    const market = resolveMarket(this.readShopMarket === null ? null : await this.readShopMarket(shopId));
    if (market.fellBack) {
      this.log(
        `market for ${shopId} is not configured (Settings) — falling back to ${market.country}/${market.language}`,
      );
    }
    const stageA = await runKbStageA(
      {
        brandId: brandIdFor(shopId),
        brandName,
        // FIX-7: the resolved name is stored on the graph — the map row is
        // its storage, since Stage A consumes the label and produces none.
        brandDisplayName: brandName,
        country: market.country,
        language: market.language,
        graphVersion: await this.mapStore.nextVersion(shopId),
        generatedAt: this.clock.isoNow(),
        evidence: {
          kbMarkdown: kb.markdown,
          brandName,
          inventoryPages: inventoryRun === null ? [] : inventoryEvidence(inventoryRun),
        },
      },
      { adapter: this.adapter, clock: this.clock },
    );
    if (!stageA.ok) {
      if (stageA.reason === "modeling_empty") {
        return {
          ok: false,
          reason: "evidence_insufficient",
          detail: stageA.detail,
        };
      }
      if (stageA.reason === "graph_invalid") {
        return {
          ok: false,
          reason: "llm_invalid_output",
          detail: `the model output did not assemble into a valid marketing graph: ${stageA.detail}`,
        };
      }
      return { ok: false, reason: stageA.reason, detail: stageA.detail };
    }

    const graph = stageA.graph;
    const insufficient = graph.personas.length < MIN_SURVIVING_PERSONAS;
    if (insufficient) {
      // What survived is returned and stored — never padded, and the
      // typed warning tells the merchant why the map is thin.
      warnings.push({
        reason: "evidence_insufficient",
        detail: `only ${graph.personas.length} persona${graph.personas.length === 1 ? "" : "s"} survived evidence validation (the map floor is ${MIN_SURVIVING_PERSONAS}) — the KB and inventory evidence supported nothing more`,
      });
    }

    const entry = {
      id: `mm_${randomUUID()}`,
      shopId,
      version: graph.graph_version,
      provenance: "llm_generated" as const,
      kbId: kb.kb_id,
      kbVersion: kb.version,
      inventoryRunId: inventoryRun === null ? null : inventoryRun.id,
      inventoryVersion: inventoryRun === null ? null : inventoryRun.version,
      // FIX-7: the market the map was modeled for rides the row —
      // downstream consumers read it instead of re-deriving.
      country: market.country,
      language: market.language,
      map: { kind: "core" as const, graph },
      createdAt: this.clock.isoNow(),
    };
    await this.mapStore.save(entry);
    this.log(
      `marketing map generated for ${shopId}: version ${entry.version} from kb ${entry.kbId} v${entry.kbVersion}` +
        (entry.inventoryRunId === null ? " (no inventory run pinned)" : `, inventory ${entry.inventoryRunId} v${entry.inventoryVersion}`),
    );
    return {
      ok: true,
      map: graph,
      regenerated: true,
      warnings,
      model: stageA.model,
      market: { country: market.country, language: market.language },
      brandAliases: brandAliases(brandName),
    };
  }
}

/** The graph's brand id: the shop slug under the brand_ prefix. */
function brandIdFor(shopId: string): string {
  return `brand_${shopId.replace(/^shop_/, "").toLowerCase()}`;
}
