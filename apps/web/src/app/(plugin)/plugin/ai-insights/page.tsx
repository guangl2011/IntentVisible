"use client";

import Link from "next/link";
import { useCallback } from "react";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { buildInsights, intentLabel, ledgerWindow, type Insight } from "../../../../lib/plugin/insights";
import { loadPlugin } from "../../../../lib/plugin/load";
import { BackLink } from "../components/back-link";
import { usd } from "../components/badges";
import { DemoBanner } from "../components/demo-banner";
import { BlindSpotFooter, EmptyWithWhy } from "../components/red-lines";
import { PluginError, PluginLoading } from "../components/status";
import { usePluginPage } from "../use-plugin-page";

/**
 * AI Insights (design v1.4 §2.4): up to three plain-language diagnoses —
 * revenue leak, intent drop-off, search gap. Phase I computes them by rule
 * from the store's own reads (lib/plugin/insights); the LLM writer and
 * executable campaign actions stay Phase II.
 */

function loadInsights(shopId: string) {
  return loadPlugin(async () => {
    const client = getPluginClient();
    const [attribution, match, commission] = await Promise.all([
      client.attribution(shopId),
      client.match(shopId),
      client.commission(shopId),
    ]);
    return {
      dataSource: attribution.dataSource,
      insights: buildInsights(attribution.payload, match.payload),
      window: ledgerWindow(commission.payload),
    };
  });
}

const ACTION_HREF: Record<Insight["kind"], string> = {
  revenue_leak: "/plugin/commission",
  intent_dropoff: "/plugin/affiliate-visit",
  search_gap: "/plugin/intents/",
};

export default function AiInsightsPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadInsights(shopId), []);
  const { result } = usePluginPage(loader);
  const c = t.aiInsights.cards;

  const evidence = (insight: Insight): string => {
    const name = intentLabel(insight.intentId);
    switch (insight.kind) {
      case "revenue_leak":
        return c.revenue_leak.body(name, usd(insight.refunded), usd(insight.gross));
      case "intent_dropoff":
        return c.intent_dropoff.body(name, insight.visits);
      case "search_gap":
        return c.search_gap.body(name, insight.tier, insight.visibilityPct, insight.gapPct);
    }
  };

  return (
    <>
      <BackLink href="/plugin/audit" label={t.backTo.audit} />
      <h1>{t.aiInsights.title}</h1>
      <p className="muted">{t.aiInsights.intro}</p>
      {result === null ? (
        <PluginLoading what={t.aiInsights.title} />
      ) : !result.ok ? (
        <PluginError message={result.error.message} />
      ) : (
        <>
          <DemoBanner dataSource={result.data.dataSource} />
          {result.data.insights.length === 0 ? (
            <EmptyWithWhy title={t.aiInsights.empty.title} hint={t.aiInsights.empty.hint} why={t.aiInsights.empty.why} />
          ) : (
            <div className="iv-stack" data-testid="insight-list">
              {result.data.insights.map((insight) => (
                <article key={insight.kind} className={`iv-card iv-insight iv-insight-${insight.kind}`}>
                  <div className="intent-head">
                    <h3>{c[insight.kind].title}</h3>
                    <span className="badge badge-neutral">{t.aiInsights.ruleBased}</span>
                  </div>
                  <p>{evidence(insight)}</p>
                  <p>
                    <strong>{t.aiInsights.nextStep}</strong> {c[insight.kind].next}
                  </p>
                  <div className="iv-insight-foot">
                    <span className="muted">
                      {insight.kind === "search_gap"
                        ? t.aiInsights.windowMonitoring
                        : result.data.window === null
                          ? t.aiInsights.windowUnknown
                          : t.aiInsights.window(result.data.window.start, result.data.window.end)}
                    </span>
                    <Link
                      className="btn"
                      href={ACTION_HREF[insight.kind] + (insight.kind === "search_gap" ? encodeURIComponent(insight.intentId) : "")}
                    >
                      {c[insight.kind].action}
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
      <BlindSpotFooter items={t.blindSpots.aiInsights} />
    </>
  );
}
