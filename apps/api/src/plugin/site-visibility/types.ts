/**
 * Site-visibility surface types (task todo_tYZCGQRd). The methodology
 * contracts: funnel stages and the per-prompt×engine scoring rubric come
 * from the aeo-prompt-visibility-tracker doc (fl_tSemoW5N); the export
 * fields and the metric formulas come from the persona-driven prompt
 * generation doc (fl_RYLeL8Lm) — where the two disagree, fl_RYLeL8Lm wins.
 *
 * Provenance discipline, repo-wide: a prompt set is `generated_from_kb`
 * (derived deterministically from the Marketing Map); a monitoring sample
 * is `treg_measured`. An engine that returned nothing records `no_data` —
 * an absent measurement is never written as a zero.
 */

import type {
  VisibilityPromptProvenance,
  VisibilityRunProvenance,
} from "@intentvisible/plugin-schema";
import type { IntentLibraryRecordV3 } from "@intentvisible/core-schema";

/** The four funnel stages (fl_tSemoW5N step 2). */
export const BUYER_STAGES = [
  "category_discovery",
  "use_case_scenario",
  "head_to_head_comparison",
  "trust_support_purchase_validation",
] as const;
export type BuyerStage = (typeof BUYER_STAGES)[number];

/** fl_tSemoW5N rubric sentiment vocabulary. */
export const SAMPLE_SENTIMENTS = ["positive", "neutral", "negative"] as const;
export type SampleSentiment = (typeof SAMPLE_SENTIMENTS)[number];

/**
 * One monitoring prompt with the fl_RYLeL8Lm YAML-export fields — the
 * persisted record and the report/skill-export unit.
 */
export interface VisibilityPrompt {
  /** `vp_<…>` stable id the tracking tables and runs cite. */
  prompt_id: string;
  prompt: string;
  buyer_stage: BuyerStage;
  intent_category: string;
  pain_point: string;
  persona: string;
  scenario_context: string;
  language: string;
  brand: string;
  competitors: string[];
  recommended_proof: string;
  /** The Marketing Map intent this prompt was generated for. */
  intent_id: string;
}

/**
 * One versioned prompt set — the unit prompt generation persists.
 *
 * Since correction-spec §4 T5 the set is a projection of the shop's Intent
 * Library records, not a generation of its own: `provenance` is
 * `llm_generated` (the library prompts' LLM origin, with the model id in
 * `generationModel`) or `generated_from_kb` for sets projected from
 * records the pre-T5 deterministic path wrote; `sourceScope` records the
 * read scope — approved intents only, or all intents when none are
 * approved yet.
 */
export interface VisibilityPromptSet {
  id: string;
  shopId: string;
  version: number;
  provenance: VisibilityPromptProvenance;
  mapId: string;
  mapVersion: number;
  language: string;
  prompts: VisibilityPrompt[];
  /** The LLM model id the library prompts carry — null for kb-derived sets. */
  generationModel: string | null;
  /** The library read scope this set projected from — null for legacy rows. */
  sourceScope: "approved_only" | "all_fallback" | null;
  createdAt: string;
}

/**
 * What the Intent Library hands the visibility surface: the records to
 * project prompts from, the scope they were selected under, and the
 * library version the prompt set keys off.
 */
export interface LibraryPromptProjection {
  records: IntentLibraryRecordV3[];
  scope: "approved_only" | "all_fallback";
  /** Max intent_version across the projected records — the set version base. */
  libraryVersion: number;
}

/** The Intent Library read seam — `libraryPromptReader` satisfies it. */
export type LibraryPromptReader = (shopId: string) => Promise<LibraryPromptProjection | null>;

/** fl_tSemoW5N rubric + fl_RYLeL8Lm structured fields for one sample. */
export interface ParsedSample {
  brand_mentioned: boolean;
  /** Rank / prominence 0–3 (fl_tSemoW5N): 3 top recommendation … 0 absent. */
  rank: 0 | 1 | 2 | 3;
  /** null when the brand was not mentioned — there is no sentiment to score. */
  sentiment: SampleSentiment | null;
  cited_urls: string[];
  competitors_mentioned: string[];
  /** The brand's own domain was cited (fl_tSemoW5N citation attribution). */
  brand_domain_cited: boolean;
}

/** One measured answer attempt: prompt × engine × attempt index. */
export interface RunAttempt {
  prompt_id: string;
  engine: string;
  /** 1-based attempt index — every prompt runs ≥ 2 times (drift denoise). */
  attempt: number;
  /**
   * `measured` — the engine served an answer; `no_data` — it did not (a
   * miss, a failure, or an unsupported engine). no_data is an answer,
   * never a zero.
   */
  status: "measured" | "no_data";
  /** The raw answer text — null exactly when status is no_data. */
  answer_text: string | null;
  /** The parsed rubric fields — null exactly when status is no_data. */
  parsed: ParsedSample | null;
  detail: string | null;
}

/** One engine's support record for a run. */
export interface EngineSupport {
  engine: string;
  /** The catalog-verified treg.to tool id when supported. */
  tool_id: string | null;
  status: "supported" | "unsupported";
  /** Typed reason when unsupported — why this run has no data for it. */
  reason: string | null;
}

/** The run lifecycle mirrors the analyze job pattern. */
export const VISIBILITY_RUN_STATUSES = ["queued", "running", "complete", "failed"] as const;
export type VisibilityRunStatus = (typeof VISIBILITY_RUN_STATUSES)[number];

export function isActiveVisibilityRun(status: VisibilityRunStatus): boolean {
  return status === "queued" || status === "running";
}

/** One monitoring run — versioned per shop, windowed for report provenance. */
export interface VisibilityRun {
  id: string;
  shopId: string;
  version: number;
  promptSetId: string;
  promptSetVersion: number;
  status: VisibilityRunStatus;
  provenance: VisibilityRunProvenance;
  engines: EngineSupport[];
  attempts: RunAttempt[];
  windowStart: string;
  windowEnd: string | null;
  /** The brand's own domain, for fl_tSemoW5N brand-domain citation attribution. */
  brandDomain: string | null;
  error: string | null;
  createdAt: string;
}

/** Every reason the visibility routes can fail with. */
export type VisibilityErrorReason =
  | "invalid_request"
  | "not_found"
  | "map_missing"
  | "prompts_missing"
  | "job_conflict"
  | "internal_error";

export type VisibilityErrorBody = { error: { reason: VisibilityErrorReason; detail: string } };
