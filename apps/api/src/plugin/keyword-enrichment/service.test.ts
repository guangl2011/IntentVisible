/**
 * Tests for the extracted `createEnrichmentRun` (correction spec §4 T4):
 * the service the enrichment route and the intent-library T4 step share.
 * The route suite covers the HTTP envelope end-to-end; this file pins the
 * typed-result contract itself — `{ ok: false }` carries the connector's
 * typed treg reason, unknown errors propagate, nothing persists on a
 * failed run, and a successful run persists with its version and
 * provenance. The fake treg client replays recorded DataForSEO rows — no
 * network in tests, ever.
 */

import { describe, expect, it } from "vitest";

import {
  TregInvalidResponseError,
  TregRateLimitedError,
  TregUnavailableError,
  type KeywordVolumeResponse,
  type OrganicSerpResponse,
} from "@intentvisible/plugin-logic";

import {
  createEnrichmentRun,
  type KeywordEnrichmentDeps,
  type TregKeywordEnrichmentClient,
} from "./service.js";
import type { DrizzleKeywordEnrichmentStore } from "./store.js";
import { KEYWORD_ENRICHMENT_PROVENANCE, type KeywordEnrichmentRun } from "./types.js";

const SHOP = "shop_service_fixture";
/** 2026-12-01T00:00:00Z — a fixed, realistic test epoch. */
const NOW = "2026-12-01T00:00:00.000Z";

class MemoryEnrichmentStore {
  readonly saved: KeywordEnrichmentRun[] = [];
  async latest(shopId: string): Promise<KeywordEnrichmentRun | null> {
    return (
      this.saved.filter((run) => run.shopId === shopId).sort((a, b) => b.version - a.version)[0] ??
      null
    );
  }
  async nextVersion(shopId: string): Promise<number> {
    const current = await this.latest(shopId);
    return current === null ? 1 : current.version + 1;
  }
  async save(run: KeywordEnrichmentRun): Promise<void> {
    this.saved.push(run);
  }
}

/** Fake treg client: scripted volume rows, recorded calls, queued failures. */
class FakeTreg implements TregKeywordEnrichmentClient {
  readonly volumeCalls: string[][] = [];
  readonly serpCalls: string[][] = [];
  readonly volumeData = new Map<string, KeywordVolumeResponse["items"][number]>();
  /** Failures consumed in call order before any successful response. */
  readonly failures: unknown[] = [];

  async fetchKeywordVolume(request: { keywords: string[] }): Promise<KeywordVolumeResponse> {
    const failure = this.failures.shift();
    if (failure !== undefined) throw failure;
    this.volumeCalls.push([...request.keywords]);
    return { items: request.keywords.flatMap((keyword) => this.volumeData.get(keyword) ?? []) };
  }

  async fetchOrganicSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse> {
    const failure = this.failures.shift();
    if (failure !== undefined) throw failure;
    this.serpCalls.push([...request.keywords]);
    return {
      items: request.keywords.map((keyword) => ({ keyword, results: [] })),
    };
  }
}

function volumeEntry(keyword: string, searchVolume: number): KeywordVolumeResponse["items"][number] {
  return {
    keyword,
    search_volume: searchVolume,
    cpc: 0.42,
    competition: 0.31,
    monthly_history: [{ year: 2026, month: 11, volume: searchVolume }],
  };
}

interface Fixture {
  treg: FakeTreg;
  store: MemoryEnrichmentStore;
  deps: KeywordEnrichmentDeps;
}

function makeFixture(): Fixture {
  const treg = new FakeTreg();
  const store = new MemoryEnrichmentStore();
  const deps: KeywordEnrichmentDeps = {
    shops: { getShop: async (shopId) => (shopId === SHOP ? { shopId: SHOP } : null) },
    treg,
    store: store as unknown as DrizzleKeywordEnrichmentStore,
    nowIso: () => NOW,
  };
  return { treg, store, deps };
}

describe("createEnrichmentRun — the shared T4 enrichment service", () => {
  it("persists a versioned run with dataforseo_measured provenance", async () => {
    const { treg, store, deps } = makeFixture();
    treg.volumeData.set("portable power station", volumeEntry("portable power station", 74000));

    const result = await createEnrichmentRun(deps, {
      shopId: SHOP,
      keywords: ["portable power station", "unmeasured keyword"],
      source: "brand_knowledge",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.run.id).toMatch(/^kenr_/);
    expect(result.run.version).toBe(1);
    expect(result.run.source).toBe("brand_knowledge");
    expect(result.run.provenance).toBe(KEYWORD_ENRICHMENT_PROVENANCE);
    expect(result.run.keywordCount).toBe(2);
    expect(result.run.createdAt).toBe(NOW);
    const [measured, noData] = result.run.keywords;
    expect(measured?.status).toBe("measured");
    expect(measured?.volume?.search_volume).toBe(74000);
    // An absent relay row is a no_data answer, never a zero.
    expect(noData?.status).toBe("no_data");
    expect(noData?.volume).toBeNull();
    expect(store.saved).toHaveLength(1);
  });

  it("batches relay calls at the connector's limits, in input order", async () => {
    const { treg, deps } = makeFixture();
    const keywords = Array.from({ length: 150 }, (_, index) => `keyword ${index}`);
    // Organic SERP takes at most 100 keywords per relay call; volume 1000.
    const result = await createEnrichmentRun(deps, { shopId: SHOP, keywords, source: "direct" });
    expect(result.ok).toBe(true);
    expect(treg.volumeCalls).toEqual([keywords]);
    expect(treg.serpCalls).toEqual([keywords.slice(0, 100), keywords.slice(100)]);
  });

  it("returns not_found for an unknown shop and persists nothing", async () => {
    const { store, deps } = makeFixture();
    const result = await createEnrichmentRun(deps, {
      shopId: "shop_missing",
      keywords: ["anything"],
      source: "direct",
    });
    expect(result).toEqual({
      ok: false,
      reason: "not_found",
      detail: expect.stringContaining("shop_missing"),
    });
    expect(store.saved).toHaveLength(0);
  });

  it("maps each typed treg failure to its own reason and persists nothing", async () => {
    const cases: Array<[unknown, string]> = [
      [new TregRateLimitedError("quota exhausted"), "treg_rate_limited"],
      [new TregUnavailableError("relay down"), "treg_unavailable"],
      [new TregInvalidResponseError("bad shape"), "treg_invalid_response"],
    ];
    for (const [failure, reason] of cases) {
      const { treg, store, deps } = makeFixture();
      treg.failures.push(failure);
      const result = await createEnrichmentRun(deps, {
        shopId: SHOP,
        keywords: ["portable power station"],
        source: "brand_knowledge",
      });
      expect(result).toEqual({ ok: false, reason, detail: expect.any(String) });
      expect(store.saved).toHaveLength(0);
    }
  });

  it("propagates unknown errors — storage and bugs are failures, not enrichment answers", async () => {
    const { treg, deps } = makeFixture();
    treg.failures.push(new Error("storage exploded"));
    await expect(
      createEnrichmentRun(deps, { shopId: SHOP, keywords: ["k"], source: "direct" }),
    ).rejects.toThrow("storage exploded");
  });
});
