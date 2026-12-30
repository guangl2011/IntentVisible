"use client";

import { useCallback } from "react";

import { AD_CAMPAIGNS_FIXTURE, CAPI_EVENTS_FIXTURE, adVerdict, roas } from "../../../../lib/plugin/ad-fixtures";
import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../lib/plugin/load";
import { BackLink } from "../components/back-link";
import { usd } from "../components/badges";
import { DemoBanner } from "../components/demo-banner";
import { BlindSpotFooter, SimulatedLabel, SourceLabel } from "../components/red-lines";
import { PluginError, PluginLoading } from "../components/status";
import { usePluginPage } from "../use-plugin-page";

/**
 * Ad Optimization (design v1.4 §2.4). Ad spend only exists once a merchant
 * connects an ad account (Phase II, Nango), so a live store sees the
 * connect state. The demo store shows the finished screen over fixture
 * campaigns, labeled simulated; its actions only preview the change.
 */

function loadSource(shopId: string) {
  return loadPlugin(async () => (await getPluginClient().overview(shopId)).dataSource);
}

const VERDICT_BADGE = { false_profit: "badge-P0", underreported: "badge-measured", aligned: "badge-neutral" } as const;

function DemoWorkspace() {
  const t = useT().adOptimization;
  const sim = useT().simLabels;
  const spend = AD_CAMPAIGNS_FIXTURE.reduce((sum, row) => sum + row.spend, 0);
  const reported = AD_CAMPAIGNS_FIXTURE.reduce((sum, row) => sum + row.platformRevenue, 0);
  const ledger = AD_CAMPAIGNS_FIXTURE.reduce((sum, row) => sum + row.ledgerRevenue, 0);
  const atRisk = AD_CAMPAIGNS_FIXTURE.filter((row) => adVerdict(row) === "false_profit").reduce((sum, row) => sum + row.spend, 0);
  return (
    <>
      <div className="iv-stat-grid" data-testid="ad-stats">
        {[
          [t.stats.spend, usd(spend)],
          [t.stats.reported, `${roas(reported, spend)}×`],
          [t.stats.ledger, `${roas(ledger, spend)}×`],
          [t.stats.atRisk, usd(atRisk)],
        ].map(([label, value]) => (
          <div key={label} className="iv-stat iv-stat-card">
            <span className="muted">{label}</span>
            <span className="iv-stat-value">{value}</span>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="intent-head">
          <h3>{t.roas.title}</h3>
          <SimulatedLabel what={sim.adCampaigns} />
        </div>
        <p className="muted">{t.table.note}</p>
        <table className="table" data-testid="ad-campaigns">
          <thead>
            <tr>
              <th>{t.table.campaign}</th>
              <th>{t.table.spend}</th>
              <th>{t.table.reported} <SourceLabel kind="platform_reported" /></th>
              <th>{t.table.ledger}</th>
              <th>{t.table.verdict}</th>
              <th>{t.table.proposal}</th>
            </tr>
          </thead>
          <tbody>
            {AD_CAMPAIGNS_FIXTURE.map((row) => {
              const verdict = adVerdict(row);
              return (
                <tr key={row.campaign}>
                  <td>
                    <strong>{row.campaign}</strong>
                    <br />
                    <span className="muted">{row.platform}</span>
                  </td>
                  <td>{usd(row.spend)}</td>
                  <td>{roas(row.platformRevenue, row.spend)}×</td>
                  <td>{roas(row.ledgerRevenue, row.spend)}×</td>
                  <td>
                    <span className={`badge ${VERDICT_BADGE[verdict]}`}>{t.verdict[verdict]}</span>
                  </td>
                  <td>
                    <details>
                      <summary>{t.proposal[verdict]}</summary>
                      <p className="muted">{t.proposalNote}</p>
                    </details>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="intent-head">
          <h3>{t.capi.title}</h3>
          <SimulatedLabel what={sim.capiEvents} />
        </div>
        <table className="table" data-testid="capi-events">
          <thead>
            <tr>
              <th>{t.capiTable.event}</th>
              <th>{t.capiTable.sent}</th>
              <th>{t.capiTable.matched}</th>
            </tr>
          </thead>
          <tbody>
            {CAPI_EVENTS_FIXTURE.map((row) => (
              <tr key={row.event}>
                <td className="intent-id">{row.event}</td>
                <td>{row.sent}</td>
                <td>{Math.round((row.matched / row.sent) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ConnectState() {
  const t = useT();
  return (
    <>
      {[t.adOptimization.roas, t.adOptimization.capi, t.adOptimization.execution].map((block) => (
        <div className="card" key={block.title}>
          <div className="intent-head">
            <h3>{block.title}</h3>
            <span className="badge badge-not-measured">{block.badge}</span>
          </div>
          <p className="muted">{block.body}</p>
        </div>
      ))}
    </>
  );
}

export default function AdOptimizationPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadSource(shopId), []);
  const { result } = usePluginPage(loader);
  return (
    <>
      <BackLink href="/plugin/audit" label={t.backTo.audit} />
      <h1>{t.adOptimization.title}</h1>
      <p className="muted">{t.adOptimization.intro}</p>
      {result === null ? (
        <PluginLoading what={t.adOptimization.title} />
      ) : !result.ok ? (
        <PluginError message={result.error.message} />
      ) : (
        <>
          <DemoBanner dataSource={result.data} />
          {result.data === "fixtures" ? <DemoWorkspace /> : <ConnectState />}
        </>
      )}
      <BlindSpotFooter items={t.blindSpots.adOptimization} />
    </>
  );
}
