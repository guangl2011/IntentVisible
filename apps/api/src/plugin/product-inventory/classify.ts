/**
 * Pure platform detection and classification (task todo_XHxuMtD9,
 * Deliverable 2). No I/O — every function takes fetched evidence in and
 * returns typed records out, so fixture HTML per platform tests it
 * directly.
 *
 * Platform awareness is the platform note's hard requirement: URL-pattern
 * heuristics like /products/ are platform-specific evidence, never
 * universal truths. A path pattern only counts after the platform is
 * confirmed from markers; an unknown platform falls back to schema.org
 * Product markup and add-to-cart affordances.
 */

import type {
  ClassificationEvidence,
  CrawledPage,
  InventoryPlatform,
  InventoryPage,
  PageClassification,
  PageProvenance,
} from "./types.js";

/** One platform's detection markers — HTML/content and response headers. */
interface PlatformMarker {
  platform: Exclude<InventoryPlatform, "unknown">;
  /** Detail text recorded when the marker is observed. */
  detail: string;
  /** Lowercased substrings to find in the raw HTML. */
  html: string[];
  /** Lowercased header names whose presence confirms the platform. */
  headers: string[];
}

const PLATFORM_MARKERS: PlatformMarker[] = [
  {
    platform: "shopify",
    detail: "Shopify storefront markers",
    html: ["cdn.shopify.com", "shopify.theme", "/cdn/shop/", "shopify-features", "x-shopify-stage"],
    headers: ["x-shopid", "x-shopify-stage", "x-shopify-cluster"],
  },
  {
    platform: "bigcommerce",
    detail: "BigCommerce Stencil markers",
    html: ["stencil-utils", "bigcommerce", "cdn11.bigcommerce.com", "stencil-bundle"],
    headers: ["x-bc-apicache-ancestor", "x-bc-publg"],
  },
  {
    platform: "woocommerce",
    detail: "WooCommerce markers",
    html: ["woocommerce", "wp-woocommerce", "wc-blocks"],
    headers: [],
  },
  {
    platform: "wordpress",
    detail: "WordPress markers",
    html: ["wp-content", "wp-includes", "/wp-json/"],
    headers: ["x-wp-served-by", "x-redirect-by"],
  },
  {
    platform: "shopline",
    detail: "Shopline markers",
    html: ["shopline", "cdn.shopline.com", "s3.shopline.com"],
    headers: ["x-shopline-ver"],
  },
];

/**
 * Detects the platform one fetched page suggests, with the observed
 * markers recorded as crawl_measured evidence. Returns null when the
 * page carries no known marker — detection is evidence-only, never
 * assumption.
 */
export function detectPagePlatform(page: { headers: Record<string, string>; rawHtml: string }): { platform: InventoryPlatform; evidence: ClassificationEvidence } | null {
  const html = page.rawHtml.toLowerCase();
  const headerNames = Object.keys(page.headers).map((name) => name.toLowerCase());
  for (const marker of PLATFORM_MARKERS) {
    const headerHit = marker.headers.find((header) => headerNames.includes(header));
    const htmlHit = marker.html.find((needle) => html.includes(needle));
    if (headerHit !== undefined || htmlHit !== undefined) {
      return {
        platform: marker.platform,
        evidence: {
          kind: "platform_marker",
          detail: headerHit !== undefined ? `response header ${headerHit}` : `page content marker: ${htmlHit}`,
          provenance: "crawl_measured",
        },
      };
    }
  }
  return null;
}

/** Product-path conventions per platform — trusted only once that platform is confirmed. */
const PRODUCT_PATH_PATTERNS: Partial<Record<Exclude<InventoryPlatform, "unknown">, RegExp[]>> = {
  shopify: [/^\/products\/[^/]+\/?$/],
  bigcommerce: [/^\/products\/[^/]+\/?$/],
  woocommerce: [/^\/product\/[^/]+\/?$/],
  wordpress: [/^\/product\/[^/]+\/?$/],
  shopline: [/^\/products\/[^/]+\/?$/],
};

/** Collection/category-path conventions per platform. */
const COLLECTION_PATH_PATTERNS: Partial<Record<Exclude<InventoryPlatform, "unknown">, RegExp[]>> = {
  shopify: [/^\/collections\/[^/]+\/?$/],
  bigcommerce: [/^\/categories?\/[^/]+\/?$/, /^\/shop\/[^/]+\/?$/],
  woocommerce: [/^\/product-category\/[^/]+\/?$/, /^\/shop\/?$/],
  wordpress: [/^\/product-category\/[^/]+\/?$/, /^\/shop\/?$/],
  shopline: [/^\/collections\/[^/]+\/?$/],
};

function pathEvidence(
  url: string,
  patterns: RegExp[],
  kind: ClassificationEvidence["kind"],
  label: string,
): ClassificationEvidence | null {
  const path = new URL(url).pathname;
  if (patterns.some((pattern) => pattern.test(path))) {
    return {
      kind,
      detail: `${label} path pattern: ${path}`,
      provenance: "heuristic",
    };
  }
  return null;
}

/** The <title> text of an HTML document, null when absent or blank. */
export function extractTitle(rawHtml: string): string | null {
  const match = /<title[^>]*>([^<]*)<\/title>/i.exec(rawHtml);
  if (match === null) {
    return null;
  }
  const title = match[1]!.trim();
  return title.length > 0 ? title : null;
}

/**
 * True when the page embeds schema.org `Product` structured data —
 * JSON-LD (`"@type": "Product"`) or microdata (`itemtype="...schema.org/Product"`).
 * The platform-agnostic signal: it holds on an unknown platform too.
 */
export function hasSchemaOrgProduct(rawHtml: string): boolean {
  if (/"@type"\s*:\s*"product"/i.test(rawHtml) || /'@type'\s*:\s*'product'/i.test(rawHtml)) {
    return true;
  }
  return /itemtype=["'][^"']*schema\.org\/product["']/i.test(rawHtml);
}

/**
 * True when the page carries an add-to-cart affordance — a cart-add form
 * action or a submit control named/labeled for adding to a cart. Shopify's
 * `/cart/add`, WooCommerce's `add-to-cart`, and plain `Add to Cart`
 * buttons all count.
 */
export function hasAddToCartAffordance(rawHtml: string): boolean {
  const html = rawHtml.toLowerCase();
  return (
    html.includes('action="/cart/add') ||
    html.includes('name="add-to-cart"') ||
    html.includes('id="add-to-cart"') ||
    html.includes('class="single_add_to_cart_button') ||
    />add to cart</.test(html)
  );
}

/** The classification outcome for one page, before run-level assembly. */
export interface PageClassificationResult {
  classification: PageClassification;
  evidence: ClassificationEvidence[];
  provenance: PageProvenance;
}

/**
 * Classifies one page from its evidence, conservatively:
 *
 * - `product_landing_page` — content-level commerce evidence (schema.org
 *   Product or an add-to-cart affordance) corroborated by a second,
 *   independent signal (platform-confirmed product path or a products
 *   sitemap section).
 * - `likely_product` — exactly one signal class: uncorroborated schema.org
 *   Product / add-to-cart, or a product path pattern on a confirmed platform.
 * - `collection_or_other` — a collection/category path pattern on a
 *   confirmed platform.
 * - `uncertain` — the evidence supports nothing more; recorded, never guessed.
 *   A page whose only evidence is its platform marker stays uncertain: the
 *   marker says what the site runs on, nothing about what the page is.
 *
 * On an `unknown` platform the path-pattern signals are withheld entirely —
 * /products/-style paths mean nothing without a confirmed platform.
 */
export function classifyPage(input: {
  url: string;
  rawHtml: string;
  /** Response headers when the page was fetched — header markers are evidence. */
  headers?: Record<string, string>;
  /** The site-level platform detected across the crawl. */
  platform: InventoryPlatform;
  /** True when the site's sitemap listed this URL under a products section. */
  sitemapProductsListed: boolean;
}): PageClassificationResult {
  const evidence: ClassificationEvidence[] = [];
  const platformMarker = detectPagePlatform({ headers: input.headers ?? {}, rawHtml: input.rawHtml });
  if (platformMarker !== null) {
    evidence.push(platformMarker.evidence);
  }

  // Sitemap-structure evidence (heuristic) — URL listed under a products section.
  if (input.sitemapProductsListed) {
    evidence.push({
      kind: "sitemap_products_section",
      detail: "listed in the site's products sitemap section",
      provenance: "heuristic",
    });
  }

  // Content-level evidence (crawl_measured).
  const hasProduct = hasSchemaOrgProduct(input.rawHtml);
  if (hasProduct) {
    evidence.push({
      kind: "schema_org_product",
      detail: "schema.org Product structured data on the page",
      provenance: "crawl_measured",
    });
  }
  const hasCart = hasAddToCartAffordance(input.rawHtml);
  if (hasCart) {
    evidence.push({
      kind: "add_to_cart",
      detail: "add-to-cart affordance on the page",
      provenance: "crawl_measured",
    });
  }

  // Path evidence — only on a confirmed platform.
  const contentSignals = [hasProduct, hasCart].filter(Boolean).length;
  let pathSignal: ClassificationEvidence | null = null;
  let collectionSignal: ClassificationEvidence | null = null;
  if (input.platform !== "unknown") {
    const patterns = PRODUCT_PATH_PATTERNS[input.platform as Exclude<InventoryPlatform, "unknown">] ?? [];
    pathSignal = pathEvidence(input.url, patterns, "path_pattern", `${input.platform} product`);
    if (pathSignal !== null) {
      evidence.push(pathSignal);
    }
    const collectionPatterns = COLLECTION_PATH_PATTERNS[input.platform as Exclude<InventoryPlatform, "unknown">] ?? [];
    collectionSignal = pathEvidence(input.url, collectionPatterns, "collection_path_pattern", `${input.platform} collection`);
    if (collectionSignal !== null) {
      evidence.push(collectionSignal);
    }
  }

  const strongSignals = contentSignals + (pathSignal !== null ? 1 : 0);
  const anyContentSignal = contentSignals > 0;
  const corroborated = strongSignals >= 2;

  if (collectionSignal !== null && !anyContentSignal) {
    return { classification: "collection_or_other", evidence, provenance: "heuristic" };
  }
  if (corroborated || (anyContentSignal && input.sitemapProductsListed)) {
    return { classification: "product_landing_page", evidence, provenance: "crawl_measured" };
  }
  if (anyContentSignal || pathSignal !== null || input.sitemapProductsListed) {
    return {
      classification: "likely_product",
      evidence,
      provenance: anyContentSignal ? "crawl_measured" : "heuristic",
    };
  }
  // Marker-only pages stay `uncertain`: the platform marker says what the
  // site runs on, nothing about what this page is. Guessing "other" would
  // hide a page that might be a product.
  return { classification: "uncertain", evidence, provenance: "crawl_measured" };
}

/**
 * Site-level platform: the platform the majority of fetched pages
 * evidence, `unknown` when no page carries a marker. WordPress and
 * WooCommerce collapse per the platform note — wp-content alone without a
 * woocommerce marker is plain WordPress; a woocommerce marker wins.
 */
export function detectSitePlatform(pages: readonly CrawledPage[]): InventoryPlatform {
  const counts = new Map<InventoryPlatform, number>();
  for (const page of pages) {
    const detected = detectPagePlatform(page);
    if (detected !== null) {
      counts.set(detected.platform, (counts.get(detected.platform) ?? 0) + 1);
    }
  }
  if (counts.size === 0) {
    return "unknown";
  }
  // WooCommerce outranks bare WordPress when both appear (WooCommerce is
  // a WordPress plugin; its markers are the more specific claim).
  if ((counts.get("woocommerce") ?? 0) > 0) {
    return "woocommerce";
  }
  let best: InventoryPlatform = "unknown";
  let bestCount = 0;
  for (const [platform, count] of counts) {
    if (count > bestCount) {
      best = platform;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Builds the run's page records from the crawl result: dedupes by URL,
 * extracts titles, classifies each page against the site-level platform,
 * and stamps per-page provenance from the classification's evidence.
 * Sitemap-membership evidence comes from the crawler's own record of how
 * each URL was discovered — a products sitemap section is named evidence,
 * not a guess from URL shape.
 */
export function buildInventoryPages(crawl: {
  pages: readonly CrawledPage[];
}): InventoryPage[] {
  const sitePlatform = detectSitePlatform(crawl.pages);

  const seen = new Set<string>();
  const built: InventoryPage[] = [];
  for (const page of crawl.pages) {
    const key = page.url.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const sitemapProductsListed =
      page.discoveredBy === "sitemap" && page.sitemapSource !== null && /product/i.test(page.sitemapSource);
    const result = classifyPage({
      url: page.url,
      rawHtml: page.rawHtml,
      headers: page.headers,
      platform: sitePlatform,
      sitemapProductsListed,
    });
    built.push({
      url: page.url,
      title: extractTitle(page.rawHtml),
      classification: result.classification,
      platform: sitePlatform,
      evidence: result.evidence,
      provenance: result.provenance,
    });
  }
  return built;
}
