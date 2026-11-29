/**
 * Keyword-enrichment route tests (task todo_e6CtedAg). The real route runs
 * over a fake treg client — no network, no tokens, fully deterministic —
 * over the genuine Drizzle store on an in-memory database.
 *
 * The final block is the skill contract: the enrichment endpoint
 * documented in docs/skills/site-research/SKILL.md must exist on the
 * actual app, and the framework reference file must be present.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import {
  TregInvalidResponseError,
  TregRateLimitedError,
  TregUnavailableError,
  TREG_DATAFORSEO_SERP_URL,
  TREG_DATAFORSEO_VOLUME_URL,
  type KeywordVolumeResponse,
  type OrganicSerpResponse,
} from "@intentvisible/plugin-logic";
import { migratePluginDb, openPluginDb, shops } from "@intentvisible/plugin-schema";

import { DrizzlePluginReadStore } from "../store.js";
import { DrizzleKeywordEnrichmentStore } from "./store.js";
import { chunkKeywords, mergeEnrichment, TREG_SERP_MAX_BATCH, TREG_VOLUME_MAX_BATCH } from "./service.js";
import { registerKeywordEnrichmentRoutes, type KeywordEnrichmentDeps, type TregKeywordEnrichmentClient } from "./routes.js";
import { KEYWORD_ENRICHMENT_PROVENANCE } from "./types.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

const SHOP = "shop_enrich_fixture";
const ENRICH_URL = "/v1/plugin/research/keywords/enrich";
/** 2026-11-01T00:00:00Z — a fixed, realistic test epoch. */
const NOW = new Date(Date.UTC(2026, 10, 1)).toISOString();

/**
 * Fake treg client: scripts per-keyword volume rows and SERP results, and
 * records every call's URL + payload for batching assertions. Throwables
 * can be queued to simulate relay failures in call order.
 */
class FakeTregClient implements TregKeywordEnrichmentClient {
  readonly volumeCalls: Array<{ url: string; keywords: string[] }> = [];
  readonly serpCalls: Array<{ url: string; keywords: string[] }> = [];
  /** Volume rows returned for the keywords that have data (others: absent). */
  readonly volumeData = new Map<string, KeywordVolumeResponse["items"][number]>();
  /** SERP results per keyword (keywords missing here get empty results). */
  readonly serpData = new Map<string, OrganicSerpResponse["items"][number]["results"]>();
  /** Failures consumed in call order before any successful response. */
  readonly failures: Error[] = [];

  async fetchKeywordVolume(request: { keywords: string[] }): Promise<KeywordVolumeResponse> {
    const failure = this.failures.shift();
    if (failure) {
      throw failure;
    }
    this.volumeCalls.push({ url: TREG_DATAFORSEO_VOLUME_URL, keywords: [...request.keywords] });
    return { items: request.keywords.flatMap((keyword) => this.volumeData.get(keyword) ?? []) };
  }

  async fetchOrganicSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse> {
    const failure = this.failures.shift();
    if (failure) {
      throw failure;
    }
    this.serpCalls.push({ url: TREG_DATAFORSEO_SERP_URL, keywords: [...request.keywords] });
    return { items: request.keywords.map((keyword) => ({ keyword, results: this.serpData.get(keyword) ?? [] })) };
  }
}

async function makeApp(treg: FakeTregClient): Promise<{ app: FastifyInstance; store: DrizzleKeywordEnrichmentStore }> {
  const pluginDb = openPluginDb(":memory:");
  await migratePluginDb(pluginDb);
  await pluginDb.insert(shops).values({
    id: SHOP,
    shopDomain: "voltyet.example",
    installedAt: NOW,
  });
  const store = new DrizzleKeywordEnrichmentStore(pluginDb);
  const app = Fastify();
  const deps: KeywordEnrichmentDeps = {
    shops: new DrizzlePluginReadStore(pluginDb),
    treg,
    store,
    nowIso: () => NOW,
  };
  registerKeywordEnrichmentRoutes(app, deps);
  return { app, store };
}

function volumeEntry(keyword: string, searchVolume: number): KeywordVolumeResponse["items"][number] {
  return {
    keyword,
    search_volume: searchVolume,
    cpc: 0.42,
    competition: 0.31,
    monthly_history: [
      { year: 2026, month: 9, volume: searchVolume },
      { year: 2026, month: 10, volume: searchVolume },
    ],
  };
}

// ── Happy path ──────────────────────────────────────────────────────────────

describe("POST /v1/plugin/research/keywords/enrich — happy path", () => {
  it("returns per-keyword volume and SERP with dataforseo_measured provenance, and persists the run", async () => {
    const treg = new FakeTregClient();
    treg.volumeData.set("portable power station", volumeEntry("portable power station", 74000));
    treg.serpData.set("portable power station", [
      { position: 1, title: "Best power stations of 2026", url: "https://wirecutter.example/pps", snippet: "Top picks" },
      { position: 2, title: "Portable power station buying guide", url: "https://voltyet.example/guide", snippet: null },
    ]);

    const { app, store } = await makeApp(treg);
    const res = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: SHOP, keywords: ["portable power station"] },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.provenance).toBe("dataforseo_measured");
    expect(body.run_id).toMatch(/^kenr_/);
    expect(body.version).toBe(1);
    expect(body.source).toBe("direct");
    expect(body.keyword_count).toBe(1);

    const [keyword] = body.keywords;
    expect(keyword.status).toBe("measured");
    expect(keyword.volume).toEqual({
      search_volume: 74000,
      cpc: 0.42,
      competition: 0.31,
      monthly_history: [
        { year: 2026, month: 9, volume: 74000 },
        { year: 2026, month: 10, volume: 74000 },
      ],
    });
    expect(keyword.serp).toHaveLength(2);
    expect(keyword.serp[1]).toEqual({
      position: 2,
      title: "Portable power station buying guide",
      url: "https://voltyet.example/guide",
      snippet: null,
    });

    // Persisted, versioned, and readable through the store seam.
    const latest = await store.latest(SHOP);
    expect(latest).not.toBeNull();
    expect(latest?.provenance).toBe("dataforseo_measured");
    expect(latest?.keywords).toHaveLength(1);

    // A second run advances the version.
    const second = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: SHOP, keywords: ["solar generator"] },
    });
    expect(second.json().version).toBe(2);
    expect((await store.latest(SHOP))?.version).toBe(2);
  });

  it("honors the brand_knowledge source label for KB-derived keywords", async () => {
    const treg = new FakeTregClient();
    const { app } = await makeApp(treg);
    const res = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: SHOP, keywords: ["camping fridge"], source: "brand_knowledge" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().source).toBe("brand_knowledge");
  });

  it("sends the X-Treg-Token header and batch body the live relay contract requires", async () => {
    // Transport-level contract check on the real client, with a scripted
    // fetch. Auth verified live on 2026-11-29: Bearer → 402 MPP demanded,
    // X-Treg-Token → 200 billed prepaid. The volume response parses the
    // live wire shape {_treg, output: {rows}}.
    const calls: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> = [];
    const { TregDataForSeoClient } = await import("@intentvisible/plugin-logic");
    const client = new TregDataForSeoClient("treg_test_token", async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ _treg: {}, output: { rows: [] } }), { status: 200 });
    });
    await client.fetchKeywordVolume({ keywords: ["solar generator"] });
    expect(calls[0]?.url).toBe(TREG_DATAFORSEO_VOLUME_URL);
    expect(calls[0]?.init.headers["x-treg-token"]).toBe("treg_test_token");
    expect(calls[0]?.init.headers.authorization).toBeUndefined();
    expect(JSON.parse(calls[0]?.init.body ?? "{}")).toEqual({ keywords: ["solar generator"] });
  });
});

// ── no_data: absent data is an answer, never a zero ────────────────────────

describe("no_data semantics", () => {
  it("returns no_data with a null volume for keywords the relay has no row for", async () => {
    const treg = new FakeTregClient();
    treg.volumeData.set("known keyword", volumeEntry("known keyword", 1200));
    // "unknown keyword" deliberately absent from volumeData.

    const { app } = await makeApp(treg);
    const res = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: SHOP, keywords: ["known keyword", "unknown keyword"] },
    });
    expect(res.statusCode).toBe(201);
    const keywords = res.json().keywords;
    expect(keywords[0]).toMatchObject({ keyword: "known keyword", status: "measured" });
    expect(keywords[1]).toEqual({
      keyword: "unknown keyword",
      status: "no_data",
      volume: null,
      serp: [],
    });
    // The absent measurement is never written as a zero:
    expect(keywords[1].volume).not.toBe(0);
    expect(keywords[1].volume).toBeNull();
  });

  it("treats a null search_volume as no_data even when a row exists", async () => {
    const treg = new FakeTregClient();
    treg.volumeData.set("ghost keyword", {
      keyword: "ghost keyword",
      search_volume: null,
      cpc: null,
      competition: null,
      monthly_history: [],
    });
    const { app } = await makeApp(treg);
    const res = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: SHOP, keywords: ["ghost keyword"] },
    });
    expect(res.json().keywords[0]?.status).toBe("no_data");
    expect(res.json().keywords[0]?.volume).toBeNull();
  });

  it("mergeEnrichment preserves input order and never invents rows", () => {
    const merged = mergeEnrichment(
      ["a", "b", "c"],
      { items: [volumeEntry("b", 5)] },
      { items: [{ keyword: "c", results: [{ position: 3, title: "t", url: "https://x", snippet: null }] }] },
    );
    expect(merged.map((entry) => entry.keyword)).toEqual(["a", "b", "c"]);
    expect(merged[0]?.status).toBe("no_data");
    expect(merged[1]?.status).toBe("measured");
    expect(merged[2]?.serp).toHaveLength(1);
  });
});

// ── Typed treg failure mapping ─────────────────────────────────────────────

describe("typed treg failure mapping", () => {
  it.each([
    ["4xx auth failure", new TregUnavailableError("treg.to returned 401"), 502, "treg_unavailable"],
    ["5xx outage", new TregUnavailableError("treg.to returned 503"), 502, "treg_unavailable"],
    ["network outage", new TregUnavailableError("treg.to unreachable"), 502, "treg_unavailable"],
    ["invalid relay body", new TregInvalidResponseError("missing items array"), 502, "treg_invalid_response"],
    ["rate limit", new TregRateLimitedError("rate-limited"), 429, "treg_rate_limited"],
  ])("maps %s to %s %s", async (_label, failure, status, reason) => {
    const treg = new FakeTregClient();
    treg.failures.push(failure);
    const { app, store } = await makeApp(treg);
    const res = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: SHOP, keywords: ["portable power station"] },
    });
    expect(res.statusCode).toBe(status);
    expect(res.json().error).toEqual({ reason, detail: failure.message });
    // Nothing is persisted for a failed run.
    expect(await store.latest(SHOP)).toBeNull();
  });

  it("maps the real client's 4xx/5xx/429/non-JSON responses to the typed errors", async () => {
    const { TregDataForSeoClient } = await import("@intentvisible/plugin-logic");
    const statusResponse = (status: number, body = "{}") =>
      new TregDataForSeoClient(
        "token",
        async () => new Response(body, { status, headers: { "content-type": "application/json" } }),
      );
    await expect(
      statusResponse(403).fetchKeywordVolume({ keywords: ["k"] }),
    ).rejects.toThrow(TregUnavailableError);
    await expect(
      statusResponse(500).fetchKeywordVolume({ keywords: ["k"] }),
    ).rejects.toThrow(TregUnavailableError);
    await expect(
      statusResponse(429).fetchKeywordVolume({ keywords: ["k"] }),
    ).rejects.toThrow(TregRateLimitedError);
    await expect(
      statusResponse(200, "not json at all").fetchKeywordVolume({ keywords: ["k"] }),
    ).rejects.toThrow(TregInvalidResponseError);
    await expect(
      statusResponse(200, JSON.stringify({ unexpected: true })).fetchKeywordVolume({ keywords: ["k"] }),
    ).rejects.toThrow(TregInvalidResponseError);
    await expect(
      statusResponse(200, JSON.stringify({ unexpected: true })).fetchOrganicSerp({ keywords: ["k"] }),
    ).rejects.toThrow(TregInvalidResponseError);
  });

  it("refuses merchant-tenancy markers at the treg.to boundary", async () => {
    const { TregDataForSeoClient, PrivateDataRoutingError, assertNotMerchantPrivate } =
      await import("@intentvisible/plugin-logic");
    const client = new TregDataForSeoClient(
      "token",
      async () => new Response(JSON.stringify({ _treg: {}, output: { rows: [] } }), { status: 200 }),
    );
    // A plain keyword string crosses the boundary fine:
    await expect(
      client.fetchKeywordVolume({ keywords: ["portable power station"] }),
    ).resolves.toEqual({ items: [] });
    // ...a payload carrying tenancy markers is refused before the wire:
    expect(() =>
      assertNotMerchantPrivate({ keywords: ["k"], connectionId: "conn_1" }),
    ).toThrow(PrivateDataRoutingError);
    expect(() => assertNotMerchantPrivate({ keywords: ["k"], shopId: "shop_demo" })).toThrow(
      PrivateDataRoutingError,
    );
  });
});

// ── Batching: the relay caps per call ──────────────────────────────────────

describe("batching beyond the relay caps", () => {
  it("chunks 1001 keywords into volume batches of 1000+1 and SERP batches of 100", async () => {
    const treg = new FakeTregClient();
    const keywords = Array.from({ length: 1001 }, (_, index) => `kw ${index}`);
    const { app } = await makeApp(treg);
    const res = await app.inject({ method: "POST", url: ENRICH_URL, payload: { shop_id: SHOP, keywords } });
    expect(res.statusCode).toBe(201);
    expect(res.json().keyword_count).toBe(1001);

    // Volume: ≤1000 per call → 2 batches. SERP: ≤100 per call → 11 batches.
    expect(treg.volumeCalls.map((call) => call.keywords.length)).toEqual([
      TREG_VOLUME_MAX_BATCH,
      1,
    ]);
    expect(treg.serpCalls.map((call) => call.keywords.length)).toEqual(
      Array.from({ length: 11 }, (_, index) => (index === 10 ? 1 : TREG_SERP_MAX_BATCH)),
    );
    // Every keyword appears exactly once across the batches, in order.
    expect(treg.volumeCalls.flatMap((call) => call.keywords)).toEqual(keywords);
    expect(treg.serpCalls.flatMap((call) => call.keywords)).toEqual(keywords);
  });

  it("chunkKeywords splits in input order and handles exact multiples", () => {
    expect(chunkKeywords(["a", "b", "c"], 2)).toEqual([["a", "b"], ["c"]]);
    expect(chunkKeywords(["a", "b"], 2)).toEqual([["a", "b"]]);
    expect(chunkKeywords([], 2)).toEqual([]);
  });
});

// ── Request validation and tenant scoping ──────────────────────────────────

describe("request validation", () => {
  it("rejects an empty keyword list, an unknown shop, and unknown fields with typed errors", async () => {
    const treg = new FakeTregClient();
    const { app } = await makeApp(treg);

    const empty = await app.inject({ method: "POST", url: ENRICH_URL, payload: { shop_id: SHOP, keywords: [] } });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.reason).toBe("invalid_request");

    const unknownShop = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: "shop_nope", keywords: ["k"] },
    });
    expect(unknownShop.statusCode).toBe(404);
    expect(unknownShop.json().error.reason).toBe("not_found");

    const unknownField = await app.inject({
      method: "POST",
      url: ENRICH_URL,
      payload: { shop_id: SHOP, keywords: ["k"], nonsense: true },
    });
    expect(unknownField.statusCode).toBe(400);
    expect(unknownField.json().error.reason).toBe("invalid_request");

    expect(treg.volumeCalls).toHaveLength(0);
    expect(treg.serpCalls).toHaveLength(0);
  });
});

// ── Skill contract: the documented route exists; the reference is present ──

describe("site-research skill contract (v2)", () => {
  const SKILL_PATH = fileURLToPath(
    new URL("../../../../../docs/skills/site-research/SKILL.md", import.meta.url),
  );
  const REFERENCE_PATH = fileURLToPath(
    new URL("../../../../../docs/skills/references/psi-framework.md", import.meta.url),
  );

  it("documents the enrichment endpoint the app registers", async () => {
    const skill = readFileSync(SKILL_PATH, "utf8");
    const documented = [
      ...skill.matchAll(/^#{0,6}\s*(GET|POST|DELETE)\s+(\/v1\/plugin\/research\/\S*)\s*$/gm),
    ].map((match) => ({ method: match[1]!, path: match[2]! }));
    expect(documented).toContainEqual({
      method: "POST",
      path: "/v1/plugin/research/keywords/enrich",
    });

    const { app } = await makeApp(new FakeTregClient());
    for (const endpoint of documented) {
      const res = await app.inject({
        method: endpoint.method,
        url: endpoint.path,
        ...(endpoint.method === "POST" ? { payload: { shop_id: "shop_unknown", keywords: ["k"] } } : {}),
      });
      // A miss would hit Fastify's default 404, which has no typed error
      // envelope; any typed response (even a 404 not_found) proves the
      // route exists — and non-404s pass outright.
      if (res.statusCode === 404) {
        expect(res.json().error?.reason, endpoint.path).toBeDefined();
      } else {
        expect(res.statusCode, endpoint.path).toBeLessThan(500);
      }
    }
  });

  it("carries the framework reference file the skill cites", () => {
    const reference = readFileSync(REFERENCE_PATH, "utf8");
    expect(reference).toContain("PSI Framework");
    const skill = readFileSync(SKILL_PATH, "utf8");
    expect(skill).toContain("docs/skills/references/psi-framework.md");
    expect(skill).toContain(KEYWORD_ENRICHMENT_PROVENANCE);
  });
});
