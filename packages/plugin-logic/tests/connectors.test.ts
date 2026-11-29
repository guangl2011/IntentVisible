import { describe, expect, it } from "vitest";

import { ConnectorStubError, PrivateDataRoutingError, TregInvalidResponseError, TregRateLimitedError, TregUnavailableError } from "../src/errors.js";
import { DeterministicNangoStub } from "../src/connectors/nango.js";
import {
  DeterministicTregtoStub,
  TregAiSearchClient,
  TregNativeSerpClient,
  assertNotMerchantPrivate,
  parseVolumeResponse,
  parseSerpResponse,
} from "../src/connectors/tregto.js";

describe("Nango stub (merchant-private OAuth, nango.proxy())", () => {
  const stub = new DeterministicNangoStub([
    {
      request: {
        providerConfigKey: "google-ga4",
        connectionId: "conn_123",
        method: "GET",
        path: "/reports/overview",
      },
      response: { status: 200, data: { sessions: 1234 } },
    },
    {
      request: {
        providerConfigKey: "meta-ads",
        connectionId: "conn_123",
        method: "POST",
        path: "/campaigns/42",
      },
      response: { status: 200, data: { paused: true } },
    },
  ]);

  it("serves recorded private-report fixtures through proxy()", async () => {
    const response = await stub.proxy({
      providerConfigKey: "google-ga4",
      connectionId: "conn_123",
      method: "GET",
      path: "/reports/overview",
    });
    expect(response.status).toBe(200);
    expect(response.data).toEqual({ sessions: 1234 });
  });

  it("serves authorized write actions through authorizedWrite()", async () => {
    const response = await stub.authorizedWrite({
      providerConfigKey: "meta-ads",
      connectionId: "conn_123",
      method: "POST",
      path: "/campaigns/42",
    });
    expect(response.data).toEqual({ paused: true });
  });

  it("refuses authorizedWrite with a GET", async () => {
    await expect(
      stub.authorizedWrite({
        providerConfigKey: "meta-ads",
        connectionId: "conn_123",
        method: "GET",
        path: "/campaigns/42",
      }),
    ).rejects.toThrow(ConnectorStubError);
  });

  it("throws on unrecorded paths instead of fabricating provider data", async () => {
    await expect(
      stub.proxy({
        providerConfigKey: "google-ga4",
        connectionId: "conn_123",
        method: "GET",
        path: "/reports/unknown",
      }),
    ).rejects.toThrow(ConnectorStubError);
  });

  it("is deterministic — repeated calls return identical payloads", async () => {
    const request = {
      providerConfigKey: "google-ga4",
      connectionId: "conn_123",
      method: "GET" as const,
      path: "/reports/overview",
    };
    const [a, b] = await Promise.all([stub.proxy(request), stub.proxy(request)]);
    expect(b).toEqual(a);
  });
});

describe("treg.to stub (public intelligence, developer key, pay-per-call)", () => {
  const makeStub = () =>
    new DeterministicTregtoStub("dev_key_phase1", [
      {
        request: { kind: "meta_ad_library", query: "portable power station" },
        payload: { active_creatives: 37 },
      },
    ]);

  it("requires a developer key", () => {
    expect(() => new DeterministicTregtoStub("", [])).toThrow(ConnectorStubError);
  });

  it("serves recorded public-intel fixtures labeled simulated", async () => {
    const result = await makeStub().fetchIntel({
      kind: "meta_ad_library",
      query: "portable power station",
    });
    expect(result.payload).toEqual({ active_creatives: 37 });
    expect(result.data_mode).toBe("simulated");
  });

  it("throws on unrecorded queries instead of fabricating intel", async () => {
    await expect(
      makeStub().fetchIntel({ kind: "google_trends", query: "never recorded" }),
    ).rejects.toThrow(ConnectorStubError);
  });

  it("meters calls for pay-per-call accounting", async () => {
    const stub = makeStub();
    const request = { kind: "meta_ad_library" as const, query: "portable power station" };
    expect(stub.getCallsMade()).toBe(0);
    await stub.fetchIntel(request);
    await stub.fetchIntel(request);
    expect(stub.getCallsMade()).toBe(2);
  });
});

describe("treg.to isolation — private merchant data never routes through it (design §1.5)", () => {
  it("rejects a public-intel request carrying a shop id", async () => {
    const stub = new DeterministicTregtoStub("dev_key", [
      { request: { kind: "meta_ad_library", query: "x" }, payload: null },
    ]);
    // A caller trying to smuggle merchant tenancy into the public path:
    await expect(
      stub.fetchIntel({
        kind: "meta_ad_library",
        // A caller bypassing the type to smuggle merchant tenancy into the
        // public path:
        query: { shop_id: "shop_demo", note: "orders" } as unknown as string,
      }),
    ).rejects.toThrow(PrivateDataRoutingError);
  });

  it("assertNotMerchantPrivate rejects nested tenancy markers", () => {
    expect(() =>
      assertNotMerchantPrivate({ kind: "keyword_intel", nested: { connectionId: "conn_1" } }),
    ).toThrow(PrivateDataRoutingError);
    expect(() => assertNotMerchantPrivate({ shopDomain: "demo.myshopify.com" })).toThrow(
      PrivateDataRoutingError,
    );
  });

  it("lets genuinely public requests through", () => {
    expect(() =>
      assertNotMerchantPrivate({ kind: "google_trends", query: "solar generator" }),
    ).not.toThrow();
  });

  it("rejects a Nango-shaped private request at the treg.to boundary", () => {
    // The Nango proxy request shape carries connectionId — a tenancy
    // marker — so even a mistyped hand-off cannot cross the boundary.
    expect(() =>
      assertNotMerchantPrivate({
        providerConfigKey: "google-ga4",
        connectionId: "conn_123",
        method: "GET",
        path: "/reports/overview",
      }),
    ).toThrow(PrivateDataRoutingError);
  });
});


describe("treg.to volume parser — live wire contract (verified 2026-11-29)", () => {
  it("parses {_treg, output: {rows}} into normalized volume entries", () => {
    const response = parseVolumeResponse({
      _treg: { cost: 0.001 },
      output: {
        rows: [
          {
            keyword: "lifepo4 portable power station",
            volume: 480,
            cpc: 0.31,
            difficulty: 12,
            competition: 0.22,
            is_data_found: true,
            history_trend: [
              { year: 2026, month: 9, volume: 460 },
              { year: 2026, month: 10, volume: 480 },
            ],
          },
          // A row the provider found no data for: measured fields stay null
          // (never zero).
          {
            keyword: "unmeasured keyword",
            volume: null,
            cpc: null,
            difficulty: null,
            competition: null,
            is_data_found: false,
            history_trend: [],
          },
        ],
      },
      raw: {},
    });
    expect(response.items).toHaveLength(2);
    expect(response.items[0]).toEqual({
      keyword: "lifepo4 portable power station",
      search_volume: 480,
      cpc: 0.31,
      competition: 0.22,
      monthly_history: [
        { year: 2026, month: 9, volume: 460 },
        { year: 2026, month: 10, volume: 480 },
      ],
    });
    expect(response.items[1]?.search_volume).toBeNull();
    expect(response.items[1]?.monthly_history).toEqual([]);
  });

  it("rejects a body without output.rows as a typed invalid response", () => {
    // The legacy {items:[...]} shape the live API has never served.
    expect(() => parseVolumeResponse({ items: [] })).toThrow(TregInvalidResponseError);
  });
});

describe("TregNativeSerpClient (competitor identification, treg-native tool)", () => {
  const TOOL_URL = "https://treg.to/call/treg.native.serp.discovered.from.catalog";

  function client(
    respond: () => Response | Promise<Response>,
  ): { client: TregNativeSerpClient; calls: Array<{ url: string; headers: Record<string, string>; body: string }> } {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    return {
      calls,
      client: new TregNativeSerpClient("treg_test_token", TOOL_URL, parseSerpResponse, async (url, init) => {
        calls.push({ url, headers: init.headers, body: init.body });
        return await respond();
      }),
    };
  }

  it("posts to the discovered tool URL with the X-Treg-Token header (never Bearer)", async () => {
    const { calls, client: c } = client(() => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    await c.fetchSerp({ keywords: ["portable power station"] });
    expect(calls[0]?.url).toBe(TOOL_URL);
    // X-Treg-Token bills the prepaid balance; Bearer 402s (verified live 2026-11-29).
    expect(calls[0]?.headers["x-treg-token"]).toBe("treg_test_token");
    expect(calls[0]?.headers.authorization).toBeUndefined();
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ keywords: ["portable power station"] });
  });

  it("parses a well-formed SERP body through the injected parser", async () => {
    const { client: c } = client(() =>
      new Response(
        JSON.stringify({
          items: [
            { keyword: "k", results: [{ position: 1, title: "Rival", url: "https://rival.example/", snippet: null }] },
          ],
        }),
        { status: 200 },
      ),
    );
    const response = await c.fetchSerp({ keywords: ["k"] });
    expect(response.items[0]?.results[0]?.url).toBe("https://rival.example/");
  });

  it("classifies relay failures as typed treg errors", async () => {
    const unreachable = client(() => {
      throw new TypeError("fetch failed");
    });
    await expect(unreachable.client.fetchSerp({ keywords: ["k"] })).rejects.toThrow(TregUnavailableError);

    const rateLimited = client(() => new Response("too many", { status: 429 }));
    await expect(rateLimited.client.fetchSerp({ keywords: ["k"] })).rejects.toThrow(TregRateLimitedError);

    const serverError = client(() => new Response("boom", { status: 502 }));
    await expect(serverError.client.fetchSerp({ keywords: ["k"] })).rejects.toThrow(TregUnavailableError);

    const nonJson = client(() => new Response("<html>gateway</html>", { status: 200 }));
    await expect(nonJson.client.fetchSerp({ keywords: ["k"] })).rejects.toThrow(TregInvalidResponseError);
  });

  it("keeps the public-intel boundary: only keywords reach the relay body", async () => {
    const { calls, client: c } = client(() => new Response(JSON.stringify({ items: [] }), { status: 200 }));

    // A caller smuggling merchant tenancy into the call object cannot get
    // it onto the wire: fetchSerp forwards ONLY the keyword list, so the
    // shop_id marker is dropped before any fetch happens.
    const smuggled = { keywords: ["portable power station"], shop_id: "shop_demo" } as unknown as {
      keywords: string[];
    };
    await c.fetchSerp(smuggled);
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ keywords: ["portable power station"] });
    expect(calls[0]?.body).not.toContain("shop_id");
    // The structural check still rejects tenancy-marker keys directly.
    expect(() => assertNotMerchantPrivate({ keywords: [], shop_id: "shop_demo" })).toThrow(
      PrivateDataRoutingError,
    );
  });

  it("refuses construction without a token or a catalog-discovered tool URL", () => {
    expect(() => new TregNativeSerpClient("", TOOL_URL, parseSerpResponse)).toThrow(ConnectorStubError);
    expect(() => new TregNativeSerpClient("treg_test_token", "", parseSerpResponse)).toThrow(ConnectorStubError);
  });
});

describe("TregAiSearchClient (site-visibility AI answer engines)", () => {
  type CapturedInit = { method?: string; headers?: Record<string, string>; body?: string };

  function client(
    respond: () => Response | Promise<Response>,
  ): { client: TregAiSearchClient; calls: Array<{ url: string; init: CapturedInit }> } {
    const calls: Array<{ url: string; init: CapturedInit }> = [];
    return {
      calls,
      client: new TregAiSearchClient("treg_test_token", async (url, init) => {
        calls.push({ url, init: init as CapturedInit });
        return await respond();
      }),
    };
  }

  it("google_ai_overviews rides a GET with NO body — undici rejects body-on-GET (regression)", async () => {
    const { calls, client: c } = client(() => new Response(JSON.stringify({ answer: "overview text" }), { status: 200 }));
    await c.ask("google_ai_overviews", { prompt: "best expandable home battery backup", language: "en", country: "US" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.method).toBe("GET");
    // The prompt rides the query string.
    expect(calls[0]?.url).toContain("treg.to/call/litescrape.google.serp.ai_overview?");
    expect(calls[0]?.url).toContain("q=");
    expect(calls[0]?.url).toContain("hl=en");
    expect(calls[0]?.url).toContain("gl=us");
    // X-Treg-Token bills the prepaid balance; Bearer 402s (verified live 2026-11-29).
    expect(calls[0]?.init.headers["X-Treg-Token"]).toBe("treg_test_token");
    // THE regression: a `body` field on a GET makes fetch throw
    // "Request with GET/HEAD method cannot have body" — every GAO attempt
    // failed this way on run vrn_866cb12a (2026-11-29).
    expect("body" in calls[0]!.init).toBe(false);
  });

  it("chatgpt_search posts a JSON body with the X-Treg-Token header", async () => {
    const { calls, client: c } = client(() => new Response(JSON.stringify({ answer: "answered" }), { status: 200 }));
    await c.ask("chatgpt_search", { prompt: "best portable power station" });
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.url).toBe("https://treg.to/call/treg.ai-search.chatgpt.scrape");
    expect(calls[0]?.init.headers["x-treg-token"]).toBe("treg_test_token");
    expect(calls[0]?.init.headers.authorization).toBeUndefined();
    expect(JSON.parse(calls[0]?.init.body ?? "{}")).toEqual({
      q: "best portable power station",
      country: "US",
      language: "en",
    });
  });

  it("refuses construction without a token (pay-per-call surface)", () => {
    expect(() => new TregAiSearchClient("")).toThrow(ConnectorStubError);
  });
});

