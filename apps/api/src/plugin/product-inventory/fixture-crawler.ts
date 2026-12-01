import type {
  InventoryCrawlResult,
  ProductInventoryCrawler,
} from "./types.js";

/**
 * The fixture product-inventory crawler: a deterministic offline stand-in
 * for the real robots-aware crawler. Returns the same shape the real
 * crawl produces (Shopify product pages with schema.org + add-to-cart
 * evidence, a home page, robots allowed) so the demo/e2e inventory run
 * exercises the genuine classification and persistence path with zero
 * network. Mounted by the dev servers only — never in a live deployment.
 */
export class FixtureInventoryCrawler implements ProductInventoryCrawler {
  async crawl(siteUrl: string): Promise<InventoryCrawlResult> {
    const origin = new URL(siteUrl).origin;
    const productPage = (title: string): string =>
      [
        `<html><head><title>${title}</title>`,
        '<script src="https://cdn.shopify.com/s/files/1/0000/shop.js"></script>',
        `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"${title}"}</script>`,
        '</head><body><form action="/cart/add" method="post"><button name="add">Add to cart</button></form></body></html>',
      ].join("");
    return {
      siteUrl,
      pages: [
        {
          url: `${origin}/products/s2000-portable-power-station`,
          headers: { "x-shopid": "demo" },
          rawHtml: productPage("S2000 Portable Power Station — Solix Demo"),
          discoveredBy: "sitemap",
          sitemapSource: `${origin}/sitemap_products.xml`,
        },
        {
          url: `${origin}/products/merino-camp-blanket`,
          headers: { "x-shopid": "demo" },
          rawHtml: productPage("Merino Camp Blanket — Solix Demo"),
          discoveredBy: "sitemap",
          sitemapSource: `${origin}/sitemap_products.xml`,
        },
        {
          url: `${origin}/`,
          headers: { "x-shopid": "demo" },
          rawHtml: '<html><head><title>Solix Demo</title><script src="https://cdn.shopify.com/theme.js"></script></head><body>Home</body></html>',
          discoveredBy: "seed",
          sitemapSource: null,
        },
      ],
      failures: [],
      robots: { rootAllowed: true, sitemaps: [`${origin}/sitemap.xml`] },
    };
  }
}
