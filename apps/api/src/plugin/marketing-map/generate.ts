/**
 * Marketing Map KB reader (correction spec §4 T2): the small, honest part
 * the old bullet-splitting generator kept — reading the brand name out of
 * the KB markdown. The derivation itself is gone: generation now runs
 * intent-engine's KB-adapted Stage A modeling (packages/intent-engine
 * stage-a/kb.ts) over the KB and the product inventory.
 */

const BRAND_PROFILE_HEADING = /^#\s+/;

/**
 * The KB's brand name: the first word of the first paragraph under the
 * `# Brand Profile` heading (the KB surface's documented shape), falling
 * back to the site root when the heading or word is missing. This is a
 * reader, not a derivation — the modeling prompts use it only as a label;
 * the model re-derives the entity from the evidence.
 */
export function readKbBrandName(markdown: string, fallback: string): string {
  const lines = markdown.split(/\r?\n/).map((line) => line.trim());
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (BRAND_PROFILE_HEADING.test(line)) {
      for (let next = index + 1; next < lines.length; next += 1) {
        const candidate = lines[next] ?? "";
        if (candidate.length === 0 || candidate.startsWith("#")) {
          continue;
        }
        const word = firstWord(candidate);
        return word.length > 0 ? word : fallback;
      }
    }
  }
  return fallback;
}

function firstWord(text: string): string {
  const word = text.split(/\s+/)[0]?.replace(/[^A-Za-z0-9\u4e00-\u9fff-]/g, "") ?? "";
  return word;
}
