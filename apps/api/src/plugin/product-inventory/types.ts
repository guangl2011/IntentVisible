/**
 * Product & SKU inventory (site-research v2): types and the typed
 * vocabularies for landing-page discovery (task todo_XHxuMtD9). The
 * inventory enumerates a shop's public product landing pages through the
 * robots-aware crawl — sitemap + internal-link discovery, never a
 * hardcoded /products/ glob.
 *
 * Provenance discipline mirrors the keyword-enrichment module: every
 * classification rests on recorded evidence, and each page carries either
 * `crawl_measured` (evidence read from fetched page content: schema.org
 * markup, add-to-cart affordance, platform markers) or `heuristic`
 * (URL-path and sitemap-structure evidence only). A page the evidence
 * cannot support stays `uncertain` — an absent certainty is never
 * written as a product.
 */

/** The method every page in an inventory run came from. */
export const PRODUCT_INVENTORY_PROVENANCE = "site_crawl" as const;

/** Per-page provenance labels — how the classification was earned. */
export const PAGE_PROVENANCES = ["crawl_measured", "heuristic"] as const;
export type PageProvenance = (typeof PAGE_PROVENANCES)[number];

/** Detected storefront platforms. `unknown` falls back to schema.org evidence only. */
export const INVENTORY_PLATFORMS = ["shopify", "bigcommerce", "woocommerce", "wordpress", "shopline", "unknown"] as const;
export type InventoryPlatform = (typeof INVENTORY_PLATFORMS)[number];

/** The conservative classification vocabulary. Uncertain is an answer, never a gap. */
export const PAGE_CLASSIFICATIONS = [
  "product_landing_page",
  "likely_product",
  "collection_or_other",
  "uncertain",
] as const;
export type PageClassification = (typeof PAGE_CLASSIFICATIONS)[number];

/** The kinds of evidence a classification can cite. */
export const EVIDENCE_KINDS = [
  "platform_marker",
  "path_pattern",
  "collection_path_pattern",
  "schema_org_product",
  "add_to_cart",
  "sitemap_products_section",
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** One recorded observation backing a classification. */
export interface ClassificationEvidence {
  kind: EvidenceKind;
  /** The concrete observation — the marker, path, or markup found. */
  detail: string;
  /** crawl_measured evidence was read from fetched page content. */
  provenance: PageProvenance;
}

/** One discovered landing page in an inventory run. */
export interface InventoryPage {
  url: string;
  /** The page's <title> text, null when the page has none or was unfetched. */
  title: string | null;
  classification: PageClassification;
  /** The platform evidence suggested for this page's host — never assumed. */
  platform: InventoryPlatform;
  evidence: ClassificationEvidence[];
  /** How this page's classification was earned. */
  provenance: PageProvenance;
}

/** A persisted inventory run — versioned per shop, payload JSON round-trips. */
export interface ProductInventoryRun {
  id: string;
  shopId: string;
  version: number;
  /** The public site the crawl ran against. */
  siteUrl: string;
  pageCount: number;
  provenance: typeof PRODUCT_INVENTORY_PROVENANCE;
  /** The platform the run detected for the site as a whole. */
  platform: InventoryPlatform;
  /** The robots permission trail observed during the crawl. */
  robots: InventoryCrawlResult["robots"];
  pages: InventoryPage[];
  createdAt: string;
}

/** What the crawler hands back — one fetched page plus its raw evidence. */
export interface CrawledPage {
  url: string;
  /** Response headers, lowercased — platform markers like x-shopid live here. */
  headers: Record<string, string>;
  rawHtml: string;
  /** How discovery found this URL: the sitemap, an internal link, or the seed. */
  discoveredBy: "sitemap" | "internal_link" | "seed";
  /** The sitemap file this URL was listed in, when discoveredBy is "sitemap". */
  sitemapSource: string | null;
}

/** The crawl result the discovery step consumes. */
export interface InventoryCrawlResult {
  /** The public site the crawl ran against. */
  siteUrl: string;
  pages: CrawledPage[];
  /** Non-fatal failures; a discovery run can succeed with some pages denied. */
  failures: Array<{ url: string; reason: string; detail: string }>;
  /** The robots permission trail recorded with the run. */
  robots: {
    /** True when the site root itself was robots-allowed and fetched. */
    rootAllowed: boolean;
    /** Sitemap URLs declared in robots.txt (not the conventional fallback). */
    sitemaps: string[];
  };
}

/**
 * The crawl seam the route runs behind — tests script a fake, the real
 * implementation is the robots-aware bounded crawler (sitemap + internal
 * links). Only public site URLs enter this seam: no merchant-private
 * data rides the crawl path.
 */
export interface ProductInventoryCrawler {
  crawl(siteUrl: string): Promise<InventoryCrawlResult>;
}

/** Every reason the inventory routes can fail with. */
export type ProductInventoryErrorReason =
  | "invalid_request"
  | "not_found"
  | "crawl_robots_disallowed"
  | "crawl_unreachable"
  | "crawl_empty"
  | "internal_error";

export type ProductInventoryErrorBody = {
  error: { reason: ProductInventoryErrorReason; detail: string };
};
