/**
 * Site-intent matching (site-research v2): types and the typed vocabularies
 * for intent↔page matching (task todo_yRJ9nIDB).
 *
 * The matcher consumes the shop's stored Marketing Map (schema 2.0.0,
 * User Persona → Use Scenario → Search Intent) and its product
 * landing-page inventory, and produces one record per Search Intent:
 * either ranked landing pages with an evidence rationale, or the explicit
 * `unmatched` state — an optimization gap the merchant should see, never
 * an error and never a forced match.
 *
 * Provenance discipline: every match cites only observations both inputs
 * already carry (the page's title, URL, and classification evidence; the
 * intent's own name/need text and its persona/scenario context). The
 * matcher never invents facts about a page or an intent — a match it
 * cannot support from recorded evidence stays unmatched.
 */

import type { MarketingGraph } from "@intentvisible/core-schema";
import type { ProductInventoryRun } from "../product-inventory/types.js";

/** The method every match run came from. */
export const SITE_INTENT_PROVENANCE = "generated" as const;

/** How the ranking was produced. Both modes are deterministic per input. */
export const SITE_INTENT_MODES = ["deterministic", "llm_assisted"] as const;
export type SiteIntentMode = (typeof SITE_INTENT_MODES)[number];

/** Per-intent match state — `unmatched` is an answer, never an error. */
export const INTENT_MATCH_STATUSES = ["matched", "unmatched"] as const;
export type IntentMatchStatus = (typeof INTENT_MATCH_STATUSES)[number];

/** The rationale an evidence-backed match carries (the skill's output shape). */
export interface MatchRationale {
  /** Why this page's product/feature serves the intent's core need. */
  product_alignment: string;
  /** Why the page fits the intent's persona. */
  persona_fit: string;
  /** Why the page fits the intent's use scenario. */
  scenario_fit: string;
}

/** One evidence observation backing a match — an observation both inputs recorded. */
export interface MatchEvidence {
  /** The inventory's evidence kind the observation came from. */
  kind: string;
  /** The concrete observation — title text, marker, or markup found. */
  detail: string;
}

/** One ranked landing page matched to a search intent. */
export interface PageMatch {
  /** The inventory page's URL — the evidence anchor. */
  url: string;
  /** The page's recorded title, null when the page has none. */
  title: string | null;
  /** 1-based rank within the intent's match list. */
  rank: number;
  /** Normalized match strength (0–1) — the deterministic overlap score. */
  score: number;
  rationale: MatchRationale;
  evidence: MatchEvidence[];
}

/** One search intent's match record — the run payload's unit. */
export interface IntentMatchRecord {
  intent_id: string;
  /**
   * The PSI map's intent topics are not scenario-bound (they carry no
   * persona/scenario chain), so both bindings are null on current maps —
   * never a fabricated id. Legacy stored runs keep their bindings.
   */
  scenario_id: string | null;
  persona_id: string | null;
  status: IntentMatchStatus;
  /** Ranked matches — empty exactly when status is `unmatched`. */
  matches: PageMatch[];
}

/** A persisted match run — versioned per shop, payload JSON round-trips. */
export interface SiteIntentMatchRun {
  id: string;
  shopId: string;
  version: number;
  /** The Marketing Map row this run matched from. */
  mapId: string;
  mapVersion: number;
  /** The product inventory run whose pages were matched. */
  inventoryRunId: string;
  inventoryVersion: number;
  provenance: typeof SITE_INTENT_PROVENANCE;
  matchingMode: SiteIntentMode;
  intents: IntentMatchRecord[];
  createdAt: string;
  /**
   * The inputs' idempotence key — internal bookkeeping, persisted in the
   * payload, never echoed on the wire. Two runs over the same map,
   * inventory, and mode produce the same key.
   */
  contentKey?: string;
}

/** The inputs the matcher runs over — pinned graph + inventory. */
export interface SiteIntentMatchInput {
  graph: MarketingGraph;
  inventory: ProductInventoryRun;
  mode: SiteIntentMode;
}

/** Every reason the site-intent routes can fail with. */
export type SiteIntentErrorReason =
  | "invalid_request"
  | "not_found"
  | "map_missing"
  | "inventory_missing"
  | "llm_unavailable"
  | "llm_invalid_output"
  | "internal_error";

export type SiteIntentErrorBody = {
  error: { reason: SiteIntentErrorReason; detail: string };
};
