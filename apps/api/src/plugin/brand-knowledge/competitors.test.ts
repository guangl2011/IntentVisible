/**
 * Competitor-analysis unit tests (site-research 竞品分析, todo_fGiXsAsE):
 * provenance rendering rules, "none recorded" semantics, simulated-candidate
 * parsing, SERP identification, and section insertion. All pure — no I/O,
 * no LLM, no network.
 */

import { describe, expect, it } from "vitest";

import type { OrganicSerpResponse } from "@intentvisible/plugin-logic";

import {
  applyCompetitorSiteExtraction,
  competitorsFromSerp,
  insertCompetitorsSection,
  parseMerchantCompetitors,
  parseSimulatedCandidates,
  renderCompetitorsSection,
  type CompetitorRecord,
} from "./competitors.js";

function merchantRecord(overrides: Partial<CompetitorRecord> = {}): CompetitorRecord {
  return {
    name: "JuiceJack",
    domain: "juicejack.example",
    positioning: null,
    price_range: null,
    key_products: [],
    difference: null,
    evidence: "merchant-provided (KB upload/edit)",
    provenance: "merchant_provided",
    unavailable: null,
    ...overrides,
  };
}

// ── Rendering: provenance rules ─────────────────────────────────────────────

describe("renderCompetitorsSection — provenance rules", () => {
  it("labels merchant_provided records with their upload/edit source", () => {
    const section = renderCompetitorsSection([merchantRecord()]);
    expect(section).toContain("## Competitors");
    expect(section).toContain("**JuiceJack (juicejack.example)**");
    expect(section).toContain("Provenance: merchant_provided — merchant-provided (KB upload/edit)");
    expect(section).toContain("Evidence: merchant-provided (KB upload/edit)");
  });

  it("labels research_derived records with their research evidence", () => {
    const section = renderCompetitorsSection([
      merchantRecord({
        name: "RivalRay",
        domain: "rivalray.example",
        positioning: "Sells 700Wh power stations at $399",
        price_range: "399 USD",
        key_products: ["RivalRay 700"],
        difference: "Cheaper, shorter cycle life",
        evidence: "crawl of https://rivalray.example (snapshot snap_1)",
        provenance: "research_derived",
      }),
    ]);
    expect(section).toContain("Provenance: research_derived — researched from public pages / SERP");
    expect(section).toContain("Positioning: Sells 700Wh power stations at $399");
    expect(section).toContain("Price range: 399 USD");
    expect(section).toContain("Key products: RivalRay 700");
    expect(section).toContain("vs this store: Cheaper, shorter cycle life");
    expect(section).toContain("Evidence: crawl of https://rivalray.example (snapshot snap_1)");
  });

  it("shows the simulated hint on llm_simulated records", () => {
    const section = renderCompetitorsSection([
      merchantRecord({
        name: "GuessBrand",
        domain: null,
        evidence: null,
        difference: "Same category per the model",
        provenance: "llm_simulated",
      }),
    ]);
    expect(section).toContain(
      "Provenance: llm_simulated — SIMULATED: model-inferred candidate, no crawled evidence",
    );
    // The hint is visible in the document, not only in the label.
    expect(section).toContain("SIMULATED");
    // A simulated candidate carries no evidence citation.
    expect(section).not.toContain("Evidence:");
  });

  it("renders an unavailable competitor with its reason and no profile fields", () => {
    const section = renderCompetitorsSection([
      merchantRecord({ unavailable: "fetch_robots_disallowed: robots.txt disallows /" }),
    ]);
    expect(section).toContain("**JuiceJack (juicejack.example)** — unavailable: fetch_robots_disallowed: robots.txt disallows /");
  });

  it("states none recorded when there are no records — never invents", () => {
    const section = renderCompetitorsSection([]);
    expect(section).toBe("## Competitors\n\nnone recorded.");
    expect(section.toLowerCase()).not.toContain("juicejack");
  });
});

// ── Parsing merchant entries ────────────────────────────────────────────────

describe("parseMerchantCompetitors", () => {
  it("parses Name, domain, and Name (domain) forms", () => {
    const records = parseMerchantCompetitors([
      "JuiceJack (juicejack.example)",
      "rivalray.example",
      "Solo Squeeze",
    ]);
    expect(records).toHaveLength(3);
    expect(records[0]).toMatchObject({ name: "JuiceJack", domain: "juicejack.example", provenance: "merchant_provided" });
    expect(records[1]).toMatchObject({ name: "rivalray.example", domain: "rivalray.example", provenance: "merchant_provided" });
    expect(records[2]).toMatchObject({ name: "Solo Squeeze", domain: null, provenance: "merchant_provided" });
  });

  it("deduplicates by name+domain and skips blanks", () => {
    const records = parseMerchantCompetitors([
      "JuiceJack (juicejack.example)",
      "juicejack (juicejack.example)",
      "",
      "   ",
    ]);
    expect(records).toHaveLength(1);
  });
});

// ── SERP identification ─────────────────────────────────────────────────────

function serpResponse(
  keyword: string,
  results: Array<{ position: number; title: string; url: string; snippet: string | null }>,
): OrganicSerpResponse {
  return { items: [{ keyword, results }] };
}

describe("competitorsFromSerp", () => {
  it("derives research_derived records citing the SERP row", () => {
    const records = competitorsFromSerp(
      serpResponse("portable power station", [
        { position: 1, title: "VoltYet", url: "https://voltyet.example/", snippet: null },
        { position: 2, title: "JuiceJack", url: "https://juicejack.example/", snippet: null },
      ]),
      "voltyet.example",
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      name: "juicejack.example",
      domain: "juicejack.example",
      provenance: "research_derived",
      unavailable: null,
    });
    expect(records[0]!.evidence).toContain('organic SERP for "portable power station" (position 2)');
    expect(records[0]!.evidence).toContain("https://juicejack.example/");
  });

  it("excludes the studied store's own domain and dedupes by domain", () => {
    const records = competitorsFromSerp(
      serpResponse("k", [
        { position: 1, title: "self", url: "https://voltyet.example/a", snippet: null },
        { position: 2, title: "rival", url: "https://rival.example/", snippet: null },
        { position: 3, title: "rival again", url: "https://rival.example/other", snippet: null },
      ]),
      "voltyet.example",
    );
    expect(records).toHaveLength(1);
    expect(records[0]!.domain).toBe("rival.example");
  });
});

// ── Competitor page extraction ──────────────────────────────────────────────

describe("applyCompetitorSiteExtraction", () => {
  it("records unavailable on a failed extraction without inventing profile fields", () => {
    const record = applyCompetitorSiteExtraction(merchantRecord(), {
      ok: false,
      reason: "fetch_robots_disallowed",
      detail: "robots.txt disallows /",
    });
    expect(record.unavailable).toBe("fetch_robots_disallowed: robots.txt disallows /");
    expect(record.positioning).toBeNull();
    expect(record.price_range).toBeNull();
    expect(record.key_products).toEqual([]);
    // Identification evidence survives.
    expect(record.evidence).toBe("merchant-provided (KB upload/edit)");
  });

  it("fills only evidence-backed fields from a successful extraction", () => {
    const record = applyCompetitorSiteExtraction(merchantRecord({ name: "juicejack.example" }), {
      ok: true,
      brand: { name: "JuiceJack Co", description: "Cold-pressed juice subscriptions" },
      product: { name: "JuiceJack 300", price: { amount: 249, currency: "USD" } },
      snapshot: { url: "https://juicejack.example/", storage_ref: "snap_abc" },
    });
    expect(record.name).toBe("JuiceJack Co");
    expect(record.positioning).toBe("Cold-pressed juice subscriptions");
    expect(record.price_range).toBe("249 USD");
    expect(record.key_products).toEqual(["JuiceJack 300"]);
    expect(record.evidence).toContain("crawl of https://juicejack.example/");
    expect(record.evidence).toContain("snap_abc");
    expect(record.unavailable).toBeNull();
  });
});

// ── Simulated candidates ────────────────────────────────────────────────────

describe("parseSimulatedCandidates", () => {
  it("parses the Name | domain | why format into llm_simulated records", () => {
    const records = parseSimulatedCandidates(
      "- VoltRival | voltrival.example | same portable power category\n- PlainName | plainname.example |",
    );
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      name: "VoltRival",
      domain: "voltrival.example",
      difference: "same portable power category",
      provenance: "llm_simulated",
      evidence: null,
    });
    expect(records[1]!.difference).toBeNull();
  });

  it("yields an empty list for unparseable output — never a guess-as-fact", () => {
    expect(parseSimulatedCandidates("none")).toEqual([]);
    expect(parseSimulatedCandidates("I would look at market reports.")).toEqual([]);
  });
});

// ── Section insertion ───────────────────────────────────────────────────────

describe("insertCompetitorsSection", () => {
  it("appends the section to a KB without one", () => {
    const result = insertCompetitorsSection("# Brand Profile\n\nBody text.", "## Competitors\n\nnone recorded.");
    expect(result).toBe("# Brand Profile\n\nBody text.\n\n## Competitors\n\nnone recorded.\n");
  });

  it("replaces a model-written Competitors section with the researched one", () => {
    const kb = [
      "# Brand Profile",
      "",
      "Body.",
      "",
      "## Competitors",
      "",
      "- **Hallucinated Corp** — the best!",
      "",
      "## Key Constraints",
      "",
      "Stay small.",
    ].join("\n");
    const result = insertCompetitorsSection(kb, "## Competitors\n\nnone recorded.");
    expect(result).not.toContain("Hallucinated");
    expect(result).toContain("Body.");
    expect(result).toContain("## Competitors\n\nnone recorded.");
    expect(result).toContain("## Key Constraints");
    expect(result).toContain("Stay small.");
  });
});
