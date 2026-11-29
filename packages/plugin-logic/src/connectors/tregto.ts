/**
 * treg.to connector stub (design v1.4 §1.5: treg.to = public intelligence
 * and AI tools only — no merchant authorization, our developer key,
 * pay-per-call).
 *
 * Two boundaries are enforced structurally:
 * 1. Type level: the request type carries no merchant/shop fields at all —
 *    there is no place to put private data in a public-intel request.
 * 2. Runtime level: every call runs assertNotMerchantPrivate, which
 *    rejects any payload carrying merchant-tenancy markers (shop ids,
 *    Nango connection ids). Private data and authorized actions belong to
 *    the Nango path (nango.proxy()) — never here.
 *
 * Phase I stub: no network. Calls are answered from developer-recorded
 * fixtures and counted per call (the pay-per-call accounting).
 */

import {
  ConnectorStubError,
  PrivateDataRoutingError,
  TregInvalidResponseError,
  TregRateLimitedError,
  TregUnavailableError,
} from "../errors.js";

/** Public-intel product lines treg.to serves (design §1.2 数据源 #5). */
export const PUBLIC_INTEL_KINDS = [
  "meta_ad_library",
  "google_trends",
  "keyword_intel",
] as const;
export type PublicIntelKind = (typeof PUBLIC_INTEL_KINDS)[number];

/**
 * A treg.to request. Deliberately shaped without any merchant context —
 * the query targets the open web (competitor creative, category trends),
 * not a shop.
 */
export interface PublicIntelRequest {
  kind: PublicIntelKind;
  /** Public query subject, e.g. a competitor brand or a category keyword. */
  query: string;
}

export interface TregtoIntelResult {
  kind: PublicIntelKind;
  query: string;
  /** Developer-recorded fixture payload — deterministic, no live call. */
  payload: unknown;
  /** Provenance label: the stub is never a live measurement. */
  data_mode: "simulated";
}

/**
 * Reject anything carrying merchant-tenancy markers before it reaches the
 * treg.to path. Depth-limited structural check over plain objects/arrays.
 */
const PRIVATE_MARKERS = [
  "shop_id",
  "shopId",
  "shop_domain",
  "shopDomain",
  "nango_connection_id",
  "connectionId",
] as const;

export function assertNotMerchantPrivate(payload: unknown, depth = 0): void {
  if (depth > 5 || payload === null || typeof payload !== "object") return;
  for (const [key, value] of Object.entries(payload)) {
    if ((PRIVATE_MARKERS as readonly string[]).includes(key)) {
      throw new PrivateDataRoutingError(
        `field "${key}" is merchant-private data — private data never routes through treg.to (design §1.5); use the Nango path`,
      );
    }
    assertNotMerchantPrivate(value, depth + 1);
  }
}

/**
 * Deterministic treg.to stub. Requires a developer key (pay-per-call
 * account), serves recorded fixtures per (kind, query), and counts calls —
 * the accounting is the pay-per-call surface in Phase I.
 */
export class DeterministicTregtoStub {
  private callsMade = 0;
  private readonly fixtures: Map<string, unknown>;

  constructor(
    developerKey: string,
    fixtures: Array<{ request: PublicIntelRequest; payload: unknown }>,
  ) {
    if (!developerKey) {
      throw new ConnectorStubError("treg.to stub requires a developer key (pay-per-call)");
    }
    this.fixtures = new Map(
      fixtures.map((f) => [fixtureKey(f.request), f.payload] as const),
    );
  }

  async fetchIntel(request: PublicIntelRequest): Promise<TregtoIntelResult> {
    assertNotMerchantPrivate(request);
    const payload = this.fixtures.get(fixtureKey(request));
    if (payload === undefined) {
      throw new ConnectorStubError(
        `no deterministic fixture recorded for ${fixtureKey(request)} — stubs never fabricate intel`,
      );
    }
    this.callsMade += 1;
    return { kind: request.kind, query: request.query, payload, data_mode: "simulated" };
  }

  /** Pay-per-call meter (design §1.5: 我方 Key 按次计费). */
  getCallsMade(): number {
    return this.callsMade;
  }
}

function fixtureKey(request: PublicIntelRequest): string {
  return `${request.kind}::${request.query}`;
}


// ── DataForSEO over treg.to (site-research v2, task todo_e6CtedAg) ─────────

/**
 * The two DataForSEO endpoints treg.to relays for site-research search-demand
 * enrichment. Batching limits are the relay's documented caps: keyword volume
 * takes up to 1000 keywords per call, live organic SERP takes up to 100
 * keywords per call.
 */
export const TREG_DATAFORSEO_VOLUME_URL = "https://treg.to/call/dataforseo.google.keywords.volume";
export const TREG_DATAFORSEO_SERP_URL = "https://treg.to/call/dataforseo.google.serp.organic";
export const TREG_VOLUME_MAX_BATCH = 1000;
export const TREG_SERP_MAX_BATCH = 100;

/** A keyword-volume row: never a fabricated number — absent fields stay undefined. */
export interface KeywordVolumeEntry {
  keyword: string;
  search_volume: number | null;
  cpc: number | null;
  /** DataForSEO's 0–1 competition index. */
  competition: number | null;
  monthly_history: Array<{ year: number; month: number; volume: number | null }>;
}

/** One organic SERP result for a keyword — who ranks today, the gap signal. */
export interface OrganicSerpEntry {
  position: number;
  title: string;
  url: string;
  snippet: string | null;
}

/** The volume relay response: one entry per keyword with data, none for the rest. */
export interface KeywordVolumeResponse {
  items: KeywordVolumeEntry[];
}

/** The SERP relay response: one item per requested keyword. */
export interface OrganicSerpResponse {
  items: Array<{ keyword: string; results: OrganicSerpEntry[] }>;
}

export interface TregRequestInit {
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export type TregFetchLike = (url: string, init: TregRequestInit) => Promise<Response>;

/**
 * Real treg.to client for the DataForSEO relay (site-research v2). Shares
 * the public-intel boundary with the Phase I stub above: every request runs
 * assertNotMerchantPrivate — keywords are public search terms, and no
 * merchant tenancy marker may enter the treg.to path. The fetch impl is
 * injected so tests are deterministic without a network.
 */
export class TregDataForSeoClient {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: TregFetchLike = fetch as unknown as TregFetchLike,
  ) {
    if (!token) {
      throw new ConnectorStubError("treg.to client requires a token (pay-per-call)");
    }
  }

  /** Search volume, CPC, competition, monthly history — batched. */
  async fetchKeywordVolume(request: {
    keywords: string[];
    location_code?: number;
    language_code?: string;
  }): Promise<KeywordVolumeResponse> {
    const body: Record<string, unknown> = { keywords: request.keywords };
    if (request.location_code !== undefined) {
      body.location_code = request.location_code;
    }
    if (request.language_code !== undefined) {
      body.language_code = request.language_code;
    }
    return await this.call<KeywordVolumeResponse>(TREG_DATAFORSEO_VOLUME_URL, body, parseVolumeResponse);
  }

  /** Live organic SERP: the top results per keyword — who ranks today. */
  async fetchOrganicSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse> {
    return await this.call<OrganicSerpResponse>(
      TREG_DATAFORSEO_SERP_URL,
      { keywords: request.keywords },
      parseSerpResponse,
    );
  }

  private async call<T>(
    url: string,
    payload: unknown,
    parse: (body: unknown) => T,
  ): Promise<T> {
    assertNotMerchantPrivate(payload);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // Bearer is the documented scheme; the relay also accepts X-Treg-Token.
          authorization: `Bearer ${this.token}`,
        },
        body: JSON.stringify(payload),
      });
    } catch (cause) {
      throw new TregUnavailableError(`treg.to unreachable at ${url}: ${String(cause)}`);
    }
    if (response.status === 429) {
      throw new TregRateLimitedError(`treg.to rate-limited the call to ${url}`);
    }
    if (!response.ok) {
      throw new TregUnavailableError(`treg.to returned ${response.status} for ${url}`);
    }
    let bodyJson: unknown;
    try {
      bodyJson = await response.json();
    } catch {
      throw new TregInvalidResponseError(`treg.to returned a non-JSON body for ${url}`);
    }
    return parse(bodyJson);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Defensive parse of the volume relay body — a wrong shape is a typed failure. */
export function parseVolumeResponse(body: unknown): KeywordVolumeResponse {
  if (!isRecord(body) || !Array.isArray(body.items)) {
    throw new TregInvalidResponseError("treg.to volume response missing an items array");
  }
  const items = body.items.map((raw): KeywordVolumeEntry => {
    if (!isRecord(raw) || typeof raw.keyword !== "string") {
      throw new TregInvalidResponseError("treg.to volume item is missing its keyword");
    }
    const history = isRecord(raw) && Array.isArray(raw.monthly_history) ? raw.monthly_history : [];
    return {
      keyword: raw.keyword,
      search_volume: optionalNumber(raw.search_volume),
      cpc: optionalNumber(raw.cpc),
      competition: optionalNumber(raw.competition),
      monthly_history: history.map((entry) => {
        if (!isRecord(entry)) {
          throw new TregInvalidResponseError("treg.to monthly_history entry is not an object");
        }
        return {
          year: optionalNumber(entry.year) ?? 0,
          month: optionalNumber(entry.month) ?? 0,
          volume: optionalNumber(entry.volume),
        };
      }),
    };
  });
  return { items };
}

/** Defensive parse of the SERP relay body. */
export function parseSerpResponse(body: unknown): OrganicSerpResponse {
  if (!isRecord(body) || !Array.isArray(body.items)) {
    throw new TregInvalidResponseError("treg.to SERP response missing an items array");
  }
  const items = body.items.map((raw) => {
    if (!isRecord(raw) || typeof raw.keyword !== "string" || !Array.isArray(raw.results)) {
      throw new TregInvalidResponseError("treg.to SERP item is missing its keyword or results");
    }
    return {
      keyword: raw.keyword,
      results: raw.results.map((entry) => {
        if (
          !isRecord(entry) ||
          typeof entry.position !== "number" ||
          typeof entry.title !== "string" ||
          typeof entry.url !== "string"
        ) {
          throw new TregInvalidResponseError(
            "treg.to SERP result is missing position, title, or url",
          );
        }
        return {
          position: entry.position,
          title: entry.title,
          url: entry.url,
          snippet: optionalString(entry.snippet),
        };
      }),
    };
  });
  return { items };
}
