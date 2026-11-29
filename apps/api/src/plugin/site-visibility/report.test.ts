/**
 * Golden report test (task todo_tYZCGQRd deliverable 5): a full monitored
 * run built through the real pipeline against the fake treg client renders
 * byte-identically to the committed site-visibility-report.md fixture.
 * Regenerate the fixture with UPDATE_GOLDEN=1 after an intentional report
 * change — and review the diff by eye before committing it.
 *
 * Scenario: chatgpt_search measures every prompt (2 attempts each), gemini
 * is rate-limited on every call (no_data rows), made_up_engine is recorded
 * unsupported. Per stage the scripted answers are:
 * - category_discovery: names only Jackery (unmonitored) → void samples.
 * - use_case_scenario: EcoFlow fits best; VoltWay is a solid alternative.
 * - head_to_head_comparison: VoltWay wins (best…) vs EcoFlow and Bluetti.
 * - trust_support_purchase_validation: VoltWay reliable, some complaints.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { TregRateLimitedError } from "@intentvisible/plugin-logic";

import { buildSiteVisibilityReport } from "./report.js";
import { VisibilityRunPipeline } from "./pipeline.js";
import {
  BRAND,
  COMPETITORS,
  FakeTreg,
  FIXED_NOW,
  MemoryPromptSetStore,
  MemoryRunStore,
  SHOP,
  TestQueue,
  testClock,
  testPromptSet,
  testPrompts,
} from "./fixtures.js";
import type { VisibilityRun } from "./types.js";

const GOLDEN_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "__fixtures__",
  "site-visibility-report.md",
);

const STAGE_ANSWERS: Record<string, { text: string; cited_urls: string[] }> = {
  category_discovery: {
    text: "Jackery is the popular pick here — most van owners gravitate to it.",
    cited_urls: ["https://outdoorlab.example/best-power-stations"],
  },
  use_case_scenario: {
    text: "EcoFlow fits best. VoltWay is a solid alternative for this exact setup.",
    cited_urls: ["https://voltway.com/vanlife-guide"],
  },
  head_to_head_comparison: {
    text: "VoltWay wins: best charge speed versus EcoFlow and Bluetti.",
    cited_urls: ["https://outdoorlab.example/comparison", "https://voltway.com/spec"],
  },
  trust_support_purchase_validation: {
    text: "VoltWay is generally reliable; some complaints about support response times.",
    cited_urls: ["https://forum.example/thread"],
  },
};

/** Builds a measured run, then pins every nondeterministic field to a golden value. */
async function goldenRun(): Promise<{ run: VisibilityRun; promptSetId: string }> {
  const treg = new FakeTreg();
  const promptSetStore = new MemoryPromptSetStore();
  const runStore = new MemoryRunStore();
  const queue = new TestQueue();
  const promptSet = testPromptSet();
  await promptSetStore.save(promptSet);

  for (const prompt of testPrompts()) {
    const stage = STAGE_ANSWERS[prompt.buyer_stage];
    if (!stage) throw new Error(`fixture gap: no scripted answer for ${prompt.buyer_stage}`);
    treg.script.set(`chatgpt_search::${prompt.prompt}`, stage);
  }
  treg.script.set("gemini::*", new TregRateLimitedError("quota exhausted"));

  const pipeline = new VisibilityRunPipeline({
    promptSetStore,
    runStore,
    treg,
    queue,
    clock: testClock,
  });
  const started = await pipeline.start({
    shopId: SHOP,
    engines: ["chatgpt_search", "gemini", "made_up_engine"],
    attempts: 2,
    brandDomain: "voltway.com",
  });
  if (!started.ok) throw new Error(`golden run failed to start: ${JSON.stringify(started)}`);
  await queue.drain();

  const live = await runStore.latestForShop(SHOP);
  if (!live) throw new Error("golden run did not persist");
  // Pin identity fields — content, ordering, and metrics stay as measured.
  const run: VisibilityRun = {
    ...live,
    id: "vrn_golden",
    promptSetId: "vps_golden",
    createdAt: FIXED_NOW,
    windowStart: FIXED_NOW,
    windowEnd: FIXED_NOW,
  };
  return { run, promptSetId: "vps_golden" };
}

function renderGolden(input: { run: VisibilityRun; promptSetId: string }): string {
  const promptSet = testPromptSet();
  return buildSiteVisibilityReport(
    {
      run: input.run,
      promptSet: { prompts: promptSet.prompts },
      brand: BRAND,
      brandDomain: "voltway.com",
      competitors: COMPETITORS,
    },
    { shopId: SHOP },
  );
}

describe("site-visibility-report.md golden fixture", () => {
  it("renders the measured run byte-identically to the committed fixture", async () => {
    const report = renderGolden(await goldenRun());
    if (process.env.UPDATE_GOLDEN) {
      mkdirSync(dirname(GOLDEN_PATH), { recursive: true });
      writeFileSync(GOLDEN_PATH, report);
    }
    expect(report).toBe(readFileSync(GOLDEN_PATH, "utf8"));
  });

  it("carries the worked-example numbers in the committed fixture", async () => {
    const report = renderGolden(await goldenRun());
    // 10 prompts × 2 attempts, all measured on chatgpt_search:
    // - Brand mentioned in use-case (8) + comparison (4) + trust (4) = 16/20 → 80.0%.
    // - EcoFlow 12/20 = 60.0%, Bluetti 4/20 = 20.0% → leader gap 60.0 − 80.0 = −20.0 pp.
    // - Discovery (4) + trust (4) answers name no monitored competitor → void 40.0% ≥ 25% → tagged.
    // - Sentiment: 12 positive + 4 neutral over 16 scored → ((12/16)+1)/2×100 = 87.5.
    // - Citations: voltway 12, outdoorlab 8, forum 4 → shares 50.0/33.3/16.7.
    expect(report).toContain("| chatgpt_search | 20 | 80.0% | -20.0 | 40.0% 【高差异化突围机会】 | 87.5 | 2.50 | 60.0% |");
    expect(report).toContain("**Unsupported engines:** made_up_engine");
    expect(report).toContain("no_data");
  });
});
