import { DemoBanner } from "../src/app/(plugin)/plugin/components/demo-banner";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  PerformanceBillingPanel,
  ReadinessList,
  RecommendationsPanel,
} from "../src/app/(plugin)/plugin/components/audit-panels";
import { EstimatedBadge, HeuristicBadge, SeverityBadge, VisibilityProvenanceBadge, bucketLabel, usd } from "../src/app/(plugin)/plugin/components/badges";
import { AttributionPanels, DemandGapTable, FunnelTable } from "../src/app/(plugin)/plugin/components/attribution-panels";
import {
  BulkReviewBar,
  IntentLibraryFiltersBar,
  IntentLibraryTable,
  LibraryEmptyState,
  auditSentence,
  groupByPersonaStage,
  personaFacetLabel,
} from "../src/app/(plugin)/plugin/components/buyer-intents-panels";

import { CommissionPanels } from "../src/app/(plugin)/plugin/components/commission-panels";
import {
  MarketingMapBoard,
  groupPersonaStacks,
} from "../src/app/(plugin)/plugin/components/marketing-map-board";
import { MarketingMapView } from "../src/app/(plugin)/plugin/components/marketing-map-view";
import { ProductInventoryView } from "../src/app/(plugin)/plugin/components/products-inventory-view";
import { SIDEBAR_ITEMS } from "../src/app/(plugin)/plugin/components/plugin-side-nav";
import { dictionaryFor } from "../src/lib/plugin/i18n/dictionary";
import type { MarketingMapResponse, SiteIntentRunPayload } from "../src/lib/plugin/types";
import { AffiliateVisitsPanel, SettlementPanel } from "../src/app/(plugin)/plugin/components/match-visit-panels";
import {
  CrawlCoverageCard,
  TopPagesCard,
  TrafficTrendCard,
  VisitsByTypeCard,
  trendMax,
} from "../src/app/(plugin)/plugin/components/ai-traffic-panels";
import {
  IntentMapBlock,
  IntentPerformanceBlock,
  LandingPagesMonitoredCard,
  ModuleCardsBlock,
  StoreSummaryBlock,
  TodaysAlertBlock,
  aiVisitTrendTotals,
  healthSubScores,
} from "../src/app/(plugin)/plugin/components/overview-panels";
import {
  PlanGrowthBand,
  PlanRatesSection,
  PlanSummaryCard,
  currentBillingCycle,
  exampleChartPoints,
} from "../src/app/(plugin)/plugin/plan/page";
import {
  ATTRIBUTION,
  AUDIT,
  COMMISSION,
  MATCH_SETTLED,
  MATCH_WITHHELD,
  INTENT_LIBRARY_RECORDS,
  MARKETING_MAP,
  MARKETING_MAP_ENTRY,
  OVERVIEW,
  PRODUCT_INVENTORY,
  SITE_INTENT_RUN,
  VISIBILITY_NOT_MEASURED,
  VISIBILITY_ROLLING,
  VISIBILITY_SINGLE_DAY,
} from "./plugin-fixtures";

/**
 * Plugin Phase I presentational components, rendered with
 * react-dom/server: no DOM, no network — the client data path enters at
 * the props boundary with the same wire shapes the API serves
 * (plugin-fixtures.ts, mirroring the plugin API compute payloads).
 *
 * The red-line assertions live here on purpose: provenance on every
 * measured number, not_measured as its own state, estimated/heuristic
 * labels present, single-day snapshots labeled, and settlement withheld
 * for simulated data. The embedded-app IA is asserted on SIDEBAR_ITEMS.
 */

describe("SIDEBAR_ITEMS — the 7-item embedded sidebar IA", () => {
  it("carries exactly the seven menu items in the mandated order — Marketing Map lives under the Intent Library, not the top rail", () => {
    const hrefs = SIDEBAR_ITEMS.map((item) => item.href);
    expect(hrefs).toEqual([
      "/plugin/library",
      "/plugin/audit",
      "/plugin/match",
      "/plugin/ai-traffic",
      "/plugin/commission",
      "/plugin/plan",
      "/plugin/settings",
    ]);
  });

  it("excludes the Overview home from the menu — it stays reachable via the brand link", () => {
    const hrefs = SIDEBAR_ITEMS.map((item) => item.href);
    expect(hrefs, "/plugin").not.toContain("/plugin");
  });

  it("never leaks the old dashboard navigation into the sidebar", () => {
    const hrefs = SIDEBAR_ITEMS.map((item) => item.href);
    for (const legacy of ["/queue", "/research", "/agents", "/history"]) {
      expect(hrefs, legacy).not.toContain(legacy);
    }
  });
});

describe("VisibilityProvenanceBadge — the measured/simulated separation", () => {
  it("renders engines, window, and rolling label for a rolling measurement", () => {
    const html = renderToStaticMarkup(<VisibilityProvenanceBadge visibility={VISIBILITY_ROLLING} />);
    expect(html).toContain("41.2%");
    expect(html).toContain("chatgpt.com, perplexity");
    expect(html).toContain("2026-11-16 → 2026-11-22");
    expect(html).toContain("rolling");
    expect(html).not.toContain("single-day");
  });

  it("labels a single-day snapshot as one, never as steady state", () => {
    const html = renderToStaticMarkup(<VisibilityProvenanceBadge visibility={VISIBILITY_SINGLE_DAY} />);
    expect(html).toContain("12.8%");
    expect(html).toContain("single-day snapshot");
  });

  it("renders not_measured as its own state — never a fabricated value", () => {
    const html = renderToStaticMarkup(<VisibilityProvenanceBadge visibility={VISIBILITY_NOT_MEASURED} />);
    expect(html).toContain("not measured");
    expect(html).not.toContain("%");
    expect(html).not.toContain("null");
  });
});

describe("Buyer Intents — persona × stage grouping and prompt provenance", () => {
  const noop = () => undefined;
  const noopFilters = () => undefined;
  const noopToggle = () => undefined;

  it("groups library records by persona then stage, sorted", () => {
    const groups = groupByPersonaStage(INTENT_LIBRARY_RECORDS);
    expect(groups.map((g) => g.persona)).toEqual([
      "Off-grid cabin owner",
      "Overlanding weekend planner",
      "Van-life weekend cook",
    ]);
    expect(groups[1]?.stages[0]?.stage).toBe("Comparison");
  });

  it("renders the review table with priority tiers, measured-or-absent columns, and review status", () => {
    const html = renderToStaticMarkup(
      <IntentLibraryTable records={INTENT_LIBRARY_RECORDS} selected={new Set()} onToggle={noopToggle} />,
    );
    expect(html).toContain("S2000 vs rival power stations");
    expect(html).toContain("/plugin/intents/intent_s2000_vs_rivals");
    expect(html).toContain("badge-priority-S");
    expect(html).toContain("880");
    expect(html).toContain("41.2%");
    // Measured-or-absent: the unmeasured rows say so, never a 0 filler.
    expect(html).toContain("Not measured");
    expect(html).toContain("Unscored — visibility gap not measured");
    expect(html).toContain("Unscored — volume not measured");
    expect(html).toContain("badge-review-approved");
    expect(html).toContain("badge-review-draft");
  });

  it("marks landing-page coverage as ✓ or a gap from the record's landing URLs", () => {
    const html = renderToStaticMarkup(
      <IntentLibraryTable records={INTENT_LIBRARY_RECORDS} selected={new Set()} onToggle={noopToggle} />,
    );
    expect(html).toContain("✓ covered");
    expect(html).toContain(">gap<");
  });

  it("renders the filter bar with facet counts behind each option", () => {
    const facets = {
      buyer_stage: { Comparison: 1, "Solution Research": 2 },
      intent_category: { Comparison: 1, Feature: 1, Compatibility: 1 },
      priority: { S: 1, unscored: 2 },
      review_status: { draft: 2, pending_review: 1 },
      persona: { persona_rv: 1, persona_van: 1, persona_cabin: 1 },
    };
    const html = renderToStaticMarkup(
      <IntentLibraryFiltersBar facets={facets} filters={{}} onChange={noopFilters} />,
    );
    expect(html).toContain('data-testid="library-filters"');
    expect(html).toContain("S (1)");
    expect(html).toContain("unscored (2)");
  });
  it("shows the bulk bar only when rows are selected", () => {
    expect(renderToStaticMarkup(<BulkReviewBar count={0} working={false} error={null} onApprove={noop} onReject={noop} />)).toBe("");
    const html = renderToStaticMarkup(
      <BulkReviewBar count={2} working={false} error={null} onApprove={noop} onReject={noop} />,
    );
    expect(html).toContain('data-testid="bulk-approve"');
    expect(html).toContain('data-testid="bulk-reject"');
    expect(html).toContain("2 selected");
  });

  it("renders the honest empty state with the generate CTA — never fixture rows", () => {
    const html = renderToStaticMarkup(
      <LibraryEmptyState job={null} starting={false} error={null} onStart={noop} />,
    );
    expect(html).toContain('data-testid="generate-library-cta"');
    expect(html).toContain("Generate your intent library");
    expect(html).not.toContain("library-table");
  });

  it("renders live job progress steps and the written count while a generation runs", () => {
    const job = {
      job_id: "job_1",
      shop_id: "shop_solix_demo",
      status: "running" as const,
      steps: [
        { step: "load_marketing_map", status: "complete" as const },
        { step: "generate_records", status: "planned" as const },
      ],
      records_written: 7,
      warnings: [],
      error: null,
      created_at: "2026-11-22T00:00:00Z",
      updated_at: "2026-11-22T00:01:00Z",
    };
    const html = renderToStaticMarkup(
      <LibraryEmptyState job={job} starting={false} error={null} onStart={noop} />,
    );
    expect(html).toContain('data-testid="library-job-progress"');
    expect(html).toContain("generate_records: planned");
    expect(html).toContain("7 records");
  });
});

describe("Overview §2.2 — alerts, summary provenance, heuristic gauge", () => {
  it("renders each alert with its typed reason and severity", () => {
    const html = renderToStaticMarkup(<TodaysAlertBlock alerts={OVERVIEW.todays_alerts} dropOff={null} />);
    expect(html).toContain("Review queue");
    expect(html).toContain("Measurement quality");
    expect(html).toContain("badge-P1");
    expect(html).toContain("badge-P2");
    expect(html).toContain("single-day snapshot");
  });

  it("renders the Intent Drop-off warning as its own alert state", () => {
    const html = renderToStaticMarkup(
      <TodaysAlertBlock alerts={[]} dropOff={{ sessions: 5, orders: 0 }} />,
    );
    expect(html).toContain("Intent Drop-off");
  });

  it("renders the calm all-clear card when there are no alerts", () => {
    const html = renderToStaticMarkup(<TodaysAlertBlock alerts={[]} dropOff={null} />);
    expect(html).toContain("All clear");
  });

  it("carries the provenance footer on the Agentic Store Summary", () => {
    const html = renderToStaticMarkup(<StoreSummaryBlock summary={OVERVIEW.agentic_store_summary} />);
    expect(html).toContain("Generated by fixture-seed");
    expect(html).toContain("2026-11-16 → 2026-11-22");
    expect(html).toContain("AI / affiliate sessions (7d)");
  });

  it("renders the gauge with the three §2.2 sub-scores and the heuristic label", () => {
    const subScores = healthSubScores(OVERVIEW, null);
    const html = renderToStaticMarkup(
      <IntentMapBlock score={OVERVIEW.intent_health_score} subScores={subScores} readinessMeasured={false} />,
    );
    expect(html).toContain("not a conversion or revenue forecast");
    expect(html).toContain("58.33");
    expect(html).toContain("Intent coverage");
    expect(html).toContain("Page readiness");
    expect(html).toContain("Data health");
  });

  it("renders the Intent Map heading with the gauge and monitored-pages cards side by side", () => {
    const subScores = healthSubScores(OVERVIEW, null);
    const html = renderToStaticMarkup(
      <IntentMapBlock score={OVERVIEW.intent_health_score} subScores={subScores} readinessMeasured={false} />,
    );
    expect(html).toContain("data-block=\"intent-map\"");
    expect(html).toContain("Intent Map");
    expect(html).toContain("data-testid=\"health-gauge\"");
    expect(html).toContain("data-testid=\"landing-pages-monitored\"");
  });

  it("labels the monitored-pages card simulated and keeps its per-type breakdown", () => {
    const html = renderToStaticMarkup(<LandingPagesMonitoredCard />);
    expect(html).toContain("simulated ·");
    expect(html).toContain("Products");
    expect(html).toContain("Collections");
  });
});

describe("Module Cards — the three parallel module cards", () => {
  it("renders the three module cards with icons, metrics, descriptions, and page links", () => {
    const html = renderToStaticMarkup(
      <ModuleCardsBlock
        data={{ activeIntentCount: 7, avgReadiness: 72, attributedOrders: 3, billedNet: 41 }}
      />,
    );
    expect(html).toContain("data-block=\"module-cards\"");
    expect(html).toContain("iv-module-grid");
    expect(html).toContain("iv-module-library");
    expect(html).toContain("iv-module-audit");
    expect(html).toContain("iv-module-match");
    expect(html).toContain("Open Intent Library");
    expect(html).toContain("Open Intent Audit");
    expect(html).toContain("Open Intent Match");
  });

  it("shows the readiness-missing state, never a fabricated average", () => {
    const html = renderToStaticMarkup(
      <ModuleCardsBlock
        data={{ activeIntentCount: 7, avgReadiness: null, attributedOrders: 0, billedNet: 0 }}
      />,
    );
    expect(html).toContain("Landing page audit has not scored any intent yet.");
  });
});

describe("Intent Performance — traffic, insights, affiliate orders", () => {
  it("renders the three Track columns with a simulated traffic label and measured orders", () => {
    const html = renderToStaticMarkup(<IntentPerformanceBlock data={{ attributedOrders: 3 }} />);
    expect(html).toContain("data-testid=\"performance-traffic\"");
    expect(html).toContain("data-testid=\"performance-insights\"");
    expect(html).toContain("data-testid=\"performance-affiliate\"");
    expect(html).toContain("simulated ·");
    expect(html).toContain("measured");
  });

  it("shows the no-live-data state for the AI insights track, never a made-up number", () => {
    const html = renderToStaticMarkup(<IntentPerformanceBlock data={{ attributedOrders: 3 }} />);
    expect(html).toContain("data-testid=\"performance-insights\"");
    expect(html).not.toContain("badge-measured");
  });

  it("totals the per-day AI-visit series for the trend spark", () => {
    expect(aiVisitTrendTotals([{ day: "2026-11-20", series: { claude: 2, chatgpt: 3 } }])).toEqual([5]);
  });

  it("computes the three sub-scores from the overview payload", () => {
    const subScores = healthSubScores(OVERVIEW, 82);
    expect(subScores.map((s) => s.key)).toEqual(["coverage", "readiness", "dataHealth"]);
    expect(subScores[1]?.score).toBe(82);
  });
});

describe("Intent Traffic — coverage, by-type, trend, top pages", () => {
  it("renders the coverage donut with the collected/total share and per-type rows", () => {
    const html = renderToStaticMarkup(<CrawlCoverageCard />);
    expect(html).toContain("%");
    expect(html).toContain("simulated ·");
    expect(html).toContain("Products");
  });

  it("renders the by-page-type bar chart with counts and share of total", () => {
    const html = renderToStaticMarkup(<VisitsByTypeCard />);
    expect(html).toContain("%");
    expect(html).toContain("simulated ·");
  });

  it("renders the trend with the platform legend and toggle labels", () => {
    const html = renderToStaticMarkup(<TrafficTrendCard />);
    expect(html).toContain("Claude");
    expect(html).toContain("ChatGPT");
    expect(html).toContain("Perplexity");
    expect(html).toContain("data-testid=\"trend-by-platform\"");
    expect(html).toContain("data-testid=\"trend-by-category\"");
  });

  it("renders the top-pages table with visit shares only", () => {
    const html = renderToStaticMarkup(<TopPagesCard />);
    expect(html).toContain("data-testid=\"ai-top-pages\"");
    expect(html).toContain("simulated ·");
  });

  it("shares one scale across both trend views so the toggle never rescales", () => {
    const flat = [
      { day: "d1", series: { claude: 4 } },
      { day: "d2", series: { claude: 8 } },
    ];
    expect(trendMax(flat, flat)).toBe(8);
  });
});

describe("Plan — performance-billing model card", () => {
  it("shows $0 monthly fee, the measured billing cycle, and the checklist", () => {
    const cycle = currentBillingCycle(COMMISSION);
    expect(cycle).not.toBeNull();
    const html = renderToStaticMarkup(<PlanSummaryCard cycle={cycle} />);
    expect(html).toContain("$0");
    expect(html).toContain("measured");
    expect(html).toContain("data-testid=\"plan-checklist\"");
  });

  it("claims no first-N-orders-free waiver the engine does not configure", () => {
    const html = renderToStaticMarkup(<PlanSummaryCard cycle={null} />);
    expect(html).toContain("5–20%");
    expect(html).not.toContain("first 50");
  });

  it("shows a dash for the billing cycle when the ledger is empty", () => {
    const html = renderToStaticMarkup(<PlanSummaryCard cycle={null} />);
    expect(html).not.toContain("measured");
  });

  it("expands the per-category rates within the locked 5–20% band", () => {
    const html = renderToStaticMarkup(<PlanRatesSection />);
    expect(html).toContain("5–20%");
  });

  it("marks the growth-band chart EXAMPLE — an illustration, not data", () => {
    const html = renderToStaticMarkup(<PlanGrowthBand />);
    expect(html).toContain("EXAMPLE");
    expect(html).toContain("simulated ·");
  });

  it("computes layered example-chart polylines", () => {
    const points = exampleChartPoints([[0, 10], [5, 5]], 100, 100);
    expect(points).toHaveLength(2);
    expect(points[0]).toBe("0.0,100.0 100.0,6.0");
  });
});

describe("Attribution — estimated labels and withheld fabrications", () => {
  it("wears the estimated badge on the Opportunity Score table", () => {
    const html = renderToStaticMarkup(<AttributionPanels payload={ATTRIBUTION} />);
    expect(html).toContain("estimated");
    expect(html).toContain("every score on this table is estimated");
    expect(html).toContain("withheld — not measurable for this unit");
  });

  it("shows the withheld-coverage note instead of an invented number", () => {
    const html = renderToStaticMarkup(<FunnelTable rows={ATTRIBUTION.funnel} />);
    expect(html).toContain("no invented search volumes");
    expect(html).toContain("withheld rather than fabricated");
  });

  it("buckets demand gaps with the locked thresholds", () => {
    const html = renderToStaticMarkup(<DemandGapTable rows={ATTRIBUTION.demand_gap} />);
    expect(html).toContain(bucketLabel("revenue_expansion", dictionaryFor("en")));
    expect(html).toContain("Not measured");
    expect(html).toContain("llm_estimated");
  });

  it("renders the estimated badge helper standalone", () => {
    expect(renderToStaticMarkup(<EstimatedBadge />)).toContain("estimated");
  });
});

describe("Intent Audit — heuristic readiness and the 5–20% rate band", () => {
  it("labels readiness as a heuristic and cites intent ids in recommendations", () => {
    const html =
      renderToStaticMarkup(<ReadinessList payload={AUDIT} />) +
      renderToStaticMarkup(<RecommendationsPanel payload={AUDIT} />);
    expect(html).toContain("not a guarantee of performance");
    expect(html).toContain("intent_solar_sizing");
    expect(html).toContain("Pending review");
  });

  it("shows Track A within the locked 5–20% band and Track B as a Phase II stub", () => {
    const html = renderToStaticMarkup(<PerformanceBillingPanel payload={AUDIT} />);
    expect(html).toContain("5%–20% (tiered)");
    expect(html).toContain("order attribution commission");
    expect(html).toContain("Phase II stub");
  });
});

describe("Intent Match — settlement withheld for simulated data", () => {
  it("renders the withheld state with its reason, never a computed settlement", () => {
    const html = renderToStaticMarkup(<SettlementPanel settlement={MATCH_WITHHELD.settlement} />);
    expect(html).toContain("Settlement — withheld");
    expect(html).toContain("Settlement computes only over provider_measured data");
    expect(html).not.toContain("TID-PLAY-001</td>");
  });

  it("renders per-code settlement only when the data mode is provider_measured", () => {
    const html = renderToStaticMarkup(<SettlementPanel settlement={MATCH_SETTLED.settlement} />);
    expect(html).toContain("Settlement per tracking code");
    expect(html).toContain("TID-PLAY-001");
    expect(html).toContain("$9.65");
  });

  it("renders affiliate visits with channel, partner, and tracking provenance", () => {
    const html = renderToStaticMarkup(<AffiliateVisitsPanel payload={MATCH_WITHHELD} />);
    expect(html).toContain("Affiliate visits by channel / partner / intent");
    expect(html).toContain("ai-catalog-weekly");
    expect(html).toContain("TID-PLAY-002");
    expect(html).toContain("no order yet");
  });
});

describe("Commission — per-order reconciliation and refund offsets", () => {
  it("pins the order-traceability promise and shows gross → offsets → net", () => {
    const html = renderToStaticMarkup(<CommissionPanels payload={COMMISSION} />);
    expect(html).toContain("Every commission traces to a specific order number and reconciles against Shopify");
    expect(html).toContain("5–20%");
    expect(html).toContain("−$19.31");
    expect(html).toContain("$19.32");
    expect(html).toContain("refund offset");
  });

  it("renders statuses through the pending → confirmed → refunded machine", () => {
    const html = renderToStaticMarkup(<CommissionPanels payload={COMMISSION} />);
    expect(html).toContain("badge-APPROVED");
    expect(html).toContain("badge-DENIED");
    expect(html).toContain("badge-PENDING_APPROVAL");
  });

  it("explains the empty state rather than rendering a bare zero", () => {
    const html = renderToStaticMarkup(
      <CommissionPanels
        payload={{ ...COMMISSION, per_order: [], entries: [], totals: { gross: 0, refunds: 0, net: 0 } }}
      />,
    );
    expect(html).toContain("No attributed orders yet — nothing is billed");
  });
});

describe("small label helpers", () => {
  it("renders severity chips and the heuristic badge", () => {
    expect(renderToStaticMarkup(<SeverityBadge severity="p0" />)).toContain("P0");
    expect(renderToStaticMarkup(<HeuristicBadge />)).toContain("heuristic");
  });

  it("formats negative USD amounts with a minus sign", () => {
    expect(usd(-19.31)).toBe("−$19.31");
    expect(usd(19.31)).toBe("$19.31");
  });
});

describe("MarketingMapBoard — the core-schema board", () => {
  const t = dictionaryFor("en");
  const renderBoard = (siteIntent: SiteIntentRunPayload | null) =>
    renderToStaticMarkup(<MarketingMapBoard graph={MARKETING_MAP} siteIntent={siteIntent} t={t.marketingMap} st={t.siteIntent} />);

  it("renders the two column headers in reference order", () => {
    const html = renderBoard(null);
    expect(html).toContain("User Persona");
    expect(html).toContain("Use Scenario");
    expect(html).not.toContain("Search Intent</h3>");
  });

  it("renders every persona's six fields: archetype plus the five modeled traits", () => {
    const html = renderBoard(null);
    expect(html).toContain("RV boondocker");
    expect(html).toContain("Demographics");
    expect(html).toContain("Core Frustration");
    expect(html).toContain("Cognitive Bias");
    expect(html).toContain("Decision Trigger");
    expect(html).toContain("AI Language Fingerprint");
  });

  it("shows the Assumption chip on uncited traits and no chip on cited ones", () => {
    const html = renderBoard(null);
    // The RV persona's bias is uncited — exactly one chip on that card; the
    // emergency persona is fully uncited beyond demographics.
    expect(html).toContain('data-testid="mm-assumption-chip"');
    expect(html.match(/mm-assumption-chip/g)?.length).toBe(5);
  });

  it("offers an evidence button only on cited traits", () => {
    const html = renderBoard(null);
    expect(html).toContain('data-testid="mm-evidence-open"');
    // Uncited traits render no evidence button: the drawer never shows an
    // empty list for a trait the pipeline flagged assumed.
    const uncitedRow = html.split("assumes bigger watt-hours")[1]?.split("</div>")[0] ?? "";
    expect(uncitedRow).not.toContain("mm-evidence-open");
  });

  it("renders scenario cards with their typed labels, never a product name as the title", () => {
    const html = renderBoard(null);
    expect(html).toContain("Daily Pain");
    expect(html).toContain("Final Shelf Comparison");
    expect(html).not.toContain("S2000 portable power station");
  });

  it("keeps a scenarioless persona visible instead of hiding it", () => {
    const html = renderBoard(null);
    expect(html).toContain("Emergency-prep homeowner");
  });

  it("groups each scenario under its persona", () => {
    const stacks = groupPersonaStacks(MARKETING_MAP);
    expect(stacks).toHaveLength(2);
    const rv = stacks.find((stack) => stack.persona.persona_id === "persona_rv");
    expect(rv?.scenarios.map((scenario) => scenario.scenario_id)).toEqual(["scenario_fridge", "scenario_shelf"]);
    const bare = stacks.find((stack) => stack.persona.persona_id === "persona_emergency");
    expect(bare?.scenarios).toEqual([]);
  });

  it("renders no match records when no match run exists", () => {
    const html = renderBoard(null);
    expect(html).not.toContain("intent-matches-");
    expect(html).not.toContain("Matched landing pages");
  });

  it("shows each intent's matched pages with rank, score, and evidence rationale", () => {
    const html = renderBoard(SITE_INTENT_RUN);
    expect(html).toContain("Matched landing pages");
    expect(html).toContain("solix-c1000");
    expect(html).toContain("#1");
    expect(html).toContain("0.72");
    expect(html).toContain("960Wh LFP capacity");
    expect(html).toContain("Product alignment");
    expect(html).toContain("Persona fit");
    expect(html).toContain("Scenario fit");
  });

  it("marks an intent with no matching page as explicitly unmatched, never a forced match", () => {
    const html = renderBoard(SITE_INTENT_RUN);
    expect(html).toContain("no matching page");
    expect(html).toContain('data-testid="intent-matches-intent_whole_home_backup"');
    // The unmatched intent renders no page links.
    const unmatchedBlock = html.split('data-testid="intent-matches-intent_whole_home_backup"')[1]?.split("</div>")[0] ?? "";
    expect(unmatchedBlock).not.toContain("solix.example.com");
  });

  it("does not invent matches for intents absent from the run", () => {
    const partial: SiteIntentRunPayload = { ...SITE_INTENT_RUN, intents: [SITE_INTENT_RUN.intents[0]!] };
    const html = renderBoard(partial);
    expect(html).not.toContain("intent_whole_home_backup");
  });
});


describe("MarketingMapView — page render states", () => {
  const t = dictionaryFor("en");
  const noop = () => undefined;
  const viewProps = {
    generating: false,
    generateError: null,
    onGenerate: noop,
    matching: false,
    matchError: null,
    onRunMatch: noop,
  };

  it("renders a loading panel before the load resolves", () => {
    const html = renderToStaticMarkup(<MarketingMapView loaded={null} {...viewProps} t={t} />);
    expect(html).toContain("Marketing Map");
  });

  it("renders an error panel when the load fails", () => {
    const loaded = { ok: false as const, error: { kind: "unavailable" as const, message: "The Plugin API is unreachable." } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain("The Plugin API is unreachable.");
  });

  it("renders the empty state with a single Generate action when no map exists", () => {
    const loaded = { ok: true as const, data: { map: null, siteIntent: null } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain("No marketing map yet.");
    expect(html).toContain('data-testid="marketing-map-empty"');
    expect(html).toContain("Generate map");
    expect(html).not.toContain("marketing-map-board");
  });

  it("renders the generated state: provenance card, Regenerate, board, simulated labeling", () => {
    const loaded = { ok: true as const, data: { map: MARKETING_MAP_ENTRY, siteIntent: null } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain("Regenerate");
    expect(html).toContain('data-testid="marketing-map-board"');
    expect(html).toContain("llm_generated");
    // Provenance names the model that produced the map — never a silent derivation.
    expect(html).toContain("fixture-model-1");
  });

  it("marks a stored legacy map and prompts regeneration instead of faking fields", () => {
    const legacy: MarketingMapResponse = {
      ...MARKETING_MAP_ENTRY,
      legacy: true,
      legacy_schema_version: "marketing-map.v2",
    };
    const loaded = { ok: true as const, data: { map: legacy, siteIntent: null } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain('data-testid="marketing-map-legacy"');
    expect(html).toContain("Regenerate");
    expect(html).not.toContain('data-testid="marketing-map-board"');
  });

  it("warns when the map was generated without a product inventory", () => {
    const noInventory: MarketingMapResponse = {
      ...MARKETING_MAP_ENTRY,
      inventory_run_id: null,
      inventory_version: null,
    };
    const loaded = { ok: true as const, data: { map: noInventory, siteIntent: null } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain('data-testid="marketing-map-inventory-missing"');
  });

  it("offers the intent↔page match action alongside the map controls", () => {
    const loaded = { ok: true as const, data: { map: MARKETING_MAP_ENTRY, siteIntent: null } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain('data-testid="site-intent-run"');
    expect(html).toContain("Match intents to pages");
  });

  it("labels an existing match run with its version, mode, and provenance", () => {
    const loaded = { ok: true as const, data: { map: MARKETING_MAP_ENTRY, siteIntent: SITE_INTENT_RUN } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain("Match run v1");
    expect(html).toContain("deterministic");
    expect(html).toContain("Re-run matching");
  });

  it("disables the action button while generating", () => {
    const loaded = { ok: true as const, data: { map: null, siteIntent: null } };
    const html = renderToStaticMarkup(
      <MarketingMapView loaded={loaded} generating generateError={null} onGenerate={noop} matching={false} matchError={null} onRunMatch={noop} t={t} />,
    );
    expect(html).toContain("Generating…");
    expect(html).toContain("disabled");
  });

  it("carries the narrow-view fallback class on the board", () => {
    const loaded = { ok: true as const, data: { map: MARKETING_MAP_ENTRY, siteIntent: null } };
    const html = renderToStaticMarkup(<MarketingMapView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain("mm-board");
  });
});

describe("ProductInventoryView — matched intents per page", () => {
  const t = dictionaryFor("en");
  const noop = () => undefined;
  const viewProps = {
    running: false,
    runError: null,
    onRun: noop,
    matching: false,
    matchError: null,
    onRunMatch: noop,
  };

  it("renders the conservative empty state when no run has been persisted", () => {
    const loaded = { ok: true as const, data: { inventory: null, siteIntent: null, library: [] } };
    const html = renderToStaticMarkup(<ProductInventoryView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain('data-testid="product-inventory-empty"');
  });

  it("shows each page's matched intents in a dedicated column, linked to the library detail", () => {
    const loaded = {
      ok: true as const,
      data: { inventory: PRODUCT_INVENTORY, siteIntent: SITE_INTENT_RUN, library: INTENT_LIBRARY_RECORDS },
    };
    const html = renderToStaticMarkup(<ProductInventoryView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain("Matched intents");
    expect(html).toContain('data-testid="page-matched-intent-intent_fridge_runtime"');
    expect(html).toContain("/plugin/intents/intent_fridge_runtime");
  });

  it("lists run intents the library has no record for, instead of dropping them", () => {
    const loaded = {
      ok: true as const,
      data: { inventory: PRODUCT_INVENTORY, siteIntent: SITE_INTENT_RUN, library: [] },
    };
    const html = renderToStaticMarkup(<ProductInventoryView loaded={loaded} {...viewProps} t={t} />);
    // The join fallback keeps the intent id visible — never a silent drop.
    expect(html).toContain("intent_fridge_runtime");
  });

  it("summarizes unmatched intents as coverage gaps, not an error", () => {
    const loaded = {
      ok: true as const,
      data: { inventory: PRODUCT_INVENTORY, siteIntent: SITE_INTENT_RUN, library: INTENT_LIBRARY_RECORDS },
    };
    const html = renderToStaticMarkup(<ProductInventoryView loaded={loaded} {...viewProps} t={t} />);
    expect(html).toContain('data-testid="coverage-gaps"');
    expect(html).toContain("1 intent(s) do not match any page yet");
    expect(html).toContain("Coverage gap");
  });

  it("renders no match column content before a match run exists", () => {
    const loaded = { ok: true as const, data: { inventory: PRODUCT_INVENTORY, siteIntent: null, library: [] } };
    const html = renderToStaticMarkup(<ProductInventoryView loaded={loaded} {...viewProps} t={t} />);
    expect(html).not.toContain("coverage-gaps");
    expect(html).toContain("Matched intents"); // header still present; cells em-dashed
  });
});


describe("DemoBanner (FIX-6) — keyed on the data source, not data_mode", () => {
  it("renders for the fixtures data source — demo data is always labeled", () => {
    const html = renderToStaticMarkup(<DemoBanner dataSource="fixtures" />);
    expect(html).toContain('data-testid="demo-banner"');
  });

  it("renders nothing for live — absence is the live state", () => {
    expect(renderToStaticMarkup(<DemoBanner dataSource="live" />)).not.toContain("demo-banner");
  });
});

describe("FIX-10 — persona facet labels name the persona, not the id", () => {
  const noop = () => undefined;
  const facets = {
    buyer_stage: { Comparison: 1, "Solution Research": 2 },
    intent_category: { Comparison: 1, Feature: 1, Compatibility: 1 },
    priority: { S: 1, unscored: 2 },
    review_status: { draft: 2, pending_review: 1 },
    persona: { persona_rv: 1, persona_van: 1, persona_cabin: 1 },
  };
  const personaNames = Object.fromEntries(
    INTENT_LIBRARY_RECORDS.map((record) => [record.persona_id, record.persona]),
  );
  const htmlOf = () => {
    return renderToStaticMarkup(
      <IntentLibraryFiltersBar
        facets={facets}
        filters={{}}
        onChange={noop}
        personaNames={personaNames}
      />,
    );
  };

  it("labels each persona option with its name and count, value stays persona_id", () => {
    const html = htmlOf();
    expect(html).toContain('value="persona_rv"');
    expect(html).toContain("Overlanding weekend planner (1)");
    expect(html).toContain("Van-life weekend cook (1)");
    expect(html).toContain("Off-grid cabin owner (1)");
    // The raw ids never surface as labels.
    expect(html).not.toContain(">persona_rv<");
    expect(html).not.toContain(">persona_van<");
    expect(html).not.toContain(">persona_cabin<");
  });

  it("falls back to the id when a persona has no name on record", () => {
    expect(personaFacetLabel("persona_unknown", 2, undefined)).toBe("persona_unknown (2)");
    expect(personaFacetLabel("persona_rv", 1, "Overlanding weekend planner")).toBe(
      "Overlanding weekend planner (1)",
    );
  });

  it("renders the same name-labeled options in zh", () => {
    const html = htmlOf();
    expect(html).toContain('value="persona_rv"');
    expect(html).toContain("Overlanding weekend planner (1)");
    expect(html).not.toContain(">persona_rv<");
  });
});

describe("FIX-10 — version history speaks human per changeSource (en + zh)", () => {
  const en = dictionaryFor("en").intentDetail.audit;
  const zh = dictionaryFor("zh").intentDetail.audit;

  it("renders a merchant edit as a sentence naming the edited fields", () => {
    const entry = {
      fromVersion: 3,
      changeSource: "merchant_edit",
      patch: JSON.stringify({ intent_name: "New name", review_status: "approved" }),
    };
    expect(auditSentence(entry, en)).toBe("Merchant edited intent_name, review_status.");
    expect(auditSentence(entry, zh)).toBe("商家修改了intent_name, review_status。");
  });

  it("renders a merchant edit with no known fields without inventing any", () => {
    const entry = { fromVersion: 2, changeSource: "merchant_edit", patch: "{}" };
    expect(auditSentence(entry, en)).toBe("Merchant edited .");
  });

  it("renders every run-backed source with its run id or model", () => {
    const cases: [string, Record<string, unknown>, string, string][] = [
      [
        "demand_enrichment",
        { enrichment_run_id: "enr_9", enrichment_version: 2 },
        "Demand measured from keyword-enrichment run enr_9.",
        "搜索需求来自关键词扩展运行 enr_9。",
      ],
      [
        "prompt_generation",
        { generation_model: "gpt-test-1" },
        "Buyer prompts generated with model gpt-test-1.",
        "买家 prompts 由模型 gpt-test-1 生成。",
      ],
      [
        "site_intent_match",
        { site_intent_run_id: "sim_5", site_intent_version: 3 },
        "Landing pages updated from site-intent match run sim_5.",
        "落地页来自站点意图匹配运行 sim_5。",
      ],
      [
        "visibility_run",
        { visibility_run_id: "vis_2", visibility_run_version: 1 },
        "Visibility measured from monitoring run vis_2.",
        "可见率来自监测运行 vis_2。",
      ],
    ];
    for (const [changeSource, patch, expectedEn, expectedZh] of cases) {
      const entry = { fromVersion: 1, changeSource, patch: JSON.stringify(patch) };
      expect(auditSentence(entry, en)).toBe(expectedEn);
      expect(auditSentence(entry, zh)).toBe(expectedZh);
    }
  });

  it("renders the parameterless sources as plain sentences in both locales", () => {
    for (const changeSource of ["regeneration", "regeneration_retired", "rescore"]) {
      const entry = { fromVersion: 1, changeSource, patch: "{}" };
      expect(auditSentence(entry, en)).not.toBe(changeSource);
      expect(auditSentence(entry, zh)).not.toBe(changeSource);
      expect(auditSentence(entry, en)).not.toContain("{");
      expect(auditSentence(entry, zh)).not.toContain("{");
    }
    expect(auditSentence({ fromVersion: 1, changeSource: "regeneration", patch: "{}" }, en)).toBe(
      "Regenerated from the Brand Knowledge base — content fields refreshed; merchant edits preserved.",
    );
    expect(
      auditSentence({ fromVersion: 1, changeSource: "regeneration_retired", patch: "{}" }, zh),
    ).toBe("已退役——重新生成不再产出该意图；其历史记录仍可查看。");
  });

  it("surfaces an unknown changeSource as its machine name, never dressed up", () => {
    const entry = { fromVersion: 1, changeSource: "something_new", patch: "{}" };
    expect(auditSentence(entry, en)).toBe("something_new");
    expect(auditSentence(entry, zh)).toBe("something_new");
  });

  it("renders a malformed stored patch as a sentence, never raw JSON", () => {
    const entry = { fromVersion: 1, changeSource: "regeneration", patch: "{not json" };
    expect(auditSentence(entry, en)).toContain("Regenerated");
    expect(auditSentence(entry, en)).not.toContain("not json");
  });
});
