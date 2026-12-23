"use client";

import { useCallback } from "react";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../lib/plugin/load";
import { SiteAuditView } from "../components/site-audit-view";
import { BackLink } from "../components/back-link";
import { DemoBanner } from "../components/demo-banner";
import { PluginError, PluginLoading } from "../components/status";
import { usePluginPage } from "../use-plugin-page";

/**
 * Site Audit (task todo_k5QzZwrY deliverable 3) — the initial AI-search
 * visibility (GEO) audit in the §00–§11 standard report format, over the
 * real plugin API: GET /v1/plugin/site-audit for the latest site-visibility
 * monitoring results and the Marketing Map personas. A shop that has not
 * run monitoring still gets the full report structure with every sourced
 * section explicitly no_data — the page never fabricates numbers. Reached
 * from the Intent Library's Site Audit card; the Intent Audit hub
 * (/plugin/audit: readiness/billing) is a separate surface and untouched.
 */
export default function SiteAuditPage() {
  const t = useT();
  const loader = useCallback(
    (shopId: string) =>
      loadPlugin(async () => {
        const read = await getPluginClient().siteAudit(shopId);
        return { report: read.payload, dataSource: read.dataSource };
      }),
    [],
  );
  const { result } = usePluginPage(loader);

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      <h1>{t.siteAudit.title}</h1>
      <p className="muted">{t.siteAudit.intro}</p>
      {result?.ok ? <DemoBanner dataSource={result.data.dataSource} /> : null}
      {result === null ? (
        <PluginLoading what={t.siteAudit.title} />
      ) : result.ok ? (
        <SiteAuditView report={result.data.report} />
      ) : (
        <PluginError message={result.error.message} />
      )}
    </>
  );
}
