import { ErrorPanel, LoadingPanel } from "../../../(dashboard)/components/panels";
import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type { LoadResult } from "../../../../lib/plugin/load";
import type { MarketingMapGraphPayload } from "../../../../lib/plugin/types";
import { BlindSpotFooter, SimulatedLabel } from "./red-lines";
import { MarketingMapBoard } from "./marketing-map-board";

/**
 * Presentational Marketing Map states (Deliverable 2), extracted from the
 * page so the empty/generated renders are unit-testable with
 * react-dom/server: loading, load error, empty (a single Generate
 * action), and generated (provenance card + Regenerate + board). The
 * page owns the data path and passes state down.
 */

export interface MarketingMapViewProps {
  loaded: LoadResult<{ map: MarketingMapGraphPayload | null }> | null;
  generating: boolean;
  generateError: string | null;
  onGenerate: () => void;
  t: Dictionary;
}

export function MarketingMapView({
  loaded,
  generating,
  generateError,
  onGenerate,
  t,
}: MarketingMapViewProps) {
  const map = loaded?.ok ? loaded.data.map : null;
  return (
    <>
      <h1>{t.marketingMap.title}</h1>
      <p className="muted">{t.marketingMap.intro}</p>

      {loaded === null ? (
        <LoadingPanel label={t.marketingMap.title} />
      ) : !loaded.ok ? (
        <ErrorPanel message={loaded.error.message} />
      ) : map === null ? (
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
      ) : (
        <>
          <div className="card" data-testid="marketing-map-controls">
            <SimulatedLabel what={t.common.simulatedChip(t.marketingMap.columns.unit)} />
            <p className="muted">{t.marketingMap.provenanceNote(map.map_version, map.kb_version)}</p>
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
          <MarketingMapBoard graph={map} t={t.marketingMap} />
        </>
      )}

      <BlindSpotFooter items={t.blindSpots.marketingMap} />
    </>
  );
}
