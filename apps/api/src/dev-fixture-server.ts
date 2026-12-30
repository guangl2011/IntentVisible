/**
 * Dev fixture entrypoint: serves the demo composition (demo-app.ts).
 *
 * Start: pnpm --filter @intentvisible/api dev:fixtures  (PORT defaults
 * to 4310). DEMO_SHOWCASE=1 boots the full demo store instead of the
 * small e2e seed.
 */

import { DEMO_SHOP_ID } from "@intentvisible/plugin-schema/seed";

import { buildDemoApp } from "./demo-app.js";
import { TEST_ACCESS_TOKEN, TEST_CLIENT_SECRET, TEST_SHOP_DOMAIN, TEST_STORE_ID } from "./shopify/test-helpers.js";

async function main(): Promise<void> {
  const showcase = process.env.DEMO_SHOWCASE === "1";
  const app = await buildDemoApp({ showcase });
  const port = Number(process.env.PORT ?? 4310);
  await app.listen({ port, host: "127.0.0.1" });
  console.log(`intent-visible fixture api listening on :${port}${showcase ? " (showcase store)" : ""}`);
  console.log(`  store id:     ${TEST_STORE_ID} (${TEST_SHOP_DOMAIN})`);
  console.log(`  access token: ${TEST_ACCESS_TOKEN} / client secret: ${TEST_CLIENT_SECRET} (fixtures only)`);
  console.log(`  plugin demo:  /v1/plugin/shops/${DEMO_SHOP_ID}/… (data_mode: llm_simulated)`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
