/**
 * Brand Knowledge base generation: prompt construction over the crawled
 * evidence, output validation, and the LlmError → typed-failure mapping.
 * The no-invention contract is enforced structurally: the prompt carries
 * only extracted evidence, and model output that is empty or missing is
 * a typed failure, never a synthesized KB.
 */

import type { LlmError, LlmRequest } from "@intentvisible/intent-engine";

import type { BrandKnowledgeFailureReason } from "./types.js";

export const BRAND_KB_SYSTEM_PROMPT = `You write a brand knowledge base for a merchant's public storefront. You are given evidence extracted from a robots-respecting crawl of the store's own site. Write a single Markdown document with exactly these top-level sections, in this order:

# Brand Profile
## Products & Offerings
## Positioning
## Audiences
## Key Constraints

Rules:
- Use ONLY the supplied evidence. Never invent facts, numbers, names, or claims the evidence does not support.
- If the evidence is thin for a section, say so in one sentence under that section instead of filling the gap.
- Keep the document compact (under 1200 words). Plain Markdown, no code fences.`;

export interface BrandKbPromptInput {
  siteUrl: string;
  /** serializeProfileEvidence output over the crawl's extracted profiles. */
  evidence: string;
}

export function buildBrandKbUserPrompt(input: BrandKbPromptInput): string {
  return [
    `Site researched: ${input.siteUrl}`,
    "",
    "Evidence from the crawl (extracted profiles and page digests, each with its source URL):",
    input.evidence,
    "",
    "Write the brand knowledge base Markdown document now.",
  ].join("\n");
}

export function buildBrandKbLlmRequest(input: BrandKbPromptInput): LlmRequest {
  return {
    system: BRAND_KB_SYSTEM_PROMPT,
    user: buildBrandKbUserPrompt(input),
    temperature: 0,
  };
}

export type BrandKbMarkdownOutcome =
  | { ok: true; markdown: string }
  | { ok: false; reason: Extract<BrandKnowledgeFailureReason, "llm_invalid_output" | "generation_empty">; detail: string };

/** The model output IS the KB — validated for non-emptiness, nothing else rewritten. */
export function kbMarkdownFromModelOutput(text: string): BrandKbMarkdownOutcome {
  const markdown = text.trim();
  if (markdown.length === 0) {
    return {
      ok: false,
      reason: "llm_invalid_output",
      detail: "the LLM returned no knowledge base content",
    };
  }
  if (!markdown.startsWith("#")) {
    return {
      ok: false,
      reason: "llm_invalid_output",
      detail: "the LLM output was not a Markdown document (no top-level heading)",
    };
  }
  return { ok: true, markdown };
}

/** Maps the adapter's typed failure onto the job's closed vocabulary. */
export function kbFailureFromLlmError(error: LlmError): {
  reason: Extract<BrandKnowledgeFailureReason, "llm_unavailable" | "llm_invalid_output">;
  detail: string;
} {
  if (error.reason === "invalid_response") {
    return { reason: "llm_invalid_output", detail: error.message };
  }
  return { reason: "llm_unavailable", detail: `${error.reason}: ${error.message}` };
}
