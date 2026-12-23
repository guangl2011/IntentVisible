import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plugin page data path, with fetch stubbed — no test reaches a real
 * API. Covers the client's data_mode header handling and error-envelope
 * mapping, the shop binding's demo-shop default (test dashboard design:
 * a clean browser still auto-selects the demo project), and the load
 * normalization the pages render.
 */

import { createPluginClient } from "../src/lib/plugin/client";
import { DEMO_SHOP_ID, loadShopBinding, demoShopBinding } from "../src/lib/plugin/binding";
import { NotFoundError } from "@intentvisible/client";
import { loadPlugin } from "../src/lib/plugin/load";
import { BUYER_INTENTS, OVERVIEW } from "./plugin-fixtures";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      // The fixture-server composition's headers (FIX-6): every plugin
      // response names its data source; most also name their data_mode.
      "x-data-source": "fixtures",
      data_mode: "llm_simulated",
      ...init.headers,
    },
    ...init,
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
  stubStorage();
});

/**
 * The vitest environment is `node` (no jsdom), so the binding tests stub
 * the minimal localStorage surface binding.ts actually touches.
 */
function stubStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      clear: () => void store.clear(),
    },
  });
}

describe("createPluginClient", () => {
  it("returns the payload with the data_mode header the API served", async () => {
    const fetchStub = vi.fn().mockResolvedValue(jsonResponse(OVERVIEW));
    vi.stubGlobal("fetch", fetchStub);

    const client = createPluginClient("/plugin-api");
    const read = await client.overview("shop_solix_demo");

    expect(read.dataMode).toBe("llm_simulated");
    expect(read.payload).toEqual(OVERVIEW);
    expect(fetchStub).toHaveBeenCalledWith("/plugin-api/v1/plugin/shops/shop_solix_demo/overview", {});
  });

  it("reports provider_measured when that is the served mode", async () => {
    const fetchStub = vi.fn().mockResolvedValue(
      jsonResponse(OVERVIEW, { headers: { data_mode: "provider_measured" } }),
    );
    vi.stubGlobal("fetch", fetchStub);

    const read = await createPluginClient("/plugin-api").overview("shop_solix_demo");
    expect(read.dataMode).toBe("provider_measured");
  });

  it("carries the x-data-source flag the API served (FIX-6)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(OVERVIEW)));
    const read = await createPluginClient("/plugin-api").overview("shop_solix_demo");
    expect(read.dataSource).toBe("fixtures");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(OVERVIEW, { headers: { "x-data-source": "live" } })),
    );
    const live = await createPluginClient("/plugin-api").overview("shop_solix_demo");
    expect(live.dataSource).toBe("live");
  });

  it("reads a missing data_mode header as null and a missing x-data-source as live — never a guessed mode (FIX-6)", async () => {
    // The Intent Library composition: no data_mode header at all. The
    // client must surface null, not default to llm_simulated — the old
    // default stamped the demo label onto live-mode reads.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(OVERVIEW), {
          headers: { "content-type": "application/json", "x-data-source": "live" },
        }),
      ),
    );
    const read = await createPluginClient("/plugin-api").overview("shop_solix_demo");
    expect(read.dataMode).toBeNull();
    expect(read.dataSource).toBe("live");
  });

  it("unwraps the intents list route's { shop_id, intents } envelope", async () => {
    // The only enveloped body in the plugin surface (routes.ts): returning
    // the envelope raw would crash the list page on a .map over it.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ shop_id: "shop_solix_demo", intents: [BUYER_INTENTS[0]] })),
    );

    const read = await createPluginClient("/plugin-api").intents("shop_solix_demo");
    expect(read.payload).toEqual([BUYER_INTENTS[0]]);
  });

  it("maps the route's typed 404 envelope onto NotFoundError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          { error: { reason: "not_found", detail: "unknown shop id nope" } },
          { status: 404 },
        ),
      ),
    );

    await expect(createPluginClient("/plugin-api").overview("nope")).rejects.toMatchObject({
      name: "NotFoundError",
      status: 404,
      message: expect.stringContaining("unknown shop id nope"),
    });
  });

  it("surfaces a 400 data_mode_mismatch as a typed error carrying the reason", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          { error: { reason: "data_mode_mismatch", detail: "mixed modes are never served" } },
          { status: 400 },
        ),
      ),
    );

    await expect(createPluginClient("/plugin-api").intents("shop_solix_demo")).rejects.toMatchObject({
      name: "UnexpectedStatusError",
      status: 400,
      message: expect.stringContaining("data_mode_mismatch"),
    });
  });
});

describe("shop binding — clean browsers land on the demo shop", () => {
  it("defaults to the demo tenant when nothing is stored", () => {
    const binding = loadShopBinding();
    expect(binding).toEqual(demoShopBinding());
    expect(binding.shopId).toBe("shop_solix_demo");
  });

  it("returns a stored binding verbatim", () => {
    window.localStorage.setItem(
      "iv.plugin.binding",
      JSON.stringify({ shopId: "shop_other", shopDomain: "other.example.com" }),
    );
    expect(loadShopBinding()).toEqual({ shopId: "shop_other", shopDomain: "other.example.com" });
  });

  it("falls back to the demo shop on corrupt storage", () => {
    window.localStorage.setItem("iv.plugin.binding", "{not json");
    expect(loadShopBinding().shopId).toBe(DEMO_SHOP_ID);
  });

  it("falls back when the stored shape is wrong", () => {
    window.localStorage.setItem("iv.plugin.binding", JSON.stringify({ shopId: 42 }));
    expect(loadShopBinding()).toEqual(demoShopBinding());
  });
});

describe("loadPlugin — the pages' error normalization", () => {
  it("passes successful loads through", async () => {
    const result = await loadPlugin(async () => 42);
    expect(result).toEqual({ ok: true, data: 42 });
  });

  it("maps not-found errors to the not_found wording", async () => {
    const { NotFoundError } = await import("@intentvisible/client");
    const result = await loadPlugin(async () => {
      throw new NotFoundError(404, "not_found", {}, "unknown shop id nope");
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("not_found");
      expect(result.error.message).toContain("demo shop is selected");
    }
  });

  it("maps network failures to the unreachable wording", async () => {
    const result = await loadPlugin(async () => {
      throw new Error("ECONNREFUSED");
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("unavailable");
      expect(result.error.message).toContain("ECONNREFUSED");
    }
  });
});

describe("createPluginClient — marketing map", () => {
  it("reads the marketing map from the shop-scoped route", async () => {
    const payload = { shop_id: "shop_solix_demo", provenance: "generated_from_kb", data_mode: "llm_simulated", map: {} };
    const fetchStub = vi.fn().mockResolvedValue(jsonResponse(payload));
    vi.stubGlobal("fetch", fetchStub);

    const read = await createPluginClient("/plugin-api").marketingMap("shop_solix_demo");

    expect(read.dataMode).toBe("llm_simulated");
    expect(fetchStub).toHaveBeenCalledWith("/plugin-api/v1/plugin/marketing-map?shop_id=shop_solix_demo", {});
  });

  it("generates the marketing map with a POST carrying the shop id", async () => {
    const payload = { shop_id: "shop_solix_demo", provenance: "generated_from_kb", data_mode: "llm_simulated", map: {} };
    const fetchStub = vi.fn().mockResolvedValue(jsonResponse(payload, { status: 201 }));
    vi.stubGlobal("fetch", fetchStub);

    const read = await createPluginClient("/plugin-api").generateMarketingMap("shop_solix_demo");

    expect(read.payload).toEqual(payload);
    expect(fetchStub).toHaveBeenCalledWith("/plugin-api/v1/plugin/marketing-map/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shop_id: "shop_solix_demo" }),
    });
  });

  it("maps the API's 404 onto NotFoundError so the page can show the empty state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { reason: "not_found", detail: "no marketing_map row for shop" } }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(createPluginClient("/plugin-api").marketingMap("shop_solix_demo")).rejects.toThrow(NotFoundError);
  });
});

describe("createPluginClient — brand knowledge", () => {
  const KB_STATE = {
    shop_id: "shop_solix_demo",
    status: "ready",
    provenance: "generated_from_site",
    kb: {
      id: "kb_01",
      version: 3,
      provenance: "generated_from_site",
      source: "https://solix-demo.myshopify.com",
      char_count: 4812,
      created_at: "2026-11-29T12:00:00.000Z",
    },
    markdown: "# Brand Profile",
    job: null,
  };

  it("reads the KB state from the shop-scoped route", async () => {
    const fetchStub = vi.fn().mockResolvedValue(jsonResponse(KB_STATE));
    vi.stubGlobal("fetch", fetchStub);

    const read = await createPluginClient("/plugin-api").brandKnowledge("shop_solix_demo");

    expect(read.dataMode).toBe("llm_simulated");
    expect(read.payload).toEqual(KB_STATE);
    expect(fetchStub).toHaveBeenCalledWith("/plugin-api/v1/plugin/brand-knowledge?shop_id=shop_solix_demo", {});
  });

  it("starts generation with a POST and surfaces the 202 job record", async () => {
    const payload = { job_id: "job_1", shop_id: "shop_solix_demo", status: "queued" };
    const fetchStub = vi.fn().mockResolvedValue(jsonResponse(payload, { status: 202 }));
    vi.stubGlobal("fetch", fetchStub);

    const read = await createPluginClient("/plugin-api").generateBrandKnowledge("shop_solix_demo");

    expect(read.payload.status).toBe("queued");
    expect(fetchStub).toHaveBeenCalledWith("/plugin-api/v1/plugin/brand-knowledge/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shop_id: "shop_solix_demo" }),
    });
  });

  it("uploads KB content as a UTF-8 JSON string and returns the new versioned KB", async () => {
    const payload = {
      shop_id: "shop_solix_demo",
      provenance: "user_uploaded",
      kb: { id: "kb_02", version: 4, provenance: "user_uploaded", source: "kb.md", char_count: 12, created_at: "2026-11-30T00:00:00.000Z" },
      markdown: "# Uploaded",
    };
    const fetchStub = vi.fn().mockResolvedValue(jsonResponse(payload, { status: 201 }));
    vi.stubGlobal("fetch", fetchStub);

    const read = await createPluginClient("/plugin-api").uploadBrandKnowledge("shop_solix_demo", {
      filename: "kb.md",
      content: "# Uploaded",
    });

    expect(read.payload.kb.provenance).toBe("user_uploaded");
    expect(read.payload.kb.version).toBe(4);
    expect(fetchStub).toHaveBeenCalledWith("/plugin-api/v1/plugin/brand-knowledge/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shop_id: "shop_solix_demo", filename: "kb.md", content: "# Uploaded" }),
    });
  });

  it("resets the KB with DELETE against the shop-scoped route", async () => {
    const payload = { shop_id: "shop_solix_demo", deleted: true, versions_removed: 3 };
    const fetchStub = vi.fn().mockResolvedValue(jsonResponse(payload));
    vi.stubGlobal("fetch", fetchStub);

    const read = await createPluginClient("/plugin-api").resetBrandKnowledge("shop_solix_demo");

    expect(read.payload.versions_removed).toBe(3);
    expect(fetchStub).toHaveBeenCalledWith("/plugin-api/v1/plugin/brand-knowledge?shop_id=shop_solix_demo", {
      method: "DELETE",
    });
  });

  it("surfaces the typed write-conflict envelope (per-shop 409) instead of swallowing it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          { error: { reason: "generation_in_progress", detail: "job job_1 still holds the write path" } },
          { status: 409 },
        ),
      ),
    );

    await expect(createPluginClient("/plugin-api").generateBrandKnowledge("shop_solix_demo")).rejects.toMatchObject({
      name: "UnexpectedStatusError",
      status: 409,
      message: expect.stringContaining("generation_in_progress"),
    });
  });
});
