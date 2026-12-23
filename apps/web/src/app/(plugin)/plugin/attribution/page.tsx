"use client";

import { useCallback } from "react";

import { DataModeHeader } from "../../../(dashboard)/pipeline/components/data-mode-header";
import { ErrorPanel, LoadingPanel } from "../../../(dashboard)/components/panels";
import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../lib/plugin/load";
import { AttributionPanels } from "../components/attribution-panels";
import { BackLink } from "../components/back-link";
import { DemoBanner } from "../components/demo-banner";
import { BlindSpotFooter } from "../components/red-lines";
import { usePluginPage } from "../use-plugin-page";

/**
 * Attribution — the intent correlation model (design v1.5 §1.8): Intent
 * Yield, Demand Gap buckets, Channel Quality, the D→T→O funnel, and
 * Opportunity Scores that are always labeled estimated.
 */

function loadAttribution(shopId: string) {
  return loadPlugin(() => getPluginClient().attribution(shopId));
}

export default function AttributionPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadAttribution(shopId), []);
  const { binding, result } = usePluginPage(loader);

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      <h1>{t.attribution.title}</h1>
      <p className="muted">{t.attribution.intro}</p>
      {result?.ok ? <DemoBanner dataSource={result.data.dataSource} /> : null}
      {result?.ok ? <DataModeHeader dataMode={result.data.dataMode} /> : null}
      {binding === null || result === null ? (
        <LoadingPanel label={t.simLabels.loadingAttribution} />
      ) : !result.ok ? (
        <ErrorPanel message={result.error.message} />
      ) : (
        <AttributionPanels payload={result.data.payload} />
      )}
      <BlindSpotFooter items={t.blindSpots.attribution} />
    </>
  );
}
