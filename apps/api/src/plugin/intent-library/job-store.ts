/**
 * In-memory job store for the intent-library generate chain — the same
 * shape as the brand-knowledge job store: one job id, the shop's job
 * history, and the active-job guard that keeps two generations from
 * interleaving writes on one shop's library.
 */

export const INTENT_LIBRARY_JOB_STATUSES = ["queued", "running", "complete", "failed"] as const;
export type IntentLibraryJobStatus = (typeof INTENT_LIBRARY_JOB_STATUSES)[number];

/** A job in one of these states owns the shop's library write path. */
export const ACTIVE_INTENT_LIBRARY_JOB_STATUSES: readonly IntentLibraryJobStatus[] = [
  "queued",
  "running",
];

export function isActiveIntentLibraryJob(status: IntentLibraryJobStatus): boolean {
  return ACTIVE_INTENT_LIBRARY_JOB_STATUSES.includes(status);
}

/** The T2 → T3 → site-intent match → T4 → T5 chain (FIX-3 chain order). */
export const INTENT_LIBRARY_JOB_STEPS = [
  "marketing_map",
  "intent_expansion",
  "site_intent_match",
  "demand_enrichment",
  "prompt_generation",
] as const;
export type IntentLibraryJobStepName = (typeof INTENT_LIBRARY_JOB_STEPS)[number];

/** The explicit prompt-regeneration override (FIX-3); default "missing". */
export const INTENT_LIBRARY_REGENERATE_PROMPTS = ["missing", "unapproved", "all"] as const;
export type IntentLibraryRegeneratePrompts = (typeof INTENT_LIBRARY_REGENERATE_PROMPTS)[number];

export type IntentLibraryJobStepStatus = "complete" | "failed" | "planned" | "warning";

export interface IntentLibraryJobStep {
  step: IntentLibraryJobStepName;
  status: IntentLibraryJobStepStatus;
  detail?: string;
}

export type IntentLibraryFailureReason =
  | "kb_missing"
  | "map_llm_unavailable"
  | "map_llm_invalid_output"
  | "map_evidence_insufficient"
  | "llm_unavailable"
  | "llm_invalid_output"
  | "expansion_empty"
  /** FIX-10: the boot sweep's verdict for a job a dead process left active. */
  | "interrupted"
  | "internal_error";

export interface IntentLibraryJobError {
  reason: IntentLibraryFailureReason;
  detail: string;
}

/**
 * A step that degraded without failing the chain (e.g. the T4 enrichment
 * call's typed treg failure). The job still completes; the warning stays
 * on the record so the merchant sees what was skipped, never swallowed.
 */
export interface IntentLibraryJobWarning {
  step: IntentLibraryJobStepName;
  reason: string;
  detail: string;
}

export interface IntentLibraryJobRecord {
  job_id: string;
  shop_id: string;
  status: IntentLibraryJobStatus;
  /** The chain, in spec order — planned steps stay listed until implemented. */
  steps: IntentLibraryJobStep[];
  /** Records written by the completed expansion step. */
  records_written: number;
  /** Degraded-but-completed steps — empty on a clean run, in chain order. */
  warnings: IntentLibraryJobWarning[];
  /**
   * FIX-3: the prompt-regeneration override the job was started with;
   * "missing" when the caller did not ask for one.
   */
  regenerate_prompts: IntentLibraryRegeneratePrompts;
  error: IntentLibraryJobError | null;
  created_at: string;
  updated_at: string;
}

/**
 * FIX-10: the store contract the pipeline consumes — the memory
 * realization stays the test default; the Drizzle realization
 * (`job-store-drizzle.ts`) persists jobs so a job id survives a restart.
 */
export interface IntentLibraryJobStore {
  save(job: IntentLibraryJobRecord): Promise<void>;
  get(jobId: string): Promise<IntentLibraryJobRecord | null>;
  latestForShop(shopId: string): Promise<IntentLibraryJobRecord | null>;
  activeForShop(shopId: string): Promise<IntentLibraryJobRecord | null>;
}

export class MemoryIntentLibraryJobStore implements IntentLibraryJobStore {
  private readonly jobs = new Map<string, IntentLibraryJobRecord>();
  private readonly jobIdsByShop = new Map<string, string[]>();
  async save(job: IntentLibraryJobRecord): Promise<void> {
    this.jobs.set(job.job_id, {
      ...job,
      steps: job.steps.map((step) => ({ ...step })),
      warnings: job.warnings.map((warning) => ({ ...warning })),
    });
    const ids = this.jobIdsByShop.get(job.shop_id) ?? [];
    if (ids[ids.length - 1] !== job.job_id) {
      ids.push(job.job_id);
      this.jobIdsByShop.set(job.shop_id, ids);
    }
  }

  async get(jobId: string): Promise<IntentLibraryJobRecord | null> {
    const job = this.jobs.get(jobId);
    return job
      ? {
          ...job,
          steps: job.steps.map((step) => ({ ...step })),
          warnings: job.warnings.map((warning) => ({ ...warning })),
        }
      : null;
  }

  /** The shop's most recent job, terminal or not. */
  async latestForShop(shopId: string): Promise<IntentLibraryJobRecord | null> {
    const ids = this.jobIdsByShop.get(shopId) ?? [];
    const last = ids[ids.length - 1];
    const job = last === undefined ? undefined : this.jobs.get(last);
    return job ? { ...job, steps: job.steps.map((step) => ({ ...step })) } : null;
  }

  /** The shop's job still holding the write path, if any. */
  async activeForShop(shopId: string): Promise<IntentLibraryJobRecord | null> {
    const ids = this.jobIdsByShop.get(shopId) ?? [];
    for (let index = ids.length - 1; index >= 0; index -= 1) {
      const job = ids[index] === undefined ? undefined : this.jobs.get(ids[index]!);
      if (job && isActiveIntentLibraryJob(job.status)) {
        return {
          ...job,
          steps: job.steps.map((step) => ({ ...step })),
          warnings: job.warnings.map((warning) => ({ ...warning })),
        };
      }
    }
    return null;
  }
}
