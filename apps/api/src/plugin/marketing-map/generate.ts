/**
 * Marketing Map generation: a deterministic derivation over the shop's
 * Brand Knowledge base (the stable read from the brand-knowledge surface).
 *
 * Phase I contract: the KB is already the model's evidence-cited output
 * (site research or merchant upload); the map step structures it —
 * personas from Audiences, scenarios from Products & Offerings, one
 * search intent per scenario, and an optimization unit per intent bound
 * to the landing page the KB cites for it. No second LLM pass: the same
 * KB therefore always yields the same graph (regenerate is idempotent),
 * and every node carries data_mode llm_simulated + provenance
 * generated_from_kb. Fields the KB cannot support are Phase I simulated
 * placeholders — the UI labels them as simulated, never as measurements.
 */

import type { BrandKnowledgeContent } from "../brand-knowledge/types.js";
import {
  MarketingMapGraphSchema,
  deriveOptimizationStatus,
  type MarketingMapGraph,
  type OptimizationUnitNode,
  type PersonaNode,
  type ScenarioNode,
  type SearchIntentNode,
} from "./graph.js";

const PERSONA_CAP = 5;
const SCENARIO_CAP = 6;

/** FNV-1a 32-bit — stable across runs so simulated numbers never drift. */
export function stableHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic 0–99 visibility share for an intent (simulated, banded). */
function simulatedVisibilityPct(intentName: string): number {
  return stableHash(`visibility:${intentName}`) % 100;
}

/** Deterministic simulated prompt/article counts for an intent. */
function simulatedCounts(intentName: string): { prompt_count: number; articles_count: number } {
  return {
    prompt_count: stableHash(`prompts:${intentName}`) % 5,
    articles_count: stableHash(`articles:${intentName}`) % 3,
  };
}

/** Strips the KB's "(evidence: url)" citation markers from bullet text. */
export function stripEvidenceMarkers(text: string): string {
  return text.replace(/\s*\(evidence:\s*[^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
}

/** The URLs a KB bullet cites — the landing-page candidates. */
export function citedUrls(text: string): string[] {
  const urls: string[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s)\]]+/g)) {
    const url = match[0];
    if (/^https?:\/\/[^\s)\]]+$/.test(url)) {
      urls.push(url.replace(/[.,;]$/, ""));
    }
  }
  return urls;
}

/** A markdown bullet/paragraph line under a `## ` section, cleaned. */
interface KbBullet {
  text: string;
  urls: string[];
}

interface KbSections {
  brandName: string;
  audiences: KbBullet[];
  products: KbBullet[];
  positioning: KbBullet[];
  keyConstraints: KbBullet[];
}

const BRAND_PROFILE_HEADING = /^#\s+/;

type SectionKey = "audiences" | "products" | "positioning" | "keyConstraints";

const SECTION_KEYS: readonly (readonly [string, SectionKey])[] = [
  ["products & offerings", "products"],
  ["positioning", "positioning"],
  ["audiences", "audiences"],
  ["key constraints", "keyConstraints"],
];

function sectionKeyFor(line: string): SectionKey | null {
  const normalized = line.replace(/^#{1,6}\s*/, "").trim().toLowerCase();
  for (const [heading, key] of SECTION_KEYS) {
    if (normalized === heading) {
      return key;
    }
  }
  return null;
}

/**
 * Minimal section parser for the KB's documented structure (# Brand
 * Profile / ## Products & Offerings / ## Positioning / ## Audiences /
 * ## Key Constraints). Unknown sections are skipped, not invented; a
 * missing section yields an empty list and the derivation fills the
 * corresponding column with Phase I placeholders or nothing.
 */
export function parseKbSections(markdown: string, fallbackBrandName: string): KbSections {
  const sections: KbSections = {
    brandName: fallbackBrandName,
    audiences: [],
    products: [],
    positioning: [],
    keyConstraints: [],
  };

  let current: SectionKey | null = null;
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("#")) {
      if (BRAND_PROFILE_HEADING.test(line) && sectionKeyFor(line) === null) {
        // "# Brand Profile" carries the brand name in its first paragraph
        // line; the parser below lifts it from there.
        current = null;
        continue;
      }
      current = sectionKeyFor(line);
      continue;
    }
    if (line.length === 0 || line.startsWith("(")) {
      continue;
    }
    if (current === null && sections.brandName === fallbackBrandName && line.length > 0) {
      sections.brandName = firstWord(line) || fallbackBrandName;
      continue;
    }
    if (current !== null) {
      const text = stripEvidenceMarkers(line.replace(/^[-*]\s*/, ""));
      if (text.length > 0) {
        sections[current].push({ text, urls: citedUrls(line) });
      }
    }
  }
  return sections;
}

function firstWord(text: string): string {
  const word = text.split(/\s+/)[0]?.replace(/[^A-Za-z0-9\u4e00-\u9fff-]/g, "") ?? "";
  return word.length > 0 ? word : "";
}

/**
 * Splits a bullet into its readable segments — the derivation maps
 * segments onto node fields in order (role, then anxiety, then focus).
 * Splits on em/en dashes and semicolons; commas are too dense in prose.
 */
function splitSegments(text: string): string[] {
  return text
    .split(/\s+[—–;]\s+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .map((segment) => (segment.endsWith(".") ? segment.slice(0, -1) : segment))
    .filter((segment) => segment.length > 0);
}

function slug(text: string, max: number): string {
  const ascii = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const cjk = ascii.length === 0 ? `n${stableHash(text).toString(36)}` : ascii;
  return cjk.slice(0, max).replace(/-+$/, "") || "node";
}

export interface DeriveMapInput {
  shopId: string;
  kb: BrandKnowledgeContent;
  mapVersion: number;
  generatedAt: string;
}

export type MarketingMapDerivation =
  | { ok: true; graph: MarketingMapGraph }
  | { ok: false; reason: "kb_empty"; detail: string };

/**
 * The deterministic derivation: KB in → same graph out. Columns:
 * personas from Audiences, scenarios from Products & Offerings (bound
 * persona i % n), one intent per scenario, one optimization unit per
 * intent on the KB-cited landing page (site root when none). The final
 * gate is MarketingMapGraphSchema.parse — an invalid graph never leaves.
 */
export function deriveMarketingMapGraph(input: DeriveMapInput): MarketingMapDerivation {
  const markdown = input.kb.markdown.trim();
  if (markdown.length === 0) {
    return { ok: false, reason: "kb_empty", detail: "the brand knowledge base has no content to derive a map from" };
  }

  const siteRoot = /^https?:\/\//.test(input.kb.source) ? input.kb.source : `https://${input.kb.source}`;
  const sections = parseKbSections(markdown, siteRoot);

  const nodeMode = {
    data_mode: "llm_simulated",
    provenance: "generated_from_kb",
  } as const;

  // ── Personas: one per Audiences bullet, segments mapped in order ──
  const personas: PersonaNode[] = [];
  for (const bullet of sections.audiences.slice(0, PERSONA_CAP)) {
    const segments = splitSegments(bullet.text);
    const name = (segments[0] ?? bullet.text).slice(0, 80);
    personas.push({
      persona_id: `persona_${slug(name, 60)}`,
      name,
      core_role: segments[0] ?? bullet.text,
      ...(segments[1] === undefined ? {} : { anxiety: segments[1] }),
      ...(segments[2] === undefined ? {} : { primary_focus: segments[2] }),
      ...(segments[3] === undefined ? {} : { cognition_level: segments[3] }),
      ...(segments[4] === undefined ? {} : { price_sensitivity: segments[4] }),
      ...nodeMode,
    });
  }

  // ── Scenarios: one per Products bullet, bound round-robin to personas ──
  const scenarios: ScenarioNode[] = [];
  const scenarioUrlByScenarioId = new Map<string, string>();
  const products = sections.products.slice(0, SCENARIO_CAP);
  for (const [index, bullet] of products.entries()) {
    const segments = splitSegments(bullet.text);
    const name = (segments[0] ?? bullet.text).slice(0, 80);
    const persona = personas[index % Math.max(personas.length, 1)];
    const scenarioId = `scenario_${slug(name, 60)}`;
    scenarios.push({
      scenario_id: scenarioId,
      persona_id: persona?.persona_id ?? `persona_${slug(sections.brandName, 60)}`,
      name,
      ...(segments[1] === undefined ? {} : { key_constraint: segments[1] }),
      ...(sections.keyConstraints[index] === undefined
        ? {}
        : { trigger_situation: sections.keyConstraints[index]!.text.slice(0, 500) }),
      ...nodeMode,
    });
    const landing = bullet.urls[0] ?? sections.positioning.flatMap((p) => p.urls)[0] ?? siteRoot;
    scenarioUrlByScenarioId.set(scenarioId, landing);
  }

  // ── Search intents: one per scenario, simulated classification ──
  const intents: SearchIntentNode[] = scenarios.map((scenario) => ({
    intent_id: `int_${slug(scenario.name, 60)}`,
    scenario_id: scenario.scenario_id,
    name: scenario.name,
    core_need: scenario.key_constraint ?? scenario.name,
    intent_type: "scenario-based recommendation",
    purchase_intent: "medium",
    ...(isComparisonIntent(scenario.name)
      ? { implicit_comparison: `leading alternatives for ${scenario.name.toLowerCase()}` }
      : {}),
    expected_answer_format: isComparisonIntent(scenario.name)
      ? "comparison table with pros and cons"
      : "ranked recommendation list",
    ...nodeMode,
  }));

  // ── Optimization units: one per intent; status derived, numbers simulated ──
  const optimizationUnits: OptimizationUnitNode[] = intents.map((intent) => {
    const scenario = scenarios.find((s) => s.scenario_id === intent.scenario_id)!;
    const visibilityPct = simulatedVisibilityPct(intent.intent_id);
    const counts = simulatedCounts(intent.intent_id);
    return {
      unit_id: `unit_${slug(intent.intent_id, 60)}`,
      intent_id: intent.intent_id,
      landing_page_url: scenarioUrlByScenarioId.get(scenario.scenario_id) ?? siteRoot,
      visibility_pct: visibilityPct,
      ...counts,
      status: deriveOptimizationStatus(visibilityPct),
      ...nodeMode,
    };
  });

  const graph = MarketingMapGraphSchema.parse({
    schema_version: "1.0.0",
    shop_id: input.shopId,
    kb_id: input.kb.kb_id,
    kb_version: input.kb.version,
    map_version: input.mapVersion,
    provenance: "generated_from_kb",
    data_mode: "llm_simulated",
    generated_at: input.generatedAt,
    personas,
    scenarios,
    intents,
    optimization_units: optimizationUnits,
  });
  return { ok: true, graph };
}

function isComparisonIntent(name: string): boolean {
  return /\bvs\.?\b|compari|alternativ|better than/i.test(name);
}
