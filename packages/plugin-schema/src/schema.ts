/**
 * Plugin Phase I tables (design v1.4 §1.5) — SQLite dialect.
 *
 * Postgres-in-production / SQLite-in-tests is the approved stack; this
 * package realizes the SQLite dialect (tests, local dev) exactly like the
 * API's Shopify tables, so a Postgres realization slots in later without
 * touching consumers. The gap is noted in the PR.
 *
 * Tenant isolation is structural: every table carries `shop_id` and the
 * plugin reads are always bound to one shop — no call site passes filters
 * to opt into scoping. Payloads with shape rules (visibility, order
 * attribution, commission entries) are persisted as JSON and re-validated
 * through the contracts on write and read.
 */

import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/** One connected shop — the plugin's tenant row. */
export const shops = sqliteTable("shops", {
  /** Tenant id used by every other table's shop_id. */
  id: text("id").primaryKey(),
  shopDomain: text("shop_domain").notNull().unique(),
  /** Demo seed flag — demo rows never mix with live merchant data. */
  isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
  installedAt: text("installed_at").notNull(),
  /**
   * The shop's target market (FIX-7): the country/language every
   * generation (map modeling, intent expansion, prompts) runs for.
   * Null until the merchant sets them in Settings — the pipelines then
   * fall back to US/en and log a warning, never a silent default.
   */
  country: text("country"),
  language: text("language"),
});

/**
 * Buyer-intent units (scope ①). S2000-shaped: one row per intent unit,
 * versioned; prompts hang off the unit.
 */
export const intentUnits = sqliteTable(
  "intent_units",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    intentId: text("intent_id").notNull(),
    intentVersion: integer("intent_version").notNull(),
    intentName: text("intent_name").notNull(),
    scope: text("scope").notNull(),
    buyerStage: text("buyer_stage").notNull(),
    intentCategory: text("intent_category").notNull(),
    persona: text("persona").notNull(),
    painPoint: text("pain_point").notNull(),
    status: text("status").notNull(),
    confidence: text("confidence").notNull(),
    /** Evidence chain — JSON array of URLs, min 1 (intent red line). */
    evidenceUrls: text("evidence_urls", { mode: "json" })
      .$type<string[]>()
      .notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("intent_units_shop_id_version_uq").on(
      table.shopId,
      table.intentId,
      table.intentVersion,
    ),
    index("intent_units_shop_idx").on(table.shopId),
  ],
);

/** Buyer prompts grouped under an intent unit (scope ①). */
export const intentPrompts = sqliteTable(
  "intent_prompts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    intentId: text("intent_id").notNull(),
    promptText: text("prompt_text").notNull(),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("intent_prompts_shop_intent_text_uq").on(
      table.shopId,
      table.intentId,
      table.promptText,
    ),
    index("intent_prompts_shop_intent_idx").on(table.shopId, table.intentId),
  ],
);

/**
 * Visibility measurements (scope ①). One row per intent unit; the payload
 * is the validated VisibilitySnapshot JSON (measurement boundary invariant
 * lives in the contract). `source_engines` and the measurement window are
 * part of the payload — the UI reads them as provenance labels.
 */
export const visibilitySnapshots = sqliteTable(
  "visibility_snapshots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    intentId: text("intent_id").notNull(),
    /** Validated VisibilitySnapshot JSON. */
    payload: text("payload").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("visibility_snapshots_shop_intent_uq").on(table.shopId, table.intentId),
    index("visibility_snapshots_shop_idx").on(table.shopId),
  ],
);

/**
 * AI-referral sessions (scope ②): visits whose referrer is an AI engine
 * (chatgpt.com / gemini / perplexity). These are the T side (traffic) of
 * the D→T→O attribution model (§1.8).
 */
export const aiReferralSessions = sqliteTable(
  "ai_referral_sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    sessionId: text("session_id").notNull(),
    /** AI engine source mark (SOURCE_ENGINES). */
    source: text("source").notNull(),
    referrerUrl: text("referrer_url").notNull(),
    landedUrl: text("landed_url").notNull(),
    /** Intent unit the visit landed on, when resolved. */
    landedIntentId: text("landed_intent_id"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    occurredAt: text("occurred_at").notNull(),
  },
  (table) => [
    uniqueIndex("ai_referral_sessions_shop_session_uq").on(table.shopId, table.sessionId),
    index("ai_referral_sessions_shop_source_idx").on(table.shopId, table.source),
  ],
);

/**
 * Real order ledger (scope ③) — the Source of Truth anchor. Attribution
 * fields are the validated OrderAttribution JSON; net_sales excludes
 * discounts and refunds (ROAS guard).
 */
export const orders = sqliteTable(
  "orders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    orderId: text("order_id").notNull(),
    orderNumber: text("order_number").notNull(),
    netSales: real("net_sales").notNull(),
    currency: text("currency").notNull(),
    /** Validated OrderAttribution JSON (utm / click_id / discount_codes…). */
    attribution: text("attribution").notNull(),
    isFirstOrder: integer("is_first_order", { mode: "boolean" }).notNull().default(false),
    /** Set when a refund lands — drives the commission offset. */
    refundedAt: text("refunded_at"),
    orderedAt: text("ordered_at").notNull(),
  },
  (table) => [
    uniqueIndex("orders_shop_order_uq").on(table.shopId, table.orderId),
    index("orders_shop_idx").on(table.shopId),
  ],
);

/**
 * Commission ledger (scope ④): per-order commission rows plus refund
 * offset rows (negative amounts) — never destructive edits. Payload is
 * the validated CommissionEntry JSON; `intent_id` / `channel` /
 * `tracking_code` carry the attribution the Commission page displays.
 */
export const commissionEntries = sqliteTable(
  "commission_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    orderId: text("order_id").notNull(),
    intentId: text("intent_id"),
    channel: text("channel").notNull(),
    trackingCode: text("tracking_code"),
    /** Validated CommissionEntry JSON. */
    payload: text("payload").notNull(),
    billedPeriodStart: text("billed_period_start").notNull(),
    billedPeriodEnd: text("billed_period_end").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("commission_entries_shop_order_idx").on(table.shopId, table.orderId),
    index("commission_entries_shop_idx").on(table.shopId),
  ],
);

/**
 * Brand Knowledge bases (Phase II): one row per KB write — a site-research
 * generation or a merchant upload. The current KB for a shop is its highest
 * version; content lives in the evidence storage driver, addressed by
 * `storage_ref` (the SnapshotStore seam, so object storage swaps in as a
 * new driver, not a pipeline change).
 */
export const brandKnowledge = sqliteTable(
  "brand_knowledge",
  {
    /** `bk_<uuid>` — stable id downstream readers cite. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** Where the KB came from: the researched site URL or the upload filename. */
    source: text("source").notNull(),
    /** Monotonic per shop — generation and upload both advance it. */
    version: integer("version").notNull(),
    /** BRAND_KNOWLEDGE_PROVENANCES — the label every response echoes. */
    provenance: text("provenance").notNull(),
    charCount: integer("char_count").notNull(),
    /** Content-addressed ref into the evidence storage driver. */
    storageRef: text("storage_ref").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("brand_knowledge_shop_version_uq").on(table.shopId, table.version),
    index("brand_knowledge_shop_idx").on(table.shopId),
  ],
);

/**
 * Site-research v2 keyword-enrichment runs: one row per enrichment run —
 * a batch of keywords measured against DataForSEO through treg.to. The
 * current run for a shop is its highest version; the payload is the
 * validated per-keyword enrichment JSON (volume/CPC/competition, SERP
 * top results), provenance `dataforseo_measured` — never fabricated.
 */
export const keywordEnrichmentRuns = sqliteTable(
  "keyword_enrichment_runs",
  {
    /** `kenr_<uuid>` — stable id downstream readers cite. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** Monotonic per shop — each run advances the shop's history. */
    version: integer("version").notNull(),
    /** Where the keyword list came from: direct input or the brand KB. */
    source: text("source").notNull(),
    keywordCount: integer("keyword_count").notNull(),
    /** The provenance label every response echoes. */
    provenance: text("provenance").notNull(),
    /** Validated enrichment result JSON (per-keyword records). */
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("keyword_enrichment_runs_shop_version_uq").on(table.shopId, table.version),
    index("keyword_enrichment_runs_shop_idx").on(table.shopId),
  ],
);

/**
 * Marketing Map versions (Phase I): one row per map write, highest version
 * wins — the same current-per-shop convention as brand_knowledge. The map
 * is generated from the shop's Brand Knowledge base; `kb_id`/`kb_version`
 * pin the exact KB a version was derived from, so regeneration against an
 * unchanged KB can short-circuit (idempotent regenerate). The graph is the
 * validated MarketingMapGraph JSON, addressed by the API layer's Zod
 * schema on both write and read.
 */
export const marketingMap = sqliteTable(
  "marketing_map",
  {
    /** `mm_<uuid>` — stable id the GET route echoes. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** Monotonic per shop — every materially new map advances it. */
    version: integer("version").notNull(),
    /** MARKETING_MAP_PROVENANCES — the label every response echoes. */
    provenance: text("provenance").notNull(),
    /** The Brand Knowledge base row this map was derived from. */
    kbId: text("kb_id").notNull(),
    kbVersion: integer("kb_version").notNull(),
    /**
     * The product-inventory run pinned into this map — null when no
     * inventory run existed at generation time (a typed warn-only state:
     * modeling proceeds without it, never faked).
     */
    inventoryRunId: text("inventory_run_id"),
    inventoryVersion: integer("inventory_version"),
    /**
     * The market this map was modeled for (FIX-7) — the shop's configured
     * country/language at generation time, stored so every downstream
     * consumer (library records, exports) reads the map's own market
     * instead of re-deriving it. Null on maps generated before FIX-7.
     */
    country: text("country"),
    language: text("language"),
    /** Core-schema MarketingGraph JSON — legacy v1/v2 maps are marked at read time. */
    graph: text("graph").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("marketing_map_shop_version_uq").on(table.shopId, table.version),
    index("marketing_map_shop_idx").on(table.shopId),
  ],
);

/**
 * Site-visibility prompt sets: one row per materially new prompt set,
 * highest version wins — the same current-per-shop convention as the
 * marketing map. Each set pins the marketing map (and through it the KB)
 * it was derived from, so regeneration against an unchanged map
 * short-circuits idempotently. The payload is the validated prompt-set
 * JSON, re-validated by the API layer on write and read.
 */
export const visibilityPromptSets = sqliteTable(
  "visibility_prompt_sets",
  {
    /** `vps_<uuid>` — stable id the generate route echoes. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** Monotonic per shop — every materially new set advances it. */
    version: integer("version").notNull(),
    /** VISIBILITY_PROMPT_PROVENANCES — the label every response echoes. */
    provenance: text("provenance").notNull(),
    /** The marketing map row this set was derived from. */
    mapId: text("map_id").notNull(),
    mapVersion: integer("map_version").notNull(),
    language: text("language").notNull(),
    /** Validated prompt-set JSON — the prompts with their YAML-export fields. */
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("visibility_prompt_sets_shop_version_uq").on(table.shopId, table.version),
    index("visibility_prompt_sets_shop_idx").on(table.shopId),
  ],
);

/**
 * Site-visibility monitoring runs: one row per run job, versioned per
 * shop. `engines` carries the per-engine support record (supported with
 * its treg.to tool id, or unsupported with a typed reason); `attempts`
 * carries every prompt × engine × attempt sample with its raw answer and
 * parsed fields — a failed engine attempt is `no_data`, never a zero.
 */
export const visibilityRuns = sqliteTable(
  "visibility_runs",
  {
    /** `vrn_<uuid>` — stable id the results route cites. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** Monotonic per shop — the run history. */
    version: integer("version").notNull(),
    /** The prompt set this run executed. */
    promptSetId: text("prompt_set_id").notNull(),
    promptSetVersion: integer("prompt_set_version").notNull(),
    /** queued | running | complete | failed */
    status: text("status").notNull(),
    /** VISIBILITY_RUN_PROVENANCES — the label every response echoes. */
    provenance: text("provenance").notNull(),
    /** Per-engine support record JSON. */
    engines: text("engines").notNull(),
    /** Per-attempt samples JSON — empty until the runner records them. */
    attempts: text("attempts").notNull(),
    /** The monitoring window the numbers in a report cite. */
    windowStart: text("window_start").notNull(),
    windowEnd: text("window_end"),
    /** The brand's own domain, for fl_tSemoW5N brand-domain citation attribution. */
    brandDomain: text("brand_domain"),
    error: text("error"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("visibility_runs_shop_version_uq").on(table.shopId, table.version),
    index("visibility_runs_shop_idx").on(table.shopId),
  ],
);

/**
 * Product & SKU inventory runs (site-research v2): one row per discovery
 * run — a robots-aware, sitemap + internal-link enumeration of the shop's
 * public product landing pages. The current inventory for a shop is its
 * highest version; the payload is the validated per-page inventory JSON
 * (URL, title, detected platform, classification, per-page evidence).
 * Provenance is per page (`crawl_measured` vs `heuristic`), recorded in
 * the payload; the run-level provenance column is always `site_crawl` —
 * the method every page came from.
 */
export const productInventoryRuns = sqliteTable(
  "product_inventory_runs",
  {
    /** `pinv_<uuid>` — stable id downstream readers cite. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** Monotonic per shop — each run advances the shop's history. */
    version: integer("version").notNull(),
    /** The public site the crawl ran against — evidence anchor. */
    siteUrl: text("site_url").notNull(),
    pageCount: integer("page_count").notNull(),
    /** The provenance label the run-level response echoes. */
    provenance: text("provenance").notNull(),
    /** Validated inventory result JSON (per-page records). */
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("product_inventory_runs_shop_version_uq").on(table.shopId, table.version),
    index("product_inventory_runs_shop_idx").on(table.shopId),
  ],
);

/**
 * Site-intent match runs (site-research v2): one row per materially new
 * intent↔page match run, highest version wins — the same current-per-shop
 * convention as the marketing map and product inventory. Each run pins
 * the exact Marketing Map row and product inventory run it matched, so a
 * re-run over unchanged inputs short-circuits idempotently. The payload
 * is the validated per-intent match JSON: every intent either carries
 * ranked landing pages with evidence rationales, or is explicitly
 * `unmatched` — a real optimization gap, never an error and never a
 * forced match. Provenance is always `generated` (SITE_INTENT_PROVENANCES).
 */
export const siteIntentMatches = sqliteTable(
  "site_intent_matches",
  {
    /** `sim_<uuid>` — stable id the API reads echo. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** Monotonic per shop — every materially new run advances it. */
    version: integer("version").notNull(),
    /** The Marketing Map row this run matched from. */
    mapId: text("map_id").notNull(),
    mapVersion: integer("map_version").notNull(),
    /** The product inventory run whose pages were matched. */
    inventoryRunId: text("inventory_run_id").notNull(),
    inventoryVersion: integer("inventory_version").notNull(),
    /** SITE_INTENT_PROVENANCES — the label every response echoes. */
    provenance: text("provenance").notNull(),
    /** Validated match-result JSON — the per-intent records. */
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("site_intent_matches_shop_version_uq").on(table.shopId, table.version),
    index("site_intent_matches_shop_idx").on(table.shopId),
  ],
);

/**
 * Intent Match affiliate visits (scope ④): external traffic the match
 * engine brought, linked to orders through the shared tracking-code
 * system (§2.5 Affiliate Visit → Commission).
 */
export const affiliateVisits = sqliteTable(
  "affiliate_visits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    visitId: text("visit_id").notNull(),
    /** Play / Ads channel (design §2.5). */
    channel: text("channel").notNull(),
    partner: text("partner").notNull(),
    trackingCode: text("tracking_code").notNull(),
    landedIntentId: text("landed_intent_id"),
    /** Order the visit converted into, when known. */
    orderId: text("order_id"),
    landedAt: text("landed_at").notNull(),
  },
  (table) => [
    uniqueIndex("affiliate_visits_shop_visit_uq").on(table.shopId, table.visitId),
    index("affiliate_visits_shop_tracking_idx").on(table.shopId, table.trackingCode),
  ],
);

/**
 * Intent Library records (correction spec §4 T3): one row per intent
 * version, payload is the validated IntentLibraryRecordV3 JSON. Highest
 * `intent_version` per (shop_id, intent_id) is current; re-generation
 * writes new versions and never rewrites or deletes stored ones. The
 * indexed columns mirror the fields the list route filters and facets
 * on, so the filter reads never parse payloads.
 */
export const intentLibraryRecords = sqliteTable(
  "intent_library_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    intentId: text("intent_id").notNull(),
    intentVersion: integer("intent_version").notNull(),
    /** REVIEW_STATUSES — mirror of the payload's review_status. */
    reviewStatus: text("review_status").notNull(),
    /** PRIORITY_TIERS or null while unscored — mirror of payload.priority.tier. */
    priorityTier: text("priority_tier"),
    /** Validated IntentLibraryRecordV3 JSON. */
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("intent_library_records_shop_intent_version_uq").on(
      table.shopId,
      table.intentId,
      table.intentVersion,
    ),
    index("intent_library_records_shop_idx").on(table.shopId),
    index("intent_library_records_shop_status_idx").on(table.shopId, table.reviewStatus),
  ],
);

/**
 * Intent Library audit trail (correction spec §4 T3): one row per
 * version-creating event — a merchant PATCH or a regeneration version
 * bump — recording what changed and who changed it. Regenerations that
 * leave content unchanged write nothing here.
 */
export const intentLibraryAudit = sqliteTable(
  "intent_library_audit",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    shopId: text("shop_id").notNull(),
    intentId: text("intent_id").notNull(),
    /** The version this event replaced (0 for a first generation). */
    fromVersion: integer("from_version").notNull(),
    /** The version this event created. */
    toVersion: integer("to_version").notNull(),
    /** What wrote the version: "merchant_edit" or "regeneration". */
    changeSource: text("change_source").notNull(),
    /** The merchant PATCH fields applied, as JSON — "{}" for regenerations. */
    patch: text("patch").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("intent_library_audit_shop_intent_idx").on(table.shopId, table.intentId),
  ],
);

/**
 * FIX-10 — persisted Intent Library generation jobs (R11): one row per
 * job, rewritten in place as the chain progresses, so a job id survives a
 * server restart and a poll after restart returns the real record instead
 * of a 404. The payload is the full IntentLibraryJobRecord JSON; the
 * indexed columns mirror what the routes and the boot sweep read
 * (active-job guard, latest-for-shop, interrupted-job recovery). Steps
 * and warnings live inside the payload — the chain's step list is fixed,
 * and only the sweep needs a column-level filter (status).
 */
export const intentLibraryJobs = sqliteTable(
  "intent_library_jobs",
  {
    /** The chain's job_id — the routes' public identifier. */
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull(),
    /** queued | running | complete | failed — mirrors the payload's status. */
    status: text("status").notNull(),
    /** Validated IntentLibraryJobRecord JSON. */
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("intent_library_jobs_shop_idx").on(table.shopId),
    index("intent_library_jobs_shop_status_idx").on(table.shopId, table.status),
  ],
);
