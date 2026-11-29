/**
 * Classification-logic tests over fixture HTML per platform (task
 * todo_XHxuMtD9): Shopify, BigCommerce, WooCommerce/WordPress, Shopline,
 * and unknown. The platform note's core rule gets its own cases —
 * /products/-style paths are platform-specific evidence and are
 * withheld on an unknown platform.
 */

import { describe, expect, it } from "vitest";

import {
  buildInventoryPages,
  classifyPage,
  detectPagePlatform,
  detectSitePlatform,
  extractTitle,
  hasAddToCartAffordance,
  hasSchemaOrgProduct,
} from "./classify.js";
import type { CrawledPage } from "./types.js";

// ── Fixture HTML per platform ───────────────────────────────────────────────

function shopifyProductHtml(): string {
  return [
    "<html><head><title>S2000 Portable Power Station",
    " — VoltYet</title>",
    '<script src="https://cdn.shopify.com/s/files/1/0000/shop.js"></script>',
    '<script>Shopify.theme = {"name":"Dawn"};</script>',
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"S2000"}</script>',
    '</head><body><form action="/cart/add" method="post"><button name="add">Add to cart</button></form></body></html>',
  ].join("");
}

function shopifyCollectionHtml(): string {
  return [
    "<html><head><title>All products — VoltYet</title>",
    '<script src="https://cdn.shopify.com/s/files/1/0000/theme.js"></script></head><body>',
    '<a href="/products/s2000">S2000</a><a href="/products/l2000">L2000</a>',
    "</body></html>",
  ].join("");
}

function bigcommerceProductHtml(): string {
  return [
    "<html><head><title>TrailHead 1500 — RidgeLine Goods</title>",
    '<script src="https://cdn11.bigcommerce.com/s-abc/stencil/stencil-utils.js"></script>',
    '<script type="application/ld+json">{"@type":"Product","name":"TrailHead 1500"}</script>',
    '</head><body><button data-add-to-cart>Add to Cart</button></body></html>',
  ].join("");
}

function woocommerceProductHtml(): string {
  return [
    "<html><head><title>Merino Base Layer — CampKit</title>",
    '<link rel="stylesheet" href="https://campkit.example/wp-content/plugins/woocommerce/assets/css/style.css">',
    '<form class="cart" action="https://campkit.example/checkout/"><button type="submit" class="single_add_to_cart_button">Add to cart</button></form>',
    "</head><body></body></html>",
  ].join("");
}

function wordpressPostHtml(): string {
  return [
    "<html><head><title>Camping guides — CampKit</title></head><body>",
    '<div class="site" id="wp-content"><p>How to choose a base layer.</p>',
    '<script src="https://campkit.example/wp-includes/js/wp-embed.js"></script></div></body></html>',
  ].join("");
}

function shoplineProductHtml(): string {
  return [
    "<html><head><title>PowerCase P1 — ShoplineDemo</title>",
    '<script src="https://cdn.shopline.com/static/bundle.js"></script>',
    '<script type="application/ld+json">{"@type":"Product","name":"PowerCase P1"}</script>',
    '</head><body><form action="/cart/add"><button name="add">Add to cart</button></form></body></html>',
  ].join("");
}

function unknownArticleHtml(): string {
  return [
    "<html><head><title>Field notes: choosing a camp stove</title></head><body>",
    "<article><p>Stoves, fuel, and wind screens compared.</p></article></body></html>",
  ].join("");
}

function crawledPage(overrides: Partial<CrawledPage> & Pick<CrawledPage, "url" | "rawHtml">): CrawledPage {
  return {
    headers: {},
    discoveredBy: "internal_link",
    sitemapSource: null,
    ...overrides,
  };
}

// ── Platform detection ──────────────────────────────────────────────────────

describe("detectPagePlatform", () => {
  it("detects Shopify from content and header markers with recorded evidence", () => {
    const fromHtml = detectPagePlatform({ headers: {}, rawHtml: shopifyProductHtml() });
    expect(fromHtml?.platform).toBe("shopify");
    expect(fromHtml?.evidence.provenance).toBe("crawl_measured");

    const fromHeader = detectPagePlatform({ headers: { "x-shopid": "12345" }, rawHtml: "<html></html>" });
    expect(fromHeader?.platform).toBe("shopify");
    expect(fromHeader?.evidence.detail).toBe("response header x-shopid");
  });

  it("detects BigCommerce, WooCommerce, WordPress, and Shopline from their markers", () => {
    expect(detectPagePlatform({ headers: {}, rawHtml: bigcommerceProductHtml() })?.platform).toBe("bigcommerce");
    expect(detectPagePlatform({ headers: {}, rawHtml: woocommerceProductHtml() })?.platform).toBe("woocommerce");
    expect(detectPagePlatform({ headers: {}, rawHtml: wordpressPostHtml() })?.platform).toBe("wordpress");
    expect(detectPagePlatform({ headers: {}, rawHtml: shoplineProductHtml() })?.platform).toBe("shopline");
  });

  it("returns null when no marker exists — detection is evidence-only", () => {
    expect(detectPagePlatform({ headers: {}, rawHtml: unknownArticleHtml() })).toBeNull();
  });

  it("prefers the WooCommerce marker on a page carrying both wp-content and woocommerce", () => {
    const html = `<link href="/wp-content/theme.css">{"cart":"woocommerce"}`;
    expect(detectPagePlatform({ headers: {}, rawHtml: html })?.platform).toBe("woocommerce");
  });
});

describe("detectSitePlatform", () => {
  it("takes the platform the majority of pages evidence and stays unknown without markers", () => {
    const pages = [
      crawledPage({ url: "https://v.example/", rawHtml: wordpressPostHtml() }),
      crawledPage({ url: "https://v.example/product/a", rawHtml: woocommerceProductHtml() }),
      crawledPage({ url: "https://v.example/product/b", rawHtml: woocommerceProductHtml() }),
    ];
    expect(detectSitePlatform(pages)).toBe("woocommerce");
    expect(detectSitePlatform([crawledPage({ url: "https://u.example/", rawHtml: unknownArticleHtml() })])).toBe("unknown");
  });
});

// ── Content signals ─────────────────────────────────────────────────────────

describe("content signals", () => {
  it("reads schema.org Product from JSON-LD and microdata", () => {
    expect(hasSchemaOrgProduct(shopifyProductHtml())).toBe(true);
    expect(
      hasSchemaOrgProduct('<div itemtype="https://schema.org/Product" itemscope>x</div>'),
    ).toBe(true);
    expect(hasSchemaOrgProduct(unknownArticleHtml())).toBe(false);
  });

  it("reads add-to-cart affordances across platform conventions", () => {
    expect(hasAddToCartAffordance('<form action="/cart/add" method="post"></form>')).toBe(true);
    expect(hasAddToCartAffordance('<button name="add-to-cart" value="12">Buy</button>')).toBe(true);
    expect(hasAddToCartAffordance('<button class="single_add_to_cart_button">Add to cart</button>')).toBe(true);
    expect(hasAddToCartAffordance("<p>Add to cart is available at checkout.</p>")).toBe(false);
    expect(hasAddToCartAffordance(unknownArticleHtml())).toBe(false);
  });

  it("extracts the title text, null when absent", () => {
    expect(extractTitle(shopifyProductHtml())).toContain("S2000");
    expect(extractTitle("<html><body>no title</body></html>")).toBeNull();
    expect(extractTitle("<title>   </title>")).toBeNull();
  });
});

// ── Conservative classification ─────────────────────────────────────────────

describe("classifyPage — conservative classification", () => {
  it("classifies a corroborated Shopify product page as product_landing_page with per-evidence provenance", () => {
    const result = classifyPage({
      url: "https://v.example/products/s2000",
      rawHtml: shopifyProductHtml(),
      platform: "shopify",
      sitemapProductsListed: true,
    });
    expect(result.classification).toBe("product_landing_page");
    expect(result.provenance).toBe("crawl_measured");
    const kinds = result.evidence.map((entry) => entry.kind);
    expect(kinds).toContain("platform_marker");
    expect(kinds).toContain("schema_org_product");
    expect(kinds).toContain("add_to_cart");
    expect(kinds).toContain("path_pattern");
    expect(kinds).toContain("sitemap_products_section");
    // Mixed provenance is per-evidence: path + sitemap entries are heuristic.
    expect(
      result.evidence
        .filter((entry) => entry.provenance === "heuristic")
        .map((entry) => entry.kind)
        .sort(),
    ).toEqual(["path_pattern", "sitemap_products_section"].sort());
  });

  it("keeps an uncorroborated product path on a confirmed platform at likely_product (heuristic)", () => {
    const result = classifyPage({
      url: "https://v.example/products/l2000",
      rawHtml: shopifyCollectionHtml().replace("/collections/all", ""),
      platform: "shopify",
      sitemapProductsListed: false,
    });
    // Collection HTML carries a Shopify marker but no product content
    // signals — the classification rests on the path pattern, so the
    // page-level provenance is heuristic.
    expect(result.classification).toBe("likely_product");
    expect(result.provenance).toBe("heuristic");
  });

  it("withholds path-pattern evidence on an unknown platform — /products/ is not universal", () => {
    const result = classifyPage({
      url: "https://mystery.example/products/s2000",
      rawHtml: unknownArticleHtml(),
      platform: "unknown",
      sitemapProductsListed: false,
    });
    expect(result.classification).toBe("uncertain");
    expect(result.evidence).toEqual([]);
  });

  it("classifies a single content signal on an unknown platform at likely_product", () => {
    const schemaOnly = shopifyProductHtml()
      .replace("cdn.shopify.com/s/files/1/0000/shop.js", "cdn.mystery.example/bundle.js")
      .replace("Shopify.theme", "Mystery.theme")
      .replace(/<form[\s\S]*<\/form>/, "");
    const result = classifyPage({
      url: "https://mystery.example/p/s2000",
      rawHtml: schemaOnly,
      platform: "unknown",
      sitemapProductsListed: false,
    });
    expect(result.classification).toBe("likely_product");
    expect(result.evidence.map((entry) => entry.kind)).toEqual(["schema_org_product"]);
  });

  it("corroborates two independent content signals on an unknown platform to product_landing_page", () => {
    const result = classifyPage({
      url: "https://mystery.example/p/s2000",
      rawHtml: shopifyProductHtml().replace("cdn.shopify.com/s/files/1/0000/shop.js", "cdn.mystery.example/bundle.js").replace("Shopify.theme", "Mystery.theme"),
      platform: "unknown",
      sitemapProductsListed: false,
    });
    expect(result.classification).toBe("product_landing_page");
    expect(result.evidence.map((entry) => entry.kind)).toEqual(["schema_org_product", "add_to_cart"]);
  });

  it("classifies a confirmed-platform collection page as collection_or_other", () => {
    const result = classifyPage({
      url: "https://v.example/collections/all",
      rawHtml: shopifyCollectionHtml(),
      platform: "shopify",
      sitemapProductsListed: false,
    });
    expect(result.classification).toBe("collection_or_other");
    expect(result.evidence.map((entry) => entry.kind)).toContain("collection_path_pattern");
  });

  it("classifies a BigCommerce product page from content evidence", () => {
    const result = classifyPage({
      url: "https://r.example/products/trailhead-1500",
      rawHtml: bigcommerceProductHtml(),
      platform: "bigcommerce",
      sitemapProductsListed: false,
    });
    expect(result.classification).toBe("product_landing_page");
    expect(result.evidence.map((entry) => entry.kind)).toContain("schema_org_product");
  });

  it("classifies a WooCommerce product page on /product/ — not /products/", () => {
    const result = classifyPage({
      url: "https://c.example/product/merino-base-layer/",
      rawHtml: woocommerceProductHtml(),
      platform: "woocommerce",
      sitemapProductsListed: true,
    });
    expect(result.classification).toBe("product_landing_page");
    expect(result.evidence.find((entry) => entry.kind === "path_pattern")?.detail).toContain("/product/merino-base-layer/");
  });

  it("classifies a Shopline product page from markers and content", () => {
    const result = classifyPage({
      url: "https://s.example/products/powercase-p1",
      rawHtml: shoplineProductHtml(),
      platform: "shopline",
      sitemapProductsListed: false,
    });
    expect(result.classification).toBe("product_landing_page");
  });

  it("leaves a plain WordPress article uncertain, with its evidence recorded", () => {
    const result = classifyPage({
      url: "https://c.example/blog/base-layers/",
      rawHtml: wordpressPostHtml(),
      platform: "wordpress",
      sitemapProductsListed: false,
    });
    expect(result.classification).toBe("uncertain");
    expect(result.evidence.map((entry) => entry.kind)).toEqual(["platform_marker"]);
  });

  it("lets sitemap products-section membership corroborate an otherwise single-signal page", () => {
    const result = classifyPage({
      url: "https://v.example/products/s2000",
      rawHtml: shopifyProductHtml().replace('action="/cart/add"', 'action="/cart/buy"'),
      platform: "shopify",
      sitemapProductsListed: true,
    });
    // schema.org Product + products-sitemap listing: corroborated.
    expect(result.classification).toBe("product_landing_page");
  });
});

// ── Run assembly ────────────────────────────────────────────────────────────

describe("buildInventoryPages", () => {
  it("dedupes by URL, extracts titles, and stamps the site platform on every page", () => {
    const pages = buildInventoryPages({
      pages: [
        crawledPage({ url: "https://v.example/products/s2000", rawHtml: shopifyProductHtml(), discoveredBy: "sitemap", sitemapSource: "https://v.example/sitemap_products_1.xml" }),
        crawledPage({ url: "https://v.example/products/s2000", rawHtml: shopifyProductHtml() }),
        crawledPage({ url: "https://v.example/collections/all", rawHtml: shopifyCollectionHtml() }),
        crawledPage({ url: "https://v.example/blog/field-notes", rawHtml: unknownArticleHtml() }),
      ],
    });
    expect(pages).toHaveLength(3);
    expect(pages.every((page) => page.platform === "shopify")).toBe(true);
    expect(pages[0]!.classification).toBe("product_landing_page");
    expect(pages[0]!.title).toContain("S2000");
    expect(pages[2]!.classification).toBe("uncertain");
  });
});
