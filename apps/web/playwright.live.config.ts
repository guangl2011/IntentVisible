import { defineConfig } from "@playwright/test";

import { E2E_PASSCODE } from "./e2e/config-url";

/**
 * The T6 acceptance journey (correction-spec §4): the plugin UI against
 * the live-mode test server — an UNSEEDED plugin database whose every
 * LLM/treg call replays the recorded fixtures. No fixture intent rows
 * exist here by design; the library starts empty and the journey grows
 * it through the real API chain. The standard config's fixtures server
 * is not booted: its seed data would defeat the acceptance's premise.
 */
export default defineConfig({
  testDir: "e2e/live",
  timeout: 120_000,
  workers: 1,
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      // PORT=4311 keeps the live server clear of the fixture server's
      // default 4310. The probe is the audit read: it answers 200 on
      // the unseeded database. The library read cannot serve as the
      // probe — it 404s until the journey's generate step creates it,
      // which is exactly the unseeded premise.
      command: "pnpm --filter @intentvisible/api dev:live",
      url: "http://127.0.0.1:4311/v1/plugin/shops/shop_solix_demo/audit",
      reuseExistingServer: true,
      env: {
        PORT: "4311",
      },
    },
    {
      // The web dev server proxies /plugin-api/* at PLUGIN_API_PROXY —
      // pointed at the live server, not the fixture server, so the
      // browser exercises the unseeded chain end to end.
      command: "pnpm dev",
      url: "http://localhost:3000",
      reuseExistingServer: true,
      env: {
        DASHBOARD_PASSCODE: E2E_PASSCODE,
        PLUGIN_API_PROXY: "http://127.0.0.1:4311",
      },
    },
  ],
});
