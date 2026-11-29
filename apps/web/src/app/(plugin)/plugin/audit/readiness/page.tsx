"use client";

import { useCallback } from "react";

import { DataModeHeader } from "../../../../(dashboard)/pipeline/components/data-mode-header";
import { ErrorPanel, LoadingPanel } from "../../../../(dashboard)/components/panels";
import { getPluginClient } from "../../../../../lib/plugin/endpoint";
import { useT } from "../../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../../lib/plugin/load";
import { ReadinessList, RecommendationsPanel } from "../../components/audit-panels";
import { BackLink } from "../../components/back-link";
import { BlindSpotFooter } from "../../components/red-lines";
import { usePluginPage } from "../../use-plugin-page";

/**
 * Intent Readiness (design v1.5 §2.4, Intent Audit sub-page): the Landing
 * Page Audit list — heuristic readiness per intent, plus the P0/P1/P2
 * recommendations that reference specific intent units.
 */

function loadAudit(shopId: string) {
  return loadPlugin(() => getPluginClient().audit(shopId));
}

export default function IntentReadinessPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadAudit(shopId), []);
  const { binding, result } = usePluginPage(loader);

  return (
    <>
      <BackLink href="/plugin/audit" label={t.backTo.audit} />
      <h1>{t.audit.hub.cards.readiness.title}</h1>
      <p className="muted">{t.audit.intro}</p>
      {result?.ok ? <DataModeHeader dataMode={result.data.dataMode} /> : null}
      {binding === null || result === null ? (
        <LoadingPanel label={t.simLabels.loadingAudit} />
      ) : !result.ok ? (
        <ErrorPanel message={result.error.message} />
      ) : (
        <>
          <ReadinessList payload={result.data.payload} />
          <RecommendationsPanel payload={result.data.payload} />
        </>
      )}
      <BlindSpotFooter items={t.blindSpots.audit} />
    </>
  );
}
