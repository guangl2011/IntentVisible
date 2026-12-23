"use client";

import Link from "next/link";

import type {
  IntentLibraryJobPayload,
  IntentLibraryRecordPayload,
} from "../../../../lib/plugin/types";
import { useT } from "../../../../lib/plugin/i18n/locale";

/**
 * Buyer Intent Report panels (correction spec §4 T6): the v3 library as
 * one review table, grouped by persona × buyer stage, with facet filters
 * (stage, category, persona, priority, review status), the measured-or-
 * absent columns rendered as such ("Not measured", never 0), landing-page
 * coverage (✓ / gap), and bulk approve/reject over PATCH. The empty state
 * is the generate CTA with live job progress — never fixture rows.
 */

/** The facet_counts block the library list read returns (whole-library counts). */
export type FacetCounts = {
  buyer_stage: Record<string, number>;
  intent_category: Record<string, number>;
  priority: Record<string, number>;
  review_status: Record<string, number>;
  persona: Record<string, number>;
};

export interface LibraryFilters {
  stage?: string;
  category?: string;
  personaId?: string;
  priority?: string;
  reviewStatus?: string;
}

/** Groups the library by persona → buyer stage, deterministic in both levels. */
export function groupByPersonaStage(records: IntentLibraryRecordPayload[]): {
  personaId: string;
  persona: string;
  stages: { stage: string; records: IntentLibraryRecordPayload[] }[];
}[] {
  const byPersona = new Map<string, string>();
  for (const record of records) {
    if (!byPersona.has(record.persona_id)) {
      byPersona.set(record.persona_id, record.persona);
    }
  }
  return [...byPersona.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([personaId, persona]) => {
      const personaRecords = records.filter((record) => record.persona_id === personaId);
      const stages = [...new Set(personaRecords.map((record) => record.buyer_stage))].sort();
      return {
        personaId,
        persona,
        stages: stages.map((stage) => ({
          stage,
          records: personaRecords.filter((record) => record.buyer_stage === stage),
        })),
      };
    });
}

/** The priority cell: the derived tier, or "Unscored — reason" naming the missing input. */
function PriorityCell({ record }: { record: IntentLibraryRecordPayload }) {
  const t = useT();
  if (record.priority.tier !== null) {
    return (
      <span className={`badge badge-priority-${record.priority.tier}`} data-testid={`priority-${record.intent_id}`}>
        {record.priority.tier}
      </span>
    );
  }
  const reason = record.priority.unscored_reason ?? "unavailable";
  const known = (t.libraryReport.unscoredReasons as Record<string, string | undefined>)[reason];
  return (
    <span className="muted" data-testid={`unscored-${record.intent_id}`}>
      {t.libraryReport.unscored(known ?? reason)}
    </span>
  );
}

/** The volume cell: the measured number with its source, or "Not measured" — never a 0 filler. */
function VolumeCell({ record }: { record: IntentLibraryRecordPayload }) {
  const t = useT();
  if (record.demand.status !== "measured" || record.demand.monthly_search_volume === null) {
    return <span className="muted">{t.libraryReport.notMeasured}</span>;
  }
  return (
    <span data-testid={`volume-${record.intent_id}`}>
      {record.demand.monthly_search_volume.toLocaleString("en-US")}
      <span className="muted"> · {record.demand.source}</span>
    </span>
  );
}

/** The visibility cell: the measured percentage with its status, or "Not measured". */
function VisibilityCell({ record }: { record: IntentLibraryRecordPayload }) {
  const t = useT();
  if (record.measurement_status === "not_measured" || record.measurement_status === "imported" || record.visibility_pct === null) {
    return <span className="muted">{t.libraryReport.notMeasured}</span>;
  }
  return (
    <span data-testid={`visibility-${record.intent_id}`}>
      {record.visibility_pct.toFixed(1)}% <span className="muted">· {record.measurement_status}</span>
    </span>
  );
}

function ReviewCell({ record }: { record: IntentLibraryRecordPayload }) {
  const t = useT();
  const labels = t.intentDetail.review as Record<string, string>;
  return (
    <span data-testid={`review-${record.intent_id}`}>
      <span className={`badge badge-review-${record.review_status}`}>{labels[record.review_status]}</span>
      {record.merchant_edited ? <span className="muted"> · {t.libraryReport.merchantEdited}</span> : null}
    </span>
  );
}

/** The filter bar: five facet selects, every option carrying its facet count. */
export function IntentLibraryFiltersBar({
  facets,
  filters,
  onChange,
}: {
  facets: FacetCounts;
  filters: LibraryFilters;
  onChange: (next: LibraryFilters) => void;
}) {
  const t = useT();
  const personaNames = Object.keys(facets.persona).sort();
  const select = (
    key: keyof LibraryFilters,
    label: string,
    options: { value: string; label: string }[],
    current: string | undefined,
  ) => (
    <label className="library-filter">
      <span className="muted">{label}</span>
      <select
        value={current ?? ""}
        onChange={(event) => onChange({ ...filters, [key]: event.target.value === "" ? undefined : event.target.value })}
        data-testid={`library-filter-${key}`}
      >
        <option value="">{t.libraryReport.filters.all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="library-filters" data-testid="library-filters">
      {select("stage", t.libraryReport.filters.stage, keysWithCounts(facets.buyer_stage), filters.stage)}
      {select("category", t.libraryReport.filters.category, keysWithCounts(facets.intent_category), filters.category)}
      {select(
        "personaId",
        t.libraryReport.filters.persona,
        personaNames.map((id) => ({ value: id, label: id })),
        filters.personaId,
      )}
      {select(
        "priority",
        t.libraryReport.filters.priority,
        keysWithCounts(facets.priority),
        filters.priority,
      )}
      {select(
        "reviewStatus",
        t.libraryReport.filters.reviewStatus,
        keysWithCounts(facets.review_status),
        filters.reviewStatus,
      )}
    </div>
  );
}

/** Facet entries in a stable order, "unscored" pinned last where present. */
function keysWithCounts(facet: Record<string, number>): { value: string; label: string }[] {
  return Object.entries(facet)
    .sort(([a], [b]) => (a === "unscored" ? 1 : b === "unscored" ? -1 : a.localeCompare(b)))
    .map(([value, count]) => ({ value, label: `${value} (${count})` }));
}

/** The persona × stage grouped review table with per-row selection. */
export function IntentLibraryTable({
  records,
  selected,
  onToggle,
}: {
  records: IntentLibraryRecordPayload[];
  selected: ReadonlySet<string>;
  onToggle: (intentId: string, on: boolean) => void;
}) {
  const t = useT();
  return (
    <>
      {groupByPersonaStage(records).map((group) => (
        <div key={group.personaId} className="persona-group" data-testid={`persona-group-${group.personaId}`}>
          {group.stages.map((stageGroup) => (
            <div key={stageGroup.stage} className="card">
              <div className="intent-head">
                <h3>
                  {group.persona} · {stageGroup.stage}
                </h3>
                <span className="muted">{t.buyerIntents.unitCount(stageGroup.records.length)}</span>
              </div>
              <table className="table" data-testid="library-table">
                <thead>
                  <tr>
                    <th aria-label="select" />
                    <th>{t.libraryReport.columns.intent}</th>
                    <th>{t.libraryReport.columns.stage}</th>
                    <th>{t.libraryReport.columns.category}</th>
                    <th>{t.libraryReport.columns.priority}</th>
                    <th>{t.libraryReport.columns.volume}</th>
                    <th>{t.libraryReport.columns.visibility}</th>
                    <th>{t.libraryReport.columns.landingPage}</th>
                    <th>{t.libraryReport.columns.reviewStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {stageGroup.records.map((record) => (
                    <tr key={record.intent_id} data-testid={`library-row-${record.intent_id}`}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(record.intent_id)}
                          onChange={(event) => onToggle(record.intent_id, event.target.checked)}
                          aria-label={record.intent_name}
                        />
                      </td>
                      <td>
                        <Link href={`/plugin/intents/${record.intent_id}`}>{record.intent_name}</Link>
                        <div className="muted">{record.pain_point}</div>
                      </td>
                      <td>{record.buyer_stage}</td>
                      <td>{record.intent_category}</td>
                      <td>
                        <PriorityCell record={record} />
                      </td>
                      <td>
                        <VolumeCell record={record} />
                      </td>
                      <td>
                        <VisibilityCell record={record} />
                      </td>
                      <td data-testid={`landing-${record.intent_id}`}>
                        {record.landing_urls.length > 0 ? (
                          <span className="badge badge-APPROVED">{t.libraryReport.landingCovered}</span>
                        ) : (
                          <span className="badge badge-DENIED">{t.libraryReport.landingGap}</span>
                        )}
                      </td>
                      <td>
                        <ReviewCell record={record} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/** The bulk review bar — appears when rows are selected; one PATCH per record. */
export function BulkReviewBar({
  count,
  working,
  error,
  onApprove,
  onReject,
}: {
  count: number;
  working: boolean;
  error: string | null;
  onApprove: () => void;
  onReject: () => void;
}) {
  const t = useT();
  if (count === 0) {
    return error === null ? null : <p className="error-text">{error}</p>;
  }
  return (
    <div className="bulk-review-bar" data-testid="bulk-review-bar" role="toolbar">
      <span className="muted">{t.libraryReport.bulk.selected(count)}</span>
      <button type="button" disabled={working} onClick={onApprove} data-testid="bulk-approve">
        {t.libraryReport.bulk.approve}
      </button>
      <button type="button" disabled={working} onClick={onReject} data-testid="bulk-reject">
        {t.libraryReport.bulk.reject}
      </button>
      {working ? <span className="muted">{t.libraryReport.bulk.working}</span> : null}
      {error !== null ? <span className="error-text">{error}</span> : null}
    </div>
  );
}

/** The name of the step a failed job died in — for the error surface. */
export function failedStepName(job: IntentLibraryJobPayload): string {
  return job.steps.find((step) => step.status === "failed")?.step ?? "unknown";
}

/** The empty state: the generate CTA plus live job progress — never fixture rows. */
export function LibraryEmptyState({
  job,
  starting,
  error,
  onStart,
}: {
  job: IntentLibraryJobPayload | null;
  starting: boolean;
  error: string | null;
  onStart: () => void;
}) {
  const t = useT();
  const running = job !== null && (job.status === "queued" || job.status === "running");
  return (
    <div className="card empty-card" data-testid="library-empty-state">
      <strong>{t.libraryReport.empty.title}</strong>
      <p className="muted">{t.libraryReport.empty.body}</p>
      {error !== null ? <p className="error-text">{error}</p> : null}
      {job?.error != null ? (
        <p className="error-text" data-testid="library-job-error">
          {t.libraryReport.failedStep(failedStepName(job), job.error.reason)} {job.error.detail}
        </p>
      ) : null}
      {job === null || job.status === "failed" ? (
        <button type="button" onClick={onStart} disabled={starting || running} data-testid="generate-library-cta">
          {t.libraryReport.empty.cta}
        </button>
      ) : (
        <p data-testid="library-job-progress">{t.libraryReport.empty.generating}</p>
      )}
      {job !== null ? (
        <ul className="muted" data-testid="library-job-steps">
          {job.steps.map((step) => (
            <li key={`${step.step}:${step.status}`}>
              {step.step}: {step.status}
              {step.detail !== undefined ? ` — ${step.detail}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {job !== null && job.records_written > 0 ? (
        <p data-testid="library-job-records">{t.libraryReport.empty.recordsWritten(job.records_written)}</p>
      ) : null}
    </div>
  );
}
