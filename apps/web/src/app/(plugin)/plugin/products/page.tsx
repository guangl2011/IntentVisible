"use client";

import { useCallback, useState } from "react";

import { NotFoundError } from "@intentvisible/client";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin, type LoadResult } from "../../../../lib/plugin/load";
import type {
  IntentLibraryRecordPayload,
  PluginDataSource,
  ProductInventoryPayload,
  SiteIntentRunPayload,
} from "../../../../lib/plugin/types";
import { BackLink } from "../components/back-link";
import { DemoBanner } from "../components/demo-banner";
import { BlindSpotFooter } from "../components/red-lines";
import { ProductInventoryView } from "../components/products-inventory-view";
import { usePluginPage } from "../use-plugin-page";

/**
 * Products & SKUs (correction spec §4 T6): the site-research product
 * landing-page inventory, and the intent ↔ page coverage section — the
 * intent column comes from the site-intent run joined to the v3 library
 * records (approved first), and unmatched intents render as coverage
 * gaps. No SKU_MAPPINGS fixture rows anywhere: the mapping a live
 * merchant sees is the match run's output, never demo data.
 */

interface ProductsData {
  /** null = the API answered not_found — no run has been persisted yet. */
  inventory: ProductInventoryPayload | null;
  /** null = the API answered not_found — no match run yet. */
  siteIntent: SiteIntentRunPayload | null;
  /** The v3 library records — the intent column joins against these. */
  library: IntentLibraryRecordPayload[];
  dataSource: PluginDataSource;
}

function loadInventoryData(shopId: string): Promise<LoadResult<ProductsData>> {
  return loadPlugin(async () => {
    try {
      const [read, matchRead, libraryRead] = await Promise.all([
        getPluginClient().productInventory(shopId),
        // Typed 404s mean "not produced yet" — empty states, not errors.
        getPluginClient().siteIntent(shopId).catch((error: unknown) => {
          if (error instanceof NotFoundError) {
            return null;
          }
          throw error;
        }),
        getPluginClient()
          .intentLibrary(shopId)
          .catch((error: unknown) => {
            if (error instanceof NotFoundError) {
              return null;
            }
            throw error;
          }),
      ]);
      return {
        inventory: read.payload,
        siteIntent: matchRead === null ? null : matchRead.payload.run,
        library: libraryRead === null ? [] : libraryRead.payload.records,
        dataSource: read.dataSource,
      };
    } catch (error) {
      // The inventory read's typed 404 means "no run yet" — the conservative
      // empty state, not an error panel. Anything else surfaces. The data
      // mode comes from a real read, never a default guess.
      if (error instanceof NotFoundError) {
        const modeRead = await getPluginClient().intentLibrary(shopId);
        return { inventory: null, siteIntent: null, library: [], dataSource: modeRead.dataSource };
      }
      throw error;
    }
  });
}

export default function ProductsPage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadInventoryData(shopId), []);
  const { binding, result, reload } = usePluginPage(loader);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);

  const run = useCallback(async () => {
    if (binding === null || running) {
      return;
    }
    setRunning(true);
    setRunError(null);
    try {
      await getPluginClient().generateProductInventory(binding.shopId);
      reload();
    } catch (error) {
      setRunError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
    } finally {
      setRunning(false);
    }
  }, [binding, running, reload, t]);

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
      // A typed 409 (map or inventory missing) is a prerequisite gap —
      // say what must run first.
      setMatchError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
    } finally {
      setMatching(false);
    }
  }, [binding, matching, reload, t]);

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      <h1>{t.products.title}</h1>
      <p className="muted">{t.products.intro}</p>
      {result?.ok ? <DemoBanner dataSource={result.data.dataSource} /> : null}

      <ProductInventoryView
        loaded={result}
        running={running}
        runError={runError}
        onRun={() => void run()}
        matching={matching}
        matchError={matchError}
        onRunMatch={() => void runMatch()}
        t={t}
      />

      <BlindSpotFooter items={t.blindSpots.products} />
    </>
  );
}
