import { describe, expect, it } from "vitest";

import { DEMO_SHOP_ID } from "@intentvisible/plugin-schema/seed";

import { buildDemoApp } from "./demo-app.js";

describe("showcase demo store", () => {
  it("fills every module from one consistent set of intents, labeled as fixtures", async () => {
    const app = await buildDemoApp({ showcase: true });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- payload shapes are the routes' own tests' concern
    const read = async (path: string): Promise<any> => {
      const response = await app.inject(`/v1/plugin/${path}`);
      expect(response.statusCode, path).toBe(200);
      expect(response.headers["x-data-source"], path).toBe("fixtures");
      return response.json();
    };
    const shop = `shops/${DEMO_SHOP_ID}`;
    const library = (await read(`${shop}/intents`)).intents as { intent_id: string }[];
    const ids = new Set(library.map((row) => row.intent_id));
    expect(ids.size).toBeGreaterThanOrEqual(15);

    const ledger = await read(`${shop}/commission`);
    const match = await read(`${shop}/match`);
    const attribution = await read(`${shop}/attribution`);
    for (const row of [...ledger.entries, ...attribution.intent_yield]) expect(ids.has(row.intent_id)).toBe(true);
    for (const visit of match.affiliate_visits) expect(ids.has(visit.landed_intent_id)).toBe(true);
    expect(ledger.totals.net).toBeCloseTo(ledger.totals.gross + ledger.totals.refunds, 2);
    expect(ledger.per_order.every((row: { order_total: number; ordered_at: string | null }) => row.order_total > 0 && row.ordered_at !== null)).toBe(true);

    expect((await read(`marketing-map?shop_id=${DEMO_SHOP_ID}`)).map).toBeTruthy();
    expect((await read(`products/inventory?shop_id=${DEMO_SHOP_ID}`)).page_count).toBeGreaterThan(5);
    expect((await read(`site-audit?shop_id=${DEMO_SHOP_ID}`)).sections.executive.status).toBe("ok");
    await app.close();
  }, 30_000);
});
