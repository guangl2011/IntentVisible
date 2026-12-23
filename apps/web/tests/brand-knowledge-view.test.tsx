import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  BrandKnowledgeView,
  validateKbUpload,
} from "../src/app/(plugin)/plugin/components/brand-knowledge-view";
import { MarkdownPreview } from "../src/app/(plugin)/plugin/components/markdown-preview";
import { dictionaryFor } from "../src/lib/plugin/i18n/dictionary";
import type { BrandKnowledgeStateResponse } from "../src/lib/plugin/types";

/**
 * Brand Knowledge page states, rendered with react-dom/server: no DOM,
 * no network — the client data path enters at the props boundary with
 * the same wire shape the API serves (GET /v1/plugin/brand-knowledge).
 * Red lines asserted here: provenance on every version, data_mode shown,
 * typed failures surfaced (never silent), and the downstream chain link
 * to the Marketing Map.
 */

const t = dictionaryFor("en");

const MISSING: BrandKnowledgeStateResponse = {
  shop_id: "shop_solix_demo",
  status: "missing",
  provenance: null,
  kb: null,
  markdown: null,
  job: null,
};

const GENERATED: BrandKnowledgeStateResponse = {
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
  markdown: [
    "# Brand Profile",
    "Solix Demo — portable power stations for camping and home backup.",
    "",
    "## Audiences",
    "- RV boondocker — runs a 12V fridge off a portable power station (evidence: https://solix-demo.example.com/s2000).",
  ].join("\n"),
  job: null,
};

const UPLOADED: BrandKnowledgeStateResponse = {
  ...GENERATED,
  provenance: "user_uploaded",
  kb: { ...GENERATED.kb!, provenance: "user_uploaded", source: "brand-knowledge.md", version: 4 },
};

const RUNNING: BrandKnowledgeStateResponse = {
  shop_id: "shop_solix_demo",
  status: "generating",
  provenance: null,
  kb: null,
  markdown: null,
  job: { job_id: "job_1", status: "fetching", error: null },
};

const FAILED: BrandKnowledgeStateResponse = {
  shop_id: "shop_solix_demo",
  status: "missing",
  provenance: null,
  kb: null,
  markdown: null,
  job: {
    job_id: "job_1",
    status: "failed",
    error: { reason: "fetch_unreachable", detail: "the crawler could not reach the store's public pages" },
  },
};

function ok(state: BrandKnowledgeStateResponse) {
  return { ok: true as const, data: { state, dataSource: "fixtures" as const } };
}

const noopProps = {
  generating: false,
  generateError: null,
  onGenerate: () => {},
  uploading: false,
  uploadError: null,
  onUpload: () => Promise.resolve(true),
  resetting: false,
  resetMessage: null,
  onReset: () => {},
};

describe("BrandKnowledgeView", () => {
  it("empty / no KB: honest empty state with the why and a Generate action", () => {
    const html = renderToStaticMarkup(<BrandKnowledgeView {...noopProps} loaded={ok(MISSING)} t={t} />);
    expect(html).toContain("No knowledge base yet");
    expect(html).toContain("never invented");
    expect(html).toContain("Generate from site research");
    expect(html).toContain("robots-aware");
  });

  it("job running: shows the research job state, never a silent blank", () => {
    const html = renderToStaticMarkup(<BrandKnowledgeView {...noopProps} loaded={ok(RUNNING)} t={t} />);
    expect(html).toContain("Researching…");
    expect(html).toContain("fetching (robots-aware crawl)");
  });

  it("generated KB: version, provenance, source, char count, data mode, markdown preview", () => {
    const html = renderToStaticMarkup(<BrandKnowledgeView {...noopProps} loaded={ok(GENERATED)} t={t} />);
    expect(html).toContain("KB v3");
    expect(html).toContain("generated_from_site");
    expect(html).toContain("solix-demo.myshopify.com");
    expect(html).toContain("4812");
    // FIX-6: the honest served label is the data source, never a guessed
    // data_mode (the brand-knowledge routes send no data_mode header).
    expect(html).toContain("Data source: <span class=\"mono\" data-testid=\"kb-data-source\">fixtures</span>");
    expect(html).toContain("RV boondocker");
    expect(html).toContain("Re-run site research");
  });

  it("uploaded KB: provenance user_uploaded with the upload's source filename", () => {
    const html = renderToStaticMarkup(<BrandKnowledgeView {...noopProps} loaded={ok(UPLOADED)} t={t} />);
    expect(html).toContain("KB v4");
    expect(html).toContain("user_uploaded");
    expect(html).toContain("brand-knowledge.md");
  });

  it("typed job failure surfaces the reason — never silent", () => {
    const html = renderToStaticMarkup(<BrandKnowledgeView {...noopProps} loaded={ok(FAILED)} t={t} />);
    expect(html).toContain("Research failed");
    // The typed reason renders through the dictionary's per-reason mapping
    // (static markup escapes the apostrophe, so assert the escape-free tail).
    expect(html).toContain("the job failed typed, nothing was written");
    expect(html).toContain("fetch_unreachable");
  });

  it("chain visibility: links downstream to the Marketing Map", () => {
    const html = renderToStaticMarkup(<BrandKnowledgeView {...noopProps} loaded={ok(GENERATED)} t={t} />);
    expect(html).toContain("Generate Marketing Map from this KB");
    expect(html).toContain('href="/plugin/marketing-map"');
  });

  it("carries the data-blind-spot footer like every other plugin page", () => {
    const html = renderToStaticMarkup(<BrandKnowledgeView {...noopProps} loaded={ok(GENERATED)} t={t} />);
    expect(html).toContain("Data blind spots");
  });

  it("action errors render in place, next to the action that failed", () => {
    const html = renderToStaticMarkup(
      <BrandKnowledgeView
        {...noopProps}
        loaded={ok(GENERATED)}
        generateError="generation_in_progress: a job is already running"
        t={t}
      />,
    );
    expect(html).toContain("a job is already running");
  });
});

describe("validateKbUpload — the client mirror of the API's UploadBodySchema", () => {
  it("accepts a markdown file under the cap", () => {
    expect(validateKbUpload("kb.md", "# Brand Profile\nReal content.")).toBeNull();
    expect(validateKbUpload("KB.MARKDOWN", "content")).toBeNull();
    expect(validateKbUpload("notes.txt", "content")).toBeNull();
  });

  it("rejects wrong extensions, oversize content, and empty content", () => {
    expect(validateKbUpload("kb.pdf", "content")).toBe("extension");
    expect(validateKbUpload("kb", "content")).toBe("extension");
    expect(validateKbUpload("kb.md", "x".repeat(256 * 1024 + 1))).toBe("tooLarge");
    expect(validateKbUpload("kb.md", "   \n  ")).toBe("empty");
  });
});

describe("MarkdownPreview — the KB's read-only rendering", () => {
  it("renders headings, lists, bold, and evidence links as elements", () => {
    const html = renderToStaticMarkup(
      <MarkdownPreview markdown={"# Brand Profile\n\n- **Verified** capacity — *runtime math* (evidence: https://example.com/s2000)"} />,
    );
    expect(html).toContain("<h2>Brand Profile</h2>");
    expect(html).toContain("<strong>Verified</strong>");
    expect(html).toContain("<em>runtime math</em>");
    expect(html).toContain('<a href="https://example.com/s2000">');
    expect(html).toContain("<li>");
  });

  it("never injects KB content as markup — angle brackets render as text", () => {
    const html = renderToStaticMarkup(<MarkdownPreview markdown={'# Heading\n\n<script>alert("x")</script>'} />);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
