/**
 * The Intent Library → site-visibility read seam (correction spec §4 T5).
 * site-visibility no longer generates prompts; it reads them from the
 * library through this adapter. Scope: approved intents only, or all
 * records when none are approved yet — the fallback is explicit on the
 * projection, never silent.
 */

import type { LibraryPromptProjection, LibraryPromptReader } from "../site-visibility/types.js";
import type { IntentLibraryStore } from "./store.js";

export function libraryPromptReader(store: IntentLibraryStore): LibraryPromptReader {
  return async (shopId: string): Promise<LibraryPromptProjection | null> => {
    const records = await store.currentRecords(shopId);
    if (records.length === 0) {
      return null;
    }
    const approved = records.filter((record) => record.review_status === "approved");
    const projected = approved.length > 0 ? approved : records;
    return {
      records: projected,
      scope: approved.length > 0 ? "approved_only" : "all_fallback",
      libraryVersion: Math.max(...projected.map((record) => record.intent_version)),
    };
  };
}
