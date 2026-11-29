/**
 * The robots-aware bounded inventory crawler (task todo_XHxuMtD9,
 * Deliverable 1). Discovers candidate landing pages through sitemap files
 * (robots.txt Sitemap: lines, then conventional locations, one level of
 * sitemap-index expansion) plus same-host internal-link discovery from
 * every fetched page — never a hardcoded /products/ glob.
 *
 * Every fetch goes through the same robots gate and per-domain rate cap
 * the url-extractor crawl uses; a denial is recorded, never worked
 * around. The run is bounded (page and sitemap caps) and reads only the
 * site's public pages — the public-intel boundary stays intact because
 * only the public site URL enters this path.
 */

import { DomainRateLimiter } from "@intentvisible/url-extractor";
import { HttpRobotsGate, type RobotsGate } from "@intentvisible/url-extractor";
import { extractLinks, urlKey } from "@intentvisible/url-extractor";
import type { Clock, FetchLike } from "@intentvisible/url-extractor";

import type { CrawledPage, InventoryCrawlResult, ProductInventoryCrawler } from "./types.js";

export interface InventoryCrawlerOptions {
  /** Maximum pages fetched per run (sitemap files included). */
  maxPages: number;
  /** Maximum sitemap files read per run (index children share this budget). */
  maxSitemaps: number;
  /** Per-domain politeness floor; robots.txt Crawl-delay may raise it. */
  minRequestIntervalMs: number;
  /** Per-request abort timeout. */
  timeoutMs: number;
  userAgent: string;
}

export const DEFAULT_INVENTORY_CRAWLER_OPTIONS: InventoryCrawlerOptions = {
  maxPages: 50,
  maxSitemaps: 5,
  minRequestIntervalMs: 1000,
  timeoutMs: 15000,
  userAgent: "IntentVisibleBot/0.1 (+https://github.com/guangl2011/IntentVisible)",
};

export interface InventoryCrawlerDeps {
  clock: Clock;
  fetchImpl: FetchLike;
}

/** Extracts every `<loc>` entry from a sitemap or sitemap-index document. */
export function extractSitemapLocs(sitemapXml: string): string[] {
  const locs: string[] = [];
  for (const match of sitemapXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    locs.push(match[1]!.trim());
  }
  return locs;
}

/** True when a sitemap document is an index of other sitemaps. */
export function isSitemapIndex(sitemapXml: string): boolean {
  return /<sitemapindex[\s>]/i.test(sitemapXml);
}

/**
 * The real crawler. Composition mirrors UrlFetcher: robots gate + rate
 * limiter + injectable fetch — but it owns the discovery strategy
 * (sitemap first, then internal links) and captures response headers,
 * which platform detection reads as evidence.
 */
export class RobotsAwareInventoryCrawler implements ProductInventoryCrawler {
  private readonly options: InventoryCrawlerOptions;
  private readonly clock: Clock;
  private readonly fetchImpl: FetchLike;
  private readonly robotsGate: RobotsGate;
  private readonly limiter: DomainRateLimiter;

  constructor(options: Partial<InventoryCrawlerOptions>, deps: InventoryCrawlerDeps, robotsGate?: RobotsGate) {
    this.options = { ...DEFAULT_INVENTORY_CRAWLER_OPTIONS, ...options };
    this.clock = deps.clock;
    this.fetchImpl = deps.fetchImpl;
    this.robotsGate = robotsGate ?? new HttpRobotsGate({
      fetchImpl: deps.fetchImpl,
      timeoutMs: this.options.timeoutMs,
      userAgent: this.options.userAgent,
    });
    this.limiter = new DomainRateLimiter(deps.clock);
  }

  /** One gated, rate-capped fetch carrying the platform-evidence headers out. */
  private async fetchPage(url: string): Promise<
    | { ok: true; page: CrawledPage }
    | { ok: false; reason: string; detail: string }
  > {
    const decision = await this.robotsGate.check(url);
    if (!decision.allowed) {
      return { ok: false, reason: "fetch_robots_disallowed", detail: decision.detail };
    }
    const hostKey = new URL(url).host;
    const intervalMs = Math.max(
      this.options.minRequestIntervalMs,
      (decision.crawlDelaySeconds ?? 0) * 1000,
    );
    await this.limiter.acquire(hostKey, intervalMs);
    try {
      const response = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(this.options.timeoutMs),
        headers: {
          "user-agent": this.options.userAgent,
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5,application/xml,text/xml",
        },
        redirect: "follow",
      });
      if (!response.ok) {
        return { ok: false, reason: "fetch_unreachable", detail: `HTTP ${response.status}` };
      }
      const headers: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        headers[name.toLowerCase()] = value;
      });
      return {
        ok: true,
        page: {
          url: response.url || url,
          headers,
          rawHtml: await response.text(),
          discoveredBy: "seed",
          sitemapSource: null,
        },
      };
    } catch (error) {
      return {
        ok: false,
        reason: "fetch_unreachable",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Discovers candidate pages: robots.txt sitemap declarations (fallback
   * /sitemap.xml), one index level, then a bounded frontier of sitemap
   * URLs and same-host internal links starting from the site root.
   */
  async crawl(siteUrl: string): Promise<InventoryCrawlResult> {
    const origin = new URL(siteUrl).origin;
    const failures: InventoryCrawlResult["failures"] = [];
    const pages: CrawledPage[] = [];
    const seen = new Set<string>();
    let fetchBudget = this.options.maxPages;

    // ── Sitemap discovery ────────────────────────────────────────────────
    const sitemapCandidates: string[] = [];
    const declaredSitemaps: string[] = [];
    const robots = await this.fetchPage(`${origin}/robots.txt`);
    if (robots.ok) {
      for (const line of robots.page.rawHtml.split("\n")) {
        const match = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
        if (match !== null) {
          sitemapCandidates.push(match[1]!);
          declaredSitemaps.push(match[1]!);
        }
      }
    } else {
      failures.push({ url: `${origin}/robots.txt`, reason: robots.reason, detail: robots.detail });
    }
    if (sitemapCandidates.length === 0) {
      sitemapCandidates.push(`${origin}/sitemap.xml`);
    }

    const sitemapQueue = sitemapCandidates.slice(0, this.options.maxSitemaps);
    const listedProductUrls: Array<{ url: string; sitemapSource: string }> = [];
    const otherSitemapUrls: Array<{ url: string; sitemapSource: string }> = [];
    let sitemapReads = 0;
    while (sitemapQueue.length > 0 && sitemapReads < this.options.maxSitemaps) {
      const sitemapUrl = sitemapQueue.shift();
      if (sitemapUrl === undefined) {
        break;
      }
      sitemapReads += 1;
      seen.add(urlKey(sitemapUrl).toLowerCase());
      if (fetchBudget <= 0) {
        break;
      }
      const outcome = await this.fetchPage(sitemapUrl);
      if (!outcome.ok) {
        failures.push({ url: sitemapUrl, reason: outcome.reason, detail: outcome.detail });
        continue;
      }
      fetchBudget -= 1;
      const xml = outcome.page.rawHtml;
      if (isSitemapIndex(xml)) {
        // One level of index expansion, still inside the sitemap budget.
        for (const child of extractSitemapLocs(xml).slice(0, this.options.maxSitemaps - sitemapReads)) {
          sitemapQueue.push(child);
        }
        continue;
      }
      // A products sitemap section — the merchant declaring "these are the
      // product pages" (sitemap_products_1.xml on Shopify, product-sitemap
      // on WooCommerce). Its <loc> entries are catalog URLs.
      const isProductSitemap = /product/i.test(sitemapUrl);
      for (const loc of extractSitemapLocs(xml)) {
        if (isProductSitemap) {
          listedProductUrls.push({ url: loc, sitemapSource: sitemapUrl });
        } else {
          // Non-product sitemap sections still list real pages — they join
          // the frontier as candidates and are classified conservatively.
          otherSitemapUrls.push({ url: loc, sitemapSource: sitemapUrl });
        }
      }
    }

    // Sitemap-listed product-section URLs join the frontier first — the
    // merchant's own declaration of its catalog beats link heuristics.
    const frontier: Array<{ url: string; discoveredBy: CrawledPage["discoveredBy"]; sitemapSource: string | null }> =
      listedProductUrls
        .slice(0, this.options.maxPages)
        .map((entry) => ({ url: entry.url, discoveredBy: "sitemap" as const, sitemapSource: entry.sitemapSource }));
    // The seed root anchors internal-link discovery.
    frontier.push({ url: origin, discoveredBy: "seed", sitemapSource: null });
    // Non-product sitemap URLs follow the seed, still bounded by the budget.
    for (const entry of otherSitemapUrls) {
      frontier.push({ url: entry.url, discoveredBy: "sitemap", sitemapSource: entry.sitemapSource });
    }

    const linkFrontier: Array<{ url: string; discoveredBy: CrawledPage["discoveredBy"]; sitemapSource: string | null }> = [];
    const visited = new Set<string>();

    while (frontier.length > 0 || linkFrontier.length > 0) {
      const next = frontier.shift() ?? linkFrontier.shift();
      if (next === undefined) {
        break;
      }
      const key = urlKey(next.url).toLowerCase();
      if (visited.has(key)) {
        continue;
      }
      visited.add(key);
      if (fetchBudget <= 0) {
        break;
      }
      const outcome = await this.fetchPage(next.url);
      if (!outcome.ok) {
        failures.push({ url: next.url, reason: outcome.reason, detail: outcome.detail });
        continue;
      }
      pages.push({
        ...outcome.page,
        discoveredBy: next.discoveredBy,
        sitemapSource: next.sitemapSource,
      });
      fetchBudget -= 1;
      if (next.discoveredBy !== "sitemap") {
        // Sitemap pages are leaf evidence; expand links only from the
        // seed and internally-discovered pages, bounded same-host.
        for (const link of extractLinks(outcome.page.rawHtml, outcome.page.url)) {
          const linkKey = urlKey(link).toLowerCase();
          if (!visited.has(linkKey) && !seen.has(linkKey)) {
            linkFrontier.push({ url: link, discoveredBy: "internal_link", sitemapSource: null });
            seen.add(linkKey);
          }
        }
      }
    }

    return {
      siteUrl,
      pages,
      failures,
      robots: {
        // The seed root anchors the whole inventory — whether it was
        // robots-allowed is the permission trail's headline fact.
        rootAllowed: pages.some((page) => page.url === origin),
        sitemaps: declaredSitemaps,
      },
    };
  }
}
