"use client";

import { useCallback, useState } from "react";

import { NotFoundError } from "@intentvisible/client";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { BackLink } from "../components/back-link";
import { loadPlugin, type LoadResult } from "../../../../lib/plugin/load";
import type { MarketingMapGraphPayload } from "../../../../lib/plugin/types";
import { MarketingMapView } from "../components/marketing-map-view";
import { usePluginPage } from "../use-plugin-page";

/**
 * Marketing Map (Deliverable 2): the four-column board — User Persona →
 * Use Scenario → Search Intent → Optimization Unit — generated from the
 * shop's Brand Knowledge base (POST /v1/plugin/marketing-map/generate,
 * read back through GET /v1/plugin/marketing-map). This page owns the
 * data path; the states render in MarketingMapView. Optimization-unit
 * numbers are Phase I simulated and labeled as such, never presented as
 * measurements.
 */

interface MapData {
  /** null = the API answered not_found — no map has been generated yet. */
  map: MarketingMapGraphPayload | null;
}

function loadMapData(shopId: string): Promise<LoadResult<MapData>> {
  return loadPlugin(async () => {
    try {
      const read = await getPluginClient().marketingMap(shopId);
      return { map: read.payload.map };
    } catch (error) {
      // The API's typed 404 means "no map yet" — the empty state, not an
      // error panel. Anything else surfaces.
      if (error instanceof NotFoundError) {
        return { map: null };
      }
      throw error;
    }
  });
}

export default function MarketingMapPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadMapData(shopId), []);
  const { binding, result, reload } = usePluginPage(loader);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const generate = useCallback(async () => {
    if (binding === null || generating) {
      return;
    }
    setGenerating(true);
    setGenerateError(null);
    try {
      await getPluginClient().generateMarketingMap(binding.shopId);
      reload();
    } catch (error) {
      setGenerateError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
    } finally {
      setGenerating(false);
    }
  }, [binding, generating, reload, t]);

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      <MarketingMapView
        loaded={result}
        generating={generating}
        generateError={generateError}
        onGenerate={() => void generate()}
        t={t}
      />
    </>
  );
}
