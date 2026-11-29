/**
 * Crawler tests (task todo_XHxuMtD9, Deliverable 1) over a fake robots
 * gate and fetch: sitemap discovery (robots.txt Sitemap: lines, index
 * expansion, product-section listing), internal-link discovery, budgets,
 * and the robots permission trail. No network, fully deterministic.
 */

import { describe, expect, it } from "vitest";

import { RobotsAwareInventoryCrawler, extractSitemapLocs, isSitemapIndex } from "./crawler.js";
import type { InventoryCrawlerOptions } from "./crawler.js";

/** A robots gate that allows everything — per the RobotsDecision union. */
const allowAll = {
  check: async () => ({ allowed: true as const, crawlDelaySeconds: null }),
};

/** A robots gate that denies everything — the permission refusal case. */
const denyAll = {
  check: async () => ({ allowed: false as const, detail: "disallowed by robots.txt" }),
};

type FetchTable = Map<string, { status?: number; body: string; headers?: Record<string, string> }>;

function fetchFrom(table: FetchTable) {
  return async (url: string): Promise<Response> => {
    const entry = table.get(url);
    if (entry === undefined) {
      return new Response("not found", { status: 404 });
    }
    return new Response(entry.body, {
      status: entry.status ?? 200,
      headers: entry.headers ?? { "content-type": "text/html" },
    });
  };
}

const BASE = "https://voltyet.example";

function makeCrawler(
  table: FetchTable,
  gate = allowAll,
  options: Partial<InventoryCrawlerOptions> = {},
): RobotsAwareInventoryCrawler {
  return new RobotsAwareInventoryCrawler(
    { ...options, minRequestIntervalMs: 0 },
    {
      clock: { nowMs: () => 0, isoNow: () => "2026-11-01T00:00:00Z", sleep: async () => undefined },
      fetchImpl: fetchFrom(table),
    },
    gate,
  );
}

function sitemapDocument(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
    .map((url) => `<url><loc>${url}</loc></url>`)
    .join("")}</urlset>`;
}

const PRODUCT_HTML = (title: string, links: string[] = []): string =>
  [
    "<html><head><title>",
    title,
    '</title><script src="https://cdn.shopify.com/s/files/1/0000/theme.js"></script></head><body>',
    links.map((link) => `<a href="${link}">link</a>`).join(""),
    "</body></html>",
  ].join("");

// ── Sitemap helpers ─────────────────────────────────────────────────────────

describe("sitemap helpers", () => {
  it("extracts every <loc> entry", () => {
    expect(extractSitemapLocs(sitemapDocument(["https://a.example/1", "https://a.example/2"]))).toEqual([
      "https://a.example/1",
      "https://a.example/2",
    ]);
  });

  it("tells index documents from url sets", () => {
    expect(isSitemapIndex('<sitemapindex><loc>https://a.example/s.xml</loc></sitemapindex>')).toBe(true);
    expect(isSitemapIndex(sitemapDocument(["https://a.example/1"]))).toBe(false);
  });
});

// ── Discovery ───────────────────────────────────────────────────────────────

describe("RobotsAwareInventoryCrawler", () => {
  it("discovers product pages from the robots.txt-declared products sitemap and internal links", async () => {
    const table: FetchTable = new Map();
    table.set(`${BASE}/robots.txt`, {
      body: "User-agent: *\nAllow: /\nSitemap: https://voltyet.example/sitemap_index.xml\n",
    });
    table.set(`${BASE}/sitemap_index.xml`, {
      body: `<sitemapindex><loc>${BASE}/sitemap_products_1.xml</loc><loc>${BASE}/sitemap_pages_1.xml</loc></sitemapindex>`,
    });
    table.set(`${BASE}/sitemap_products_1.xml`, {
      body: sitemapDocument([`${BASE}/products/s2000`, `${BASE}/products/l2000`]),
    });
    table.set(`${BASE}/sitemap_pages_1.xml`, {
      body: sitemapDocument([`${BASE}/pages/about`]),
    });
    table.set(`${BASE}`, { body: PRODUCT_HTML("VoltYet", ["/collections/all"]) });
    table.set(`${BASE}/products/s2000`, { body: PRODUCT_HTML("S2000") });
    table.set(`${BASE}/products/l2000`, { body: PRODUCT_HTML("L2000") });
    table.set(`${BASE}/pages/about`, { body: PRODUCT_HTML("About us") });
    table.set(`${BASE}/collections/all`, { body: PRODUCT_HTML("All products") });

    const crawler = makeCrawler(table);
    const result = await crawler.crawl(BASE);

    expect(result.siteUrl).toBe(BASE);
    // The robots trail: the seed was allowed, and the declared sitemap recorded.
    expect(result.robots).toEqual({
      rootAllowed: true,
      sitemaps: ["https://voltyet.example/sitemap_index.xml"],
    });

    const urls = result.pages.map((page) => page.url);
    expect(urls).toContain(`${BASE}/products/s2000`);
    expect(urls).toContain(`${BASE}/products/l2000`);
    expect(urls).toContain(`${BASE}/pages/about`);
    expect(urls).toContain(`${BASE}/collections/all`);

    // Sitemap-listed URLs carry their sitemap source as evidence.
    const s2000 = result.pages.find((page) => page.url === `${BASE}/products/s2000`);
    expect(s2000?.discoveredBy).toBe("sitemap");
    expect(s2000?.sitemapSource).toBe(`${BASE}/sitemap_products_1.xml`);
    // The internally-discovered collection page is internal-link evidence.
    const collections = result.pages.find((page) => page.url === `${BASE}/collections/all`);
    expect(collections?.discoveredBy).toBe("internal_link");
  });

  it("falls back to /sitemap.xml when robots.txt declares none", async () => {
    const table: FetchTable = new Map();
    table.set(`${BASE}/robots.txt`, { body: "User-agent: *\nAllow: /\n" });
    table.set(`${BASE}/sitemap.xml`, { body: sitemapDocument([`${BASE}/products/s2000`]) });
    table.set(`${BASE}`, { body: PRODUCT_HTML("VoltYet") });
    table.set(`${BASE}/products/s2000`, { body: PRODUCT_HTML("S2000") });

    const crawler = makeCrawler(table);
    const result = await crawler.crawl(BASE);

    // The conventional fallback is not a robots.txt declaration — the
    // trail records only what robots.txt actually declared.
    expect(result.robots.sitemaps).toEqual([]);
    expect(result.pages.map((page) => page.url)).toContain(`${BASE}/products/s2000`);
  });

  it("records a disallowed seed in the robots trail and fetches nothing", async () => {
    const fetched: string[] = [];
    const spyingFetch = async (url: string): Promise<Response> => {
      fetched.push(url);
      return new Response("nope", { status: 200 });
    };
    const crawler = new RobotsAwareInventoryCrawler(
      { minRequestIntervalMs: 0 },
      {
        clock: { nowMs: () => 0, isoNow: () => "2026-11-01T00:00:00Z", sleep: async () => undefined },
        fetchImpl: spyingFetch,
      },
      denyAll,
    );
    const result = await crawler.crawl(BASE);

    // Nothing was fetched and nothing is claimed as fetched.
    expect(fetched).toHaveLength(0);
    expect(result.pages).toHaveLength(0);
    expect(result.robots.rootAllowed).toBe(false);
    expect(result.failures.length).toBeGreaterThan(0);
  });

  it("respects the page budget across sitemap files and fetched pages", async () => {
    const table: FetchTable = new Map();
    table.set(`${BASE}/robots.txt`, { body: `User-agent: *\nAllow: /\nSitemap: ${BASE}/sitemap.xml\n` });
    table.set(`${BASE}/sitemap.xml`, {
      body: sitemapDocument([`${BASE}/products/a`, `${BASE}/products/b`, `${BASE}/products/c`]),
    });
    table.set(`${BASE}`, { body: PRODUCT_HTML("VoltYet") });
    for (const slug of ["a", "b", "c"]) {
      table.set(`${BASE}/products/${slug}`, { body: PRODUCT_HTML(slug) });
    }

    const crawler = makeCrawler(table, allowAll, { maxPages: 3 });
    const result = await crawler.crawl(BASE);

    // Budget 3 total fetches (robots.txt, sitemap, pages) — the run stops
    // at the cap instead of crawling unbounded.
    expect(result.pages.length).toBeLessThanOrEqual(3);
  });
});
