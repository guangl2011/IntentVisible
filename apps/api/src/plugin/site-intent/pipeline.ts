/**
 * The site-intent match pipeline: synchronous, deterministic per input,
 * idempotent — the Marketing Map pattern. Reads the shop's pinned
 * Marketing Map and its latest product inventory run, matches, and
 * persists a versioned run. A re-run over unchanged inputs returns the
 * stored run untouched (same version, no new row); a changed map or
 * inventory advances the version.
 *
 * The LLM-assisted mode runs through the existing provider adapter when
 * one is configured (and the caller asks for it); the deterministic mode
 * needs no provider and never touches the network.
 */

import { randomUUID } from "node:crypto";

import type { LlmAdapter } from "@intentvisible/intent-engine";

import type { Clock } from "@intentvisible/url-extractor";

import { matchIntentsToPages, matchLibraryRecordsToPages } from "./matcher.js";
import { llmAssistedRecords, type LlmAssistFailure } from "./llm-assist.js";
import type { IntentLibraryRecordV3 } from "@intentvisible/core-schema";
import type { StoredMarketingMapEntry } from "../marketing-map/graph.js";
import type { ProductInventoryRun } from "../product-inventory/types.js";
import type { SiteIntentMatchRun, SiteIntentMode } from "./types.js";
import type { SiteIntentStore } from "./store.js";

/** The Marketing Map read seam — the DrizzleMarketingMapStore.current shape. */
export type MarketingMapEntryReader = (shopId: string) => Promise<StoredMarketingMapEntry | null>;

/** The product inventory read seam — the ProductInventoryStore.latest shape. */
export type InventoryRunReader = (shopId: string) => Promise<ProductInventoryRun | null>;

export interface SiteIntentPipelineDeps {
  store: SiteIntentStore;
  readMarketingMap: MarketingMapEntryReader;
  readInventory: InventoryRunReader;
  clock: Clock;
  /** Optional provider adapter — required only for llm_assisted runs. */
  llm?: LlmAdapter;
  /**
   * Optional current intent-library records (correction spec §2 diagram:
   * the Intent Library feeds Product Landing Pages via site-intent
   * mapping). When present and non-empty the match runs over the
   * canonical library records — approved first, then by intent id —
   * instead of the map's persona-less intent topics.
   */
  readLibraryRecords?: (shopId: string) => Promise<IntentLibraryRecordV3[]>;
  /**
   * Called after a regenerated run is persisted — the Intent Library's
   * landing_urls sync subscribes here. Never awaited on idempotent
   * returns: an unchanged run writes nothing anywhere.
   */
  afterRun?: (shopId: string, run: SiteIntentMatchRun) => Promise<void>;
  log?: (event: string) => void;
}

export type SiteIntentRunOutcome =
  | { ok: true; run: SiteIntentMatchRun; regenerated: boolean }
  | { ok: false; reason: "map_missing" | "inventory_missing" | LlmAssistFailure["reason"]; detail: string };

/**
 * The run's material content — the pinned inputs plus the match records
 * themselves, named explicitly so the key's coverage is visible in the
 * type. Two runs over the same inputs produce the same key.
 */
function matchContentKey(parts: {
  mapId: string;
  mapVersion: number;
  inventoryRunId: string;
  inventoryVersion: number;
  mode: SiteIntentMode;
  intents: SiteIntentMatchRun["intents"];
}): string {
  return JSON.stringify(parts);
}

export class SiteIntentPipeline {
  private readonly store: SiteIntentStore;
  private readonly readMarketingMap: MarketingMapEntryReader;
  private readonly readInventory: InventoryRunReader;
  private readonly clock: Clock;
  /** Optional provider adapter — required only for llm_assisted runs. */
  private readonly llm: LlmAdapter | undefined;
  private readonly readLibraryRecords:
    | ((shopId: string) => Promise<IntentLibraryRecordV3[]>)
    | undefined;
  private readonly afterRun: ((shopId: string, run: SiteIntentMatchRun) => Promise<void>) | undefined;
  private readonly log: (event: string) => void;

  constructor(deps: SiteIntentPipelineDeps) {
    this.store = deps.store;
    this.readMarketingMap = deps.readMarketingMap;
    this.readInventory = deps.readInventory;
    this.clock = deps.clock;
    this.llm = deps.llm;
    this.readLibraryRecords = deps.readLibraryRecords;
    this.afterRun = deps.afterRun;
    this.log = deps.log ?? ((_event: string) => {});
  }

  /** The shop's current match run, or null when none was produced yet. */
  async current(shopId: string): Promise<SiteIntentMatchRun | null> {
    return await this.store.latest(shopId);
  }

  /**
   * Runs (or idempotently returns) the shop's intent↔page match. The
   * mode is llm_assisted only when the caller asks for it; without a
   * configured adapter that request fails typed, never silently downgraded.
   */
  async run(shopId: string, mode: SiteIntentMode): Promise<SiteIntentRunOutcome> {
    const mapEntry = await this.readMarketingMap(shopId);
    if (mapEntry === null) {
      return {
        ok: false,
        reason: "map_missing",
        detail: "no marketing map for this shop yet — generate one from the brand knowledge base first",
      };
    }
    if (mapEntry.map.kind === "legacy") {
      // A stored pre-T2 map: never matched against — regeneration is the repair.
      return {
        ok: false,
        reason: "map_missing",
        detail:
          "the stored marketing map is in the retired format — regenerate it from the brand knowledge base first",
      };
    }
    const inventory = await this.readInventory(shopId);
    if (inventory === null) {
      return {
        ok: false,
        reason: "inventory_missing",
        detail: "no product landing-page inventory for this shop yet — run a discovery pass first",
      };
    }

    let intents: SiteIntentMatchRun["intents"];
    if (mode === "llm_assisted") {
      if (this.llm === undefined) {
        return {
          ok: false,
          reason: "llm_unavailable",
          detail: "no LLM provider is configured for llm_assisted matching — configure one or run in deterministic mode",
        };
      }
      const assisted = await llmAssistedRecords(this.llm, {
        graph: mapEntry.map.graph,
        inventory,
        mode,
      });
      if (!assisted.ok) {
        return { ok: false, reason: assisted.failure.reason, detail: assisted.failure.detail };
      }
      intents = assisted.intents;
    } else {
      const libraryRecords = this.readLibraryRecords === undefined ? [] : await this.readLibraryRecords(shopId);
      if (libraryRecords.length > 0) {
        // The library is the canonical intent source once it exists —
        // approved records first, then by id, so the match order (and
        // therefore the products-page intent column) is deterministic.
        const ordered = [...libraryRecords].sort(
          (a, b) =>
            Number(a.review_status === "approved") - Number(b.review_status === "approved") ||
            a.intent_id.localeCompare(b.intent_id),
        );
        intents = matchLibraryRecordsToPages({ records: ordered, graph: mapEntry.map.graph, inventory });
      } else {
        // Pre-library fallback: the map's persona-less intent topics.
        intents = matchIntentsToPages({ graph: mapEntry.map.graph, inventory, mode });
      }
    }

    const key = matchContentKey({
      mapId: mapEntry.id,
      mapVersion: mapEntry.version,
      inventoryRunId: inventory.id,
      inventoryVersion: inventory.version,
      mode,
      intents,
    });

    const currentKey = await this.store.latestContentKey(shopId);
    if (currentKey === key) {
      const current = await this.store.latest(shopId);
      if (current !== null) {
        return { ok: true, run: current, regenerated: false };
      }
    }

    const run: SiteIntentMatchRun = {
      id: `sim_${randomUUID()}`,
      shopId,
      version: await this.store.nextVersion(shopId),
      mapId: mapEntry.id,
      mapVersion: mapEntry.version,
      inventoryRunId: inventory.id,
      inventoryVersion: inventory.version,
      provenance: "generated",
      matchingMode: mode,
      intents,
      createdAt: this.clock.isoNow(),
      contentKey: key,
    };
    await this.store.save(run);
    this.log(
      `site-intent match run for ${shopId}: version ${run.version} ` +
        `(${mode}) over map v${run.mapVersion} + inventory v${run.inventoryVersion} — ` +
        `${intents.filter((record) => record.status === "matched").length}/${intents.length} intents matched`,
    );
    if (this.afterRun !== undefined) {
      await this.afterRun(shopId, run);
    }
    return { ok: true, run, regenerated: true };
  }
}
