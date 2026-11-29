/**
 * Product-inventory route tests (task todo_XHxuMtD9). The real route runs
 * over a fake crawl client — no network, fully deterministic — over the
 * genuine Drizzle store on an in-memory database.
 *
 * The final block is the skill contract: the inventory endpoints
 * documented in docs/skills/site-research/SKILL.md must exist on the
 * actual app.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { migratePluginDb, openPluginDb, shops } from "@intentvisible/plugin-schema";

import { DrizzlePluginReadStore } from "../store.js";
import { DrizzleProductInventoryStore } from "./store.js";
import { registerProductInventoryRoutes, type ProductInventoryDeps } from "./routes.js";
import type { InventoryCrawlResult, ProductInventoryCrawler } from "./types.js";
import { PRODUCT_INVENTORY_PROVENANCE } from "./types.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

const SHOP = "shop_inventory_fixture";
const INVENTORY_URL = "/v1/plugin/products/inventory";
/** 2026-11-01T00:00:00Z — a fixed, realistic test epoch. */
const NOW = new Date(Date.UTC(2026, 10, 1)).toISOString();

/** Fake crawl client: scripts a result or a failure, records the entry URL. */
class FakeCrawler implements ProductInventoryCrawler {
  result: Omit<InventoryCrawlResult, "siteUrl"> | null = null;
  failure: Error | null = null;
  readonly requestedUrls: string[] = [];

  async crawl(siteUrl: string): Promise<InventoryCrawlResult> {
    this.requestedUrls.push(siteUrl);
    if (this.failure) {
      throw this.failure;
    }
    if (this.result === null) {
      throw new Error("FakeCrawler has no scripted result");
    }
    return { ...this.result, siteUrl };
  }
}

const SHOPIFY_PRODUCT_HTML = [
  "<html><head><title>S2000 Portable Power Station — VoltYet</title>",
  '<script src="https://cdn.shopify.com/s/files/1/0000/shop.js"></script>',
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"S2000"}</script>',
  '</head><body><form action="/cart/add" method="post"><button name="add">Add to cart</button></form></body></html>',
].join("");

const SHOPIFY_HOME_HTML = '<html><head><title>VoltYet</title><script src="https://cdn.shopify.com/theme.js"></script></head><body>Home</body></html>';

async function makeApp(crawler: FakeCrawler): Promise<{ app: FastifyInstance; store: DrizzleProductInventoryStore }> {
  const pluginDb = openPluginDb(":memory:");
  await migratePluginDb(pluginDb);
  await pluginDb.insert(shops).values({
    id: SHOP,
    shopDomain: "voltyet.example",
    installedAt: NOW,
  });
  const store = new DrizzleProductInventoryStore(pluginDb);
  const app = Fastify();
  const deps: ProductInventoryDeps = {
    shops: new DrizzlePluginReadStore(pluginDb),
    crawler,
    store,
    nowIso: () => NOW,
  };
  registerProductInventoryRoutes(app, deps);
  return { app, store };
}

// ── Happy path ──────────────────────────────────────────────────────────────

describe("POST /v1/plugin/products/inventory — happy path", () => {
  it("returns the discovered, classified pages with platform provenance and persists the versioned run", async () => {
    const crawler = new FakeCrawler();
    crawler.result = {
      pages: [
        {
          url: "https://voltyet.example/",
          headers: { "content-type": "text/html" },
          rawHtml: SHOPIFY_HOME_HTML,
          discoveredBy: "seed",
          sitemapSource: null,
        },
        {
          url: "https://voltyet.example/products/s2000",
          headers: { "content-type": "text/html" },
          rawHtml: SHOPIFY_PRODUCT_HTML,
          discoveredBy: "internal_link",
          sitemapSource: null,
        },
        {
          url: "https://voltyet.example/products/l2000",
          headers: { "content-type": "text/html" },
          rawHtml: SHOPIFY_PRODUCT_HTML.replace("S2000", "L2000"),
          discoveredBy: "sitemap",
          sitemapSource: "https://voltyet.example/sitemap_products_1.xml",
        },
      ],
      failures: [],
      robots: { rootAllowed: true, sitemaps: ["https://voltyet.example/sitemap.xml"] },
    };

    const { app, store } = await makeApp(crawler);
    const res = await app.inject({ method: "POST", url: INVENTORY_URL, payload: { shop_id: SHOP } });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(crawler.requestedUrls).toEqual(["https://voltyet.example"]);
    expect(body.provenance).toBe("site_crawl");
    expect(body.platform).toBe("shopify");
    expect(body.robots).toEqual({ rootAllowed: true, sitemaps: ["https://voltyet.example/sitemap.xml"] });
    expect(body.run_id).toMatch(/^pinv_/);
    expect(body.version).toBe(1);
    expect(body.pages).toHaveLength(3);

    const home = body.pages[0];
    expect(home).toMatchObject({
      url: "https://voltyet.example/",
      title: "VoltYet",
      classification: "uncertain",
    });
    // Platform marker evidence is recorded even on an uncertain page.
    expect(home.evidence.map((entry: { kind: string }) => entry.kind)).toEqual(["platform_marker"]);

    const s2000 = body.pages[1];
    expect(s2000).toMatchObject({
      url: "https://voltyet.example/products/s2000",
      title: "S2000 Portable Power Station — VoltYet",
      // schema.org Product + add-to-cart: two independent content signals.
      classification: "product_landing_page",
    });
    expect(s2000.evidence.map((entry: { kind: string }) => entry.kind)).toContain("schema_org_product");

    const l2000 = body.pages[2];
    // schema.org Product + products-sitemap listing: corroborated.
    expect(l2000.classification).toBe("product_landing_page");

    // Persisted, versioned, readable through the store seam.
    const latest = await store.latest(SHOP);
    expect(latest).not.toBeNull();
    expect(latest?.provenance).toBe("site_crawl");
    expect(latest?.pages).toHaveLength(3);

    // A second run advances the version.
    const second = await app.inject({ method: "POST", url: INVENTORY_URL, payload: { shop_id: SHOP } });
    expect(second.json().version).toBe(2);
    expect((await store.latest(SHOP))?.version).toBe(2);
  });

  it("refuses a robots-denied crawl with a typed 403 and persists nothing", async () => {
    const crawler = new FakeCrawler();
    crawler.result = {
      pages: [],
      failures: [
        {
          url: "https://voltyet.example/robots.txt",
          reason: "fetch_robots_disallowed",
          detail: "robots.txt disallows /",
        },
        {
          url: "https://voltyet.example/",
          reason: "fetch_robots_disallowed",
          detail: "robots.txt disallows /",
        },
      ],
      robots: { rootAllowed: false, sitemaps: [] },
    };
    const { app, store } = await makeApp(crawler);
    const res = await app.inject({ method: "POST", url: INVENTORY_URL, payload: { shop_id: SHOP } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.reason).toBe("crawl_robots_disallowed");
    // The permission refusal is never written as an inventory run.
    expect(await store.latest(SHOP)).toBeNull();
  });
});

// ── Crawl failure mapping ───────────────────────────────────────────────────

describe("POST /v1/plugin/products/inventory — crawl failure", () => {
  it("maps a crawler failure to a typed 502 and persists nothing", async () => {
    const crawler = new FakeCrawler();
    crawler.failure = new Error("robots.txt unreachable");
    const { app, store } = await makeApp(crawler);
    const res = await app.inject({ method: "POST", url: INVENTORY_URL, payload: { shop_id: SHOP } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toEqual({ reason: "crawl_unreachable", detail: "robots.txt unreachable" });
    expect(await store.latest(SHOP)).toBeNull();
  });
});

// ── Request validation and tenant scoping ──────────────────────────────────

describe("product-inventory request validation", () => {
  it("rejects an unknown shop and unknown fields with typed errors, and never crawls", async () => {
    const crawler = new FakeCrawler();
    const { app } = await makeApp(crawler);

    const unknownShop = await app.inject({ method: "POST", url: INVENTORY_URL, payload: { shop_id: "shop_nope" } });
    expect(unknownShop.statusCode).toBe(404);
    expect(unknownShop.json().error.reason).toBe("not_found");

    const unknownField = await app.inject({
      method: "POST",
      url: INVENTORY_URL,
      payload: { shop_id: SHOP, nonsense: true },
    });
    expect(unknownField.statusCode).toBe(400);
    expect(unknownField.json().error.reason).toBe("invalid_request");

    expect(crawler.requestedUrls).toHaveLength(0);
  });
});

// ── GET read ────────────────────────────────────────────────────────────────

describe("GET /v1/plugin/products/inventory", () => {
  it("returns the latest run, and a conservative null empty state before any run exists", async () => {
    const crawler = new FakeCrawler();
    crawler.result = {
      pages: [
        {
          url: "https://voltyet.example/products/s2000",
          headers: {},
          rawHtml: SHOPIFY_PRODUCT_HTML,
          discoveredBy: "sitemap",
          sitemapSource: "https://voltyet.example/sitemap_products_1.xml",
        },
      ],
      failures: [],
      robots: { rootAllowed: true, sitemaps: [] },
    };
    const { app } = await makeApp(crawler);

    // Before any run: a typed 404 empty state — no fabricated inventory.
    const empty = await app.inject({ method: "GET", url: `${INVENTORY_URL}?shop_id=${SHOP}` });
    expect(empty.statusCode).toBe(404);
    expect(empty.json().error.reason).toBe("not_found");
    expect(empty.json().error.detail).toContain("no product inventory");

    const created = await app.inject({ method: "POST", url: INVENTORY_URL, payload: { shop_id: SHOP } });
    expect(created.statusCode).toBe(201);

    const res = await app.inject({ method: "GET", url: `${INVENTORY_URL}?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().version).toBe(1);
    expect(res.json().platform).toBe("shopify");
    expect(res.json().pages[0]).toMatchObject({
      url: "https://voltyet.example/products/s2000",
      classification: "product_landing_page",
    });

    const unknownShop = await app.inject({ method: "GET", url: `${INVENTORY_URL}?shop_id=shop_nope` });
    expect(unknownShop.statusCode).toBe(404);
    expect(unknownShop.json().error.reason).toBe("not_found");
  });
});

// ── Provenance constant ─────────────────────────────────────────────────────

describe("inventory provenance", () => {
  it("labels runs with the site_crawl provenance", () => {
    expect(PRODUCT_INVENTORY_PROVENANCE).toBe("site_crawl");
  });
});

// ── Skill contract: the documented route exists ─────────────────────────────

describe("site-research skill contract (product landing-page inventory)", () => {
  const SKILL_PATH = fileURLToPath(
    new URL("../../../../../docs/skills/site-research/SKILL.md", import.meta.url),
  );

  it("documents the inventory endpoints the app registers", async () => {
    const skill = readFileSync(SKILL_PATH, "utf8");
    const documented = [
      ...skill.matchAll(/^#{0,6}\s*(GET|POST|DELETE)\s+(\/v1\/plugin\/\S*)\s*$/gm),
    ].map((match) => ({ method: match[1]!, path: match[2]!.split("?")[0]! }));
    expect(documented).toContainEqual({ method: "POST", path: "/v1/plugin/products/inventory" });
    expect(documented).toContainEqual({ method: "GET", path: "/v1/plugin/products/inventory" });

    const crawler = new FakeCrawler();
    const { app } = await makeApp(crawler);
    for (const endpoint of documented.filter((entry) => entry.path === INVENTORY_URL)) {
      const res = await app.inject({
        method: endpoint.method,
        url: endpoint.path,
        ...(endpoint.method === "POST" ? { payload: { shop_id: "shop_unknown" } } : { url: `${endpoint.path}?shop_id=shop_unknown` }),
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
});
