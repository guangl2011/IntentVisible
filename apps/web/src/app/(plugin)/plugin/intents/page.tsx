"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { DataModeHeader } from "../../../(dashboard)/pipeline/components/data-mode-header";
import { ErrorPanel, LoadingPanel } from "../../../(dashboard)/components/panels";
import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin } from "../../../../lib/plugin/load";
import type { IntentLibraryJobPayload } from "../../../../lib/plugin/types";
import { BackLink } from "../components/back-link";
import {
  BulkReviewBar,
  failedStepName,
  IntentLibraryFiltersBar,
  IntentLibraryTable,
  LibraryEmptyState,
  type LibraryFilters,
} from "../components/buyer-intents-panels";
import { DemoBanner } from "../components/demo-banner";
import { BlindSpotFooter } from "../components/red-lines";
import { usePluginPage } from "../use-plugin-page";

/**
 * Buyer Intent Report (correction spec §4 T6): the v3 intent library as
 * one review surface — facet filters, the persona × stage table with
 * measured-or-absent columns, bulk approve/reject, and the honest empty
 * state whose CTA generates the library with live job progress. The data
 * path is the library read alone: no seed rows, no fixture fallback.
 */

function loadLibrary(shopId: string) {
  return loadPlugin(() => getPluginClient().intentLibrary(shopId));
}

export default function BuyerIntentsPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadLibrary(shopId), []);
  const { binding, result, reload } = usePluginPage(loader);

  const [filters, setFilters] = useState<LibraryFilters>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkWorking, setBulkWorking] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [job, setJob] = useState<IntentLibraryJobPayload | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [rescoring, setRescoring] = useState(false);
  const [rescored, setRescored] = useState<string | null>(null);
  const [rescoreError, setRescoreError] = useState<string | null>(null);

  // The generation job: poll while active, and when it completes reload
  // the library so the fresh records replace the empty state.
  const jobId = job?.job_id ?? null;
  const jobActive = job?.status === "queued" || job?.status === "running";
  useEffect(() => {
    if (binding === null || !jobActive || jobId === null) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const read = await getPluginClient().intentLibraryJob(binding.shopId, jobId);
        if (cancelled) {
          return;
        }
        const next = read.payload.job;
        setJob(next);
        if (next.status === "complete" || next.status === "failed") {
          reload();
        }
      } catch {
        // A failed poll is transient — the next tick retries; a dead job
        // surfaces through the job's own error field, not a thrown panel.
      }
    };
    const timer = setInterval(() => void poll(), 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [binding, jobActive, jobId, reload]);

  const records = result?.ok ? result.data.payload.records : [];
  // FIX-10: persona_id → display name, from the records' own `persona`
  // field — the facet options label by name, filter by id.
  const personaNames = useMemo(
    () => Object.fromEntries(records.map((record) => [record.persona_id, record.persona])),
    [records],
  );
  const facets = useMemo(
    () =>
      result?.ok
        ? result.data.payload.facet_counts
        : { buyer_stage: {}, intent_category: {}, priority: {}, review_status: {}, persona: {} },
    [result],
  );
  const filtered = useMemo(
    () =>
      records.filter((record) => {
        if (filters.stage !== undefined && record.buyer_stage !== filters.stage) return false;
        if (filters.category !== undefined && record.intent_category !== filters.category) return false;
        if (filters.personaId !== undefined && record.persona_id !== filters.personaId) return false;
        if (filters.priority !== undefined) {
          const tier = record.priority.tier;
          if (filters.priority === "unscored" ? tier !== null : tier !== filters.priority) return false;
        }
        if (filters.reviewStatus !== undefined && record.review_status !== filters.reviewStatus) return false;
        return true;
      }),
    [records, filters],
  );

  const toggle = useCallback((intentId: string, on: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) {
        next.add(intentId);
      } else {
        next.delete(intentId);
      }
      return next;
    });
  }, []);

  const bulkReview = useCallback(
    async (status: "approved" | "rejected") => {
      if (binding === null || bulkWorking || selected.size === 0) {
        return;
      }
      setBulkWorking(true);
      setBulkError(null);
      try {
        // One PATCH per record — the API's edit path, so every bulk
        // approval lands in the same versioned audit trail as a single one.
        for (const intentId of selected) {
          await getPluginClient().patchIntentLibraryRecord(binding.shopId, intentId, { review_status: status });
        }
        setSelected(new Set());
        reload();
      } catch (error) {
        setBulkError(
          error instanceof Error && error.message.length > 0 ? error.message : t.libraryReport.bulk.error("unknown"),
        );
      } finally {
        setBulkWorking(false);
      }
    },
    [binding, bulkWorking, selected, reload, t],
  );

  const startGeneration = useCallback(async () => {
    if (binding === null || starting) {
      return;
    }
    setStarting(true);
    setStartError(null);
    try {
      const read = await getPluginClient().generateIntentLibrary(binding.shopId);
      setJob(read.payload.job);
    } catch (error) {
      setStartError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
    } finally {
      setStarting(false);
    }
  }, [binding, starting, t]);

  // FIX-4: the deterministic re-score — stored demand/fit/visibility in,
  // derived tiers out; no LLM and no treg call, so it is instant and free.
  const rescore = useCallback(async () => {
    if (binding === null || rescoring) {
      return;
    }
    setRescoring(true);
    setRescored(null);
    setRescoreError(null);
    try {
      const read = await getPluginClient().rescoreIntentLibrary(binding.shopId);
      setRescored(t.libraryReport.rescored(read.payload.versions_written));
      reload();
    } catch (error) {
      setRescoreError(
        error instanceof Error && error.message.length > 0
          ? t.libraryReport.rescoreError(error.message)
          : t.libraryReport.rescoreError(t.common.errorTitle),
      );
    } finally {
      setRescoring(false);
    }
  }, [binding, rescoring, reload, t]);

  const emptyLibrary = result?.ok && result.data.payload.count === 0;

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      <h1>{t.buyerIntents.title}</h1>
      <p className="muted">{t.buyerIntents.intro}</p>
      {result?.ok ? <DemoBanner dataSource={result.data.dataSource} /> : null}
      {result?.ok ? <DataModeHeader dataMode={result.data.dataMode} /> : null}
      {binding === null || result === null ? (
        <LoadingPanel label={t.simLabels.loadingIntents} />
      ) : !result.ok ? (
        <ErrorPanel message={result.error.message} />
      ) : emptyLibrary ? (
        <LibraryEmptyState job={job} starting={starting} error={startError} onStart={() => void startGeneration()} />
      ) : (
        <>
          <div className="report-actions">
            {/* Regeneration runs the same async chain as the empty state's
                CTA — the pipeline preserves merchant-edited fields, so the
                merchant's review and prompt edits survive (spec §2). */}
            <button
              type="button"
              className="primary"
              data-testid="library-regenerate"
              disabled={starting || jobActive}
              onClick={() => void startGeneration()}
            >
              {jobActive ? t.libraryReport.regenerating : t.libraryReport.regenerate}
            </button>
            {jobActive ? <p className="muted" data-testid="library-regenerate-progress">{t.libraryReport.empty.generating}</p> : null}
            {/* FIX-4: the deterministic re-score — refreshes the S/A/B tiers
                from stored demand/fit/visibility without a regeneration. */}
            <button
              type="button"
              data-testid="recalculate-priority"
              disabled={rescoring}
              onClick={() => void rescore()}
            >
              {rescoring ? t.libraryReport.rescoring : t.libraryReport.rescore}
            </button>
            {rescored !== null ? (
              <p className="muted" data-testid="recalculated-priority">{rescored}</p>
            ) : null}
            {rescoreError !== null ? (
              <p className="error-text" data-testid="recalculate-priority-error">{rescoreError}</p>
            ) : null}
            {/* A failed regeneration is never silent and never dressed up
                as a success: the failed step and its typed reason stay on
                screen while the (stale) library remains visible below. */}
            {job?.status === "failed" && job.error !== null ? (
              <p className="error-text" data-testid="library-regenerate-error">
                {t.libraryReport.failedStep(failedStepName(job), job.error.reason)} {job.error.detail}
              </p>
            ) : null}
          </div>
          <IntentLibraryFiltersBar
            facets={facets}
            filters={filters}
            onChange={setFilters}
            personaNames={personaNames}
          />
          <BulkReviewBar
            count={selected.size}
            working={bulkWorking}
            error={bulkError}
            onApprove={() => void bulkReview("approved")}
            onReject={() => void bulkReview("rejected")}
          />
          <IntentLibraryTable records={filtered} selected={selected} onToggle={toggle} />
        </>
      )}

      <BlindSpotFooter items={t.blindSpots.intents} />
    </>
  );
}
