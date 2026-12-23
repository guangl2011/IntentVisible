"use client";

import { useCallback, useMemo, useState } from "react";
import { useParams } from "next/navigation";

import { DataModeHeader } from "../../../../(dashboard)/pipeline/components/data-mode-header";
import { ErrorPanel, LoadingPanel } from "../../../../(dashboard)/components/panels";
import { getPluginClient } from "../../../../../lib/plugin/endpoint";
import { useT } from "../../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../../lib/plugin/load";
import type { FunnelStage, PromptEntryPayload } from "../../../../../lib/plugin/types";
import { BackLink } from "../../components/back-link";
import { DemoBanner } from "../../components/demo-banner";
import { usePluginPage } from "../../use-plugin-page";

/**
 * Buyer Intent detail (correction spec §4 T6): one library record's full
 * anatomy — the evidence chain (pinned map, modeled persona and scenario,
 * page evidence, landing URLs), prompts grouped by funnel stage, the
 * merchant edit form (PATCH, versioned), and the version history read
 * from the record's audit trail.
 */

function loadRecord(shopId: string, intentId: string) {
  return loadPlugin(() => getPluginClient().intentLibraryRecord(shopId, intentId));
}

const FUNNEL_ORDER: FunnelStage[] = [
  "category_discovery",
  "use_case_scenario",
  "head_to_head_comparison",
  "trust_support_purchase_validation",
];

/** Prompts grouped by funnel stage, in the canonical stage order. */
function groupByFunnel(prompts: PromptEntryPayload[]): { stage: FunnelStage; prompts: PromptEntryPayload[] }[] {
  return FUNNEL_ORDER.map((stage) => ({
    stage,
    prompts: prompts.filter((prompt) => prompt.funnel_stage === stage),
  })).filter((group) => group.prompts.length > 0);
}

export default function BuyerIntentDetailPage() {
  const params = useParams<{ intentId: string }>();
  const intentId = typeof params?.intentId === "string" ? params.intentId : "";
  const t = useT();
  const loader = useCallback((shopId: string) => loadRecord(shopId, intentId), [intentId]);
  const { binding, result, reload } = usePluginPage(loader);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // The edit form's draft state, seeded from the loaded record.
  const [draft, setDraft] = useState<{ name: string; painPoint: string; prompts: string[]; status: string } | null>(
    null,
  );

  const record = result?.ok ? result.data.payload.record : null;
  const chain = result?.ok ? result.data.payload.chain : null;
  const funnelGroups = useMemo(() => (record === null ? [] : groupByFunnel(record.prompts)), [record]);

  const startEdit = useCallback(() => {
    if (record === null) {
      return;
    }
    setSaved(false);
    setSaveError(null);
    setDraft({
      name: record.intent_name,
      painPoint: record.pain_point,
      prompts: record.prompts.map((prompt) => prompt.text),
      status: record.review_status,
    });
  }, [record]);

  const save = useCallback(async () => {
    if (binding === null || record === null || draft === null || saving) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      // The prompts PATCH replaces the full set (the API's contract), so
      // the form submits every prompt with the edited one in place —
      // regeneration then preserves the edited text (merchant_edited).
      await getPluginClient().patchIntentLibraryRecord(binding.shopId, record.intent_id, {
        intent_name: draft.name,
        pain_point: draft.painPoint,
        prompts: record.prompts.map((prompt, index) => ({
          text: draft.prompts[index] ?? prompt.text,
          funnel_stage: prompt.funnel_stage,
        })),
        review_status: draft.status as typeof record.review_status,
      });
      setDraft(null);
      setSaved(true);
      reload();
    } catch (error) {
      setSaveError(
        error instanceof Error && error.message.length > 0
          ? error.message
          : t.intentDetail.edit.error("unknown"),
      );
    } finally {
      setSaving(false);
    }
  }, [binding, record, draft, saving, reload, t]);

  return (
    <>
      <BackLink href="/plugin/intents" label={t.backTo.intents} />
      <h1>{t.intentDetail.title}</h1>
      {result?.ok ? <DemoBanner dataSource={result.data.dataSource} /> : null}
      {result?.ok ? <DataModeHeader dataMode={result.data.dataMode} /> : null}
      {binding === null || result === null || intentId === "" ? (
        <LoadingPanel label={t.simLabels.loadingIntent} />
      ) : !result.ok || record === null || chain === null ? (
        <ErrorPanel message={result.ok ? "missing record" : result.error.message} />
      ) : (
        <div className="card" data-testid="intent-detail">
          <div className="intent-head">
            <h3 data-testid="detail-intent-name">{record.intent_name}</h3>
            <span className="muted">
              v{record.intent_version} · {record.intent_id}
            </span>
          </div>
          <p className="muted">{record.pain_point}</p>
          <p className="muted" data-testid="detail-meta">
            {t.intentDetail.fields.persona}: {record.persona} · {t.intentDetail.fields.stage}: {record.buyer_stage} ·{" "}
            {t.intentDetail.fields.category}: {record.intent_category} · {t.intentDetail.fields.confidence}:{" "}
            {record.confidence}
          </p>

          {/* Evidence chain: the pinned map, the modeled persona and scenario, page evidence, landing URLs. */}
          <div className="intent-evidence" data-testid="detail-evidence-chain">
            <strong className="muted">{t.intentDetail.evidenceChain}</strong>
            <ul>
              {chain.map !== null ? (
                <li>{t.intentDetail.chain.map(chain.map.map_id, chain.map.map_version)}</li>
              ) : (
                <li className="muted">{chain.map_note ?? ""}</li>
              )}
              {chain.persona !== null ? (
                <li>
                  {t.intentDetail.chain.persona}: {chain.persona.archetype} — {chain.persona.demographics.text}
                </li>
              ) : null}
              {chain.scenario !== null ? (
                <li>
                  {t.intentDetail.chain.scenario}: {chain.scenario.scenario_id} — {chain.scenario.description.text}
                </li>
              ) : null}
              {record.evidence_urls.map((url) => (
                <li key={url}>
                  {t.intentDetail.chain.evidence}:{" "}
                  <a className="evidence-link" href={url} target="_blank" rel="noreferrer">
                    {url}
                  </a>
                </li>
              ))}
              <li data-testid="detail-landing-urls">
                {t.intentDetail.chain.landingUrls}:{" "}
                {record.landing_urls.length === 0 ? (
                  <span className="muted">{t.intentDetail.chain.noLandingUrls}</span>
                ) : (
                  record.landing_urls.join(", ")
                )}
              </li>
            </ul>
          </div>

          {/* Prompts grouped by funnel stage. */}
          <div className="intent-prompts" data-testid="detail-prompts">
            <strong className="muted">{t.intentDetail.funnel.title}</strong>
            {funnelGroups.map((group) => (
              <div key={group.stage} className="funnel-stage-group" data-testid={`funnel-${group.stage}`}>
                <h4>{t.intentDetail.funnel[group.stage]}</h4>
                <ul>
                  {group.prompts.map((prompt) => (
                    <li key={prompt.prompt_id}>
                      {prompt.text}
                      {prompt.branded ? <span className="muted"> · {t.intentDetail.funnel.branded}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* Edit form: PATCH, versioned; regeneration preserves edited text. */}
          {draft === null ? (
            <button type="button" onClick={startEdit} data-testid="edit-record">
              {t.intentDetail.edit.title}
            </button>
          ) : (
            <form
              className="edit-form"
              data-testid="edit-record-form"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <h4>{t.intentDetail.edit.title}</h4>
              <label>
                <span className="muted">{t.intentDetail.edit.intentName}</span>
                <input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  data-testid="edit-intent-name"
                />
              </label>
              <label>
                <span className="muted">{t.intentDetail.edit.painPoint}</span>
                <textarea
                  value={draft.painPoint}
                  onChange={(event) => setDraft({ ...draft, painPoint: event.target.value })}
                  data-testid="edit-pain-point"
                />
              </label>
              {draft.prompts.map((text, index) => (
                <label key={index}>
                  <span className="muted">{t.intentDetail.edit.promptText(index + 1)}</span>
                  <textarea
                    value={text}
                    onChange={(event) => {
                      const next = [...draft.prompts];
                      next[index] = event.target.value;
                      setDraft({ ...draft, prompts: next });
                    }}
                    data-testid={`edit-prompt-${index}`}
                  />
                </label>
              ))}
              <label>
                <span className="muted">{t.intentDetail.edit.reviewStatus}</span>
                <select
                  value={draft.status}
                  onChange={(event) => setDraft({ ...draft, status: event.target.value })}
                  data-testid="edit-review-status"
                >
                  {Object.entries(t.intentDetail.review).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {saveError !== null ? (
                <p className="error-text" data-testid="edit-error">
                  {t.intentDetail.edit.error(saveError)}
                </p>
              ) : null}
              <div>
                <button type="submit" disabled={saving} data-testid="edit-save">
                  {saving ? t.intentDetail.edit.saving : t.intentDetail.edit.save}
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  disabled={saving}
                  data-testid="edit-cancel"
                >
                  {t.intentDetail.edit.cancel}
                </button>
              </div>
            </form>
          )}
          {saved ? (
            <p className="muted" data-testid="edit-saved">
              {t.intentDetail.edit.saved}
            </p>
          ) : null}

          {/* Version history: the record's audit trail, newest first. */}
          <div className="intent-audit" data-testid="detail-version-history">
            <strong className="muted">{t.intentDetail.chain.audit}</strong>
            <ul>
              {chain.audit.map((entry, index) => (
                <li key={`${entry.createdAt}:${index}`}>
                  {t.intentDetail.audit.version(entry.fromVersion, entry.fromVersion + 1)} ·{" "}
                  {(t.intentDetail.audit as unknown as Record<string, string>)[entry.changeSource] ?? entry.changeSource} ·{" "}
                  <span className="muted">{entry.createdAt}</span>
                  {entry.patch !== "{}" ? <span className="muted"> · {entry.patch}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
