"use client";

import { useCallback, useState } from "react";

import { NotFoundError } from "@intentvisible/client";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { BackLink } from "../components/back-link";
import { DemoBanner } from "../components/demo-banner";
import { loadPlugin, type LoadResult } from "../../../../lib/plugin/load";
import type { MarketingMapResponse, PluginDataSource, SiteIntentRunPayload } from "../../../../lib/plugin/types";
import { MarketingMapView } from "../components/marketing-map-view";
import { usePluginPage } from "../use-plugin-page";

/**
 * Marketing Map (Deliverable 2): the three-column board — User Persona →
 * Use Scenario → Search Intent — generated from the shop's Brand Knowledge
 * base (POST /v1/plugin/marketing-map/generate, read back through
 * GET /v1/plugin/marketing-map). This page owns the data path; the states
 * render in MarketingMapView. Derived node fields are Phase I simulated
 * and labeled as such, never presented as measurements.
 *
 * The site-intent match run rides alongside the map: the board's intent
 * cards show their matched landing pages (or the explicit unmatched
 * gap), produced by POST /v1/plugin/site-intent/match over the map and
 * the product inventory.
 */

interface MapData {
  /** null = the API answered not_found — no map has been generated yet. The envelope carries the legacy flag. */
  map: MarketingMapResponse | null;
  /** null = the API answered not_found — no match run yet. */
  siteIntent: SiteIntentRunPayload | null;
  dataSource: PluginDataSource;
}

function loadMapData(shopId: string): Promise<LoadResult<MapData>> {
  return loadPlugin(async () => {
    try {
      const [read, matchRead] = await Promise.all([
        getPluginClient().marketingMap(shopId),
        // The typed 404 means "no match run yet" — an empty state, not
        // an error panel. Anything else surfaces.
        getPluginClient().siteIntent(shopId).catch((error: unknown) => {
          if (error instanceof NotFoundError) {
            return null;
          }
          throw error;
        }),
      ]);
      return { map: read.payload, siteIntent: matchRead === null ? null : matchRead.payload.run, dataSource: read.dataSource };
    } catch (error) {
      // The map read's typed 404 means "no map yet" — the empty state,
      // not an error panel. Anything else surfaces. The data mode comes
      // from a real read, never a default guess: a live-mode shop with
      // no map must not see a Demo-data banner.
      if (error instanceof NotFoundError) {
        const modeRead = await getPluginClient().intentLibrary(shopId);
        return { map: null, siteIntent: null, dataSource: modeRead.dataSource };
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
  const [matching, setMatching] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);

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

  const runMatch = useCallback(async () => {
    if (binding === null || matching) {
      return;
    }
    setMatching(true);
    setMatchError(null);
    try {
      await getPluginClient().runSiteIntentMatch(binding.shopId);
      reload();
    } catch (error) {
      // A typed 409 (map or inventory missing) is a prerequisite gap,
      // not a crash — say what must run first.
      setMatchError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
    } finally {
      setMatching(false);
    }
  }, [binding, matching, reload, t]);

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      {result?.ok ? <DemoBanner dataSource={result.data.dataSource} /> : null}
      <MarketingMapView
        loaded={result}
        generating={generating}
        generateError={generateError}
        onGenerate={() => void generate()}
        matching={matching}
        matchError={matchError}
        onRunMatch={() => void runMatch()}
        t={t}
      />
    </>
  );
}
