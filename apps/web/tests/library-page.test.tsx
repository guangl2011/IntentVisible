import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

import LibraryPage from "../src/app/(plugin)/plugin/library/page";
import { LocaleProvider } from "../src/lib/plugin/i18n/locale";

/**
 * Intent Library hub (design v1.5 §2.1): the hub renders exactly the six
 * mandated cards — Brand Knowledge, Marketing Map, Site Audit, Buyer Intent
 * Report, Product Landing Pages, Attribution — in that order, with bilingual
 * copy from the dictionary (no hardcoded or mixed-locale strings).
 */

// next/link needs the app-router context react-dom/server cannot mount;
// a plain anchor forwarding className/href/children is the contract the
// page actually relies on.
vi.mock("next/link", () => ({
  default: ({
    href,
    className,
    children,
  }: {
    href: string;
    className?: string;
    children: React.ReactNode;
  }) => createElement("a", { href, className }, children),
}));

const EN_TITLES = [
  "Brand Knowledge",
  "Marketing Map",
  "Site Audit",
  "Buyer Intent Report",
  "Product Landing Pages",
  "Attribution",
];
const EN_HREFS = [
  "/plugin/brand-knowledge",
  "/plugin/marketing-map",
  "/plugin/site-audit",
  "/plugin/intents",
  "/plugin/products",
  "/plugin/attribution",
];
const ZH_TITLES = ["品牌知识", "营销地图", "站点审计", "买家意图报告", "商品落地页", "意图归因"];

function html(locale: "en" | "zh"): string {
  return renderToStaticMarkup(
    createElement(LocaleProvider, {
      initialLocale: locale,
      children: createElement(LibraryPage),
    }),
  );
}

describe("LibraryPage — the six-card hub", () => {
  it("renders exactly six link cards in the mandated order (en)", () => {
    const out = html("en");
    expect(out.match(/iv-link-card/g)?.length).toBe(6);
    expect(out.match(/href="(\/plugin\/[a-z-]+)"/g)).toEqual(
      EN_HREFS.map((href) => `href="${href}"`),
    );
    for (const title of EN_TITLES) {
      expect(out).toContain(title);
    }
  });

  it("renders no leftover non-link or removed cards", () => {
    const out = html("en");
    // The old "Intent correlation model" health card is gone entirely.
    expect(out).not.toContain("Intent correlation model");
    // Every card in the grid is a link card — no static card remains.
    expect(out.match(/iv-module-card/g)?.length).toBe(6);
  });

  it("renders the same six cards fully in Chinese — no mixed-locale titles", () => {
    const out = html("zh");
    expect(out.match(/iv-link-card/g)?.length).toBe(6);
    for (const title of ZH_TITLES) {
      expect(out).toContain(title);
    }
    for (const english of EN_TITLES) {
      expect(out).not.toContain(`>${english}</h3>`);
    }
  });

  it("points the Site Audit card at the initial visibility audit, not the Intent Audit hub", () => {
    const out = html("en");
    // The card opens the §00–§11 GEO audit report page; the Intent Audit
    // hub (readiness/billing) is a separate surface and is not linked here.
    expect(out).toContain('href="/plugin/site-audit"');
    expect(out).not.toContain('href="/plugin/audit"');
    // The description carries the initial-visibility-audit semantics.
    expect(out).toContain("initial AI-search visibility (GEO) audit");
    expect(out).not.toContain("readiness is a heuristic, never a performance guarantee");
  });

  it("carries the same site-audit semantics in Chinese", () => {
    const out = html("zh");
    expect(out).toContain('href="/plugin/site-audit"');
    expect(out).toContain("初始 AI 搜索可见性（GEO）审计");
  });
});
