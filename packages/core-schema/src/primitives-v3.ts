import { patternSchema } from "./primitives.js";
import { SCHEMA_VERSION_PATTERN_V3 } from "./version.js";

/**
 * v3 primitives: the Intent Library contract's schema-version pattern.
 * Persona, scenario, prompt, intent, brand and SKU id shapes are shared
 * with the v2 modules and imported from there — one id namespace across
 * pipeline and library records. Patterns stay exported strings because the
 * hand-authored JSON Schema file embeds the same values; parity tests fail
 * when the two drift apart.
 */

export const SchemaVersionV3Schema = patternSchema(
  SCHEMA_VERSION_PATTERN_V3,
  "schema_version must be SemVer compatible with major 3 (e.g. 3.0.0)",
);
