/**
 * Pure enrichment logic (task todo_e6CtedAg): batching, and the merge of
 * volume + SERP relay responses into per-keyword records. No I/O here —
 * every function is deterministic and directly testable.
 */

import { TREG_SERP_MAX_BATCH, TREG_VOLUME_MAX_BATCH } from "@intentvisible/plugin-logic";

import type { EnrichedKeyword, KeywordVolumeMeasured } from "./types.js";
import type { KeywordVolumeResponse, OrganicSerpResponse } from "@intentvisible/plugin-logic";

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
