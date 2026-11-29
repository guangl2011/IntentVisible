"use client";

import { ErrorPanel, LoadingPanel } from "../../../(dashboard)/components/panels";
import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type { LoadResult } from "../../../../lib/plugin/load";
import type { ProductInventoryPayload, ProductInventoryPagePayload } from "../../../../lib/plugin/types";

/**
 * Presentational product-landing-page inventory states, extracted from the
 * page so the renders are unit-testable: loading, load error, the
 * conservative empty state (no run has ever been persisted — "not yet
 * researched", never "zero products"), and the run table with
 * classification badges, per-page evidence, and provenance labels.
 */

export interface ProductInventoryViewProps {
  loaded: LoadResult<ProductInventoryPayload | null> | null;
  running: boolean;
  runError: string | null;
  onRun: () => void;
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

export function ProductInventoryView({ loaded, running, runError, onRun, t }: ProductInventoryViewProps) {
  const inventory = loaded?.ok ? loaded.data : null;
  const inv = t.products.inventory;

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
      <table className="table" data-testid="product-inventory-table">
        <thead>
          <tr>
            <th>{inv.headers.url}</th>
            <th>{inv.headers.title}</th>
            <th>{inv.headers.classification}</th>
            <th>{inv.headers.evidence}</th>
          </tr>
        </thead>
        <tbody>
          {inventory.pages.map((page) => (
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
                <ul className="muted">
                  {page.evidence.map((item, index) => (
                    <li key={`${item.kind}-${index}`}>
                      <span className="mono">{item.kind}</span> — {item.detail}
                    </li>
                  ))}
                </ul>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
