/**
 * The Marketing Map pipeline: synchronous generation from the Brand
 * Knowledge base. No crawl and no second LLM pass — the KB is the model
 * output, the derivation is deterministic — so unlike the KB surface
 * there is no job state machine: a generate call either returns the map
 * (new or unchanged) or fails typed.
 */

import { randomUUID } from "node:crypto";

import type { Clock } from "@intentvisible/url-extractor";

import type { BrandKnowledgeContent } from "../brand-knowledge/types.js";
import { deriveMarketingMapGraph } from "./generate.js";
import type { MarketingMapGraph } from "./graph.js";
import type { MarketingMapStore } from "./store.js";

/** The shop's stable KB read — the BrandKnowledgePipeline.readContent seam. */
export type BrandKnowledgeReader = (shopId: string) => Promise<BrandKnowledgeContent | null>;

export interface MarketingMapPipelineDeps {
  mapStore: MarketingMapStore;
  readBrandKnowledge: BrandKnowledgeReader;
  clock: Clock;
  log?: (event: string) => void;
}

export type MarketingMapGenerateOutcome =
  | { ok: true; map: MarketingMapGraph; regenerated: boolean }
  | { ok: false; reason: "kb_missing" | "kb_empty"; detail: string };

/**
 * The map's material content — everything but the version stamp and the
 * generation timestamp, named explicitly so the key's coverage is
 * visible in the type. Two derivations over the same KB produce the
 * same key, which is what makes regenerate idempotent.
 */
type MapContent = Omit<MarketingMapGraph, "map_version" | "generated_at">;

export function mapContentKey(graph: MarketingMapGraph): string {
  const content: MapContent = {
    schema_version: graph.schema_version,
    shop_id: graph.shop_id,
    kb_id: graph.kb_id,
    kb_version: graph.kb_version,
    provenance: graph.provenance,
    data_mode: graph.data_mode,
    personas: graph.personas,
    scenarios: graph.scenarios,
    intents: graph.intents,
    optimization_units: graph.optimization_units,
  };
  return JSON.stringify(content);
}

export class MarketingMapPipeline {
  private readonly mapStore: MarketingMapStore;
  private readonly readBrandKnowledge: BrandKnowledgeReader;
  private readonly clock: Clock;
  private readonly log: (event: string) => void;

  constructor(deps: MarketingMapPipelineDeps) {
    this.mapStore = deps.mapStore;
    this.readBrandKnowledge = deps.readBrandKnowledge;
    this.clock = deps.clock;
    this.log = deps.log ?? ((_event: string) => {});
  }

  /** The shop's current map, or null when none was generated yet. */
  async current(shopId: string): Promise<MarketingMapGraph | null> {
    const entry = await this.mapStore.current(shopId);
    return entry?.graph ?? null;
  }

  /**
   * Generates the map from the shop's current KB. Idempotent: a
   * regeneration over an unchanged KB returns the stored map untouched
   * (same version, no new row); a changed KB advances the version.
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
    const derived = deriveMarketingMapGraph({
      shopId,
      kb,
      mapVersion: await this.mapStore.nextVersion(shopId),
      generatedAt: this.clock.isoNow(),
    });
    if (!derived.ok) {
      return derived;
    }

    if (currentEntry !== null && mapContentKey(currentEntry.graph) === mapContentKey(derived.graph)) {
      return { ok: true, map: currentEntry.graph, regenerated: false };
    }

    const entry = {
      id: `mm_${randomUUID()}`,
      shopId,
      version: derived.graph.map_version,
      provenance: "generated_from_kb" as const,
      kbId: derived.graph.kb_id,
      kbVersion: derived.graph.kb_version,
      graph: derived.graph,
      createdAt: this.clock.isoNow(),
    };
    await this.mapStore.save(entry);
    this.log(`marketing map generated for ${shopId}: version ${entry.version} from kb ${entry.kbId} v${entry.kbVersion}`);
    return { ok: true, map: derived.graph, regenerated: true };
  }
}
