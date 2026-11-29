"use client";

import { useCallback } from "react";
import { useParams } from "next/navigation";

import { DataModeHeader } from "../../../../(dashboard)/pipeline/components/data-mode-header";
import { ErrorPanel, LoadingPanel } from "../../../../(dashboard)/components/panels";
import { getPluginClient } from "../../../../../lib/plugin/endpoint";
import { useT } from "../../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../../lib/plugin/load";
import { IntentUnitCard } from "../../components/buyer-intents-panels";
import { BackLink } from "../../components/back-link";
import { usePluginPage } from "../../use-plugin-page";

/**
 * Buyer Intent detail — the full anatomy of one intent unit (design
 * v1.5 §2.3 Buyer Intents): identity fields, evidence chain, prompts,
 * and the complete visibility provenance block.
 */

function loadIntent(shopId: string, intentId: string) {
  return loadPlugin(() => getPluginClient().intent(shopId, intentId));
}

export default function BuyerIntentDetailPage() {
  const params = useParams<{ intentId: string }>();
  const intentId = typeof params?.intentId === "string" ? params.intentId : "";
  const t = useT();
  const loader = useCallback((shopId: string) => loadIntent(shopId, intentId), [intentId]);
  const { binding, result } = usePluginPage(loader);

  return (
    <>
      <BackLink href="/plugin/intents" label={t.backTo.intents} />
      <h1>{t.intentDetail.title}</h1>
      {result?.ok ? <DataModeHeader dataMode={result.data.dataMode} /> : null}
      {binding === null || result === null || intentId === "" ? (
        <LoadingPanel label={t.simLabels.loadingIntent} />
      ) : !result.ok ? (
        <ErrorPanel message={result.error.message} />
      ) : (
        <div className="card">
          <div className="intent-head">
            <h3>{result.data.payload.intent_name}</h3>
            <span className="muted">
              v{result.data.payload.intent_version} · {result.data.payload.intent_id}
            </span>
          </div>
          <IntentUnitCard unit={result.data.payload} />
          <div className="intent-evidence">
            <strong className="muted">{t.intentDetail.evidenceChain}:</strong>
            <ul>
              {result.data.payload.evidence_urls.map((url) => (
                <li key={url}>
                  <a className="evidence-link" href={url} target="_blank" rel="noreferrer">
                    {url}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <p className="muted">
            {t.intentDetail.fields.persona}: {result.data.payload.persona} · {t.intentDetail.fields.stage}:{" "}
            {result.data.payload.buyer_stage} · {t.intentDetail.fields.category}: {result.data.payload.intent_category} ·{" "}
            {t.intentDetail.fields.confidence}: {result.data.payload.confidence}
          </p>
        </div>
      )}
    </>
  );
}
