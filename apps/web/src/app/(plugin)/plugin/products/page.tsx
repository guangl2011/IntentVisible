"use client";

import { useCallback, useState } from "react";

import { NotFoundError } from "@intentvisible/client";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin, type LoadResult } from "../../../../lib/plugin/load";
import type { ProductInventoryPayload, SiteIntentRunPayload } from "../../../../lib/plugin/types";
import { SKU_MAPPINGS } from "../../../../lib/plugin/demo-fixtures";
import { BackLink } from "../components/back-link";
import { BlindSpotFooter, SimulatedLabel } from "../components/red-lines";
import { ProductInventoryView } from "../components/products-inventory-view";
import { usePluginPage } from "../use-plugin-page";

/**
 * Products & SKUs (design v1.5 §2.3): the site-research product
 * landing-page inventory above (POST/GET /v1/plugin/products/inventory —
 * discovered, classified, provenance-labeled), and the SKU ↔ intent
 * many-to-many mapping below (Phase I simulated, labeled as such).
 *
 * The site-intent match run (POST/GET /v1/plugin/site-intent) supplies
 * the per-page "matched intents" indication: which Marketing Map search
 * intents each inventory page serves — matched with evidence, or
 * explicitly unmatched (an optimization gap, never a forced match).
 */

interface ProductsData {
  /** null = the API answered not_found — no run has been persisted yet. */
  inventory: ProductInventoryPayload | null;
  /** null = the API answered not_found — no match run yet. */
  siteIntent: SiteIntentRunPayload | null;
  /** intent_id → intent name from the current Marketing Map, when it exists. */
  intentNames: Record<string, string>;
}

function loadInventoryData(shopId: string): Promise<LoadResult<ProductsData>> {
  return loadPlugin(async () => {
    try {
      const [read, matchRead, mapRead] = await Promise.all([
        getPluginClient().productInventory(shopId),
        // Typed 404s mean "not produced yet" — empty states, not errors.
        getPluginClient().siteIntent(shopId).catch((error: unknown) => {
          if (error instanceof NotFoundError) {
            return null;
          }
          throw error;
        }),
        getPluginClient().marketingMap(shopId).catch((error: unknown) => {
          if (error instanceof NotFoundError) {
            return null;
          }
          throw error;
        }),
      ]);
      const intentNames: Record<string, string> = {};
      // Current maps' intent topics are unmodeled (empty) until measured
      // gap inputs exist — absent names are never invented; the match
      // surfaces then fall back to the record's own intent id.
      for (const topic of mapRead === null ? [] : (mapRead.payload.map.intent_topics ?? [])) {
        intentNames[topic.intent_id] = topic.intent_name;
      }
      return { inventory: read.payload, siteIntent: matchRead === null ? null : matchRead.payload.run, intentNames };
    } catch (error) {
      // The inventory read's typed 404 means "no run yet" — the conservative
      // empty state, not an error panel. Anything else surfaces.
      if (error instanceof NotFoundError) {
        return { inventory: null, siteIntent: null, intentNames: {} };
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

      <SimulatedLabel what={t.simLabels.skuMappings} />
      <table className="table" data-testid="sku-mapping-table">
        <thead>
          <tr>
            <th>{t.products.headers.sku}</th>
            <th>{t.products.headers.product}</th>
            <th>{t.products.headers.intent}</th>
            <th>{t.products.headers.inventory}</th>
            <th>{t.products.headers.eligible}</th>
          </tr>
        </thead>
        <tbody>
          {SKU_MAPPINGS.map((mapping) => (
            <tr key={mapping.sku}>
              <td className="mono">{mapping.sku}</td>
              <td>{mapping.product}</td>
              <td>
                {mapping.intentName} <span className="muted">({mapping.intentId})</span>
              </td>
              <td>
                <span className={`badge ${mapping.inventoryState === "in stock" ? "badge-APPROVED" : "badge-PENDING_APPROVAL"}`}>
                  {mapping.inventoryState === "in stock" ? t.products.inStock : t.products.lowStock}
                </span>
              </td>
              <td>
                {mapping.eligible ? (
                  <span className="badge badge-APPROVED">{t.products.eligibleBadge}</span>
                ) : (
                  <span className="badge badge-DENIED">{t.products.excludedBadge}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">{t.products.manyToManyNote}</p>
      <BlindSpotFooter items={t.blindSpots.products} />
    </>
  );
}
