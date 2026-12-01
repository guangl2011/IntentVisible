/**
 * Library-projection acceptance tests (correction spec §4 T5). The T5
 * acceptance numbers run here against the recorded fixture library: 5
 * prompts per intent, 0 branded discovery prompts, 100% of head-to-head
 * prompts naming a competitor when competitors exist, and 0
 * template-identical prompts across intents (token-Jaccard similarity
 * < 0.9 between any two same-stage prompts in the shop's projected set).
 */

import { describe, expect, it } from "vitest";
import type { IntentLibraryRecordV3 } from "@intentvisible/core-schema";

import { libraryProvenance, projectPromptsFromLibrary } from "./library-projection.js";
import { BRAND, COMPETITORS, testGraph, testLibraryRecords } from "./fixtures.js";

const graph = testGraph();

function projectAll() {
  return projectPromptsFromLibrary(
    {
      records: testLibraryRecords(),
      scope: "approved_only",
      libraryVersion: 1,
    },
    { brand: BRAND, competitors: COMPETITORS, language: "en", graph },
  );
}

/** Token-set Jaccard similarity — the spec's string-similarity stand-in. */
function similarity(a: string, b: string): number {
  const tokensOf = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean));
  const aTokens = tokensOf(a);
  const bTokens = tokensOf(b);
  const intersection = [...aTokens].filter((token) => bTokens.has(token)).length;
  const union = new Set([...aTokens, ...bTokens]).size;
  return union === 0 ? 0 : intersection / union;
}

describe("T5 acceptance: the projected fixture run", () => {
  const projected = projectAll();
  const prompts = projected.ok ? projected.prompts : [];

  it("produces 5 prompts per intent", () => {
    expect(projected.ok).toBe(true);
    const byIntent = new Map<string, number>();
    for (const prompt of prompts) {
      byIntent.set(prompt.intent_id, (byIntent.get(prompt.intent_id) ?? 0) + 1);
    }
    expect([...byIntent.values()]).toEqual([5, 5]);
  });

  it("has 0 branded discovery prompts", () => {
    const branded = prompts.filter(
      (prompt) =>
        prompt.buyer_stage === "category_discovery" &&
        (prompt.prompt.toLowerCase().includes(BRAND.toLowerCase()) ||
          prompt.competitors.some((competitor) => prompt.prompt.includes(competitor))),
    );
    expect(branded).toHaveLength(0);
  });

  it("has 100% of head-to-head prompts naming a competitor while competitors exist", () => {
    const headToHead = prompts.filter((prompt) => prompt.buyer_stage === "head_to_head_comparison");
    expect(headToHead.length).toBeGreaterThan(0);
    const named = headToHead.filter((prompt) =>
      prompt.competitors.some((competitor) => prompt.prompt.includes(competitor)),
    );
    expect(named).toHaveLength(headToHead.length);
    // And the brand itself is named — the head-to-head validator's contract.
    expect(headToHead.every((prompt) => prompt.prompt.includes(BRAND))).toBe(true);
  });

  it("has 0 template-identical prompts across intents (same-stage similarity < 0.9)", () => {
    for (const stage of ["category_discovery", "use_case_scenario", "head_to_head_comparison", "trust_support_purchase_validation"] as const) {
      const stagePrompts = prompts.filter((prompt) => prompt.buyer_stage === stage);
      for (let i = 0; i < stagePrompts.length; i += 1) {
        for (let j = i + 1; j < stagePrompts.length; j += 1) {
          expect(
            similarity(stagePrompts[i]!.prompt, stagePrompts[j]!.prompt),
            `same-stage prompts too similar: "${stagePrompts[i]!.prompt}" vs "${stagePrompts[j]!.prompt}"`,
          ).toBeLessThan(0.9);
        }
      }
    }
  });

  it("carries truthful provenance: llm_generated with the records' model id", () => {
    expect(projected).toMatchObject({
      ok: true,
      provenance: "llm_generated",
      generationModel: "gemini-2.5-pro",
      sourceScope: "approved_only",
    });
  });

  it("labels a set kb-derived when any record predates the LLM pass", () => {
    const legacy = testLibraryRecords()[0]!;
    const mixed: IntentLibraryRecordV3[] = [
      ...testLibraryRecords(),
      {
        ...legacy,
        intent_id: "int_legacy",
        generation_method: "deterministic_extraction",
      },
    ];
    expect(libraryProvenance(mixed)).toEqual({
      provenance: "generated_from_kb",
      generationModel: "gemini-2.5-pro",
    });
  });

  it("fills scenario context and competitor names from the map when available", () => {
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.prompts[0]!.scenario_context).toContain("full day from the van");
    expect(projected.prompts[0]!.competitors).toContain("EcoFlow");
  });

  it("degrades labels gracefully without a map", () => {
    const noMap = projectPromptsFromLibrary(
      { records: testLibraryRecords(), scope: "approved_only", libraryVersion: 1 },
      { brand: BRAND, competitors: COMPETITORS, language: "en", graph: null },
    );
    expect(noMap).toMatchObject({ ok: true, provenance: "llm_generated" });
    if (!noMap.ok) return;
    expect(noMap.prompts[0]!.scenario_context).toBe("");
    expect(noMap.prompts[0]!.competitors).toEqual(COMPETITORS);
  });
});
