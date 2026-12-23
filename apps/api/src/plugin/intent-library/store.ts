/**
 * Storage for the Intent Library surface (correction spec §4 T3): the
 * durable Drizzle rows — one row per intent version, highest version per
 * (shop, intent) is current — plus the audit trail every version-creating
 * event writes. Stored payloads re-validate through the core-schema v3
 * contract on read; a payload that fails validation throws, it is never
 * silently skipped.
 *
 * Versioning convention: rows are insert-only. Re-generation writes a new
 * version and leaves the stored ones untouched, so a merchant's approved
 * review state on an unchanged intent survives every regeneration (the
 * pipeline skips the write entirely when content is unchanged).
 */

import { and, desc, eq } from "drizzle-orm";

import {
  type IntentLibraryRecordV3,
  IntentLibraryRecordV3Schema,
} from "@intentvisible/core-schema";
import {
  type PluginDb,
  intentLibraryAudit,
  intentLibraryRecords,
} from "@intentvisible/plugin-schema";

/** Who created a version — the audit trail's change_source. */
export type IntentLibraryChangeSource =
  | "merchant_edit"
  | "regeneration"
  | "regeneration_retired"
  | "demand_enrichment"
  | "prompt_generation"
  | "site_intent_match"
  /** FIX-4: a completed site-visibility run's measurement write-back. */
  | "visibility_run"
  /** FIX-4: the deterministic priority re-derivation (/rescore). */
  | "rescore";

export interface IntentLibraryAuditEntry {
  shopId: string;
  intentId: string;
  fromVersion: number;
  toVersion: number;
  changeSource: IntentLibraryChangeSource;
  /** The merchant PATCH fields applied, as JSON — "{}" for regenerations. */
  patch: string;
  createdAt: string;
}

export interface IntentLibraryStore {
  /** All current (highest-version) records for the shop, in id order. */
  currentRecords(shopId: string): Promise<IntentLibraryRecordV3[]>;
  /** The current record for one intent, or null. */
  getRecord(shopId: string, intentId: string): Promise<IntentLibraryRecordV3 | null>;
  /** Persists one new version and writes its audit row. */
  saveVersion(
    shopId: string,
    record: IntentLibraryRecordV3,
    audit: Omit<IntentLibraryAuditEntry, "shopId" | "intentId" | "toVersion">,
  ): Promise<void>;
  /** The audit trail for one intent, newest first. */
  listAudit(shopId: string, intentId: string): Promise<IntentLibraryAuditEntry[]>;
}

function parsePayload(json: string, shopId: string, intentId: string, version: number): IntentLibraryRecordV3 {
  const parsed = IntentLibraryRecordV3Schema.safeParse(JSON.parse(json));
  if (!parsed.success) {
    throw new Error(
      `stored intent_library_records payload fails v3 validation (shop ${shopId}, intent ${intentId} v${version}): ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/** Drizzle realization over the plugin-schema intent_library tables. */
export class DrizzleIntentLibraryStore implements IntentLibraryStore {
  constructor(private readonly db: PluginDb) {}

  async currentRecords(shopId: string): Promise<IntentLibraryRecordV3[]> {
    const rows = await this.db
      .select()
      .from(intentLibraryRecords)
      .where(eq(intentLibraryRecords.shopId, shopId))
      .orderBy(intentLibraryRecords.intentId, desc(intentLibraryRecords.intentVersion));
    // Highest version per intent wins — rows arrive in ascending-version
    // order per id, so the first row of each id group is current.
    const currentByIntent = new Map<string, IntentLibraryRecordV3>();
    for (const row of rows) {
      if (!currentByIntent.has(row.intentId)) {
        currentByIntent.set(
          row.intentId,
          parsePayload(row.payload, row.shopId, row.intentId, row.intentVersion),
        );
      }
    }
    return [...currentByIntent.values()];
  }

  async getRecord(shopId: string, intentId: string): Promise<IntentLibraryRecordV3 | null> {
    const [row] = await this.db
      .select()
      .from(intentLibraryRecords)
      .where(and(eq(intentLibraryRecords.shopId, shopId), eq(intentLibraryRecords.intentId, intentId)))
      .orderBy(desc(intentLibraryRecords.intentVersion))
      .limit(1);
    if (!row) {
      return null;
    }
    return parsePayload(row.payload, row.shopId, row.intentId, row.intentVersion);
  }

  async saveVersion(
    shopId: string,
    record: IntentLibraryRecordV3,
    audit: Omit<IntentLibraryAuditEntry, "shopId" | "intentId" | "toVersion">,
  ): Promise<void> {
    await this.db.insert(intentLibraryRecords).values({
      shopId,
      intentId: record.intent_id,
      intentVersion: record.intent_version,
      reviewStatus: record.review_status,
      priorityTier: record.priority.tier,
      payload: JSON.stringify(record),
      createdAt: audit.createdAt,
    });
    await this.db.insert(intentLibraryAudit).values({
      shopId,
      intentId: record.intent_id,
      fromVersion: audit.fromVersion,
      toVersion: record.intent_version,
      changeSource: audit.changeSource,
      patch: audit.patch,
      createdAt: audit.createdAt,
    });
  }

  async listAudit(shopId: string, intentId: string): Promise<IntentLibraryAuditEntry[]> {
    const rows = await this.db
      .select()
      .from(intentLibraryAudit)
      .where(and(eq(intentLibraryAudit.shopId, shopId), eq(intentLibraryAudit.intentId, intentId)))
      .orderBy(desc(intentLibraryAudit.id));
    return rows.map((row) => ({
      shopId: row.shopId,
      intentId: row.intentId,
      fromVersion: row.fromVersion,
      toVersion: row.toVersion,
      changeSource: row.changeSource as IntentLibraryChangeSource,
      patch: row.patch,
      createdAt: row.createdAt,
    }));
  }
}
