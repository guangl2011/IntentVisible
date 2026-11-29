/**
 * Competitor analysis for the Brand Knowledge Competitors section
 * (site-research 竞品分析). Pure logic only — no I/O — so every rule is
 * directly testable:
 *
 * - Identification sources, each carrying its own provenance label:
 *     (a) merchant_provided — competitors the merchant listed in the KB
 *         upload/edit;
 *     (b) llm_simulated — same-category candidates a model infers from the
 *         studied site's positioning, with no crawled evidence behind them;
 *     (c) research_derived — SERP evidence (who ranks for the core
 *         keywords) and robots-aware competitor-page crawls.
 * - Rendering: the KB's `## Competitors` section is built HERE, not by the
 *   generation LLM, so provenance labels and the simulated marker are
 *   structural guarantees, not prompt instructions. An empty record list
 *   renders "none recorded" — a missing section is never fabricated into
 *   facts, and unproven guesses never render as facts.
 */

import type { OrganicSerpResponse } from "@intentvisible/plugin-logic";

/** Where a competitor record's identity and claims come from. */
export const COMPETITOR_PROVENANCES = [
  "merchant_provided",
  "research_derived",
  "llm_simulated",
] as const;
export type CompetitorProvenance = (typeof COMPETITOR_PROVENANCES)[number];

export interface CompetitorRecord {
  name: string;
  domain: string | null;
  /** One-line positioning, only when evidence supports it. */
  positioning: string | null;
  /** Price range, only when evidence (a crawled price, a SERP snippet) shows it. */
  price_range: string | null;
  /** Key products, only when evidence shows them. */
  key_products: string[];
  /** How this competitor differs from the studied store, when evidenced. */
  difference: string | null;
  /** Evidence citation: crawl snapshot URL+ref, SERP row, or upload source. */
  evidence: string | null;
  provenance: CompetitorProvenance;
  /**
   * Set when the competitor's public site could not be researched (robots
   * denial, unreachable). The reason is recorded — never replaced by
   * invented profile content. A competitor whose site could not be fetched
   * stays in the section with its identification evidence only.
   */
  unavailable: string | null;
}

/** Competitor inputs a generate request may carry; all fields optional. */
export interface CompetitorResearchOptions {
  /** (a) Merchant-listed competitors: "Name", "domain", or "Name (domain)". */
  merchant_provided?: readonly string[];
  /**
   * (c) Core keywords for SERP identification — who ranks for these today.
   * Without keywords (or without a SERP client) this source is skipped;
   * keywords are never invented on the caller's behalf.
   */
  serp_keywords?: readonly string[];
  /** (b) Ask the model for same-category candidates (labeled llm_simulated). */
  infer_candidates?: boolean;
}

/** The seam the real TregNativeSerpClient satisfies; tests script a fake. */
export interface CompetitorSerpClient {
  fetchSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse>;
}

/**
 * Cap on SERP-derived candidates per generation. The relay returns up to
 * 10 results per keyword; without a bound a broad keyword list would flood
 * the section with weakly-relevant domains.
 */
export const SERP_COMPETITOR_CAP = 10;

/** Strips a URL/host down to its registrable-ish domain for comparison. */
export function domainFromHost(host: string): string {
  return host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

/**
 * (a) Merchant-provided competitor entries. Accepted forms: "Name",
 * "domain.tld", "Name (domain.tld)", "Name — domain.tld". These are the
 * merchant's own words about who they compete with — identity is
 * merchant_provided, and nothing is added without evidence.
 */
export function parseMerchantCompetitors(entries: readonly string[]): CompetitorRecord[] {
  const seen = new Set<string>();
  const records: CompetitorRecord[] = [];
  for (const raw of entries) {
    const entry = raw.trim();
    if (entry.length === 0) {
      continue;
    }
    // "Name (domain)" / "Name (https://domain)" / "Name - domain"
    const parenMatch = entry.match(/^(.*?)[\s]*[(\[]([^\])]+)[)\]]$/);
    const dashMatch = entry.match(/^(.*?)\s+[—–-]\s+(\S+)$/);
    const match = parenMatch ?? dashMatch;
    const name = (match ? (match[1] ?? "") : entry).trim();
    const domainRaw = match ? (match[2] ?? "").trim() : "";
    // A bare domain entry ("rivalray.example") is both name and domain.
    const looksLikeDomain = !match && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(entry);
    const resolvedDomain = looksLikeDomain ? entry : domainRaw;
    const domain = resolvedDomain.length > 0 ? domainFromHost(resolvedDomain) : null;
    const key = `${name.toLowerCase()}|${domain ?? ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    records.push({
      name: name.length > 0 ? name : (domain ?? entry),
      domain,
      positioning: null,
      price_range: null,
      key_products: [],
      difference: null,
      evidence: "merchant-provided (KB upload/edit)",
      provenance: "merchant_provided",
      unavailable: null,
    });
  }
  return records;
}

/**
 * (c) SERP-derived competitor candidates: the distinct ranking domains that
 * are not the studied store itself. Every field beyond the ranking row
 * stays empty — a ranking position is evidence of who ranks, not of what
 * they sell. Provenance is research_derived with the SERP row cited.
 */
export function competitorsFromSerp(
  serp: OrganicSerpResponse,
  ownDomain: string,
): CompetitorRecord[] {
  const own = domainFromHost(ownDomain);
  const byDomain = new Map<string, CompetitorRecord>();
  for (const item of serp.items) {
    for (const row of item.results) {
      const domain = domainFromHost(hostOf(row.url));
      if (domain.length === 0 || domain === own) {
        continue;
      }
      const existing = byDomain.get(domain);
      if (existing) {
        continue; // first (highest) ranking row for a domain wins
      }
      byDomain.set(domain, {
        name: domain,
        domain,
        positioning: null,
        price_range: null,
        key_products: [],
        difference: null,
        evidence: `organic SERP for "${item.keyword}" (position ${row.position}): ${row.url}`,
        provenance: "research_derived",
        unavailable: null,
      });
      if (byDomain.size >= SERP_COMPETITOR_CAP) {
        return [...byDomain.values()];
      }
    }
  }
  return [...byDomain.values()];
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Minimal structural shape the pipeline needs from a competitor-page
 * extraction — the url-extractor's AnalyzeSuccess reduced to the fields a
 * competitor profile can cite. Kept structural (not the class type) so
 * this module stays decoupled from the crawler's full surface.
 */
export interface CompetitorSiteExtraction {
  ok: boolean;
  reason?: string;
  detail?: string;
  brand?: { name: string; description?: string; domain?: string } | null;
  product?: {
    name?: string | null;
    price?: { amount: number; currency: string } | null;
  } | null;
  snapshot?: { url: string; storage_ref: string } | null;
}

/**
 * Fills a record's evidence-backed fields from a robots-aware competitor
 * homepage/product-page extraction. Only what the extraction actually
 * carries is written; a denied or unreachable site records unavailable —
 * identification evidence (merchant list, SERP row) survives, profile
 * fields stay empty, nothing is invented.
 */
export function applyCompetitorSiteExtraction(
  record: CompetitorRecord,
  extraction: CompetitorSiteExtraction,
): CompetitorRecord {
  if (!extraction.ok) {
    return {
      ...record,
      unavailable: extraction.reason
        ? `${extraction.reason}: ${extraction.detail ?? ""}`.trimEnd()
        : "unreachable",
      // A failed fetch yields no profile evidence — drop nothing, add nothing.
      evidence: record.evidence,
    };
  }
  const product = extraction.product ?? null;
  const price = product?.price ?? null;
  return {
    ...record,
    name: extraction.brand?.name ?? record.name,
    positioning: extraction.brand?.description ?? record.positioning,
    price_range: price ? `${price.amount} ${price.currency}` : record.price_range,
    key_products: product?.name ? [product.name] : record.key_products,
    // Cite the crawl on top of the identification evidence (merchant list
    // or SERP row) — the provenance chain keeps every link.
    evidence: extraction.snapshot
      ? `${record.evidence ? `${record.evidence}; ` : ""}crawl of ${extraction.snapshot.url} (snapshot ${extraction.snapshot.storage_ref})`
      : record.evidence,
    unavailable: null,
  };
}

/** Provenance labels as they appear in the rendered KB document. */
const PROVENANCE_LABELS: Record<CompetitorProvenance, string> = {
  merchant_provided: "merchant_provided — merchant-provided (KB upload/edit)",
  research_derived: "research_derived — researched from public pages / SERP",
  llm_simulated: "llm_simulated — SIMULATED: model-inferred candidate, no crawled evidence",
};

function renderRecord(record: CompetitorRecord): string {
  const lines: string[] = [];
  // A domain-named record (SERP-derived, uncrawled) reads "name (domain)";
  // when the name IS the domain, say it once.
  const identity =
    record.domain !== null && record.name.toLowerCase() !== record.domain.toLowerCase()
      ? `${record.name} (${record.domain})`
      : record.name;
  if (record.unavailable !== null) {
    lines.push(`- **${identity}** — unavailable: ${record.unavailable}`);
  } else {
    lines.push(`- **${identity}**`);
  }
  if (record.positioning !== null) {
    lines.push(`  - Positioning: ${record.positioning}`);
  }
  if (record.price_range !== null) {
    lines.push(`  - Price range: ${record.price_range}`);
  }
  if (record.key_products.length > 0) {
    lines.push(`  - Key products: ${record.key_products.join(", ")}`);
  }
  if (record.difference !== null) {
    lines.push(`  - vs this store: ${record.difference}`);
  }
  lines.push(`  - Provenance: ${PROVENANCE_LABELS[record.provenance]}`);
  if (record.evidence !== null) {
    lines.push(`  - Evidence: ${record.evidence}`);
  }
  return lines.join("\n");
}

/**
 * Renders the `## Competitors` section. With no records the section says
 * "none recorded" — the absence is stated, never papered over with
 * plausible-sounding competitor claims.
 */
export function renderCompetitorsSection(records: readonly CompetitorRecord[]): string {
  if (records.length === 0) {
    return "## Competitors\n\nnone recorded.";
  }
  return `## Competitors\n\n${records.map(renderRecord).join("\n")}`;
}

const COMPETITORS_HEADING = /^## Competitors\s*$/m;

/**
 * Inserts the rendered Competitors section into a KB document: replaces a
 * section the generation LLM may have written (competitor claims rendered
 * by the model would carry no structural provenance), appends otherwise.
 */
export function insertCompetitorsSection(markdown: string, section: string): string {
  if (COMPETITORS_HEADING.test(markdown)) {
    const start = markdown.search(COMPETITORS_HEADING);
    const afterHeading = markdown.indexOf("\n", start) + 1;
    // The section runs to the next same-or-higher-level heading, or EOF.
    const rest = markdown.slice(afterHeading);
    const nextHeading = rest.search(/^#{1,2}\s/m);
    const end = nextHeading === -1 ? markdown.length : afterHeading + nextHeading;
    return `${markdown.slice(0, start).trimEnd()}\n\n${section}\n\n${markdown.slice(end).trimStart()}`.trimEnd() + "\n";
  }
  return `${markdown.trimEnd()}\n\n${section}\n`;
}

/**
 * (b) Parses the candidate-inference LLM output into llm_simulated records.
 * Expected shape, one candidate per line:
 *   - Name | domain | why it competes
 * Lenient by design: lines that do not parse are skipped, and unparseable
 * output yields an empty list — a model's guess is a labeled candidate,
 * never a silent fabrication.
 */
export function parseSimulatedCandidates(text: string): CompetitorRecord[] {
  const records: CompetitorRecord[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^[-*]\s*/, "");
    if (line.length === 0) {
      continue;
    }
    const parts = line.split("|").map((part) => part.trim());
    if (parts.length < 2 || parts[0]!.length === 0) {
      continue;
    }
    const name = parts[0]!;
    const domain = parts[1]!.length > 0 ? domainFromHost(parts[1]!) : null;
    records.push({
      name,
      domain: domain && domain.length > 0 ? domain : null,
      positioning: null,
      price_range: null,
      key_products: [],
      difference: parts[2] && parts[2].length > 0 ? parts[2] : null,
      // The candidate IS the model's inference — there is no crawled
      // evidence behind it, and none may be claimed.
      evidence: null,
      provenance: "llm_simulated",
      unavailable: null,
    });
  }
  return records;
}
