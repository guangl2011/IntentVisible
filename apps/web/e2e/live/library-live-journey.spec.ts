import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { E2E_PASSCODE } from "../config-url";

/**
 * The T6 acceptance journey (correction-spec §4): upload KB → generate
 * library → see ≥ 15 intents → approve 3 → edit one prompt → regenerate
 * → edited prompt preserved → Products page shows mapped intents with
 * no fixture rows. Runs against the live-mode test server: an unseeded
 * plugin database whose LLM calls replay the recorded Solix fixtures —
 * no network, and no fixture rows for the surfaces to lean on.
 *
 * The KB markdown below mirrors recordedKb() in
 * apps/api/src/plugin/marketing-map/recorded-fixture.ts — the recorded
 * responses cite its evidence registry, so any other KB would fail
 * evidence validation by design.
 */

const RECORDED_KB_MARKDOWN = [
  "# Brand Profile",
  "Solix Demo — portable power stations for camping and home backup (evidence: https://solix-demo.example.com/pages/about).",
  "",
  "## Audiences",
  "- RV boondocker — runs a 12V fridge off a portable power station overnight (evidence: https://solix-demo.example.com/pages/faq).",
  "- Weekend van worker — works from a converted van and needs a full workday of power.",
  "- Backup-prepared homeowner — keeps essentials powered during outages.",
  "",
  "## Products & Offerings",
  "- S2000 portable power station — 12V fridge runtime for multi-day trips (evidence: https://solix-demo.example.com/products/s2000).",
  "",
  "## Key Constraints",
  "- Wh capacity must cover 10+ hours of compressor cycling (evidence: https://solix-demo.example.com/pages/about).",
].join("\n");

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Passcode").fill(E2E_PASSCODE);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/plugin");
}

/** Row count across every persona × stage group of the report table. */
function libraryRows(page: Page) {
  return page.locator('[data-testid^="library-row-"]');
}

test("T6 acceptance journey: KB → library → review → edit → regenerate → products", async ({ page }) => {
  await login(page);

  // ── Upload the KB ────────────────────────────────────────────────
  await page.goto("/plugin/brand-knowledge");
  const kbFile = join(mkdtempSync(join(tmpdir(), "iv-t6-journey-")), "brand-knowledge.md");
  writeFileSync(kbFile, RECORDED_KB_MARKDOWN);
  await page.getByTestId("kb-upload-file").setInputFiles(kbFile);
  await expect(page.getByTestId("kb-ready")).toBeVisible();
  await expect(page.getByTestId("kb-provenance")).toHaveText("user_uploaded");

  // ── Crawl the product inventory (recorded three-page fixture) ────
  await page.goto("/plugin/products");
  await page.getByTestId("product-inventory-run").click();
  await expect(page.getByTestId("product-inventory-table")).toBeVisible();

  // ── Generate the Marketing Map (recorded Stage A) ────────────────
  await page.goto("/plugin/marketing-map");
  await page.getByTestId("marketing-map-generate").click();
  await expect(page.getByTestId("marketing-map-board")).toBeVisible();

  // ── The report is honestly empty before generation: CTA, not rows ─
  await page.goto("/plugin/intents");
  await expect(page.getByTestId("library-empty-state")).toBeVisible();
  await expect(page.locator("table")).toHaveCount(0);
  await page.getByTestId("generate-library-cta").click();
  await expect(page.getByTestId("library-job-progress")).toBeVisible();
  await expect
    .poll(async () => libraryRows(page).count(), { message: "library rows after generation" })
    .toBeGreaterThanOrEqual(15);

  // ── Approve three records through the bulk bar ───────────────────
  for (let index = 0; index < 3; index += 1) {
    await libraryRows(page).nth(index).locator('input[type="checkbox"]').check();
  }
  await page.getByTestId("bulk-approve").click();
  await expect(page.locator('[data-testid^="review-"]').filter({ hasText: "Approved" })).toHaveCount(3);

  // ── Edit one prompt on the detail page ───────────────────────────
  const firstIntentHref = await libraryRows(page).first().locator("a").getAttribute("href");
  await page.goto(firstIntentHref!);
  await expect(page.getByTestId("detail-evidence-chain")).toBeVisible();
  await page.getByTestId("edit-record").click();
  const editedPrompt = `Merchant-edited prompt — must survive regeneration (${Date.now()})`;
  await page.getByTestId("edit-prompt-0").fill(editedPrompt);
  await page.getByTestId("edit-save").click();
  await expect(page.getByTestId("edit-saved")).toBeVisible();

  // ── Regenerate: the edit survives ────────────────────────────────
  await page.goto("/plugin/intents");
  await page.getByTestId("library-regenerate").click();
  await expect(page.getByTestId("library-regenerate-progress")).toBeVisible();
  // The progress line disappears when the job completes and the fresh
  // records replace the table.
  await expect(page.getByTestId("library-regenerate-progress")).toBeHidden({ timeout: 90_000 });
  await expect(libraryRows(page).first()).toBeVisible();
  await page.goto(firstIntentHref!);
  await expect(page.getByTestId("detail-prompts")).toContainText(editedPrompt);
  await expect(page.getByTestId("detail-version-history")).toBeVisible();

  // ── Products: matched intents from the site-intent run, no fixtures ─
  await page.goto("/plugin/products");
  await page.getByTestId("site-intent-run").click();
  await expect(page.getByTestId("product-inventory-table")).toBeVisible();
  await expect(page.locator('[data-testid^="page-matched-intent-"]').first()).toBeVisible();
});
