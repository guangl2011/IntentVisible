import Link from "next/link";

import { ErrorPanel, LoadingPanel } from "../../../(dashboard)/components/panels";
import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type { LoadResult } from "../../../../lib/plugin/load";
import type { MarketingMapResponse, SiteIntentRunPayload } from "../../../../lib/plugin/types";
import { BlindSpotFooter, SimulatedLabel } from "./red-lines";
import { MarketingMapBoard } from "./marketing-map-board";

/**
 * Presentational Marketing Map states, extracted from the page so the
 * renders are unit-testable with react-dom/server: loading, load error,
 * empty (a single Generate action), legacy (a regenerate prompt — a
 * stored pre-T2 map is marked, its raw payload never faked into the new
 * shape), and generated (provenance card + Regenerate + board). The page
 * owns the data path and passes state down. The intent↔page match run
 * (site-intent surface) rides alongside the map.
 */

export interface MarketingMapViewProps {
  loaded: LoadResult<{ map: MarketingMapResponse | null; siteIntent: SiteIntentRunPayload | null }> | null;
  generating: boolean;
  generateError: string | null;
  onGenerate: () => void;
  matching: boolean;
  matchError: string | null;
  onRunMatch: () => void;
  t: Dictionary;
}

export function MarketingMapView({
  loaded,
  generating,
  generateError,
  onGenerate,
  matching,
  matchError,
  onRunMatch,
  t,
}: MarketingMapViewProps) {
  const entry = loaded?.ok ? loaded.data.map : null;
  const siteIntent = loaded?.ok ? loaded.data.siteIntent : null;
  const st = t.siteIntent;
  return (
    <>
      <h1>{t.marketingMap.title}</h1>
      <p className="muted">{t.marketingMap.intro}</p>

      {loaded === null ? (
        <LoadingPanel label={t.marketingMap.title} />
      ) : !loaded.ok ? (
        <ErrorPanel message={loaded.error.message} />
      ) : entry === null ? (
        <div className="card" data-testid="marketing-map-empty">
          <div className="intent-head">
            <h3>{t.marketingMap.emptyTitle}</h3>
          </div>
          <p className="muted">{t.marketingMap.emptyHint}</p>
          {generateError !== null ? <ErrorPanel message={generateError} /> : null}
          <button
            type="button"
            className="primary"
            data-testid="marketing-map-generate"
            disabled={generating}
            onClick={onGenerate}
          >
            {generating ? t.marketingMap.generating : t.marketingMap.generate}
          </button>
        </div>
      ) : entry.legacy ? (
        <div className="card" data-testid="marketing-map-legacy">
          <div className="intent-head">
            <h3>{t.marketingMap.legacyTitle}</h3>
          </div>
          <p className="muted">{t.marketingMap.legacyHint}</p>
          {generateError !== null ? <ErrorPanel message={generateError} /> : null}
          <button
            type="button"
            className="primary"
            data-testid="marketing-map-regenerate"
            disabled={generating}
            onClick={onGenerate}
          >
            {generating ? t.marketingMap.generating : t.marketingMap.regenerate}
          </button>
        </div>
      ) : (
        <>
          <div className="card" data-testid="marketing-map-controls">
            <SimulatedLabel what={t.marketingMap.title} />
            {/* The provenance line is itself the chain link: the map is
                generated from the KB, and this opens the KB surface where
                Regenerate picks up the latest version. */}
            <Link
              href="/plugin/brand-knowledge"
              className="muted"
              data-testid="kb-provenance-link"
              title={t.marketingMap.provenanceLinkTitle}
            >
              {t.marketingMap.provenanceNote(entry.version, entry.kb_version)}
            </Link>
            <p className="muted">
              {t.marketingMap.modelLabel}: <span className="mono">{entry.map.provenance.source}</span>
              {entry.inventory_run_id === null ? (
                <>
                  {" · "}
                  <span data-testid="marketing-map-inventory-missing">{t.marketingMap.inventoryMissing}</span>
                </>
              ) : null}
            </p>
            {generateError !== null ? <ErrorPanel message={generateError} /> : null}
            <button
              type="button"
              data-testid="marketing-map-regenerate"
              disabled={generating}
              onClick={onGenerate}
            >
              {generating ? t.marketingMap.generating : t.marketingMap.regenerate}
            </button>
          </div>
          {/* The intent↔page match run — a surface over the same map and
              the product inventory, versioned on its own. Idempotent:
              re-running with unchanged inputs returns the same run. */}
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
            <button type="button" data-testid="site-intent-run" disabled={matching} onClick={onRunMatch}>
              {matching ? st.running : siteIntent === null ? st.run : st.rerun}
            </button>
          </div>
          <MarketingMapBoard graph={entry.map} siteIntent={siteIntent} t={t.marketingMap} st={st} />
        </>
      )}

      <BlindSpotFooter items={t.blindSpots.marketingMap} />
    </>
  );
}
