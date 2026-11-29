/**
 * Monitoring-runner tests (task todo_tYZCGQRd deliverable 5): multi-run
 * drift denoise (≥2 attempts per prompt per engine), unsupported-engine
 * recording with typed reasons, no_data paths (engine failure, provider
 * miss, unparseable answer), single-run-per-shop conflict, and versioning —
 * all against the fake treg client, never the network.
 */

import { describe, expect, it } from "vitest";

import { TregRateLimitedError } from "@intentvisible/plugin-logic";

import { VisibilityRunPipeline } from "./pipeline.js";
import {
  FakeTreg,
  MemoryPromptSetStore,
  MemoryRunStore,
  SHOP,
  TestQueue,
  testClock,
  testPromptSet,
  testPrompts,
} from "./fixtures.js";

function makeDeps(options?: { treg?: FakeTreg; promptSetStore?: MemoryPromptSetStore; runStore?: MemoryRunStore }) {
  const treg = options?.treg ?? new FakeTreg();
  const promptSetStore = options?.promptSetStore ?? new MemoryPromptSetStore();
  const runStore = options?.runStore ?? new MemoryRunStore();
  const queue = new TestQueue();
  const pipeline = new VisibilityRunPipeline({
    promptSetStore,
    runStore,
    treg,
    queue,
    clock: testClock,
  });
  return { treg, promptSetStore, runStore, queue, pipeline };
}

async function seedPrompts(promptSetStore: MemoryPromptSetStore): Promise<void> {
  await promptSetStore.save(testPromptSet());
}

/** One discovery prompt's id — the first generated prompt in the fixture set. */
function discoveryPromptId(): string {
  return testPrompts()[0]!.prompt_id;
}

describe("monitoring runner", () => {
  it("runs each prompt ≥ 2 times per supported engine (drift denoise) and completes", async () => {
    const { treg, promptSetStore, runStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    treg.script.set("chatgpt_search::*", "EcoFlow and Bluetti lead; VoltWay is a strong alternative.");

    const started = await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search"] });
    expect(started.ok).toBe(true);
    await queue.drain();

    const run = await runStore.latestForShop(SHOP);
    expect(run?.status).toBe("complete");
    expect(run?.windowEnd).toBe("2026-11-29T12:00:00.000Z");
    const prompts = testPrompts();
    // 5 prompts × 2 attempts, every call scripted once.
    expect(treg.calls).toHaveLength(prompts.length * 2);
    for (const prompt of prompts) {
      const attemptsFor = treg.calls.filter((call) => call.prompt === prompt.prompt);
      expect(attemptsFor).toHaveLength(2);
    }
    expect(run?.attempts.every((attempt) => attempt.attempt === 1 || attempt.attempt === 2)).toBe(true);
    expect(run?.attempts.every((attempt) => attempt.status === "measured")).toBe(true);
  });

  it("records an unscripted-in-registry engine as unsupported with a typed reason, calling nothing", async () => {
    const { treg, promptSetStore, runStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    treg.script.set("chatgpt_search::*", "An answer naming VoltWay.");

    const started = await pipeline.start({
      shopId: SHOP,
      engines: ["chatgpt_search", "manus_search"],
    });
    expect(started.ok).toBe(true);
    await queue.drain();

    const run = await runStore.latestForShop(SHOP);
    const unsupported = run?.engines.filter((engine) => engine.status === "unsupported") ?? [];
    expect(unsupported).toHaveLength(1);
    expect(unsupported[0]?.engine).toBe("manus_search");
    expect(unsupported[0]?.tool_id).toBeNull();
    expect(unsupported[0]?.reason).toContain("no treg.to tool");
    // Only the supported engine was ever called:
    expect(new Set(treg.calls.map((call) => call.engine))).toEqual(new Set(["chatgpt_search"]));
  });

  it("records no_data with the cause when an engine call fails — and still completes", async () => {
    const { treg, promptSetStore, runStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    treg.script.set("chatgpt_search::*", "VoltWay ranks first for off-grid power.");
    treg.script.set("gemini::*", new TregRateLimitedError("quota exhausted"));

    const started = await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search", "gemini"] });
    expect(started.ok).toBe(true);
    await queue.drain();

    const run = await runStore.latestForShop(SHOP);
    expect(run?.status).toBe("complete");
    const geminiAttempts = run?.attempts.filter((attempt) => attempt.engine === "gemini") ?? [];
    expect(geminiAttempts.length).toBeGreaterThan(0);
    for (const attempt of geminiAttempts) {
      expect(attempt.status).toBe("no_data");
      expect(attempt.parsed).toBeNull();
      expect(attempt.answer_text).toBeNull();
      expect(attempt.detail).toContain("rate-limited");
    }
    // The failing engine never takes the whole run down:
    const chatgptAttempts = run?.attempts.filter((attempt) => attempt.engine === "chatgpt_search") ?? [];
    expect(chatgptAttempts.every((attempt) => attempt.status === "measured")).toBe(true);
  });

  it("records no_data for a provider miss (engine served no answer) — never a zero or a guess", async () => {
    const { treg, promptSetStore, runStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    const missPromptId = discoveryPromptId();
    const missPrompt = testPrompts().find((prompt) => prompt.prompt_id === missPromptId);
    treg.script.set(`chatgpt_search::${missPrompt?.prompt}`, null);
    treg.script.set("chatgpt_search::*", "EcoFlow wins this comparison.");

    const started = await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search"] });
    expect(started.ok).toBe(true);
    await queue.drain();

    const run = await runStore.latestForShop(SHOP);
    const misses = run?.attempts.filter(
      (attempt) => attempt.prompt_id === missPromptId && attempt.status === "no_data",
    );
    expect(misses).toHaveLength(2);
    expect(misses?.[0]?.detail).toContain("no answer");
  });

  it("persists raw answer text plus parsed rubric fields on measured attempts", async () => {
    const { treg, promptSetStore, runStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    treg.script.set("chatgpt_search::*", {
      text: "For van life, VoltWay beats EcoFlow on charge speed.",
      cited_urls: ["https://voltway.com/reviews"],
    });

    const started = await pipeline.start({
      shopId: SHOP,
      engines: ["chatgpt_search"],
      brandDomain: "voltway.com",
    });
    expect(started.ok).toBe(true);
    await queue.drain();

    const run = await runStore.latestForShop(SHOP);
    const measured = run?.attempts.find((attempt) => attempt.status === "measured");
    expect(measured?.answer_text).toContain("VoltWay");
    expect(measured?.parsed?.brand_mentioned).toBe(true);
    expect(measured?.parsed?.competitors_mentioned).toContain("EcoFlow");
    expect(measured?.parsed?.cited_urls).toContain("https://voltway.com/reviews");
    expect(measured?.parsed?.brand_domain_cited).toBe(true);
  });

  it("refuses a second run while one is still queued or running (one per shop)", async () => {
    const { promptSetStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    const first = await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search"] });
    expect(first.ok).toBe(true);
    // Not drained yet — the first run is still queued.
    const second = await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search"] });
    expect(second).toMatchObject({ ok: false, reason: "job_conflict" });
    await queue.drain();
  });

  it("fails typed when the shop has no prompt set yet", async () => {
    const { pipeline } = makeDeps();
    const started = await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search"] });
    expect(started).toMatchObject({ ok: false, reason: "prompts_missing" });
  });

  it("versions runs per shop: the second completed run is v2", async () => {
    const { treg, promptSetStore, runStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    treg.script.set("chatgpt_search::*", "VoltWay again.");
    await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search"] });
    await queue.drain();
    await pipeline.start({ shopId: SHOP, engines: ["chatgpt_search"] });
    await queue.drain();
    const latest = await runStore.latestForShop(SHOP);
    expect(latest?.version).toBe(2);
  });

  it("carries brandDomain and provenance onto the run record", async () => {
    const { treg, promptSetStore, runStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    treg.script.set("chatgpt_search::*", "VoltWay.");
    const started = await pipeline.start({
      shopId: SHOP,
      engines: ["chatgpt_search"],
      brandDomain: "voltway.com",
    });
    await queue.drain();
    expect(started.ok && started.run.provenance).toBe("treg_measured");
    const run = await runStore.latestForShop(SHOP);
    expect(run?.brandDomain).toBe("voltway.com");
    expect(run?.promptSetVersion).toBe(1);
  });

  it("defaults to all five catalogued engines when none are requested", async () => {
    const { treg, promptSetStore, queue, pipeline } = makeDeps();
    await seedPrompts(promptSetStore);
    treg.script.set("chatgpt_search::*", "answer mentioning VoltWay");
    treg.script.set("claude::*", "answer mentioning VoltWay");
    treg.script.set("perplexity::*", "answer mentioning VoltWay");
    treg.script.set("gemini::*", "answer mentioning VoltWay");
    treg.script.set("google_ai_overviews::*", "answer mentioning VoltWay");
    const started = await pipeline.start({ shopId: SHOP });
    expect(started.ok).toBe(true);
    if (started.ok) {
      expect(started.run.engines.map((engine) => engine.engine)).toEqual([
        "chatgpt_search",
        "claude",
        "perplexity",
        "gemini",
        "google_ai_overviews",
      ]);
      expect(started.run.engines.every((engine) => engine.tool_id !== null)).toBe(true);
    }
    await queue.drain();
  });
});
