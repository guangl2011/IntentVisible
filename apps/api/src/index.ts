/**
 * Minimal REST surface with async job queue: /v1/brands/analyze,
 * /v1/products/analyze, intent reads, /v1/jobs/{id} (spec art_KGYzMB5Z).
 */

export const API_PACKAGE_NAME = "@intentvisible/api";
export * from "./types.js";
export { InProcessQueue, type AnalyzeQueue } from "./queue.js";
export {
  MemoryJobStore,
  MemoryLibraryStore,
  type IntentFilters,
  type JobStore,
  type LibraryStore,
} from "./store.js";
export {
  DEFAULT_MARKETS,
  AnalyzePipeline,
  type PipelineDeps,
} from "./pipeline.js";
export { buildApp, type ApiDeps, type TypedErrorBody } from "./app.js";
export {
  PipelineOrchestrator,
  nextRunAt,
  ProjectValidationError,
  type CreateProjectInput,
  type OrchestratorDeps,
  type TickSummary,
  type UpdateProjectInput,
} from "./orchestration/pipeline.js";
export { MemoryPipelineStore, type PipelineStore } from "./orchestration/store.js";
export {
  registerOrchestrationRoutes,
  type OrchestrationDeps,
} from "./orchestration/routes.js";
export {
  GATE_TIMEOUT_HOURS,
  PIPELINE_STATUSES,
  canTransition,
  type DriftEvent,
  type GateConfig,
  type GateDecision,
  type GateNumber,
  type GateReviewRecord,
  type LibPublishRecord,
  type MonitoringCycleRecord,
  type MonitoringScheduleRecord,
  type PipelineFailureReason,
  type PipelineProjectRecord,
  type PipelineRecord,
  type PipelineStatus,
  type PipelineTrigger,
  type PublishedIntentRecord,
} from "./orchestration/types.js";
export { UsageCapExceeded } from "./orchestration/usage.js";
export { MixedDataModeError } from "@intentvisible/intent-lib-export";
export {
  BrandKnowledgePipeline,
  type BrandKnowledgePipelineDeps,
  type BrandKnowledgeShop,
} from "./plugin/brand-knowledge/pipeline.js";
export {
  DrizzleBrandKnowledgeStore,
  MemoryBrandKnowledgeJobStore,
  isTerminalBrandKnowledgeJob,
  type BrandKnowledgeEntry,
  type BrandKnowledgeStore,
} from "./plugin/brand-knowledge/store.js";
export { KnowledgeFileStore } from "./plugin/brand-knowledge/knowledge-file-store.js";
export {
  registerBrandKnowledgeRoutes,
  type BrandKnowledgeDeps,
} from "./plugin/brand-knowledge/routes.js";
export {
  BRAND_KNOWLEDGE_JOB_STATUSES,
  KB_UPLOAD_EXTENSIONS,
  KB_UPLOAD_MAX_BYTES,
  type BrandKnowledgeContent,
  type BrandKnowledgeJobRecord,
} from "./plugin/brand-knowledge/types.js";
export {
  registerKeywordEnrichmentRoutes,
  type KeywordEnrichmentDeps,
  type TregKeywordEnrichmentClient,
} from "./plugin/keyword-enrichment/routes.js";
export {
  DrizzleKeywordEnrichmentStore,
  type KeywordEnrichmentStore,
} from "./plugin/keyword-enrichment/store.js";
export { mergeEnrichment, chunkKeywords } from "./plugin/keyword-enrichment/service.js";
export {
  KEYWORD_ENRICHMENT_PROVENANCE,
  KEYWORD_ENRICHMENT_SOURCES,
  type EnrichedKeyword,
  type KeywordEnrichmentErrorReason,
  type KeywordEnrichmentRun,
  type KeywordEnrichmentSource,
} from "./plugin/keyword-enrichment/types.js";
export {
  MarketingMapPipeline,
  type MarketingMapGenerateOutcome,
  type MarketingMapPipelineDeps,
  type MarketingMapWarning,
  type MarketingMapWarningReason,
} from "./plugin/marketing-map/pipeline.js";
export type { BrandKnowledgeReader, ProductInventoryReader } from "./plugin/marketing-map/pipeline.js";
export { DrizzleMarketingMapStore, type MarketingMapEntry, type MarketingMapStore } from "./plugin/marketing-map/store.js";
export { registerMarketingMapRoutes, type MarketingMapDeps } from "./plugin/marketing-map/routes.js";
export {
  RobotsAwareInventoryCrawler,
  DEFAULT_INVENTORY_CRAWLER_OPTIONS,
  extractSitemapLocs,
  isSitemapIndex,
  type InventoryCrawlerDeps,
  type InventoryCrawlerOptions,
} from "./plugin/product-inventory/crawler.js";
export {
  buildInventoryPages,
  classifyPage,
  detectPagePlatform,
  detectSitePlatform,
  extractTitle,
  hasAddToCartAffordance,
  hasSchemaOrgProduct,
} from "./plugin/product-inventory/classify.js";
export {
  DrizzleProductInventoryStore,
  type ProductInventoryStore,
} from "./plugin/product-inventory/store.js";
export {
  registerProductInventoryRoutes,
  type ProductInventoryDeps,
} from "./plugin/product-inventory/routes.js";
export type {
  ClassificationEvidence,
  CrawledPage,
  InventoryCrawlResult,
  InventoryPage,
  InventoryPlatform,
  PageClassification,
  PageProvenance,
  ProductInventoryCrawler,
  ProductInventoryErrorBody,
  ProductInventoryErrorReason,
  ProductInventoryRun,
} from "./plugin/product-inventory/types.js";
export {
  PAGE_CLASSIFICATIONS,
  PAGE_PROVENANCES,
  PRODUCT_INVENTORY_PROVENANCE,
} from "./plugin/product-inventory/types.js";
export {
  LEGACY_MAP_SCHEMA_VERSIONS,
  parseStoredMap,
  type MarketingGraphValue,
  type StoredMarketingMap,
} from "./plugin/marketing-map/graph.js";
export {
  SiteIntentPipeline,
  type InventoryRunReader,
  type MarketingMapEntryReader,
  type SiteIntentPipelineDeps,
} from "./plugin/site-intent/pipeline.js";
export {
  DrizzleSiteIntentStore,
  type SiteIntentStore,
} from "./plugin/site-intent/store.js";
export {
  registerSiteIntentRoutes,
  type SiteIntentDeps,
} from "./plugin/site-intent/routes.js";
export {
  INTENT_MATCH_STATUSES,
  SITE_INTENT_MODES,
  SITE_INTENT_PROVENANCE,
  type IntentMatchRecord,
  type MatchEvidence,
  type MatchRationale,
  type PageMatch,
  type SiteIntentErrorBody,
  type SiteIntentErrorReason,
  type SiteIntentMatchInput,
  type SiteIntentMatchRun,
} from "./plugin/site-intent/types.js";
export {
  MATCH_THRESHOLD,
  matchIntentsToPages,
  tokenize,
  type IntentContext,
} from "./plugin/site-intent/matcher.js";
export {
  buildMatchLlmRequest,
  llmAssistedRecords,
  type LlmAssistFailure,
} from "./plugin/site-intent/llm-assist.js";

