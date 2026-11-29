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
  method: "POST" | "GET";
  headers: Record<string, string>;
  /** GET requests carry no body — undici rejects body-on-GET outright. */
  body?: string;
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
          // REST auth verified live against treg.to on 2026-11-29: the token
          // rides the X-Treg-Token header — an `Authorization: Bearer` header
          // is relayed as provider auth and returns 402 payment_required
          // demanding MPP on-chain payment, while the same token via
          // X-Treg-Token returns 200 and bills the prepaid balance.
          "x-treg-token": this.token,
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

/**
 * treg.to AI answer-engine tools (site-visibility skill, task todo_tYZCGQRd).
 * Every tool id below was verified against the live treg.to catalog on
 * 2026-11-29 (`/catalog/search`, `/catalog/endpoints/{id}`) — none is
 * guessed. An engine whose tool the catalog no longer serves is recorded
 * `unsupported` by the visibility runner; its results are never simulated.
 */
export const AI_SEARCH_ENGINE_TOOLS = {
  /** Routed live ChatGPT web answer: answer text, Markdown, cited sources. */
  chatgpt_search: {
    toolId: "treg.ai-search.chatgpt.scrape",
    transport: "routed_scrape",
  },
  /** DataForSEO relay for a live Claude LLM response. */
  claude: {
    toolId: "dataforseo.x.ai-optimization-claude-llm-responses-live",
    transport: "dataforseo",
  },
  /** DataForSEO relay for a live Perplexity LLM response. */
  perplexity: {
    toolId: "dataforseo.x.ai-optimization-perplexity-llm-responses-live",
    transport: "dataforseo",
  },
  /** Routed live Gemini web answer: answer text, Markdown, cited sources. */
  gemini: {
    toolId: "treg.ai-search.gemini.scrape",
    transport: "routed_scrape",
  },
  /** Litescrape: the AI Overview from a live Google results page. */
  google_ai_overviews: {
    toolId: "litescrape.google.serp.ai_overview",
    transport: "ai_overview_get",
  },
} as const;

export type AiSearchEngine = keyof typeof AI_SEARCH_ENGINE_TOOLS;
export type AiSearchTransport = (typeof AI_SEARCH_ENGINE_TOOLS)[AiSearchEngine]["transport"];

export const AI_SEARCH_ENGINES = Object.keys(AI_SEARCH_ENGINE_TOOLS) as AiSearchEngine[];

/** The normalized answer one engine run returns — never a fabricated text. */
export interface AiSearchAnswer {
  /** null = the engine served no answer for this prompt (a miss). */
  answer_text: string | null;
  /** URLs the engine cited for the answer (parsed sources + in-text URLs). */
  cited_urls: string[];
  data_mode: "provider_measured";
}

export interface AiSearchRequest {
  prompt: string;
  /** ISO 3166-1 alpha-2 country filter, default US. */
  country?: string;
  /** Language code, default en. */
  language?: string;
}

/** Builds the provider-specific request the /call/ relay forwards verbatim. */
export function aiSearchRequestBody(
  engine: AiSearchEngine,
  request: AiSearchRequest,
): unknown {
  const country = request.country ?? "US";
  const language = request.language ?? "en";
  const transport = AI_SEARCH_ENGINE_TOOLS[engine].transport;
  switch (transport) {
    case "routed_scrape":
      // The routed scraper accepts {q} (or {prompt}) plus country/language
      // filters and tries the cheapest eligible provider first.
      return { q: request.prompt, country, language };
    case "dataforseo":
      // DataForSEO LLM Responses endpoints take a one-element task array;
      // web_search on grounds the answer in live results like the web UI.
      // Known live limitation (measured 2026-11-29 on a sibling relay id):
      // dataforseo.* passthrough ids mangled array bodies (40503). Until a
      // live validation proves the LLM Responses ids carry arrays, failures
      // surface as typed no_data attempts — never simulated answers.
      return [
        {
          user_prompt: request.prompt,
          web_search: true,
          web_search_country_iso_code: country,
          language_code: language,
          max_output_tokens: 1000,
        },
      ];
    case "ai_overview_get":
      // Litescrape takes standard Google SERP query parameters.
      return undefined;
  }
}

export function aiSearchUrl(engine: AiSearchEngine): string {
  return `${TREG_BASE_URL}/call/${AI_SEARCH_ENGINE_TOOLS[engine].toolId}`;
}

export const TREG_BASE_URL = "https://treg.to";

/** URL-escapes a prompt for the litescrape GET transport. */
export function aiOverviewUrl(request: AiSearchRequest): string {
  const params = new URLSearchParams({
    q: request.prompt,
    hl: request.language ?? "en",
    gl: (request.country ?? "US").toLowerCase(),
  });
  return `${aiSearchUrl("google_ai_overviews")}?${params.toString()}`;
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

/**
 * Defensive parse of the volume relay body — a wrong shape is a typed failure.
 * Wire shape verified live on 2026-11-29 (treg-native tool id
 * treg.google.keywords.volume, flat request body {keywords, ...}):
 *   { _treg, output: { rows: [{ keyword, volume, cpc, difficulty,
 *     competition, is_data_found, history_trend }] }, raw }
 * The legacy {items:[...]} shape this parser once expected has never been
 * served by the live API. `is_data_found`/`difficulty` are not part of the
 * normalized KeywordVolumeEntry and are ignored, never invented.
 */
export function parseVolumeResponse(body: unknown): KeywordVolumeResponse {
  if (!isRecord(body) || !isRecord(body.output) || !Array.isArray(body.output.rows)) {
    throw new TregInvalidResponseError(
      "treg.to volume response missing output.rows (live shape: {_treg, output: {rows}})",
    );
  }
  const items = body.output.rows.map((raw): KeywordVolumeEntry => {
    if (!isRecord(raw) || typeof raw.keyword !== "string") {
      throw new TregInvalidResponseError("treg.to volume row is missing its keyword");
    }
    // history_trend entries observed as {year, month, volume}; an entry
    // whose volume is not a measurable number keeps volume null (absent
    // data is never written as a zero).
    const history = Array.isArray(raw.history_trend) ? raw.history_trend : [];
    return {
      keyword: raw.keyword,
      search_volume: optionalNumber(raw.volume),
      cpc: optionalNumber(raw.cpc),
      competition: optionalNumber(raw.competition),
      monthly_history: history
        .filter(isRecord)
        .map((entry) => ({
          year: optionalNumber(entry.year) ?? 0,
          month: optionalNumber(entry.month) ?? 0,
          volume: optionalNumber(entry.volume),
        })),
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


// ── AI answer engines over treg.to (site-visibility, task todo_tYZCGQRd) ────

/** The seam the visibility runner tests script a fake against. */
export interface TregAiSearchClientLike {
  ask(engine: AiSearchEngine, request: AiSearchRequest): Promise<AiSearchAnswer>;
}

/**
 * Real treg.to client for the five AI answer engines (site-visibility).
 * Same boundaries as TregDataForSeoClient: prompts are public questions,
 * every request runs assertNotMerchantPrivate, and the fetch impl is
 * injected so tests never touch the network. A provider shape this parser
 * does not recognize is a typed TregInvalidResponseError — an unrecognized
 * answer is never rewritten into a plausible one.
 */
export class TregAiSearchClient implements TregAiSearchClientLike {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: TregFetchLike = fetch as unknown as TregFetchLike,
  ) {
    if (!token) {
      throw new ConnectorStubError("treg.to client requires a token (pay-per-call)");
    }
  }

  /** One prompt through one engine. A miss (no answer served) is null text, not an error. */
  async ask(engine: AiSearchEngine, request: AiSearchRequest): Promise<AiSearchAnswer> {
    assertNotMerchantPrivate(request);
    const url = aiSearchUrl(engine);
    const transport = AI_SEARCH_ENGINE_TOOLS[engine].transport;
    let response: Response;
    if (transport === "ai_overview_get") {
      try {
        response = await this.fetchImpl(aiOverviewUrl(request), {
          method: "GET",
          headers: { "X-Treg-Token": this.token },
        });
      } catch (cause) {
        throw new TregUnavailableError(`treg.to unreachable at ${url}: ${String(cause)}`);
      }
    } else {
      try {
        response = await this.fetchImpl(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // REST auth per the treg.to API reference: the token rides the
            // X-Treg-Token header — Authorization is relayed to the provider.
            "x-treg-token": this.token,
          },
          body: JSON.stringify(aiSearchRequestBody(engine, request)),
        });
      } catch (cause) {
        throw new TregUnavailableError(`treg.to unreachable at ${url}: ${String(cause)}`);
      }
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
    return parseAiSearchAnswer(bodyJson);
  }
}

/** Field names provider answers plausibly carry the answer text in. */
const ANSWER_TEXT_FIELDS = ["answer", "text", "content", "markdown"] as const;

/** Field names provider answers plausibly carry cited-source lists in. */
const SOURCE_LIST_FIELDS = ["sources", "citations", "cited_sources", "search_results", "references"] as const;

/**
 * Pulls every URL out of an arbitrary JSON value: string fields named like
 * source lists, objects carrying a url/href/link field, and bare URLs
 * inside the answer text itself. Duplicate URLs collapse, order is stable.
 */
export function extractCitedUrls(body: unknown, answerText: string | null): string[] {
  const urls: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value !== "string") return;
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        urls.push(parsed.toString());
      }
    } catch {
      // Not a URL — a bare string in a source field is not forced into one.
    }
  };
  const walk = (value: unknown, depth = 0): void => {
    if (depth > 6 || !isRecord(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (child === null || child === undefined) continue;
      if ((SOURCE_LIST_FIELDS as readonly string[]).includes(key)) {
        if (Array.isArray(child)) {
          for (const entry of child) {
            if (typeof entry === "string") push(entry);
            else if (isRecord(entry)) push(entry.url ?? entry.href ?? entry.link);
          }
        } else if (isRecord(child)) {
          push(child.url ?? child.href ?? child.link);
        }
      } else if (
        (key === "url" || key === "href" || key === "link") &&
        typeof child === "string"
      ) {
        push(child);
      } else {
        walk(child, depth + 1);
      }
    }
  };
  walk(body);
  if (answerText !== null) {
    for (const match of answerText.matchAll(/https?:\/\/[^\s)<>"']+/g)) {
      push(match[0]);
    }
  }
  return [...new Set(urls)];
}

/** First string value among the candidate answer-text field names. */
function answerTextFrom(value: unknown): string | null {
  if (!isRecord(value)) return null;
  for (const field of ANSWER_TEXT_FIELDS) {
    const candidate = value[field];
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate;
    }
  }
  return null;
}

/**
 * Parses one engine answer from its provider body. Shapes recognized:
 *  - routed scraper: { output: { answer, ... }, raw, _treg } — a miss is
 *    output.answer == null (the relay documents this, HTTP still 200).
 *  - DataForSEO relay: { tasks: [{ status_code, result: [...] }] } — the
 *    first result record's answer/text/content field.
 *  - litescrape AI Overview: the overview text directly or under
 *    `ai_overview`; an unserved overview stays null text.
 */
export function parseAiSearchAnswer(body: unknown): AiSearchAnswer {
  if (isRecord(body) && "output" in body) {
    const output = body.output;
    if (output === null) {
      return { answer_text: null, cited_urls: [], data_mode: "provider_measured" };
    }
    const text = answerTextFrom(output);
    if (text === null && !isRecord(output)) {
      throw new TregInvalidResponseError("treg.to scraped answer output is not a recognizable object");
    }
    return {
      answer_text: text,
      cited_urls: extractCitedUrls(output, text),
      data_mode: "provider_measured",
    };
  }
  if (isRecord(body) && Array.isArray(body.tasks)) {
    for (const task of body.tasks) {
      if (!isRecord(task)) continue;
      const results = task.result;
      if (!Array.isArray(results) || results.length === 0) continue;
      for (const result of results) {
        const text = answerTextFrom(result);
        if (text !== null) {
          return {
            answer_text: text,
            cited_urls: extractCitedUrls(result, text),
            data_mode: "provider_measured",
          };
        }
      }
      // A task result array with no recognized answer field: keep looking
      // rather than guess — falling through means no_data upstream.
    }
    return { answer_text: null, cited_urls: [], data_mode: "provider_measured" };
  }
  const direct = answerTextFrom(body);
  if (direct !== null) {
    return {
      answer_text: direct,
      cited_urls: extractCitedUrls(body, direct),
      data_mode: "provider_measured",
    };
  }
  if (isRecord(body) && isRecord(body.ai_overview)) {
    const text = answerTextFrom(body.ai_overview);
    return {
      answer_text: text,
      cited_urls: extractCitedUrls(body.ai_overview, text),
      data_mode: "provider_measured",
    };
  }
  throw new TregInvalidResponseError(
    "treg.to AI answer body matches none of the recognized provider shapes",
  );
}
// ── treg-native SERP for competitor identification (site-research 竞品分析) ──

/**
 * Live organic-SERP transport for competitor identification, aimed at the
 * treg-native tool the live catalog discovery resolves — NOT the broken
 * `dataforseo.*` passthrough, which mangles array request bodies and fails
 * with a 40503 tasks envelope. Two things are deliberately injected:
 *
 * - `toolUrl` — the treg-native SERP tool id, discovered from the live
 *   treg catalog at wiring time. There is no default: unverified tool ids
 *   are never hardcoded.
 * - `parseBody` — the live response shape. The verified treg-native volume
 *   tool returns `{_treg, output: {rows: [...]}, raw}`; no SERP tool shape
 *   has been verified yet, so the parser is supplied together with the
 *   tool id during live verification, never guessed.
 *
 * The domain-level result is the same `OrganicSerpResponse` the enrichment
 * surface uses. Every call keeps the public-intel boundary: the payload
 * runs assertNotMerchantPrivate, and auth is `X-Treg-Token` (Bearer 402s).
 */
export class TregNativeSerpClient {
  constructor(
    private readonly token: string,
    private readonly toolUrl: string,
    private readonly parseBody: (body: unknown) => OrganicSerpResponse,
    private readonly fetchImpl: TregFetchLike = fetch as unknown as TregFetchLike,
  ) {
    if (!token) {
      throw new ConnectorStubError("treg.to client requires a token (pay-per-call)");
    }
    if (!toolUrl) {
      throw new ConnectorStubError(
        "treg-native SERP requires a tool URL discovered from the live treg catalog — it is never guessed",
      );
    }
  }

  async fetchSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse> {
    const payload = { keywords: request.keywords };
    assertNotMerchantPrivate(payload);
    let response: Response;
    try {
      response = await this.fetchImpl(this.toolUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // X-Treg-Token bills the prepaid balance; Bearer reaches the
          // keyless MPP payment flow and 402s (verified live 2026-11-29).
          "x-treg-token": this.token,
        },
        body: JSON.stringify(payload),
      });
    } catch (cause) {
      throw new TregUnavailableError(`treg.to unreachable at ${this.toolUrl}: ${String(cause)}`);
    }
    if (response.status === 429) {
      throw new TregRateLimitedError(`treg.to rate-limited the call to ${this.toolUrl}`);
    }
    if (!response.ok) {
      throw new TregUnavailableError(`treg.to returned ${response.status} for ${this.toolUrl}`);
    }
    let bodyJson: unknown;
    try {
      bodyJson = await response.json();
    } catch {
      throw new TregInvalidResponseError(`treg.to returned a non-JSON body for ${this.toolUrl}`);
    }
    return this.parseBody(bodyJson);
  }
}
