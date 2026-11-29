/**
 * Shared test fixtures for the site-visibility feature (task todo_tYZCGQRd
 * deliverable 5): a deterministic Marketing Map graph, in-memory stores, a
 * scriptable fake treg client, a controllable queue, and a fixed clock —
 * the fake-client rule: no test ever touches the network or TREG_TOKEN.
 */

import type { MarketingMapGraph } from "../marketing-map/graph.js";

import { generatePrompts } from "./generate.js";
import type {
  VisibilityPrompt,
  VisibilityPromptSet,
  VisibilityRun,
} from "./types.js";
import type { VisibilityPromptSetStore, VisibilityRunStore } from "./store.js";
import type { TregAiSearch } from "./pipeline.js";
import type { AnalyzeQueue } from "../../queue.js";

export const SHOP = "shop_demo";
export const BRAND = "VoltWay";
export const BRAND_DOMAIN = "voltway.com";
export const COMPETITORS = ["EcoFlow", "Bluetti"];

/** A valid two-intent graph in map generator shape (persona → scenario → intent). */
export function testGraph(): MarketingMapGraph {
  return {
    schema_version: "1.0.0",
    shop_id: SHOP,
    kb_id: "kb_demo",
    kb_version: 1,
    map_version: 1,
    provenance: "generated_from_kb",
    data_mode: "llm_simulated",
    generated_at: "2026-11-29T00:00:00.000Z",
    personas: [
      {
        persona_id: "persona_vanlife",
        name: "Vanlife traveler",
        core_role: "Runs a small office from a converted van",
        anxiety: "the power station dies mid-trip and leaves them offline",
        data_mode: "llm_simulated",
        provenance: "generated_from_kb",
      },
    ],
    scenarios: [
      {
        scenario_id: "scenario_offgrid_week",
        persona_id: "persona_vanlife",
        name: "Week-long off-grid work trip",
        key_constraint: "under $1000 and under 20 kg",
        decision_window: "buying within two weeks",
        trigger_situation: "planning a week of national-park camping with a laptop and a fridge",
        data_mode: "llm_simulated",
        provenance: "generated_from_kb",
      },
    ],
    intents: [
      {
        intent_id: "intent_discover",
        scenario_id: "scenario_offgrid_week",
        name: "Discover portable power stations",
        core_need: "a portable power station for van life",
        intent_type: "category_discovery",
        data_mode: "llm_simulated",
        provenance: "generated_from_kb",
      },
      {
        intent_id: "intent_compare",
        scenario_id: "scenario_offgrid_week",
        name: "Compare range and charging speed",
        core_need: "the longest-lasting fast-charging portable power station",
        intent_type: "head_to_head_comparison",
        data_mode: "llm_simulated",
        provenance: "generated_from_kb",
      },
    ],
    optimization_units: [],
  };
}

export const FIXED_NOW = "2026-11-29T12:00:00.000Z";

export const testClock = {
  nowMs: () => Date.parse(FIXED_NOW),
  isoNow: () => FIXED_NOW,
  sleep: async () => {},
};

/** Queue that never starts work on its own — tests drain it deterministically. */
export class TestQueue implements AnalyzeQueue {
  private readonly works: Array<() => Promise<void>> = [];

  enqueue(work: () => Promise<void>): void {
    this.works.push(work);
  }

  /** Runs every queued job to completion — tests drive this explicitly. */
  async drain(): Promise<void> {
    while (this.works.length > 0) {
      const work = this.works.shift();
      if (work) {
        await work();
      }
    }
  }
}

export class MemoryPromptSetStore implements VisibilityPromptSetStore {
  private readonly entries = new Map<string, VisibilityPromptSet>();

  async current(shopId: string): Promise<VisibilityPromptSet | null> {
    const all = [...this.entries.values()]
      .filter((entry) => entry.shopId === shopId)
      .sort((a, b) => b.version - a.version);
    return all[0] ?? null;
  }

  async nextVersion(shopId: string): Promise<number> {
    const current = await this.current(shopId);
    return current === null ? 1 : current.version + 1;
  }

  async save(entry: VisibilityPromptSet): Promise<void> {
    this.entries.set(`${entry.shopId}:${entry.version}`, entry);
  }
}

export class MemoryRunStore implements VisibilityRunStore {
  private readonly entries = new Map<string, VisibilityRun>();

  async get(id: string): Promise<VisibilityRun | null> {
    return [...this.entries.values()].find((run) => run.id === id) ?? null;
  }

  async latestForShop(shopId: string): Promise<VisibilityRun | null> {
    const all = [...this.entries.values()]
      .filter((run) => run.shopId === shopId)
      .sort((a, b) => b.version - a.version);
    return all[0] ?? null;
  }

  async latestCompletedForShop(shopId: string): Promise<VisibilityRun | null> {
    const all = [...this.entries.values()]
      .filter((run) => run.shopId === shopId && run.status === "complete")
      .sort((a, b) => b.version - a.version);
    return all[0] ?? null;
  }

  async activeForShop(shopId: string): Promise<VisibilityRun | null> {
    const all = [...this.entries.values()]
      .filter((run) => run.shopId === shopId && (run.status === "queued" || run.status === "running"))
      .sort((a, b) => b.version - a.version);
    return all[0] ?? null;
  }

  async nextVersion(shopId: string): Promise<number> {
    const latest = await this.latestForShop(shopId);
    return latest === null ? 1 : latest.version + 1;
  }

  async save(run: VisibilityRun): Promise<void> {
    this.entries.set(run.id, run);
  }

  async update(run: VisibilityRun): Promise<void> {
    this.entries.set(run.id, run);
  }
}

/**
 * Scriptable fake treg AI search client. The script maps "engine::prompt"
 * (or the wildcard "engine::*") to an answer: a text, null (a miss), an
 * Error (an engine failure), or { text, cited_urls }. Prompts not scripted
 * throw a scripted missing-script error so a runner bug cannot pass
 * unnoticed.
 */
export type FakeAnswer = string | null | Error | { text: string; cited_urls?: string[] };

export class FakeTreg implements TregAiSearch {
  readonly script = new Map<string, FakeAnswer>();
  readonly calls: Array<{ engine: string; prompt: string }> = [];

  ask(engine: "chatgpt_search" | "claude" | "perplexity" | "gemini" | "google_ai_overviews", request: { prompt: string }) {
    this.calls.push({ engine, prompt: request.prompt });
    // Explicit has() checks: a scripted null (a provider miss) must not fall
    // through to the wildcard via ?? — null is a scripted value, not absence.
    const exactKey = `${engine}::${request.prompt}`;
    const wildcardKey = `${engine}::*`;
    const scripted = this.script.has(exactKey)
      ? this.script.get(exactKey)
      : this.script.get(wildcardKey);
    if (scripted === undefined) {
      return Promise.reject(new Error(`FakeTreg: no scripted answer for ${engine}::${request.prompt}`));
    }
    if (scripted instanceof Error) {
      return Promise.reject(scripted);
    }
    // A scripted null is a provider miss: the engine answered with nothing.
    if (scripted === null) {
      return Promise.resolve({
        answer_text: null,
        cited_urls: [],
        data_mode: "provider_measured" as const,
      });
    }
    if (typeof scripted === "string") {
      return Promise.resolve({
        answer_text: scripted,
        cited_urls: [],
        data_mode: "provider_measured" as const,
      });
    }
    return Promise.resolve({
      answer_text: scripted.text,
      cited_urls: scripted.cited_urls ?? [],
      data_mode: "provider_measured" as const,
    });
  }
}

/** The deterministic prompt set for the test graph — two intents, 10 prompts. */
export function testPrompts(overrides?: { brand?: string; competitors?: string[] }): VisibilityPrompt[] {
  const outcome = generatePrompts({
    graph: testGraph(),
    brand: overrides?.brand ?? BRAND,
    competitors: overrides?.competitors ?? COMPETITORS,
    language: "en",
  });
  if (!outcome.ok) {
    throw new Error(outcome.detail);
  }
  return outcome.prompts;
}

export function testPromptSet(): VisibilityPromptSet {
  return {
    id: "vps_demo",
    shopId: SHOP,
    version: 1,
    provenance: "generated_from_kb",
    mapId: "mm_demo",
    mapVersion: 1,
    language: "en",
    prompts: testPrompts(),
    createdAt: FIXED_NOW,
  };
}
