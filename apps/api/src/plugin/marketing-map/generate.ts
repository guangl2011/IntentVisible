/**
 * Marketing Map KB reader (correction spec §4 T2): the small, honest part
 * the old bullet-splitting generator kept — reading the brand name out of
 * the KB markdown. The derivation itself is gone: generation now runs
 * intent-engine's KB-adapted Stage A modeling (packages/intent-engine
 * stage-a/kb.ts) over the KB and the product inventory.
 */

/** The KB surface's documented brand-profile heading — exactly this one, not any H1. */
const BRAND_PROFILE_HEADING = "# Brand Profile";

/**
 * Separators the KB's first brand line may carry before descriptive
 * prose: "Anker SOLIX — portable power stations…" is the name
 * "Anker SOLIX", not the whole sentence.
 */
const NAME_SEPARATORS = [" — ", " - ", "."] as const;

/**
 * The KB's brand name (FIX-7): the full first line under the
 * `# Brand Profile` heading specifically — never any H1, and never cut
 * to one word — trimmed at the first " — ", " - " or "." separator,
 * falling back to the site host when the heading or line is missing.
 * This is a reader, not a derivation — the modeling prompts use it only
 * as a label; the model re-derives the entity from the evidence.
 */
export function readKbBrandName(markdown: string, fallback: string): string {
  const lines = markdown.split(/\r?\n/).map((line) => line.trim());
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line !== BRAND_PROFILE_HEADING) {
      continue;
    }
    for (let next = index + 1; next < lines.length; next += 1) {
      const candidate = lines[next] ?? "";
      if (candidate.length === 0 || candidate.startsWith("#")) {
        continue;
      }
      const name = trimAtSeparator(candidate);
      return name.length > 0 ? name : fallback;
    }
  }
  return fallback;
}

/** The name part of a brand line: everything before the first separator. */
function trimAtSeparator(line: string): string {
  const cuts = NAME_SEPARATORS.map((separator) => line.indexOf(separator))
    .filter((at) => at > 0)
    .sort((a, b) => a - b);
  const first = cuts[0];
  const trimmed = (first === undefined ? line : line.slice(0, first)).trim();
  return trimmed.replace(/^[-–—:,\s]+/, "").replace(/[-–—:,\s]+$/, "");
}

/**
 * The brand's alias list (FIX-7): every whitespace-split token sequence
 * of the full name, longest first — "Anker SOLIX" yields
 * ["Anker SOLIX", "SOLIX", "Anker"]. The branded detector matches a
 * prompt naming any alias ("a SOLIX power station" is branded even
 * though the full name never appears).
 */
export function brandAliases(brandName: string): string[] {
  const words = brandName.trim().split(/\s+/).filter((word) => word.length > 0);
  if (words.length <= 1) {
    return words.length === 1 ? [words[0]!] : [];
  }
  return [words.join(" "), ...words];
}
