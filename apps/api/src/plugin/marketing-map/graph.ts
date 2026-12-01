/**
 * The plugin Marketing Map graph (correction spec §4 T2): a core-schema
 * MarketingGraph — PersonaRecordSchema personas, ScenarioRecordSchema
 * scenarios — assembled by intent-engine's KB-adapted Stage A passes.
 * The plugin no longer defines its own node shapes: one graph vocabulary,
 * shared with the pipeline, validated on both write and read.
 *
 * Stored legacy maps (the retired Phase I bullet-splitting format, plugin
 * schema 1.0.0/2.0.0) cannot satisfy the core schema and are never faked:
 * the read-time migrator below marks them legacy and the board prompts
 * the merchant to regenerate.
 */

import type { z } from "zod";

import { MarketingGraphSchema, type MarketingGraph } from "@intentvisible/core-schema";

/** A stored map read back from the store. */
export type StoredMarketingMap =
  | { kind: "core"; graph: MarketingGraph }
  | { kind: "legacy"; raw: unknown; storedSchemaVersion: string | null };

/** One versioned store row — id/version outside, the discriminated map inside. */
export type StoredMarketingMapEntry = {
  id: string;
  version: number;
  map: StoredMarketingMap;
};

/** The retired plugin schema versions the read-time migrator recognizes. */
export const LEGACY_MAP_SCHEMA_VERSIONS = ["1.0.0", "2.0.0"] as const;

/**
 * Read-time migrator: parses a stored map payload. A payload that
 * satisfies the core-schema graph reads as current; anything that still
 * carries the retired plugin shape (personas/scenarios/intents columns
 * with a 1.0.0/2.0.0 stamp) is marked legacy with its raw payload
 * preserved — no field of the core graph is invented for it. Unknown
 * shapes are legacy too: the only sanctioned repair is regeneration.
 */
export function parseStoredMap(raw: unknown): StoredMarketingMap {
  const core = MarketingGraphSchema.safeParse(raw);
  if (core.success) {
    return { kind: "core", graph: core.data };
  }
  if (isLegacyPluginMap(raw)) {
    return {
      kind: "legacy",
      raw,
      storedSchemaVersion: typeof (raw as { schema_version?: unknown }).schema_version === "string"
        ? (raw as { schema_version: string }).schema_version
        : null,
    };
  }
  return { kind: "legacy", raw, storedSchemaVersion: null };
}

function isLegacyPluginMap(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) {
    return false;
  }
  const candidate = raw as { schema_version?: unknown; personas?: unknown; scenarios?: unknown; intents?: unknown };
  const version = candidate.schema_version;
  const hasPluginColumns = Array.isArray(candidate.personas) && Array.isArray(candidate.scenarios);
  const isRetiredVersion = typeof version === "string" && (LEGACY_MAP_SCHEMA_VERSIONS as readonly string[]).includes(version);
  // A retired stamp alone marks legacy; an unrecognized shape with the
  // plugin's three columns is legacy as well (regeneration is the repair).
  return isRetiredVersion || hasPluginColumns;
}

/** Zod-revalidated core graph — the type callers hand around. */
export type MarketingGraphValue = z.output<typeof MarketingGraphSchema>;
