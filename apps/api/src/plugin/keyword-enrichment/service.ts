/**
 * Pure enrichment logic (task todo_e6CtedAg): batching, and the merge of
 * volume + SERP relay responses into per-keyword records. No I/O here —
 * every function is deterministic and directly testable.
 */

import { randomUUID } from "node:crypto";

import {
  TregInvalidResponseError,
  TregRateLimitedError,
  TregUnavailableError,
  TREG_SERP_MAX_BATCH,
  TREG_VOLUME_MAX_BATCH,
  type KeywordVolumeResponse,
  type OrganicSerpResponse,
} from "@intentvisible/plugin-logic";

import type { EnrichedKeyword, KeywordVolumeMeasured } from "./types.js";
import type {
  KeywordEnrichmentErrorReason,
  KeywordEnrichmentRun,
  KeywordEnrichmentSource,
} from "./types.js";
import type { KeywordEnrichmentStore } from "./store.js";
import { KEYWORD_ENRICHMENT_PROVENANCE } from "./types.js";

/** Splits a keyword list into relay-sized batches, in input order. */
export function chunkKeywords(keywords: readonly string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let index = 0; index < keywords.length; index += size) {
    chunks.push(keywords.slice(index, index + size));
  }
  return chunks;
}

/** Indexes a volume response by keyword — last occurrence wins. */
function volumeByKeyword(response: KeywordVolumeResponse): Map<string, KeywordVolumeMeasured> {
  const map = new Map<string, KeywordVolumeMeasured>();
  for (const item of response.items) {
    map.set(item.keyword, {
      search_volume: item.search_volume,
      cpc: item.cpc,
      competition: item.competition,
      monthly_history: item.monthly_history,
    });
  }
  return map;
}

/** Indexes a SERP response by keyword — last occurrence wins. */
function serpByKeyword(response: OrganicSerpResponse): Map<string, OrganicSerpResponse["items"][number]["results"]> {
  const map = new Map<string, OrganicSerpResponse["items"][number]["results"]>();
  for (const item of response.items) {
    map.set(item.keyword, item.results);
  }
  return map;
}

/**
 * Merges the volume and SERP relay responses into per-keyword records,
 * preserving the request order. A keyword with no volume row — or a row
 * whose search_volume is null — is `no_data` with a null volume block:
 * an absent measurement is never written as a zero.
 */
export function mergeEnrichment(
  keywords: readonly string[],
  volume: KeywordVolumeResponse,
  serp: OrganicSerpResponse,
): EnrichedKeyword[] {
  const volumes = volumeByKeyword(volume);
  const serps = serpByKeyword(serp);
  return keywords.map((keyword) => {
    const measured = volumes.get(keyword) ?? null;
    const hasVolumeData = measured !== null && measured.search_volume !== null;
    return {
      keyword,
      status: hasVolumeData ? ("measured" as const) : ("no_data" as const),
      volume: hasVolumeData ? measured : null,
      serp: serps.get(keyword) ?? [],
    };
  });
}

export { TREG_VOLUME_MAX_BATCH, TREG_SERP_MAX_BATCH };

/** The seam the real TregDataForSeoClient satisfies; tests script a fake. */
export interface TregKeywordEnrichmentClient {
  fetchKeywordVolume(request: { keywords: string[] }): Promise<KeywordVolumeResponse>;
  fetchOrganicSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse>;
}

/** The stores and relay client one enrichment run needs. */
export interface KeywordEnrichmentDeps {
  /** Shop lookup — the same Drizzle read store the plugin surface uses. */
  shops: { getShop(shopId: string): Promise<{ shopId: string } | null> };
  treg: TregKeywordEnrichmentClient;
  store: KeywordEnrichmentStore;
  /** Injected clock — deterministic createdAt in tests. */
  nowIso: () => string;
}

export interface CreateEnrichmentRunInput {
  shopId: string;
  keywords: readonly string[];
  source: KeywordEnrichmentSource;
  location_code?: number;
  language_code?: string;
}

export type CreateEnrichmentRunResult =
  | { ok: true; run: KeywordEnrichmentRun }
  | { ok: false; reason: KeywordEnrichmentErrorReason; detail: string };

/**
 * One persisted enrichment run (spec T4's "the existing keyword-enrichment
 * service"): shop lookup, batched volume + SERP relay calls in input
 * order, the merge, and the versioned row. Typed treg failures come back
 * as `{ ok: false }` with the connector's own reason — the HTTP route maps
 * them to status codes and the intent-library T4 step keeps them as a
 * warning. Unknown errors propagate: storage and bugs are failures, not
 * enrichment answers.
 */
export async function createEnrichmentRun(
  deps: KeywordEnrichmentDeps,
  input: CreateEnrichmentRunInput,
): Promise<CreateEnrichmentRunResult> {
  const shop = await deps.shops.getShop(input.shopId);
  if (!shop) {
    return { ok: false, reason: "not_found", detail: `unknown shop id ${input.shopId}` };
  }

  let volume: KeywordVolumeResponse;
  let serp: OrganicSerpResponse;
  try {
    // Keyword volume accepts up to 1000 keywords per relay call; live
    // organic SERP up to 100. Batch in input order.
    volume = { items: [] };
    for (const batch of chunkKeywords(input.keywords, TREG_VOLUME_MAX_BATCH)) {
      const response = await deps.treg.fetchKeywordVolume({
        keywords: batch,
        ...(input.location_code !== undefined ? { location_code: input.location_code } : {}),
        ...(input.language_code !== undefined ? { language_code: input.language_code } : {}),
      });
      volume.items.push(...response.items);
    }
    serp = { items: [] };
    for (const batch of chunkKeywords(input.keywords, TREG_SERP_MAX_BATCH)) {
      const response = await deps.treg.fetchOrganicSerp({ keywords: batch });
      serp.items.push(...response.items);
    }
  } catch (error) {
    if (error instanceof TregRateLimitedError) {
      return { ok: false, reason: "treg_rate_limited", detail: error.message };
    }
    if (error instanceof TregUnavailableError) {
      return { ok: false, reason: "treg_unavailable", detail: error.message };
    }
    if (error instanceof TregInvalidResponseError) {
      return { ok: false, reason: "treg_invalid_response", detail: error.message };
    }
    throw error;
  }

  const enriched: EnrichedKeyword[] = mergeEnrichment(input.keywords, volume, serp);
  const run: KeywordEnrichmentRun = {
    id: `kenr_${randomUUID()}`,
    shopId: shop.shopId,
    version: await deps.store.nextVersion(shop.shopId),
    source: input.source,
    keywordCount: enriched.length,
    provenance: KEYWORD_ENRICHMENT_PROVENANCE,
    keywords: enriched,
    createdAt: deps.nowIso(),
  };
  await deps.store.save(run);
  return { ok: true, run };
}
