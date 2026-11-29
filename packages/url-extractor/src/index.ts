/**
 * URL extractor: robots-aware fetching, page snapshots, and structured
 * evidence-cited profile extraction (spec art_KGYzMB5Z, Flow Fetch/Extract).
 */

export { EXTRACTOR_PACKAGE_NAME } from "./package-name.js";
export { SystemClock, type Clock } from "./clock.js";
export {
  DomainRateLimiter,
} from "./rate-limit.js";
export { HttpRobotsGate, type RobotsDecision, type RobotsFile, type RobotsGate } from "./robots.js";
export {
  LocalFileSnapshotStore,
  type SnapshotStore,
} from "./snapshot.js";
export { extractLinks, urlKey } from "./links.js";
export { contentHash, hashHtml, normalizeHtml } from "./normalize.js";
export {
  DEFAULT_FETCHER_OPTIONS,
  UrlFetcher,
  type CrawlResult,
  type FetcherDeps,
  type FetcherOptions,
} from "./fetcher.js";
export {
  FETCH_FAILURE_REASONS,
  PIPELINE_FAILURE_REASONS,
  type FetchFailure,
  type FetchFailureReason,
  type FetchLike,
  type FetchOutcome,
  type PageSnapshot,
  type PipelineFailureReason,
  type StoredSnapshot,
  type ExtractedPage,
} from "./types.js";
export {
  LandingPageProfileSchema,
  type Evidenced,
  type LandingPageProfile,
} from "./landing-page.js";
export {
  extractProfiles,
  type ExtractionOutcome,
  type EvidencedValue,
} from "./extract/profiles.js";
export {
  UrlExtractor,
  type AnalyzeKind,
  type AnalyzeOutcome,
  type AnalyzeSuccess,
} from "./analyze.js";
