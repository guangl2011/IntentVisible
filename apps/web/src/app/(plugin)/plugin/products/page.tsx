"use client";

import { useCallback, useState } from "react";

import { NotFoundError } from "@intentvisible/client";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin, type LoadResult } from "../../../../lib/plugin/load";
import type { ProductInventoryPayload } from "../../../../lib/plugin/types";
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
 */

function loadInventoryData(shopId: string): Promise<LoadResult<ProductInventoryPayload | null>> {
  return loadPlugin(async () => {
    try {
      const read = await getPluginClient().productInventory(shopId);
      return read.payload;
    } catch (error) {
      // The API's typed 404 means "no run yet" — the conservative empty
      // state, not an error panel. Anything else surfaces.
      if (error instanceof NotFoundError) {
        return null;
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

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      <h1>{t.products.title}</h1>
      <p className="muted">{t.products.intro}</p>

      <ProductInventoryView loaded={result} running={running} runError={runError} onRun={() => void run()} t={t} />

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
