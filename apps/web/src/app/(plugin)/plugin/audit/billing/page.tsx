"use client";

import { useCallback } from "react";

import { DataModeHeader } from "../../../../(dashboard)/pipeline/components/data-mode-header";
import { ErrorPanel, LoadingPanel } from "../../../../(dashboard)/components/panels";
import { getPluginClient } from "../../../../../lib/plugin/endpoint";
import { useT } from "../../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../../lib/plugin/load";
import { PerformanceBillingPanel } from "../../components/audit-panels";
import { BackLink } from "../../components/back-link";
import { BlindSpotFooter } from "../../components/red-lines";
import { usePluginPage } from "../../use-plugin-page";

/**
 * Performance Billing (design v1.5 §2.4, Intent Audit sub-page): the
 * Track A / Track B billing state — Track A live in the locked 5–20%
 * band, Track B the Phase II stub.
 */

function loadAudit(shopId: string) {
  return loadPlugin(() => getPluginClient().audit(shopId));
}

export default function IntentBillingPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadAudit(shopId), []);
  const { binding, result } = usePluginPage(loader);

  return (
    <>
      <BackLink href="/plugin/audit" label={t.backTo.audit} />
      <h1>{t.audit.hub.cards.billing.title}</h1>
      {result?.ok ? <DataModeHeader dataMode={result.data.dataMode} /> : null}
      {binding === null || result === null ? (
        <LoadingPanel label={t.simLabels.loadingAudit} />
      ) : !result.ok ? (
        <ErrorPanel message={result.error.message} />
      ) : (
        <PerformanceBillingPanel payload={result.data.payload} />
      )}
      <BlindSpotFooter items={t.blindSpots.audit} />
    </>
  );
}
