/**
 * Brand Knowledge route tests (task todo_8ikVNYY5). The real pipeline runs
 * over an in-memory fixture site served by a fake fetch — the genuine
 * robots gate, bounded crawl, snapshot persistence, and Drizzle KB rows,
 * with the LLM faked. No live LLM, no network, no API keys; the clock is
 * virtual, so runs are deterministic.
 *
 * The final block is the skill contract: every endpoint documented in
 * docs/skills/site-research/SKILL.md must exist on the actual app.
 */

import { mkdtempSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import type { LlmAdapter, LlmRequest, LlmResponse } from "@intentvisible/intent-engine";
import { LlmError } from "@intentvisible/intent-engine";
import type { Clock, FetchLike, SnapshotStore } from "@intentvisible/url-extractor";
import { LocalFileSnapshotStore, UrlExtractor } from "@intentvisible/url-extractor";
import { fixtureSitePages, HOME_URL, SITE } from "@intentvisible/intent-engine/testing/stage-a";
import { migratePluginDb, openPluginDb, shops } from "@intentvisible/plugin-schema";

import { InProcessQueue } from "../../queue.js";
import { DrizzlePluginReadStore } from "../store.js";
import { BrandKnowledgePipeline } from "./pipeline.js";
import { DrizzleBrandKnowledgeStore, MemoryBrandKnowledgeJobStore } from "./store.js";
import { KnowledgeFileStore } from "./knowledge-file-store.js";
import { registerBrandKnowledgeRoutes, type BrandKnowledgeDeps } from "./routes.js";
import type { CompetitorSerpClient } from "./competitors.js";
import { COMPETITOR_CANDIDATES_SYSTEM_PROMPT } from "./generate.js";
import { TregUnavailableError, type OrganicSerpResponse } from "@intentvisible/plugin-logic";

// ── Fixtures ────────────────────────────────────────────────────────────────

const SHOP = "shop_kb_fixture";
const SITE_URL = `https://${SITE.replace("https://", "")}`; // https://voltyet.example

/** 2026-11-01T00:00:00Z — a fixed, realistic test epoch. */
const BASE_MS = Date.UTC(2026, 10, 1);

/** Controllable clock: time only moves when the test moves it. */
class TestClock implements Clock {
  constructor(private now: number = BASE_MS) {}
  nowMs(): number {
    return this.now;
  }
  isoNow(): string {
    return new Date(this.now).toISOString();
  }
  async sleep(ms: number): Promise<void> {
    this.now += ms;
  }
}

/**
 * The deterministic KB the fake LLM returns — every claim cites a fixture
 * URL, mirroring the evidence-only prompt contract.
 */
const FAKE_KB_MARKDOWN = [
  "# Brand Profile",
  `VoltYet builds portable power stations for overlanders and campers. (evidence: ${HOME_URL})`,
  "",
  "## Products & Offerings",
  "The VoltYet 500 is a 518Wh LiFePO4 portable power station. (evidence: https://voltyet.example/pages/portable-power-stations)",
  "",
  "## Positioning",
  "Positioned on battery longevity: 3000-cycle LiFePO4 cells. (evidence: https://voltyet.example/)",
  "",
  "## Audiences",
  "Overlanders and weekend campers needing overnight fridge power. (evidence: https://voltyet.example/pages/faq)",
  "",
  "## Key Constraints",
  "Evidence covers the published catalog and FAQ only; pricing depth is limited. (evidence: https://voltyet.example/pages/pricing)",
].join("\n");

/**
 * The KB without competitor inputs ends with the pipeline-rendered
 * Competitors section stating the absence — never a fabricated record.
 */
const COMPETITORS_NONE_RECORDED = "\n\n## Competitors\n\nnone recorded.\n";
const EXPECTED_KB_WITHOUT_COMPETITORS = `${FAKE_KB_MARKDOWN}${COMPETITORS_NONE_RECORDED}`;

/** The JuiceJack competitor fixture: same JSON-LD shape as the stage-a site. */
const COMPETITOR_URL = "https://juicejack.example/";

function competitorHomepageHtml(name: string, productName: string, price: number): string {
  const org = JSON.stringify({ "@type": "Organization", name, description: `${name} sells ${productName} for campers.` });
  const product = JSON.stringify({
    "@type": "Product",
    name: productName,
    description: `The ${productName} is a portable power station.`,
    brand: { "@type": "Brand", name },
    offers: [{ "@type": "Offer", name: productName, price, priceCurrency: "USD" }],
  });
  return `<!doctype html>
<html><head>
<title>${name}</title>
<script type="application/ld+json">
{"@graph":[${org},${product}]}
</script>
</head>
<body><main><h1>${name}</h1><p>Portable power stations.</p></main></body></html>`;
}

/** SERP rows identifying who ranks for the store's core keywords. */
function serpWithRival(): OrganicSerpResponse {
  return {
    items: [
      {
        keyword: "portable power station",
        results: [
          { position: 1, title: "VoltYet", url: "https://voltyet.example/", snippet: null },
          { position: 2, title: "RivalRay", url: "https://rivalray.example/", snippet: null },
        ],
      },
    ],
  };
}

/**
 * Fake SERP client: records every call; an optional error is thrown before
 * any response — simulates relay failures without a network.
 */
class FakeCompetitorSerp implements CompetitorSerpClient {
  readonly calls: Array<{ keywords: string[] }> = [];
  constructor(
    private readonly response: OrganicSerpResponse = { items: [] },
    private readonly error: Error | null = null,
  ) {}
  async fetchSerp(request: { keywords: string[] }): Promise<OrganicSerpResponse> {
    this.calls.push({ keywords: [...request.keywords] });
    if (this.error) {
      throw this.error;
    }
    return this.response;
  }
}

/**
 * Scripted LLM double: records every request, returns the fixed KB.
 * Optional failure script for the typed-failure tests.
 */
class FakeKbAdapter implements LlmAdapter {
  readonly requests: LlmRequest[] = [];
  private gate: Promise<void> | null = null;
  private release: (() => void) | null = null;

  constructor(private readonly behavior: (request: LlmRequest) => Promise<LlmResponse> | LlmResponse = () => ({
    text: FAKE_KB_MARKDOWN,
    model: "fake-kb-model",
  })) {}

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    if (this.gate) {
      await this.gate;
    }
    return this.behavior(request);
  }

  /** Holds every later completion until release() — simulates a running job. */
  hold(): void {
    this.gate = new Promise<void>((resolve) => {
      this.release = resolve;
    });
  }

  /** Unblocks every held completion — simulates the LLM answering. */
  unhold(): void {
    this.release?.();
    this.gate = null;
  }
}

/** Serves the fixture site (plus robots.txt) from memory — no network. */
function fixtureFetch(
  pages: ReadonlyMap<string, string>,
  robots: string,
  robotsFor?: (url: string) => string,
): FetchLike {
  return async (url) => {
    if (typeof url === "string" && url.endsWith("/robots.txt")) {
      return new Response(robotsFor ? robotsFor(url) : robots, {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    }
    const html = pages.get(String(url));
    if (html === undefined) {
      return new Response("not found", { status: 404 });
    }
    return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
  };
}

async function makeApp(options?: {
  robots?: string;
  pages?: ReadonlyMap<string, string>;
  adapter?: FakeKbAdapter;
  /** Per-URL robots.txt — competitor-denial tests deny only the rival host. */
  robotsFor?: (url: string) => string;
  /** Mounted as the pipeline's SERP client; omitted → SERP source skipped. */
  serp?: CompetitorSerpClient;
}): Promise<{
  app: FastifyInstance;
  queue: InProcessQueue;
  adapter: FakeKbAdapter;
}> {
  const clock = new TestClock();
  const adapter = options?.adapter ?? new FakeKbAdapter();
  const pages = options?.pages ?? fixtureSitePages();
  const robots = options?.robots ?? "User-agent: *\nAllow: /\n";

  const pluginDb = openPluginDb(":memory:");
  await migratePluginDb(pluginDb);
  await pluginDb.insert(shops).values({
    id: SHOP,
    shopDomain: SITE.replace("https://", ""),
    installedAt: clock.isoNow(),
  });

  const snapshotStore: SnapshotStore = new LocalFileSnapshotStore(
    mkdtempSync(join(tmpdir(), "iv-kb-snapshots-")),
  );
  const fileStore = new KnowledgeFileStore(
    new LocalFileSnapshotStore(mkdtempSync(join(tmpdir(), "iv-kb-files-"))),
    clock,
  );
  const queue = new InProcessQueue(1);
  const pipeline = new BrandKnowledgePipeline({
    kbStore: new DrizzleBrandKnowledgeStore(pluginDb),
    jobStore: new MemoryBrandKnowledgeJobStore(),
    fileStore,
    extractor: new UrlExtractor(
      {},
      { clock, fetchImpl: fixtureFetch(pages, robots, options?.robotsFor), snapshotStore },
    ),
    llmAdapter: adapter,
    ...(options?.serp ? { competitorSerpClient: options.serp } : {}),
    queue,
    clock,
  });

  const app = Fastify();
  const deps: BrandKnowledgeDeps = {
    shops: new DrizzlePluginReadStore(pluginDb),
    pipeline,
  };
  registerBrandKnowledgeRoutes(app, deps);
  return { app, queue, adapter };
}

// ── Generation (fixture crawl + LLM fake, deterministic) ────────────────────

describe("POST /generate + GET", () => {
  it("generates the KB asynchronously and serves it with generated_from_site provenance", async () => {
    const { app, queue, adapter } = await makeApp();
    adapter.hold();

    const started = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/generate",
      payload: { shop_id: SHOP },
    });
    expect(started.statusCode).toBe(202);
    const { job_id: jobId } = started.json();
    expect(jobId).toMatch(/^job_/);

    // Hold the job mid-generation: the 202 has arrived, the work has not.
    await vi.waitFor(() => {
      expect(adapter.requests).toHaveLength(1);
    });
    const pending = await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` });
    expect(pending.json().status).toBe("generating");

    adapter.unhold();
    await queue.drain();

    const res = await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("ready");
    expect(body.provenance).toBe("generated_from_site");
    expect(body.kb.provenance).toBe("generated_from_site");
    expect(body.kb.version).toBe(1);
    expect(body.kb.source).toBe(SITE_URL);
    // No competitor inputs → the rendered section states the absence.
    expect(body.kb.char_count).toBe(EXPECTED_KB_WITHOUT_COMPETITORS.length);
    expect(body.kb.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(body.markdown).toBe(EXPECTED_KB_WITHOUT_COMPETITORS);
    expect(body.job.job_id).toBe(jobId);
    expect(body.job.status).toBe("complete");
    expect(body.job.error).toBeNull();
  });

  it("is deterministic: the same crawl evidence and the same KB markdown on re-run", async () => {
    const { app, queue, adapter } = await makeApp();

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();
    const first = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();

    await app.inject({ method: "DELETE", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` });
    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();
    const second = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();

    expect(second.markdown).toBe(first.markdown);
    expect(second.kb.char_count).toBe(first.kb.char_count);
    // Same evidence into the prompt both times — no drift between runs.
    expect(adapter.requests[1]!.user).toBe(adapter.requests[0]!.user);
    expect(adapter.requests[0]!.user).toContain(`Site researched: ${SITE_URL}`);
    expect(adapter.requests[0]!.user).toContain("BRAND VoltYet");
  });

  it("fails typed when robots.txt denies the crawl — nothing is generated", async () => {
    const { app, queue } = await makeApp({ robots: "User-agent: *\nDisallow: /\n" });

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();

    const res = await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` });
    const body = res.json();
    expect(body.status).toBe("missing");
    expect(body.kb).toBeNull();
    expect(body.markdown).toBeNull();
    expect(body.job.status).toBe("failed");
    expect(body.job.error.reason).toBe("fetch_robots_disallowed");
    expect(body.provenance).toBeNull();
  });

  it("fails typed on a low-evidence crawl (no brand or product profile) — never invents", async () => {
    const emptyPage = new Map([[HOME_URL, "<!doctype html><html><body><p>not a storefront</p></body></html>"]]);
    const { app, queue } = await makeApp({ pages: emptyPage });

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();

    const body = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(body.job.status).toBe("failed");
    expect(body.job.error.reason).toBe("extraction_empty");
    expect(body.kb).toBeNull();
  });

  it("maps an LLM outage to llm_unavailable", async () => {
    const adapter = new FakeKbAdapter(() => {
      throw new LlmError("unreachable", "connection refused", true);
    });
    const { app, queue } = await makeApp({ adapter });

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();

    const body = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(body.job.status).toBe("failed");
    expect(body.job.error.reason).toBe("llm_unavailable");
    expect(body.kb).toBeNull();
  });

  it("maps non-Markdown LLM output to llm_invalid_output", async () => {
    const adapter = new FakeKbAdapter(() => ({ text: "just some prose, no markdown heading", model: "fake" }));
    const { app, queue } = await makeApp({ adapter });

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();

    const body = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(body.job.error.reason).toBe("llm_invalid_output");
  });
});

// ── Competitor analysis (site-research 竞品分析) ─────────────────────────────

describe("competitor analysis in generation", () => {
  it("renders labeled, evidence-cited records from merchant, SERP, and crawl sources", async () => {
    const pages = fixtureSitePages();
    pages.set(COMPETITOR_URL, competitorHomepageHtml("JuiceJack Co", "JuiceJack 300", 249));
    pages.set("https://rivalray.example/", competitorHomepageHtml("RivalRay", "RivalRay 700", 399));
    const serp = new FakeCompetitorSerp(serpWithRival());
    const { app, queue } = await makeApp({ pages, serp });

    const started = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/generate",
      payload: {
        shop_id: SHOP,
        competitors: {
          merchant_provided: ["JuiceJack (juicejack.example)"],
          serp_keywords: ["portable power station"],
        },
      },
    });
    expect(started.statusCode).toBe(202);
    await queue.drain();

    const body = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(body.status).toBe("ready");
    expect(serp.calls).toEqual([{ keywords: ["portable power station"] }]);

    const markdown: string = body.markdown;
    expect(markdown).toContain("## Competitors");
    // Merchant record: the crawled profile fills evidence-backed fields,
    // and the provenance chain keeps both the merchant source and the crawl.
    expect(markdown).toContain("**JuiceJack Co (juicejack.example)**");
    expect(markdown).toContain("Provenance: merchant_provided — merchant-provided (KB upload/edit)");
    expect(markdown).toContain("Price range: 249 USD");
    expect(markdown).toContain("Key products: JuiceJack 300");
    expect(markdown).toContain("Evidence: merchant-provided (KB upload/edit); crawl of https://juicejack.example/ (snapshot ");
    // SERP record: the ranking row is cited, the studied store's own
    // domain is excluded, and the crawl identifies the brand behind it.
    expect(markdown).toContain("**RivalRay (rivalray.example)**");
    expect(markdown).toContain("Provenance: research_derived — researched from public pages / SERP");
    expect(markdown).toContain('organic SERP for "portable power station" (position 2)');
  });

  it("marks model-inferred candidates as simulated and never crawls them", async () => {
    const adapter = new FakeKbAdapter((request) =>
      request.system === COMPETITOR_CANDIDATES_SYSTEM_PROMPT
        ? { text: "- VoltRival | voltrival.example | same portable power category", model: "fake" }
        : { text: FAKE_KB_MARKDOWN, model: "fake-kb-model" },
    );
    const { app, queue, adapter: recorded } = await makeApp({ adapter });

    const started = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/generate",
      payload: { shop_id: SHOP, competitors: { infer_candidates: true } },
    });
    expect(started.statusCode).toBe(202);
    await queue.drain();

    // Two LLM calls: the KB, then the candidate inference.
    expect(recorded.requests).toHaveLength(2);
    expect(recorded.requests[1]!.user).toContain(`Store researched: ${SITE_URL}`);

    const body = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(body.job.status).toBe("complete");
    const markdown: string = body.markdown;
    expect(markdown).toContain("**VoltRival (voltrival.example)**");
    expect(markdown).toContain("SIMULATED: model-inferred candidate, no crawled evidence");
  });

  it("records unavailable for a robots-denied competitor site and still completes the KB", async () => {
    const pages = fixtureSitePages();
    pages.set(COMPETITOR_URL, competitorHomepageHtml("JuiceJack Co", "JuiceJack 300", 249));
    const { app, queue } = await makeApp({
      pages,
      robotsFor: (url) =>
        url.startsWith("https://juicejack.example")
          ? "User-agent: *\nDisallow: /\n"
          : "User-agent: *\nAllow: /\n",
    });

    await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/generate",
      payload: { shop_id: SHOP, competitors: { merchant_provided: ["JuiceJack (juicejack.example)"] } },
    });
    await queue.drain();

    const body = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    // The main flow is not blocked by a denied competitor site.
    expect(body.status).toBe("ready");
    expect(body.job.status).toBe("complete");
    expect(body.job.error).toBeNull();
    const markdown: string = body.markdown;
    expect(markdown).toContain("unavailable: fetch_robots_disallowed");
    // No profile content was invented for the denied site.
    expect(markdown).not.toContain("JuiceJack Co");
    expect(markdown).not.toContain("Price range: 249 USD");
  });

  it("skips the SERP source on a typed treg failure — the KB still completes", async () => {
    const serp = new FakeCompetitorSerp({ items: [] }, new TregUnavailableError("treg.to unreachable at catalog"));
    const { app, queue } = await makeApp({ serp });

    await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/generate",
      payload: {
        shop_id: SHOP,
        competitors: {
          merchant_provided: ["Solo Squeeze"],
          serp_keywords: ["portable power station"],
        },
      },
    });
    await queue.drain();

    const body = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(body.job.status).toBe("complete");
    const markdown: string = body.markdown;
    expect(markdown).toContain("**Solo Squeeze**");
    expect(markdown).toContain("Provenance: merchant_provided");
    // No SERP-derived record was fabricated after the relay failure.
    expect(markdown).not.toContain("organic SERP for");
  });

  it("rejects an invalid competitors block with a typed 400", async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/generate",
      payload: { shop_id: SHOP, competitors: { merchant_provided: "JuiceJack" } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe("invalid_request");
  });
});

// ── Upload ──────────────────────────────────────────────────────────────────

describe("POST /upload", () => {
  it("stores the merchant KB and labels it user_uploaded", async () => {
    const { app } = await makeApp();
    const content = "# Merchant KB\n\nOur own words about our brand.";

    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/upload",
      payload: { shop_id: SHOP, filename: "our-kb.md", content },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.provenance).toBe("user_uploaded");
    expect(body.kb.provenance).toBe("user_uploaded");
    expect(body.kb.version).toBe(1);
    expect(body.kb.source).toBe("our-kb.md");
    expect(body.kb.char_count).toBe(content.length);
    expect(body.markdown).toBe(content);

    const read = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(read.status).toBe("ready");
    expect(read.provenance).toBe("user_uploaded");
    expect(read.markdown).toBe(content);
  });

  it("REPLACES a generated KB: version advances, provenance flips to user_uploaded", async () => {
    const { app, queue } = await makeApp();

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();

    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/upload",
      payload: { shop_id: SHOP, filename: "ours.txt", content: "# Our KB\n\nMerchant content replaces site research." },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().kb.version).toBe(2);

    const read = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(read.provenance).toBe("user_uploaded");
    expect(read.kb.version).toBe(2);
    expect(read.markdown).toBe("# Our KB\n\nMerchant content replaces site research.");
  });

  it("rejects non-text extensions, empty content, whitespace content, and oversize content", async () => {
    const { app } = await makeApp();
    const post = (payload: Record<string, unknown>) =>
      app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/upload", payload });

    for (const [label, payload] of [
      ["wrong extension", { shop_id: SHOP, filename: "kb.pdf", content: "# KB" }],
      ["no extension", { shop_id: SHOP, filename: "kb", content: "# KB" }],
      ["empty content", { shop_id: SHOP, filename: "kb.md", content: "" }],
      ["whitespace content", { shop_id: SHOP, filename: "kb.md", content: "   \n\t " }],
      [
        "oversize content",
        { shop_id: SHOP, filename: "kb.md", content: `# KB\n\n${"x".repeat(256 * 1024)}` },
      ],
      ["missing content", { shop_id: SHOP, filename: "kb.md" }],
    ] as Array<[string, Record<string, unknown>]>) {
      const res = await post(payload);
      expect(res.statusCode, label).toBe(400);
      expect(res.json().error.reason, label).toBe("invalid_request");
    }
  });

  it("404s an unknown shop and rejects a missing shop_id", async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/upload",
      payload: { shop_id: "shop_unknown", filename: "kb.md", content: "# KB" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe("not_found");

    const bad = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/upload",
      payload: { filename: "kb.md", content: "# KB" },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.reason).toBe("invalid_request");
  });
});

// ── Reset + conflicts ───────────────────────────────────────────────────────

describe("DELETE /v1/plugin/brand-knowledge (reset)", () => {
  it("removes every version so the next generation starts at version 1", async () => {
    const { app, queue } = await makeApp();

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();

    const res = await app.inject({ method: "DELETE", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ shop_id: SHOP, deleted: true, versions_removed: 1 });

    const read = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(read.status).toBe("missing");
    expect(read.provenance).toBeNull();
    expect(read.job).toBeNull();

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    await queue.drain();
    const second = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(second.kb.version).toBe(1);
  });

  it("returns versions_removed 0 when there is nothing to reset", async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: "DELETE", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().versions_removed).toBe(0);
  });
});

describe("write-path conflicts", () => {
  it("refuses generate, upload, and reset while a generation job runs", async () => {
    const adapter = new FakeKbAdapter();
    const { app, queue } = await makeApp({ adapter });
    adapter.hold();

    await app.inject({ method: "POST", url: "/v1/plugin/brand-knowledge/generate", payload: { shop_id: SHOP } });
    // Wait until the job is inside the LLM call, then hold the queue busy.
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));

    const generateAgain = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/generate",
      payload: { shop_id: SHOP },
    });
    expect(generateAgain.statusCode).toBe(409);
    expect(generateAgain.json().error.reason).toBe("generation_in_progress");

    const upload = await app.inject({
      method: "POST",
      url: "/v1/plugin/brand-knowledge/upload",
      payload: { shop_id: SHOP, filename: "kb.md", content: "# KB" },
    });
    expect(upload.statusCode).toBe(409);

    const reset = await app.inject({ method: "DELETE", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` });
    expect(reset.statusCode).toBe(409);

    adapter.unhold();
    await queue.drain();
    const read = (await app.inject({ method: "GET", url: `/v1/plugin/brand-knowledge?shop_id=${SHOP}` })).json();
    expect(read.status).toBe("ready");
  });
});

// ── Skill contract: documented endpoints match the actual routes ────────────

describe("site-research skill contract", () => {
  const SKILL_PATH = fileURLToPath(
    new URL("../../../../../docs/skills/site-research/SKILL.md", import.meta.url),
  );

  it("documents exactly the endpoints the app registers", async () => {
    const skill = readFileSync(SKILL_PATH, "utf8");
    const documented = [
      ...skill.matchAll(/^#{0,4}\s*(GET|POST|DELETE)\s+(\/v1\/plugin\/brand-knowledge\S*)\s*$/gm),
    ].map((match) => ({ method: match[1]!, path: match[2]! }));
    expect(documented).toHaveLength(4);

    const { app } = await makeApp();
    for (const endpoint of documented) {
      const res = await app.inject({
        method: endpoint.method,
        url: endpoint.path.replace("shop_id=...", "shop_id=shop_unknown"),
        ...(endpoint.method === "POST"
          ? { payload: { shop_id: "shop_unknown", filename: "kb.md", content: "# KB" } }
          : {}),
      });
      // A miss would hit Fastify's default 404, which has no typed error
      // envelope; any typed response (even a 404 not_found) proves the
      // route exists — and non-404s pass outright.
      if (res.statusCode === 404) {
        expect(res.json().error?.reason, endpoint.path).toBeDefined();
      } else {
        expect(res.statusCode, endpoint.path).toBeLessThan(500);
      }
    }
  });
});
