/**
 * Brand Knowledge job state machine and typed failure vocabulary. The
 * async pattern mirrors the analyze pipeline (apps/api/src/types.ts): a
 * closed reason vocabulary drawn from the packages' own failure types —
 * the API layer adds only request-facing reasons. Nothing is generated
 * past a denial, and a low-evidence crawl fails typed instead of
 * inventing facts.
 */

import type { PipelineFailureReason } from "@intentvisible/url-extractor";
import type { GenerationFailureReason } from "@intentvisible/intent-engine";
import type { BrandKnowledgeProvenance } from "@intentvisible/plugin-schema";

/** queued → fetching → generating → complete | failed */
export const BRAND_KNOWLEDGE_JOB_STATUSES = [
  "queued",
  "fetching",
  "generating",
  "complete",
  "failed",
] as const;
export type BrandKnowledgeJobStatus = (typeof BRAND_KNOWLEDGE_JOB_STATUSES)[number];

/** A job in one of these states owns the shop's KB write path. */
export const ACTIVE_BRAND_KNOWLEDGE_JOB_STATUSES: readonly BrandKnowledgeJobStatus[] = [
  "queued",
  "fetching",
  "generating",
];

export function isActiveBrandKnowledgeJob(status: BrandKnowledgeJobStatus): boolean {
  return ACTIVE_BRAND_KNOWLEDGE_JOB_STATUSES.includes(status);
}

/**
 * Every reason a brand-knowledge job can fail with. Fetch and generation
 * reasons reuse the url-extractor and intent-engine vocabularies so a
 * client sees the same marks as the analyze surface; the API layer adds
 * invalid_request, not_found, internal_error, and the write-path conflict.
 */
export type BrandKnowledgeFailureReason =
  | PipelineFailureReason
  | GenerationFailureReason
  | "invalid_request"
  | "not_found"
  | "internal_error"
  | "generation_in_progress";

export interface BrandKnowledgeJobError {
  reason: BrandKnowledgeFailureReason;
  detail: string;
}

export interface BrandKnowledgeJobRecord {
  job_id: string;
  shop_id: string;
  /** The public site the research crawls — derived from the shop domain. */
  site_url: string;
  status: BrandKnowledgeJobStatus;
  error: BrandKnowledgeJobError | null;
  created_at: string;
  updated_at: string;
}

/** Top-level KB state label a GET returns while a job may still be running. */
export type BrandKnowledgeStatus = "generating" | "ready" | "missing";

/**
 * The stable downstream read: the Marketing Map generation (and any other
 * consumer) takes the current KB through this shape, provenance labeled.
 */
export interface BrandKnowledgeContent {
  kb_id: string;
  version: number;
  provenance: BrandKnowledgeProvenance;
  /** The researched site URL or the upload filename. */
  source: string;
  char_count: number;
  created_at: string;
  markdown: string;
}

/** Upload limits: .md/.markdown/.txt text files up to 256 KiB. */
export const KB_UPLOAD_MAX_BYTES = 256 * 1024;
export const KB_UPLOAD_EXTENSIONS = [".md", ".markdown", ".txt"] as const;

/**
 * Thrown when a write path (generate / upload / reset) collides with a
 * job that is still running — the caller retries after the job settles.
 */
export class BrandKnowledgeConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrandKnowledgeConflictError";
  }
}
