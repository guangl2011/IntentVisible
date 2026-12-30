"use client";

import Link from "next/link";

import { ErrorPanel, LoadingPanel } from "../../../(dashboard)/components/panels";
import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type { LoadResult } from "../../../../lib/plugin/load";
import type {
  IntentLibraryRecordPayload,
  ProductInventoryPayload,
  ProductInventoryPagePayload,
  SiteIntentRunPayload,
} from "../../../../lib/plugin/types";

/**
 * Presentational product-landing-page inventory states, extracted from the
 * page so the renders are unit-testable: loading, load error, the
 * conservative empty state (no run has ever been persisted — "not yet
 * researched", never "zero products"), and the run table with
 * classification badges, per-page evidence, and provenance labels.
 *
 * The site-intent match run (when one exists) adds the per-page
 * "matched intents" indication and the unmatched-intents summary —
 * intents with no matching page are a real optimization gap, never a
 * forced match.
 */

export interface ProductInventoryViewProps {
  loaded: LoadResult<{
    inventory: ProductInventoryPayload | null;
    siteIntent: SiteIntentRunPayload | null;
    /** The v3 library records — the intent column joins against these (approved first). */
    library: IntentLibraryRecordPayload[];
  }> | null;
  running: boolean;
  runError: string | null;
  onRun: () => void;
  matching: boolean;
  matchError: string | null;
  onRunMatch: () => void;
  t: Dictionary;
}

function classificationBadgeClass(classification: ProductInventoryPagePayload["classification"]): string {
  switch (classification) {
    case "product_landing_page":
      return "badge badge-APPROVED";
    case "likely_product":
      return "badge badge-PENDING_APPROVAL";
    case "collection_or_other":
      return "badge badge-neutral";
    case "uncertain":
      return "badge badge-heuristic";
  }
}

function classificationLabel(classification: ProductInventoryPagePayload["classification"], t: Dictionary): string {
  switch (classification) {
    case "product_landing_page":
      return t.products.inventory.classification.productLandingPage;
    case "likely_product":
      return t.products.inventory.classification.likelyProduct;
    case "collection_or_other":
      return t.products.inventory.classification.collectionOrOther;
    case "uncertain":
      return t.products.inventory.classification.uncertain;
  }
}

function provenanceBadgeClass(provenance: ProductInventoryPagePayload["provenance"]): string {
  return provenance === "crawl_measured" ? "badge badge-measured" : "badge badge-heuristic";
}

function provenanceLabel(provenance: ProductInventoryPagePayload["provenance"], t: Dictionary): string {
  return provenance === "crawl_measured" ? t.products.inventory.crawlMeasured : t.products.inventory.heuristic;
}

/** Inverts the run into page URL → the intents that matched it. */
function intentsByPage(run: SiteIntentRunPayload): Map<string, Array<{ intentId: string; status: "matched" | "unmatched" }>> {
  const byPage = new Map<string, Array<{ intentId: string; status: "matched" | "unmatched" }>>();
  for (const record of run.intents) {
    for (const match of record.matches) {
      const existing = byPage.get(match.url) ?? [];
      existing.push({ intentId: record.intent_id, status: record.status });
      byPage.set(match.url, existing);
    }
  }
  return byPage;
}

export function ProductInventoryView({
  loaded,
  running,
  runError,
  onRun,
  matching,
  matchError,
  onRunMatch,
  t,
}: ProductInventoryViewProps) {
  const data = loaded?.ok ? loaded.data : null;
  const inventory = data?.inventory ?? null;
  const siteIntent = data?.siteIntent ?? null;
  const library = data?.library ?? [];
  const recordsById = new Map(library.map((record) => [record.intent_id, record]));
  const inv = t.products.inventory;
  const cov = t.products.intentCoverage;
  const st = t.siteIntent;

  if (loaded === null) {
    return <LoadingPanel label={inv.title} />;
  }
  if (!loaded.ok) {
    return <ErrorPanel message={loaded.error.message} />;
  }
  if (inventory === null) {
    return (
      <section className="card" data-testid="product-inventory-empty">
        <div className="intent-head">
          <h3>{inv.empty.title}</h3>
        </div>
        <p className="muted">{inv.empty.hint}</p>
        <p className="muted">{inv.empty.why}</p>
        {runError !== null ? <ErrorPanel message={runError} /> : null}
        <button type="button" className="primary" data-testid="product-inventory-run" disabled={running} onClick={onRun}>
          {running ? inv.running : inv.run}
        </button>
      </section>
    );
  }

  const byPage = siteIntent === null ? new Map<string, Array<{ intentId: string; status: "matched" | "unmatched" }>>() : intentsByPage(siteIntent);
  const unmatched = siteIntent?.intents.filter((record) => record.status === "unmatched") ?? [];

  return (
    <section data-testid="product-inventory">
      <div className="card" data-testid="product-inventory-meta">
        <div className="intent-head">
          <h3>{inv.title}</h3>
          <span className="badge badge-neutral">{inv.versionLabel(inventory.version)}</span>
        </div>
        <p className="muted">{inv.intro}</p>
        <p className="muted">
          {inv.platformLabel}: <span className="mono">{inventory.platform}</span> ·{" "}
          {inv.provenanceLabel}: <span className="mono">{inventory.provenance}</span>
        </p>
        {runError !== null ? <ErrorPanel message={runError} /> : null}
        <button type="button" className="primary" data-testid="product-inventory-rerun" disabled={running} onClick={onRun}>
          {running ? inv.running : inv.rerun}
        </button>
      </div>
      {/* The intent↔page match run over this inventory — per-page matched
          intents below, versioned on its own. Idempotent re-runs. */}
      <div className="card" data-testid="site-intent-controls">
        <p className="muted">{st.emptyHint}</p>
        {siteIntent !== null ? (
          <p className="muted">
            {st.versionLabel(siteIntent.version)} · {st.modeLabel}:{" "}
            <span className="mono">{siteIntent.matching_mode}</span> · {st.provenanceLabel}:{" "}
            <span className="mono">{siteIntent.provenance}</span>
          </p>
        ) : null}
        {matchError !== null ? <ErrorPanel message={matchError} /> : null}
        <button type="button" className="primary" data-testid="site-intent-run" disabled={matching} onClick={onRunMatch}>
          {matching ? st.running : siteIntent === null ? st.run : st.rerun}
        </button>
      </div>
      <table className="table" data-testid="product-inventory-table">
        <thead>
          <tr>
            <th>{inv.headers.url}</th>
            <th>{inv.headers.title}</th>
            <th>{inv.headers.classification}</th>
            <th>{inv.headers.evidence}</th>
            <th>{st.matchedIntents}</th>
          </tr>
        </thead>
        <tbody>
          {inventory.pages.map((page) => {
            const matched = byPage.get(page.url) ?? [];
            return (
              <tr key={page.url}>
                <td className="mono">
                  <a href={page.url} target="_blank" rel="noreferrer">
                    {page.url}
                  </a>
                </td>
                <td>{page.title ?? "—"}</td>
                <td>
                  <span className={classificationBadgeClass(page.classification)}>
                    {classificationLabel(page.classification, t)}
                  </span>{" "}
                  <span className={provenanceBadgeClass(page.provenance)}>{provenanceLabel(page.provenance, t)}</span>
                </td>
                <td>
                  <details>
                  <summary>{inv.evidenceCount(page.evidence.length)}</summary>
                  <ul className="muted">
                    {page.evidence.map((item, index) => (
                      <li key={`${item.kind}-${index}`}>
                        <span className="mono">{item.kind}</span> — {item.detail}
                      </li>
                    ))}
                  </ul>
                  </details>
                </td>
                <td data-testid={`page-matched-intents-${page.url}`}>
                  {matched.length === 0 ? (
                    <span className="muted">—</span>
                  ) : (
                    matched
                      .map(({ intentId }) => {
                        const record = recordsById.get(intentId);
                        // Every match-run intent joins to a library record by
                        // construction; the id fallback keeps a missing one
                        // visible instead of silently dropped.
                        const name = record?.intent_name ?? intentId;
                        const approved = record?.review_status === "approved";
                        return (
                          <Link key={intentId} href={`/plugin/intents/${intentId}`}>
                            <span
                              className={`badge ${approved ? "badge-APPROVED" : "badge-neutral"}`}
                              data-testid={`page-matched-intent-${intentId}`}
                            >
                              {name}
                            </span>
                          </Link>
                        );
                      })
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {siteIntent !== null && unmatched.length > 0 ? (
        <div className="card" data-testid="coverage-gaps">
          <div className="intent-head">
            <h3>{cov.gapsTitle}</h3>
          </div>
          <p className="muted">{cov.gapsNote(unmatched.length)}</p>
          <ul>
            {[...unmatched].sort((a, b) => a.intent_id.localeCompare(b.intent_id)).map((record) => {
              const libraryRecord = recordsById.get(record.intent_id);
              return (
                <li key={record.intent_id} data-testid={`coverage-gap-${record.intent_id}`}>
                  <Link href={`/plugin/intents/${record.intent_id}`}>
                    {libraryRecord?.intent_name ?? record.intent_id}
                  </Link>{" "}
                  <span className="badge badge-PENDING_APPROVAL">{cov.statusUnmatched}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
