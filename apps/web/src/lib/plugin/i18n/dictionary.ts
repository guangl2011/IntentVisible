/**
 * The plugin UI's single dictionary (design v1.5 §0.6 rule 2): every user-
 * visible string renders in exactly one language, chosen in Settings.
 * `en` defines the Dictionary shape; `zh` must satisfy the same type, so a
 * key that exists in one locale but not the other is a compile error — and
 * the runtime completeness test (tests/i18n.test.ts) walks the key trees
 * anyway to catch missing/undefined values in plain-JS contexts.
 *
 * Parameterized entries are pure functions `(x) => string`; both locales
 * must provide the same function signatures.
 */

export type Locale = "en" | "zh";

const en = {
  common: {
    loading: (what: string) => `Loading ${what}…`,
    errorTitle: "Could not load data.",
    dataModeTitle: "Data mode",
    dataModeSimulated:
      "Simulated — numbers come from LLM-simulated runs (lightweight tier). They describe the simulation: platform personas approximate, not replicate, real platform behavior.",
    dataModeMeasured: "Measured — numbers come from live provider runs (advanced tier).",
    simulatedChip: (what: string) => `simulated · ${what}`,
    simulatedTitle: (what: string) => `${what} — demo fixture, not a measurement`,
    blindSpotsTitle: "Data blind spots",
    whyTitle: "Why can't I see this data?",
    notMeasured: "not measured",
    statusPending: "pending",
    statusConfirmed: "confirmed",
    statusRefunded: "refunded",
    entryTypeCommission: "commission",
    entryTypeRefundOffset: "refund offset",
    heuristicBadge: "heuristic — not a conversion or revenue forecast",
    heuristicShort: "heuristic score, not a conversion prediction",
    estimated: "estimated",
    singleDaySnapshot: "single-day snapshot",
    rolling: "rolling",
    enginesNotRecorded: "engines not recorded",
    demoBanner: "Demo data — this store is showing simulated fixture data so you can explore the plugin. Numbers are illustrative, not measured.",
    demoBannerLabel: "Demo data",
  },

  sourceLabel: {
    measured: "measured",
    attributionModel: "attribution model",
    platformReported: "platform-reported",
  },

  nav: {
    overview: "Overview",
    library: "Intent Library",
    audit: "Intent Audit",
    match: "Intent Match",
    intentTraffic: "Intent Traffic",
    commission: "Commission",
    plan: "Plan",
    settings: "Settings",
    marketingMap: "Marketing Map",
    appSuffix: "Shopify plugin",
  },

  overview: {
    title: "Overview",
    subtitle:
      "Your store's agentic state at a glance: what needs attention today, how AI engines see the store, and how healthy the intent system is.",
    alert: {
      title: "Today's Alert",
      calmTitle: "All clear",
      calmBody: "Nothing needs your attention today: no pending reviews, no measurement gaps, no billing surprises.",
      alertTitle: "Needs attention",
      dropOffTitle: "Intent Drop-off warning",
      dropOffBody: (sessions: number, orders: number) =>
        `${sessions} affiliate visits arrived but ${orders} converted to orders. Landing pages are persuading poorly, or price / shipping thresholds are stopping checkout.`,
      dropOffCta: "Open Channel Quality diagnosis",
      milestoneBadge: "milestone",
      countdown: (intent: string) =>
        `72h auto-approve countdown — auto-approves within 72 hours of submission (submitted as ${intent}).`,
      reasonKind: {
        first_intent_attributed_order: "Milestone — first intent-attributed order",
        intent_pending_review: "Review queue",
        refund_offset_recorded: "Billing integrity",
        single_day_snapshot: "Measurement quality",
        visibility_not_measured: "Measurement gap",
      },
      reasonBody: {
        first_intent_attributed_order: (order: string) => `First intent-attributed order ${order} landed.`,
        intent_pending_review: (intent: string) => `Intent ${intent} is pending review and not yet active.`,
        refund_offset_recorded: (order: string) => `Refund recorded on order ${order}: commission offset, ledger stays reconciled.`,
        single_day_snapshot: (intent: string) => `Intent ${intent}'s visibility is a single-day snapshot — treat as indicative, not steady state.`,
        visibility_not_measured: (intent: string) => `Intent ${intent} has no visibility measurement yet — shown as not measured, never an invented value.`,
      },
      milestoneNote:
        "First intent-attributed order milestone: pushed the day the ledger records your first intent-linked sale.",
    },
    summary: {
      title: "Agentic Store Summary",
      summary: (intents: number, personas: number, sessions: number) =>
        `${intents} active intents across ${personas} personas; ${sessions} AI-referral sessions in the last 7 days.`,
      statPersonas: "personas (map size)",
      statIntents: "active intents",
      statSessions: "AI / affiliate sessions (7d)",
      statLlms: "llms.txt published at /llms.txt (structured layer v1)",
      liveStatus: "live",
      provenance: (by: string, start: string, end: string) => `Generated by ${by} · data window ${start} → ${end}`,
      cta: "View AI performance",
      platformCloudTitle: "AI engines reading your store",
    },
    health: {
      title: "Intent Health Score",
      expand: "Expand sub-scores",
      diagnosisCta: "Run diagnosis",
      note: "Heuristic score over coverage components — not a conversion or revenue forecast.",
      subs: {
        coverage: { label: "Intent coverage", detail: "Active intents against the map-derived intent set." },
        readiness: { label: "Page readiness", detail: "Average readiness across audited intents." },
        dataHealth: { label: "Data health", detail: "Pixel coverage, UTM attribution share, and discount-code anchoring." },
      },
      readinessMissing: "Landing page audit has not scored any intent yet.",
    },
    intentMap: {
      title: "Intent Map",
      landingPagesTitle: "Landing Pages Monitored",
      landingPagesTotal: (n: number) => `${n} landing pages monitored`,
      landingPagesNote: "by page type",
      pageTypes: {
        products: "Products",
        collections: "Collections",
        blog: "Blog",
        home: "Home",
      },
    },
    performance: {
      title: "Intent Performance",
      trafficTitle: "Intent Traffic",
      trafficMetric: (n: number) => `${n} AI visits`,
      trafficWindow: "last 14 days — visit shares only, not conversions",
      trafficOpen: "Open Intent Traffic",
      insightsTitle: "AI insights",
      insightsTrackLabel: "Track A — performance improvement",
      insightsEmpty: "No measured performance improvement yet.",
      insightsEmptyHint:
        "Ad-optimization effects appear here once a baseline-verified measurement exists — never before.",
      affiliateTitle: "Affiliate Orders",
      affiliateTrackLabel: "Track B — orders via Intent Match affiliate links",
      affiliateMetric: (n: number) => `${n} attributed orders`,
      affiliateOpen: "Open Commission",
    },
    modules: {
      title: "The three modules",
      library: {
        desc: "Research the store, build the intent library, and correlate intents with traffic and orders.",
        metricLabel: "active intents",
        trendLabel: "active intents, last 8 weeks",
        open: "Open Intent Library",
      },
      audit: {
        desc: "Audit landing pages per intent, get P0/P1/P2 fixes, and see performance billing.",
        metricLabel: "avg readiness",
        open: "Open Intent Audit",
      },
      match: {
        desc: "Route AI-engine demand to product pages, track affiliate visits, and bill commission per order.",
        metric: (orders: number, amount: string) => `${orders} attributed orders · ${amount} billed`,
        open: "Open Intent Match",
      },
    },
  },

  backTo: {
    library: "Back to Intent Library",
    audit: "Back to Intent Audit",
    match: "Back to Intent Match",
    intents: "Back to Buyer Intents",
  },

  library: {
    title: "Intent Library",
    intro:
      "Everything you need to understand your buyers: research the public store, derive the marketing map, and maintain the buyer intent library that powers attribution and matching.",
    cards: {
      brandKnowledge: {
        title: "Brand Knowledge",
        desc: "Evidence-first site research or your own upload, versioned into a brand knowledge base that downstream generation (Marketing Map, intents) consumes — reviewed by you before anything publishes.",
      },
      marketingMap: {
        title: "Marketing Map",
        desc: "Who buys (persona), in which scenario, against which competitor — every node carries evidence or an explicit assumption mark.",
      },
      siteAudit: {
        title: "Site Audit",
        desc: "Your initial AI-search visibility (GEO) audit — how visible your brand is across ChatGPT, Claude, Perplexity, Gemini and Google AI Overviews, where competitors win, and what to fix first. Missing data is shown explicitly, never estimated.",
      },
      buyerIntentReport: {
        title: "Buyer Intent Report",
        desc: "The intent library as AI engines see it: persona, stage, pain point, prompts, and visibility provenance per intent.",
      },
      productLandingPages: {
        title: "Product Landing Pages",
        desc: "Which SKUs are eligible to match which intents, and how inventory interacts with matching.",
      },
      attribution: {
        title: "Attribution",
        desc: "The intent correlation model: Intent Yield (orders × intents), Demand Gap (traffic × intents), Channel Quality (traffic × orders).",
      },
    },
    openCta: "Open",
  },

  siteAudit: {
    title: "Site Audit — Initial AI Search Visibility",
    intro:
      "The initial AI-search visibility (GEO) audit in the standard §00–§11 report format. Every number names its provenance — measured from five-engine monitoring or generated from your Marketing Map — and anything without a source is shown as no data, never estimated.",
    badgeOk: "available",
    badgeNoData: "no data",
    provenanceLabels: {
      measured: "measured",
      simulated: "simulated",
      generated_from_kb: "generated from KB",
      no_data: "no data",
    },
    engineNames: {
      chatgpt_search: "ChatGPT Search",
      claude: "Claude",
      perplexity: "Perplexity",
      gemini: "Gemini",
      google_ai_overviews: "Google AI Overviews",
    },
    sections: {
      s00: "Cover & Report Metadata",
      s01: "Executive Overview",
      s02: "Scope",
      s03: "Market & Industry Context",
      s04: "Audience & Personas",
      s05: "Topic Coverage",
      s06: "Competition & Tiers",
      s07: "Cross-Platform Matrix",
      s08: "Brand Perception",
      s09: "Citation Analysis",
      s10: "Optimization Priorities",
      s11: "Actionable Recommendations",
    },
    cover: {
      brandLabel: "Brand",
      marketLabel: "Target market",
      marketNoData: "no internal source yet",
      roundLabel: "Monitoring round",
      windowLabel: "Monitoring window",
      platformLabel: "Monitored platforms",
      sampleLabel: "Sample replies",
      modeLabel: "Data mode",
      noDataIntro: "No monitoring has run for this shop yet — the report structure is ready below, and every sourced section stays explicitly no data until the first run completes.",
    },
    executive: {
      bigValueLabel: "Overall brand visibility",
      rankLabel: "Market rank",
      rankValue: (rank: number, total: number) => `No. ${rank} / ${total} brands`,
      competitorsLabel: "Monitored competitors",
      gapLabel: "Gap to No.1",
      sentimentLabel: "AI sentiment",
      promptsLabel: "Tracked prompts",
      answersLabel: "AI replies measured",
      domainsLabel: "Distinct citation domains",
    },
    scope: {
      optimizationUnitsLabel: "Optimization units",
      optimizationUnitsNoData: "retired metric — no internal source",
      promptsLabel: "Tracked prompts",
      platformsLabel: "Monitored platforms",
      topicsLabel: "Topics",
      enginesLabel: "Engines",
    },
    marketContext: {
      noDataNote: "Market and industry background requires external market-research data — the plugin has no internal source for it, so this section is always no data rather than an invented overview.",
    },
    personas: {
      coreRoleLabel: "Core role",
      anxietyLabel: "Anxiety",
      priceLabel: "Price sensitivity",
      ageLabel: "Age profile",
      ageNoData: "not collected by the Marketing Map",
      promptsLabel: "Prompts voiced for this persona",
      opportunityLabel: "Opportunity notes",
      opportunityNoData: "no_data — not derived anywhere",
      emptyNote: "No Marketing Map yet — generate one to see personas here.",
    },
    topics: {
      emptyNote: "No tracked prompts yet — run site-visibility monitoring first.",
    },
    competition: {
      visibilityLabel: "Visibility",
      ownBadge: "your brand",
      t1Title: "Tier 1 — dominant (≥25% visibility)",
      t2Title: "Tier 2 — present (5–25%)",
      t3Title: "Tier 3 — weak (<5%)",
    },
    platforms: {
      brandColumn: "Your brand",
      noDataCell: "no data",
      measuredBadge: "measured",
      noDataBadge: "no data",
      emptyNote: "No monitoring run yet.",
    },
    perception: {
      indexLabel: "Brand sentiment index",
      distributionLabel: "Mentions",
      positive: "positive",
      neutral: "neutral",
      negative: "negative",
      competitorNote: "Sentiment is only recorded where a brand is mentioned — competitors without mentions stay blank (no brand awareness yet), never negative.",
    },
    citations: {
      domainColumn: "Domain",
      shareColumn: "Share",
      citationsColumn: "Citations",
      attributeColumn: "Attribute",
      attributeNoData: "no_data — unclassified",
      topShareLabel: "Top domain share",
      top10ShareLabel: "Top-10 share",
      insightLabel: "Content-form insight",
      insightNoData: "requires a citation classification step that does not exist yet",
      emptyNote: "No citations measured yet.",
    },
    priorities: {
      gradeLabel: "Grade",
      visibilityLabel: "Topic visibility",
      gapLabel: "Gap",
      factorsTitle: "Factor model",
      factors: { demand: "A — Search demand", business_fit: "B — Business fit", visibility_gap: "C — Visibility gap" },
      weightedTotalLabel: "S+A weighted visibility total",
      weightedNoData: "no_data — needs search-demand weights",
      evidenceLabel: "Evidence",
    },
    actions: {
      impactLabel: "Impact",
      costLabel: "Cost",
      impactLabels: { high: "high", medium: "medium", low: "low" },
      costLabels: { high: "high cost", medium: "medium cost", low: "low cost" },
      evidenceLabel: "Evidence",
      baselineNote: "All measured signals are healthy — keep monitoring and re-audit after the next run.",
    },
  },

  brandKnowledge: {
    title: "Brand Knowledge",
    intro:
      "The versioned knowledge base downstream generation consumes: written by evidence-first site research (robots-aware crawl of your public pages, source verification) or uploaded by you. Every version carries its provenance.",
    statusLabel: "Status",
    status: { generating: "Generating…", ready: "Ready", missing: "No knowledge base yet" },
    versionLabel: (version: number) => `KB v${version}`,
    provenanceLabel: "Provenance",
    sourceLabel: "Source",
    updatedLabel: "Last updated",
    charsLabel: "Characters",
    modeLabel: "Data mode",
    dataSourceLabel: "Data source",
    previewTitle: "Knowledge base content",
    previewEmpty: "The current version's markdown renders here.",
    generateTitle: "Generate from site research",
    generateIntro:
      "Runs the evidence-first site research pipeline: a robots-aware crawl of your public pages, source verification, then the model pass that writes the KB with per-claim evidence citations. Nothing is invented past the evidence, and a low-evidence crawl fails typed instead of filling gaps.",
    generate: "Generate from site research",
    regenerate: "Re-run site research",
    running: "Researching…",
    jobLabel: "Research job",
    jobStates: {
      queued: "queued",
      fetching: "fetching (robots-aware crawl)",
      generating: "generating",
      complete: "complete",
      failed: "failed",
    },
    failedTitle: "Research failed — nothing was written silently.",
    uploadTitle: "Upload knowledge base",
    uploadIntro:
      "Bring your own KB.md — a markdown or text file up to 256 KiB. An upload becomes the current version and is labeled user_uploaded; the next map generation consumes it.",
    fileLabel: "Upload a .md / .markdown / .txt file",
    pasteLabel: "…or paste the content",
    pastePlaceholder: "Paste your knowledge base markdown here…",
    filenameLabel: "Filename",
    upload: "Upload knowledge base",
    uploading: "Uploading…",
    resetTitle: "Reset",
    resetIntro:
      "Removes every stored KB version. The next generation starts from scratch; the Marketing Map keeps its last generated version until you regenerate.",
    reset: "Reset knowledge base",
    resetting: "Resetting…",
    resetDone: (versions: number) => `Reset complete — ${versions} version(s) removed.`,
    chainTitle: "Generate Marketing Map from this KB",
    chainDesc:
      "The Marketing Map derives personas, use scenarios, and search intents from the current KB version — regenerate there after this knowledge base changes.",
    chainCta: "Open Marketing Map",
    emptyWhy:
      "A knowledge base is only written from evidence (site research) or your own upload — never invented, so an empty library shows nothing rather than a fabricated KB.",
    uploadErrorExtension: "Only .md, .markdown, and .txt files upload — everything else stays on your machine.",
    uploadErrorTooLarge: "That file exceeds the 256 KiB limit — split it or trim it, then re-upload.",
    uploadErrorEmpty: "Nothing to upload — the content is empty.",
    errorByReason: {
      generation_in_progress:
        "A research job is already running for this shop — wait for it to finish before starting another write.",
      fetch_unreachable:
        "The site research crawler could not reach the store's public pages — the job failed typed, nothing was written.",
      fetch_robots_disallowed:
        "The crawl was stopped by the store's robots.txt — the researcher never crawls against a disallow.",
      extraction_empty: "The crawl found no readable public pages to research.",
      no_evidence:
        "The evidence gathered does not support a knowledge base — nothing was invented to fill the gap. Add source pages or upload a KB.",
      llm_unavailable: "The model backend was unreachable during generation — the job failed typed, nothing was written.",
      llm_invalid_output: "The model returned an unusable draft — the job failed typed, nothing was written.",
      generation_empty: "Generation completed without content — nothing was written.",
      invalid_request: "The request was rejected as invalid — if this persists, it is a plugin bug.",
      not_found: "The shop for this knowledge base was not found.",
      internal_error: "The server hit an internal error — nothing was written silently.",
    },
    errorFallback: (reason: string, detail: string) => `Research failed (${reason}): ${detail}`,
  },

  marketingMap: {
    title: "Marketing Map",
    intro:
      "Your market structure on one board: who buys (persona), in which scenario. Generated by modeling over your Brand Knowledge base — every claim cites its evidence or is flagged as an assumption, and provenance names the model that produced it.",
    columns: { persona: "User Persona", scenario: "Use Scenario" },
    personaFields: {
      demographics: "Demographics",
      coreFrustrations: "Core Frustration",
      cognitiveBiases: "Cognitive Bias",
      decisionTriggers: "Decision Trigger",
      aiLanguageFingerprint: "AI Language Fingerprint",
    },
    scenarioTypes: {
      daily_pain: "Daily Pain",
      acute_trigger: "Acute Trigger",
      final_shelf_comparison: "Final Shelf Comparison",
    },
    assumptionChip: "Assumption",
    evidenceOpen: "Evidence",
    evidenceDrawerTitle: "Evidence for this claim",
    evidenceClose: "Close",
    evidenceNone: "No evidence URLs — flagged as an assumption, not a cited fact.",
    siteIntentRecordsTitle: "Intent ↔ page matches",
    legacyTitle: "This map was generated by an earlier version.",
    legacyHint:
      "It predates the current evidence-cited graph, so its fields cannot be shown honestly. Regenerate to rebuild it from your Brand Knowledge base — nothing is faked in the meantime.",
    modelLabel: "Model",
    inventoryMissing: "no product inventory was available when this map was generated",
    generate: "Generate map",
    regenerate: "Regenerate",
    generating: "Generating…",
    emptyTitle: "No marketing map yet.",
    emptyHint:
      "Generate a map from your Brand Knowledge base — personas and use scenarios, each claim citing its evidence or flagged as an assumption.",
    kbMissingHint:
      "No Brand Knowledge base is ready yet — run site research or upload one on the Brand Knowledge page first, then generate the map.",
    provenanceNote: (mapVersion: number, kbVersion: number) =>
      `Map v${mapVersion}, generated from Brand Knowledge v${kbVersion} — provenance: llm_generated.`,
    provenanceLinkTitle: "Open Brand Knowledge — regenerate the map there after the KB changes.",
  },

  siteIntent: {
    run: "Match intents to pages",
    running: "Matching…",
    rerun: "Re-run matching",
    versionLabel: (version: number) => `Match run v${version}`,
    provenanceLabel: "Provenance",
    provenance: "generated",
    modeLabel: "Mode",
    emptyHint:
      "Match the Marketing Map's search intents with the product landing pages from the site inventory. Each match carries its evidence rationale; intents with no matching page are reported as an optimization gap, never forced.",
    matchedPages: "Matched landing pages",
    matchedBadge: "matched",
    unmatchedBadge: "no matching page",
    unmatchedTitle: "Intents with no matching page",
    unmatchedSummary: (n: number) =>
      `${n} search intent(s) have no matching landing page — a real optimization gap. This is an honest result, never a forced match.`,
    scoreLabel: "score",
    rationaleTitle: "Why this page",
    productAlignment: "Product alignment",
    personaFit: "Persona fit",
    scenarioFit: "Scenario fit",
    matchedIntents: "Matched intents",
    errorConflict: "Matching needs both a Marketing Map and a product inventory — generate the map and run site research first.",
  },

  buyerIntents: {
    title: "Buyer Intents",
    intro:
      "Your buyer intents as AI engines see them: who is asking, where they are in the journey, what they are trying to solve, and how visible each intent currently is.",
    unitCount: (n: number) => `${n} intent(s)`,
    promptsTitle: "Buyer prompts (the questions AI engines see):",
    primaryTag: "primary",
    detailTitle: "Buyer Intent detail",
    evidenceTitle: "Evidence chain:",
    meta: (persona: string, stage: string, category: string, confidence: string) =>
      `Persona: ${persona} · Stage: ${stage} · Category: ${category} · Confidence: ${confidence}`,
    empty: {
      title: "No buyer intents yet.",
      hint: "Intent units appear once site research derives them from your own pages.",
      why: "Intents are derived from evidence, not invented: research must run first. Until then this library is honestly empty.",
    },
  },

  products: {
    title: "Products & SKUs",
    intro:
      "Which SKUs are eligible to match which intents, and how inventory interacts with matching — the same eligibility data Intent Match consults when scoring requests.",
    headers: { sku: "SKU", product: "Product", intent: "Mapped intent", inventory: "Inventory", eligible: "Match-eligible" },
    eligibleBadge: "eligible",
    excludedBadge: "excluded",
    inStock: "in stock",
    lowStock: "low stock",
    manyToManyNote:
      "Intent ↔ SKU mapping is many-to-many: one SKU can carry several intents and one intent can be matched by several SKUs. Low stock is surfaced to catch search-vs-inventory conflicts early.",
    intentCoverage: {
      title: "Intent ↔ page coverage",
      intro: "The intent column comes from the site-intent match run joined to the intent library records (approved first). Unmatched intents are listed as coverage gaps — never demo fixture rows.",
      run: "Run intent match",
      headers: { intent: "Intent", priority: "Priority", review: "Review", pages: "Matched pages", status: "Status" },
      statusMatched: "Matched",
      statusUnmatched: "Coverage gap",
      noRun: "No intent match run yet — finish the product inventory and the Marketing Map first.",
      emptyLibrary: "The intent library has no records yet — generate the library first.",
      viewRecord: "View record",
      gapsTitle: "Coverage gaps",
      gapsNote: (n: number) => `${n} intent(s) do not match any page yet`,
    },
    inventory: {
      title: "Product landing pages",
      intro:
        "Discovered by site research: the store's product pages, found through sitemaps and internal links — never a URL-pattern guess. Classification carries its evidence; pages the evidence cannot support stay uncertain.",
      run: "Run site research",
      running: "Crawling…",
      rerun: "Re-run site research",
      empty: {
        title: "No product inventory yet.",
        hint: "Run site research to crawl the store and inventory its product landing pages.",
        why: "Nothing is listed before a crawl has actually run — an empty list here means not-yet-researched, never zero products.",
      },
      headers: { url: "Page", title: "Title", classification: "Classification", evidence: "Evidence" },
      platformLabel: "Platform",
      versionLabel: (version: number) => `Run v${version}`,
      provenanceLabel: "Provenance",
      crawlMeasured: "crawl_measured",
      heuristic: "heuristic",
      classification: {
        productLandingPage: "product landing page",
        likelyProduct: "likely product",
        collectionOrOther: "collection or other",
        uncertain: "uncertain",
      },
    },
  },

  attribution: {
    title: "Attribution — Intent Yield · Demand Gap · Channel Quality",
    intro:
      "How intents connect to traffic and orders — without rebuilding the single-metric analytics your existing tools already cover. Measured anchors come from the Shopify order ledger; demand is an estimate and is labeled as one.",
    yield: {
      title: "Intent Yield — orders × intents",
      desc: "Which intents bring how many orders, over the measured window. Sales figures come from the Shopify order ledger (measured); refunds offset gross rather than hiding it.",
      headers: { intent: "Intent", orders: "Orders", gross: "Gross sales", refunded: "Refunded", net: "Net sales", share: "Share of attributed orders" },
      empty: { title: "No attributed orders yet.", hint: "Intent Yield fills in as commission-ledger entries link orders to intents." },
    },
    demandGap: {
      title: "Demand Gap — traffic × intents",
      desc: "Estimated market demand against measured visibility. Demand is an estimated tier — never an invented search volume.",
      headers: { intent: "Intent", demand: "Demand (estimated tier)", visibility: "Visibility", gap: "Gap", bucket: "Bucket" },
      notMeasuredTier: "not measured — no tier is invented",
      empty: { title: "No demand comparison yet.", hint: "Demand Gap appears once intents carry visibility measurements." },
    },
    channelQuality: {
      title: "Channel Quality — traffic × orders",
      desc: "Where traffic converts to orders, and which channels carry high-intent sessions.",
      headers: { channel: "Channel", sessions: "Sessions", orders: "Orders", cvr: "CVR", net: "Net sales" },
      sessionsUnknown: "not instrumented in this data",
      cvrUnknown: "— (sessions unknown)",
      empty: { title: "No channel data yet.", hint: "Channel Quality appears once orders carry a channel attribution basis." },
    },
    funnel: {
      title: "D → T → O funnel per intent",
      desc: "Demand → Traffic → Orders per intent. Numeric coverage needs a numeric demand estimate, which this product deliberately does not invent — the withheld state is shown instead.",
      headers: { intent: "Intent", demand: "D (estimated demand tier)", traffic: "T (measured sessions)", orders: "O (attributed orders)", coverage: "Coverage" },
      estimatedTier: (tier: string) => `${tier} (estimated)`,
      empty: { title: "No funnel rows yet.", hint: "The funnel appears once intents carry demand and traffic data." },
    },
    opportunity: {
      title: "Opportunity Score ranking",
      allEstimated: "every score on this table is estimated",
      desc: "Expected incremental revenue per intent, used for prioritization. Estimates, not ledger facts.",
      headers: { intent: "Intent", score: "Opportunity Score", derived: "How it is derived" },
      withheld: "withheld — not measurable for this unit",
      empty: { title: "No opportunity scores yet.", hint: "Opportunity Scores rank intents once demand gaps and attributed commission exist." },
    },
    buckets: {
      revenue_expansion: "Revenue Expansion (gap ≥ 50%)",
      market_expansion: "Market Expansion (gap 30–49%)",
      healthy: "Healthy",
      not_measured: "Not measured",
    },
  },

  audit: {
    title: "Landing Page Audit",
    intro:
      "Where your intent system stands and what to fix next — every recommendation names the intent unit it concerns, and readiness is a heuristic, never a performance guarantee.",
    hub: {
      cards: {
        readiness: {
          title: "Intent Readiness",
          desc: "The Landing Page Audit list — score ring, status, and uplift per intent — plus the P0/P1/P2 fixes that name intent units.",
        },
        billing: {
          title: "Performance Billing",
          desc: "Free install, pay only for performance: Track A order-attribution commission in the locked 5–20% band, Track B the Phase II stub.",
        },
      },
    },
    readiness: {
      title: "Landing Page Audit",
      headers: { intent: "Intent", score: "Score", status: "Status", uplift: "Readability uplift", action: "Action" },
      viewDetails: "View details",
      states: { ready: "Deployed", needs_measurement: "Needs measurement", pending_review: "Pending review" },
      empty: {
        title: "No audited intents yet.",
        hint: "Landing page audits run per active intent and score how ready the page is to carry it.",
        why: "An audit row appears once an intent unit is active and its landing page has been crawled. Draft or pending intents are not audited yet.",
      },
    },
    recommendations: {
      title: "What to fix, specifically",
      empty: {
        title: "No open recommendations.",
        hint: "Every intent unit is reviewed and measured.",
        why: "Recommendations are rule-triggered per intent unit. None are open right now — not that the audit failed to run.",
      },
    },
    billing: {
      title: "Performance billing",
      intro:
        "Free install, pay only for performance. Track A bills per attributed order in the locked 5–20% band; Track B bills only after verified baselines exist.",
      headers: { track: "Track", model: "Model", rate: "Rate", gross: "Gross", refunds: "Refund offsets", net: "Net" },
      trackA: "Track A — order-attribution commission",
      trackB: "Track B — ad-optimization effect fee",
      tiered: "tiered",
      detailNote: "Billing detail per effect lives in Settings ▸ Billing and Intent Match ▸ Commission.",
      stubReason:
        "Track B (ad-optimization performance fees) bills only after verified baselines exist; it is a Phase II stub and carries no entries.",
    },
  },

  match: {
    title: "Intent → Page",
    intro:
      "How a buyer's AI-engine question becomes a product page: scenario and signals through the hard filter to a match score, with the product card backed by the intent library's evidence chain.",
    hub: {
      title: "Intent Match",
      cards: {
        replays: {
          title: "Intent → Page",
          desc: "Matching request replays: scenario and signals through the hard filter to the match score, with the evidence-backed product card preview.",
        },
        affiliateVisit: {
          title: "Intent Affiliate Visit",
          desc: "External affiliate traffic Intent Match brings in — by channel, partner, and intent, joined to orders through the tracking code.",
        },
        channels: {
          title: "Channels",
          desc: "Which Intent Match channels may send traffic to your intent pages: Play and Ads channels, the partner whitelist, and market/category scope.",
        },
      },
    },
    headers: { scenario: "Scenario (buyer's AI question)", signals: "Signals", filter: "Hard filter", score: "match_score", card: "Product card preview" },
    excludedBeforeScoring: "excluded before scoring",
    empty: {
      title: "No matching replays yet.",
      hint: "Replays appear once the matching worker processes AI-engine requests.",
      why: "The replay trace requires the matching worker's request log, which is not wired in Phase I — rows shown are a labeled demo fixture.",
    },
  },

  channels: {
    title: "Channels",
    intro:
      "Which Intent Match channels may send traffic to your intent pages: Play and Ads channels, the partner whitelist, and the market/category scope.",
    switches: { title: "Channel switches", stateNote: "Channel state is shown read-only in Phase I — enabling and disabling channels ships with the channels writer.", headers: { channel: "Channel", state: "State", partner: "Partner" }, enabled: "enabled" },
    whitelist: {
      title: "Partner whitelist & scope",
      body: "Partners may only be added to the whitelist per channel, and market/category scope constrains which requests can match. Disclosure copy is force-previewed before any partner goes live.",
    },
    byChannel: "Visits & orders by channel",
    byPartner: "Visits & orders by partner",
    emptyWindow: "No affiliate traffic recorded in this window.",
    headers: { visits: "Visits", orders: "Orders" },
  },

  affiliateVisit: {
    title: "Intent Affiliate Visit",
    howItWorks:
      "How it works: Intent Match channels and partners send external traffic to your intent pages. This page shows how many visits arrived, where they came from, which intent pages they landed on, and how each visit joins to an order.",
    sessionsNote: "Sessions come from affiliate-side tracking joined with UTM / click-id / referrer parameters.",
    visits: {
      title: "Affiliate visits by channel / partner / intent",
      empty: "No affiliate visits yet — visits land here when Intent Match channels send external traffic to your intent pages.",
      headers: { visit: "Visit", channel: "Channel", partner: "Partner", tracking: "Tracking code", landed: "Landed intent", order: "Order", landedAt: "Landed at" },
      noIntentPage: "no intent page",
      noOrderYet: "no order yet — diagnose",
      joinNote: "Visit → order → commission: every visit row joins to the Commission page through the tracking code.",
      joinLink: "Open the commission ledger",
    },
    settlement: {
      withheldTitle: "Settlement — withheld",
      withheldBody: (reason: string) => `Settlement is not shown for this data: ${reason}`,
      withheldNote:
        "Settlement computes only over provider-measured data — numbers derived from simulated sessions would be fiction. The Commission page still shows the ledger with its data mode labeled.",
      title: "Settlement per tracking code",
      headers: { code: "Tracking code", gross: "Gross", refunds: "Refunds", net: "Net" },
    },
  },

  commission: {
    title: "Commission — orders & commission",
    promise: "Every commission traces to a specific order number and reconciles against Shopify.",
    promiseNote:
      "Billing basis is net sales (order value minus refunds), at the tiered 5–20% rate — free install, performance-only billing.",
    billingSummaryTitle: "Billing summary",
    statAllOrders: "all attributed orders",
    statChannels: (channels: string) => `channels (${channels})`,
    statNet: "net billed commission",
    statRefunds: "refund offsets (auto-credited)",
    ledgerTitle: "Per-order commission ledger",
    filter: {
      searchLabel: "Search order number",
      searchPlaceholder: "Order number…",
      dateRangeLabel: "Order date range",
      sinceCommissionStarted: "Order date: Since commission started",
      statusLabel: "Status",
      all: "Status: all",
      attributionLabel: "Attribution channel",
      allChannels: "Attribution: all channels",
      export: "Export CSV",
    },
    headers: {
      order: "Order",
      orderDate: "Order date",
      billedPeriod: "Billed period",
      attribution: "Attribution",
      orderTotal: "Order total",
      rate: "Rate",
      billedCommission: "Billed commission (USD)",
      status: "Status",
      details: "Details",
    },
    noIntent: "no intent",
    noTracking: "no tracking code",
    grossOffsets: (gross: string, offsets: string) => `(gross ${gross} − offsets ${offsets})`,
    empty: {
      title: "No attributed orders yet — nothing is billed.",
      hint: "Commission appears per order only after an order is attributed through the ledger.",
      why: "Billing rows come from ledger entries joined to attributed orders. If affiliate traffic is arriving but orders are not, Attribution ▸ Channel Quality diagnoses the drop-off; unattributed orders are deliberately never billed.",
    },
    noMatch: {
      title: "No orders match these filters.",
      hint: "Loosen the search, status, or channel filters to see the rest of the ledger.",
      why: "The ledger contains orders outside the current filter combination — clear a filter to widen the view.",
    },
    statusNote: (unbilled: number) =>
      `Status machine: pending → confirmed → refunded. Refunds credit back per order — the ledger is never destructively edited. ${unbilled} unattributed order(s) are never billed.`,
    entries: "Entries",
  },

  pageTypes: {
    products: "Products",
    collections: "Collections",
    blog: "Blog",
    home: "Home",
  },

  aiTraffic: {
    title: "Intent Traffic",
    intro:
      "How AI engines move through your store: crawl coverage, visits by page type, and the trend by platform or page category. Phase I renders simulated crawler data — live crawler visits are not wired yet, and every block is labeled as such.",
    guardrail: "Visit shares only — never a conversion or revenue forecast.",
    coverageTitle: "AI crawl coverage",
    coverageHeadline: (collected: number, total: number) => `AI has collected ${collected} / ${total} pages`,
    coverageByTypeTitle: "Collected / total — by page type",
    coverageRow: (collected: number, total: number) => `${collected}/${total}`,
    byTypeTitle: "AI Traffic by Page Type",
    visitsLabel: "AI visits",
    shareLabel: (pct: number) => `${pct}%`,
    trendTitle: "AI Traffic Trend",
    byPlatform: "By Platform",
    byCategory: "By Category",
    platforms: {
      claude: "Claude",
      chatgpt: "ChatGPT",
      perplexity: "Perplexity",
      others: "Others",
    },
    topPagesTitle: "Top 10 pages by AI visits",
    topPagesHeaders: { page: "Page", type: "Page type", visits: "AI visits", share: "Share of AI visits" },
  },

  plan: {
    title: "Plan",
    intro: "What you pay, how it is calculated, and where to check every charge.",
    headline: "Intent Page Commission",
    payWhen: "You only pay when an attributed order actually comes through",
    monthlyFeeLabel: "monthly fee",
    billingCycleTitle: "Current billing cycle",
    billingCycle: (start: string, end: string) => `${start} – ${end}`,
    manageButton: "Manage plan in Shopify",
    rulesLink: "View commission rules details",
    checklist: {
      noMonthlyFee: "No monthly fee",
      rateBand: "5–20% of attributed order value, by product category (locked band)",
      refundsCredited: "Refunded orders auto-credited",
    },
    ratesTitle: "See commission rates by product category",
    ratesExpand: "Rate details",
    rateBandRow: "Locked band: 5–20% of attributed order value, per product category — never outside the band.",
    rateBaseRow: "Billing base: net sales per order (gross minus refunds), reconciled against Shopify.",
    ratesNote:
      "Per-category rates are assigned inside the locked band as partner channels go live. The billing engine has no first-N-orders-free waiver configured yet — if one is added, this page states the actual value here.",
    growthKicker: "From AI discovery to checkout",
    growthHeadline: "Turn AI discovery into more orders",
    growthBandTitle: "What IntentVisible does for your growth",
    growthSteps: [
      "AI discovers your products",
      "Shoppers visit your store",
      "Attributed orders are recorded",
    ],
    exampleChartTitle: "Intent Page attributed orders",
    exampleBadge: "EXAMPLE",
  },

  settings: {
    title: "Settings",
    intro: "Language, connections, billing, and uninstall — the plugin's global configuration.",
    language: {
      title: "Language",
      body: "The entire plugin UI renders in the selected language. English is the default; the choice persists on this device and on your store's settings.",
      en: "English",
      zh: "中文",
      pickerLabel: "Plugin language",
    },
    market: {
      title: "Target market",
      body: "The country and language every generation (Marketing Map, Intent Library, prompts) runs for. Unset markets fall back to US/English — the fallback is logged, never silent.",
      countryLabel: "Country code (ISO 3166-1, e.g. US, AU, DE)",
      languageLabel: "Language code (ISO 639-1, e.g. en, de)",
      save: "Save market",
      clear: "Clear",
      saved: "Market saved — the next generation runs for {country}/{language}.",
      cleared: "Market cleared — generation falls back to US/en until you set one.",
      current: (country: string | null, language: string | null) =>
        country !== null && language !== null ? `Configured: ${country}/${language}` : "Not configured — generation falls back to US/en.",
    },
    links: {
      integrations: "Connection states for Shopify, Nango, and treg.to — what each connection is allowed to see.",
      billing: "Rates, reconciliation windows, and the billing plan summary.",
      uninstall: "The uninstall-and-data-deletion promise, and what is removed when.",
    },
    openCta: "Open",
    permissions: {
      title: "Installed permissions",
      body: "The plugin requests read-only scopes by default and never asks for theme write access or customer data. Every permission is explained at install and listed here.",
    },
  },

  integrations: {
    title: "Integrations",
    intro:
      "What IntentVisible is connected to, and what each connection is allowed to see. Private merchant data moves through authorized connectors only; public intelligence is a separate, paid-per-call channel.",
    shopify: {
      title: "Shopify",
      connected: "connected",
      body: "Your Shopify store connection supplies the order ledger — the system's measured anchor — plus the Web Pixel event stream. Scopes are read-only first; every permission is explained at install.",
    },
    nango: {
      title: "Nango — private analytics & ads connections",
      badge: "Phase II stub",
      body: "GA4, Meta, Google, and TikTok Ads authorizations will route through Nango (nango.proxy()): your private merchant data and any authorized actions flow there, encrypted and tenant-scoped. Not connectable yet — no live OAuth in Phase I.",
    },
    treg: {
      title: "treg.to — public market intelligence",
      badge: "developer key · pay-per-call",
      body: "Public market intelligence calls are billed per call on our developer key — you pay nothing for them and no private data of yours ever routes through treg.to. Not enabled in Phase I.",
    },
  },

  intentDetail: {
    title: "Buyer Intent detail",
    evidenceChain: "Evidence chain",
    fields: { persona: "Persona", stage: "Stage", category: "Category", confidence: "Confidence" },
    chain: {
      map: (id: string, version: number) => `Marketing Map ${id} (v${version}) — the pinned model this record was generated from`,
      mapNote: (note: string) => note,
      persona: "Persona as modeled",
      scenario: "Scenario as modeled",
      prompts: "Buyer prompts",
      landingUrls: "Landing pages",
      noLandingUrls: "None matched yet — a coverage gap, never a fabricated URL",
      evidence: "Page evidence",
      audit: "Version history",
    },
    funnel: {
      title: "Buyer prompts by funnel stage",
      category_discovery: "Category discovery",
      use_case_scenario: "Use-case scenario",
      head_to_head_comparison: "Head-to-head comparison",
      trust_support_purchase_validation: "Trust & purchase validation",
      branded: "branded",
    },
    edit: {
      title: "Edit record",
      intentName: "Intent name",
      painPoint: "Pain point",
      promptText: (n: number) => `Prompt ${n}`,
      angle: "Recommended angle",
      requiredProof: "Required proof",
      recommendedCta: "Recommended CTA",
      reviewStatus: "Review status",
      save: "Save changes",
      saving: "Saving…",
      cancel: "Cancel",
      saved: "Saved — the edit is versioned and regeneration will preserve it.",
      error: (detail: string) => `The edit was rejected: ${detail}`,
    },
    audit: {
      version: (from: number, to: number) => `v${from} → v${to}`,
      merchant_patch: "merchant edit",
      regeneration: "regeneration (merchant edits preserved)",
      initial_generation: "initial generation",
      import: "imported",
      // FIX-10: one human sentence per audit changeSource — the version
      // history renders these instead of the raw patch JSON. Unknown
      // sources fall back to their machine name on the page.
      sentence: {
        merchant_edit: (fields: string) => `Merchant edited ${fields}.`,
        regeneration: () => "Regenerated from the Brand Knowledge base — content fields refreshed; merchant edits preserved.",
        regeneration_retired: () => "Retired — a regeneration no longer produces this intent; its history stays readable.",
        demand_enrichment: (runId: string) => `Demand measured from keyword-enrichment run ${runId}.`,
        prompt_generation: (model: string) => `Buyer prompts generated with model ${model}.`,
        site_intent_match: (runId: string) => `Landing pages updated from site-intent match run ${runId}.`,
        visibility_run: (runId: string) => `Visibility measured from monitoring run ${runId}.`,
        rescore: () => "Priority recalculated from the stored demand, fit and visibility.",
      },
    },
    review: { draft: "Draft", approved: "Approved", rejected: "Rejected", retired: "Retired" },
  },

  libraryReport: {
    filters: { stage: "Stage", category: "Category", persona: "Persona", priority: "Priority", reviewStatus: "Review status", all: "All" },
    columns: {
      intent: "Intent",
      stage: "Stage",
      category: "Category",
      priority: "Priority",
      volume: "Monthly volume",
      visibility: "Visibility",
      landingPage: "Landing page",
      reviewStatus: "Review",
    },
    notMeasured: "Not measured",
    unscored: (reason: string) => `Unscored — ${reason}`,
    unscoredReasons: { volume_not_measured: "volume not measured", gap_not_measured: "visibility gap not measured", fit_not_estimated: "fit not estimated" },
    landingCovered: "✓ covered",
    landingGap: "gap",
    bulk: {
      selected: (n: number) => `${n} selected`,
      approve: "Approve selected",
      reject: "Reject selected",
      working: "Applying…",
      error: (detail: string) => `Bulk update failed: ${detail}`,
    },
    review: { draft: "Draft", approved: "Approved", rejected: "Rejected", retired: "Retired" },
    merchantEdited: "edited",
    regenerate: "Regenerate library",
    regenerating: "Regenerating…",
    rescore: "Recalculate priority",
    rescoring: "Recalculating…",
    rescored: (written: number) => `Priority recalculated — ${written} record(s) updated`,
    rescoreError: (detail: string) => `Recalculate failed: ${detail}`,
    failedStep: (step: string, reason: string) => `Generation failed at ${step} (${reason}).`,
    empty: {
      title: "No intent library yet.",
      body: "Generate your intent library from your Brand Knowledge base and product inventory: personas, scenarios, buyer-voice prompts, and measured demand — every record carries its evidence.",
      cta: "Generate your intent library",
      generating: "Generating your intent library…",
      recordsWritten: (n: number) => `${n} records written`,
      failed: "Generation failed",
      retry: "Try again",
    },
  },
  billing: {
    title: "Billing",
    intro: "Free install, pay only for performance. Rates and reconciliation windows are always visible here — nothing about billing is a black box.",
    planTitle: "Plan",
    planName: "Phase I — free install",
    planNote: "no base fee, no subscription",
    planSummary:
      "Track A (order-attribution commission) bills per attributed order in the locked 5–20% band once partner channels are live — see Commission for the per-order ledger. Track B stays a Phase II gray release; it bills only verified, baseline-validated improvements.",
    trackA: {
      title: "Track A — order-attribution commission",
      band: (min: string, max: string) => `${min}–${max}% (tiered by category / partner level)`,
      headers: { band: "Rate band", gross: "Gross commission", refunds: "Refund offsets", net: "Net billed" },
      basisNote:
        "Billing basis: net sales, never gross. The per-order ledger — with the order-traceability promise — lives in Intent Match ▸ Commission.",
    },
    trackB: {
      title: "Track B — ad-optimization effect fee",
      badge: "Phase II stub",
      body: "Effect fees bill only after a verified baseline exists (pre-period window, or a holdout comparison where the merchant accepts it). The baseline method will be published here before the first effect fee is ever charged.",
    },
  },

  uninstall: {
    title: "Uninstall & data deletion",
    promiseTitle: "Uninstalling leaves no residual code or data.",
    promiseBody:
      "This is a standing product commitment: no theme edits, no injected scripts, no canonical rewrites, no \"recoverable\" copies weeks later.",
    deletedTitle: "What is deleted, and when",
    deleted: [
      { heading: "Immediately on uninstall:", body: "the plugin stops responding; the structured layer and llms.txt publication are disabled for your store." },
      { heading: "Within 30 days:", body: "Web Pixel event data, identity-stitching records, and derived reports are deleted from our systems." },
      { heading: "Never left behind:", body: "no code in your theme — the structured layer lives on the same URLs your store already serves, so there is nothing to scrub from templates." },
    ],
    neverHadTitle: "What we never had",
    neverHadBody:
      "Customer contact data, store-owner credentials, theme write access, and order export archives — the plugin's read-only Phase I permissions never collected them, so uninstall cannot fail to delete them.",
  },

  adOptimization: {
    title: "Ad Optimization",
    intro:
      "Ad diagnosis, Conversions API feedback, and one-click budget actions arrive in Phase II, once merchant-authorized ad accounts connect through Nango (nango.proxy()). Nothing here is enabled yet — and nothing pretends to be.",
    roas: {
      title: "Channel ROAS alignment",
      badge: "Phase II — needs ad spend via Nango",
      body: "Platform-reported ROAS vs true multi-touch ROAS vs GA4-calibrated coverage — computed once real ad spend flows through authorized connectors. Platform self-reported numbers will always be shown against the Shopify ledger, never trusted directly.",
    },
    capi: {
      title: "CAPI server-side feedback",
      badge: "Phase II",
      body: "First-party intent events (add-to-cart, checkout started, high-value orders) with their click IDs feed back to Meta / Google / TikTok through the Conversions API — after a policy and legal review.",
    },
    execution: {
      title: "One-click execution",
      badge: "Phase II — separate write permission",
      body: "Pause-a-campaign and budget-± actions per campaign row, executed through Nango within the authorization the merchant granted — a distinct permission, explained at connect time.",
    },
  },

  aiInsights: {
    title: "AI Insights",
    intro:
      "Three plain-language diagnoses per week — a revenue leak, an intent drop-off, or a search gap — each with its data window and, in Phase II, an executable action behind it.",
    weekly: {
      title: "This week's diagnoses",
      badge: "Phase II — ai_insights not populated yet",
      body: "Weekly diagnostics start once the diagnosis job runs over measured attribution data. When they arrive, each insight carries its generation time, data window, and the exact campaign payload the action button would apply.",
    },
  },

  simLabels: {
    platformDistribution: "platform distribution",
    trend: "trend",
    demoDates: "demo dates",
    demoTotals: "demo totals",
    cadence: "cadence state",
    skuMappings: "SKU mappings (fixture)",
    channelState: "channel state",
    matchTrace: "matching trace (fixture)",
    demoUplift: "demo uplift",
    reauditDelta: "re-audit delta",
    loadingIntents: "buyer intents",
    loadingChannelSplits: "channel splits",
    loadingAffiliateVisits: "affiliate visits",
    loadingAudit: "the intent audit",
    loadingIntent: "the intent",
    loadingAttribution: "the attribution model",
    crawlCoverage: "crawl coverage (fixture)",
    visitsByType: "visits by page type (fixture)",
    visitTrend: "visit trend (fixture)",
    topPages: "top pages (fixture)",
    monitoredPages: "monitored landing pages (fixture)",
    exampleChart: "example chart — not your data",
  },

  blindSpots: {
    library: [
      "Card metrics and trends on this page are demo fixtures — live intent counts render on each sub-page.",
      "The correlation model reads install-scoped data only; no pre-install history exists.",
    ],
    settings: [
      "Connection states other than Shopify are Phase II stubs — no live OAuth flows run in Phase I.",
    ],
    overview: [
      "Web Pixel events are recorded from the install date onward — there is no pre-install behavior history.",
      "Dark-social / word-of-mouth traffic without UTM or click IDs, and organic search keywords, are invisible in Phase I.",
      "Ad spend is a Phase II connection — ROAS figures wait until the merchant authorizes ad accounts.",
    ],
    audit: [
      "Readiness scores are heuristic — they are labeled as such, never presented as conversion predictions.",
      "Real ad spend and platform-reported metrics arrive in Phase II via authorized connectors.",
    ],
    attribution: [
      "Web Pixel records from install day onward — there is no pre-install behavioral history.",
      "Demand estimates are estimated tiers, not measured search volumes.",
    ],
    commission: [
      "Commission totals cover attributed orders only — orders without an attribution basis are never billed.",
      "Order dates and order totals are demo values labeled simulated; only billed commission amounts are measured.",
    ],
    intents: [
      "Visibility is measured only for intents with active monitoring — a unit shows not_measured until its monitoring runs.",
      "Search volumes are never invented; demand appears as an estimated tier only on the Attribution page.",
    ],
    match: [
      "The matching replay is a demo fixture — the live matching worker has not persisted request traces yet.",
      "Product-card copy is drawn from the intent library's evidence chain, not from ad claims.",
    ],
    channels: [
      "Channel splits cover affiliate-tagged traffic only — dark-social and organic referrals are invisible in Phase I.",
      "Channel enable/disable is read-only here until the channels writer ships.",
    ],
    affiliateVisit: [
      "Affiliate visits are recorded from partner-side tracking — dark-social traffic without tracking parameters is invisible.",
      "Crawler-level coverage is a Phase II concern; Phase I counts source sessions only.",
    ],
    brandKnowledge: [
      "Generation reads public pages and install-scoped data only; it never reads customer data.",
      "A failed job is terminal and typed — the UI never renders a KB the evidence does not support. Upload exists to bring your own verified content.",
    ],
    marketingMap: [
      "The map is derived from your Brand Knowledge base; persona, scenario, and intent fields the KB cannot support are Phase I simulated, never measured.",
      "A new map version never auto-publishes — regenerated intents enter review before anything goes live.",
    ],
    products: [
      "The mapping rows are a labeled fixture — the live catalog sync renders in the dashboard's Shopify pages.",
      "Eligibility toggles are read-only here until the mapping writer ships.",
    ],
    integrations: [
      "Connection states reflect Phase I only — the Nango and treg.to cards activate in Phase II.",
      "Scope lists show what each connection can read; nothing is read beyond the install-scoped permissions.",
    ],
    billing: [
      "Phase I billing totals cover attributed orders only — unattributed orders are never billed.",
      "Tier assignments per category / partner level are not finalized (design open question #4).",
    ],
    uninstall: [
      "Deletion timelines reflect the Phase I data inventory (pixel events, ledger joins, reports).",
      "Data deletion requests beyond uninstall follow the privacy paths in the plugin's privacy pages.",
    ],
    adOptimization: [
      "No ad-spend data exists in Phase I — all three blocks stay explicitly disabled rather than simulated.",
      "The upgrade card lives on the Attribution page; connecting is optional, never forced.",
    ],
    aiInsights: [
      "No LLM diagnostics exist yet in Phase I — this page shows the honest empty state instead of canned advice.",
      "Insight generation never fabricates measurements; every insight cites its data window and source labels.",
    ],
    aiTraffic: [
      "Crawler-visit data is not live in Phase I — every block on this page renders a labeled fixture, never a measurement.",
      "AI visits are visit shares only: nothing on this page predicts conversions or revenue.",
    ],
    plan: [
      "The example attributed-orders chart is an illustration, marked EXAMPLE — not your store's data.",
      "The billing engine's locked 5–20% band is the only rate commitment; per-category assignments are not finalized.",
    ],
  },
};

/** Widened shape of the en dictionary — zh must satisfy the same shape. */
export type Dictionary = typeof en;

export const zh: Dictionary = {
  common: {
    loading: (what: string) => `正在加载${what}…`,
    errorTitle: "数据加载失败。",
    dataModeTitle: "数据模式",
    dataModeSimulated:
      "模拟——数字来自 LLM 模拟运行（轻量档）。它们描述的是模拟本身：平台人格近似、而非复刻真实平台行为。",
    dataModeMeasured: "实测——数字来自真实服务商运行（高级档）。",
    simulatedChip: (what: string) => `模拟 · ${what}`,
    simulatedTitle: (what: string) => `${what}——演示固定数据，非实测`,
    blindSpotsTitle: "数据盲区",
    whyTitle: "为什么看不到这个数据？",
    notMeasured: "未实测",
    statusPending: "待确认",
    statusConfirmed: "已确认",
    statusRefunded: "已退款",
    entryTypeCommission: "佣金",
    entryTypeRefundOffset: "退款冲抵",
    heuristicBadge: "启发式分——非转化或收入预测",
    heuristicShort: "启发式分，非转化预测",
    estimated: "估计",
    singleDaySnapshot: "单日快照",
    rolling: "滚动窗口",
    enginesNotRecorded: "引擎未记录",
    demoBanner: "演示数据——本店铺展示的是模拟固定数据，供你体验插件。数字仅为示意，并非实测。",
    demoBannerLabel: "演示数据",
  },

  sourceLabel: {
    measured: "实测",
    attributionModel: "归因模型",
    platformReported: "平台自报",
  },

  nav: {
    overview: "概览",
    library: "意图库",
    audit: "意图审计",
    match: "意图匹配",
    intentTraffic: "意图流量",
    commission: "佣金",
    plan: "方案",
    settings: "设置",
    marketingMap: "营销地图",
    appSuffix: "Shopify 插件",
  },

  overview: {
    title: "概览",
    subtitle: "店铺的 AI 就绪状态一览：今天要处理什么、AI 引擎如何看你的店、意图系统是否健康。",
    alert: {
      title: "今日提醒",
      calmTitle: "一切正常",
      calmBody: "今天没有需要处理的事项：无待审核、无测量缺口、无账单异常。",
      alertTitle: "需要关注",
      dropOffTitle: "意图流失预警",
      dropOffBody: (sessions: number, orders: number) =>
        `联盟侧带来 ${sessions} 次访问、却只有 ${orders} 笔订单。落地页说服力不足，或价格 / 运费门槛拦住了结账。`,
      dropOffCta: "打开渠道质量诊断",
      milestoneBadge: "里程碑",
      countdown: (intent: string) => `72 小时自动通过倒计时——提交后 72 小时内自动生效（提交为 ${intent}）。`,
      reasonKind: {
        first_intent_attributed_order: "里程碑——首笔意图归因成交",
        intent_pending_review: "审核队列",
        refund_offset_recorded: "账单完整性",
        single_day_snapshot: "测量质量",
        visibility_not_measured: "测量缺口",
      },
      reasonBody: {
        first_intent_attributed_order: (order: string) => `首笔意图归因订单 ${order} 已落地。`,
        intent_pending_review: (intent: string) => `意图 ${intent} 正在待审核状态，尚未生效。`,
        refund_offset_recorded: (order: string) => `订单 ${order} 发生退款：佣金已冲抵，账本保持对账一致。`,
        single_day_snapshot: (intent: string) => `意图 ${intent} 的可见率是单日快照——仅作参考，不代表稳态。`,
        visibility_not_measured: (intent: string) => `意图 ${intent} 尚无可见率测量——按未实测展示，绝不编造数值。`,
      },
      milestoneNote: "首笔意图归因成交里程碑：在账本记录到第一笔意图关联销售当天推送。",
    },
    summary: {
      title: "店铺 AI 就绪摘要",
      summary: (intents: number, personas: number, sessions: number) =>
        `${intents} 个生效意图，覆盖 ${personas} 类人群画像；近 7 天 ${sessions} 次 AI 推荐会话。`,
      statPersonas: "人群画像（地图规模）",
      statIntents: "生效意图",
      statSessions: "AI / 联盟会话（7 天）",
      statLlms: "llms.txt 已发布于 /llms.txt（结构化层 v1）",
      liveStatus: "实时",
      provenance: (by: string, start: string, end: string) => `生成方 ${by} · 数据窗口 ${start} → ${end}`,
      cta: "查看 AI 表现",
      platformCloudTitle: "正在读取你店铺的 AI 引擎",
    },
    health: {
      title: "意图健康分",
      expand: "展开分项",
      diagnosisCta: "运行诊断",
      note: "基于覆盖分项的启发式分——非转化或收入预测。",
      subs: {
        coverage: { label: "意图覆盖", detail: "生效意图占地图推导意图集的比例。" },
        readiness: { label: "页面承接", detail: "已审计意图的平均就绪分。" },
        dataHealth: { label: "数据健康", detail: "Pixel 事件覆盖率、UTM 归因占比与折扣码锚定率。" },
      },
      readinessMissing: "落地页审计尚未给任何意图打分。",
    },
    intentMap: {
      title: "意图地图",
      landingPagesTitle: "监控中的落地页",
      landingPagesTotal: (n: number) => `监控中的落地页 ${n} 个`,
      landingPagesNote: "按页面类型",
      pageTypes: {
        products: "商品页",
        collections: "系列页",
        blog: "博客页",
        home: "首页",
      },
    },
    performance: {
      title: "意图表现",
      trafficTitle: "意图流量",
      trafficMetric: (n: number) => `${n} 次 AI 访问`,
      trafficWindow: "近 14 天——仅访问份额，非转化",
      trafficOpen: "进入意图流量",
      insightsTitle: "AI 洞察",
      insightsTrackLabel: "A 轨——效果提升",
      insightsEmpty: "暂无已实测的效果提升。",
      insightsEmptyHint: "广告优化效果在基线验证的测量出现后才会显示——绝不提前。",
      affiliateTitle: "联盟订单",
      affiliateTrackLabel: "B 轨——经意图匹配联盟链接归因的订单",
      affiliateMetric: (n: number) => `${n} 笔归因订单`,
      affiliateOpen: "进入佣金",
    },
    modules: {
      title: "三大模块",
      library: {
        desc: "研究站点、建立意图库，并把意图与流量、订单关联起来。",
        metricLabel: "生效意图",
        trendLabel: "生效意图，近 8 周",
        open: "进入意图库",
      },
      audit: {
        desc: "按意图审计落地页，给出 P0/P1/P2 修复清单与效果计费。",
        metricLabel: "平均就绪分",
        open: "进入意图审计",
      },
      match: {
        desc: "把 AI 引擎需求路由到商品页，追踪联盟访问，并逐单计提佣金。",
        metric: (orders: number, amount: string) => `${orders} 笔归因订单 · 已计提 ${amount}`,
        open: "进入意图匹配",
      },
    },
  },

  backTo: {
    library: "返回意图库",
    audit: "返回意图审计",
    match: "返回意图匹配",
    intents: "返回买家意图",
  },

  library: {
    title: "意图库",
    intro:
      "理解买家的全部入口：研究公开站点、推导营销地图，并维护驱动归因与匹配的买家意图库。",
    cards: {
      brandKnowledge: {
        title: "品牌知识",
        desc: "证据优先的站点研究或你自己的上传，版本化为下游生成（营销地图、意图）所消费的品牌知识库——发布前均需你的审核。",
      },
      marketingMap: {
        title: "营销地图",
        desc: "谁在买（画像）、在什么场景、对标哪个竞品——每个节点都带证据或显式的假设标记。",
      },
      siteAudit: {
        title: "站点审计",
        desc: "你的初始 AI 搜索可见性（GEO）审计——品牌在 ChatGPT、Claude、Perplexity、Gemini 与 Google AI Overviews 中的可见度、竞品赢在哪里、先修什么。缺数据一律显式标注，绝不估算。",
      },
      buyerIntentReport: {
        title: "买家意图报告",
        desc: "AI 引擎视角的意图库：画像、阶段、痛点、prompts，以及每个意图的可见率溯源。",
      },
      productLandingPages: {
        title: "商品落地页",
        desc: "哪些 SKU 可匹配哪些意图，以及库存如何参与匹配。",
      },
      attribution: {
        title: "意图归因",
        desc: "意图关联模型：Intent Yield（订单 × 意图）、Demand Gap（流量 × 意图）、Channel Quality（流量 × 订单）。",
      },
    },
    openCta: "打开",
  },

  siteAudit: {
    title: "站点审计 — 初始 AI 搜索可见性",
    intro:
      "按 §00–§11 标准报告结构生成的初始 AI 搜索可见性（GEO）审计。每个数字都标注来源（五引擎实测 measured 或由营销地图生成），没有数据源的项一律显式标注 no_data，绝不估算。",
    badgeOk: "有数据",
    badgeNoData: "暂无数据",
    provenanceLabels: {
      measured: "实测",
      simulated: "模拟",
      generated_from_kb: "知识库生成",
      no_data: "无数据",
    },
    engineNames: {
      chatgpt_search: "ChatGPT Search",
      claude: "Claude",
      perplexity: "Perplexity",
      gemini: "Gemini",
      google_ai_overviews: "Google AI Overviews",
    },
    sections: {
      s00: "封面与报告元信息",
      s01: "核心指标总览",
      s02: "监控覆盖范围",
      s03: "市场与行业背景",
      s04: "目标用户画像",
      s05: "话题覆盖一览",
      s06: "竞争格局与分层",
      s07: "平台表现拆解",
      s08: "品牌感知与情感倾向",
      s09: "引用来源透视",
      s10: "优化优先级推导",
      s11: "优先行动建议",
    },
    cover: {
      brandLabel: "品牌",
      marketLabel: "目标市场",
      marketNoData: "暂无内部数据源",
      roundLabel: "监测轮次",
      windowLabel: "监测窗口",
      platformLabel: "监测平台",
      sampleLabel: "样本回复",
      modeLabel: "数据模式",
      noDataIntro: "本店铺尚未运行监控——报告结构已就绪，首轮监控完成前所有有数据来源的章节均显式标注 no_data。",
    },
    executive: {
      bigValueLabel: "整体品牌可见性",
      rankLabel: "全市场排名",
      rankValue: (rank: number, total: number) => `第 ${rank} 名 / 共 ${total} 个品牌`,
      competitorsLabel: "监测竞品数",
      gapLabel: "距首位差距",
      sentimentLabel: "AI 好感度",
      promptsLabel: "追踪 Prompt 数",
      answersLabel: "实测 AI 回复数",
      domainsLabel: "引用去重域名数",
    },
    scope: {
      optimizationUnitsLabel: "优化条目",
      optimizationUnitsNoData: "已停用指标——无内部数据源",
      promptsLabel: "追踪 Prompt 数",
      platformsLabel: "监测平台数",
      topicsLabel: "话题数",
      enginesLabel: "引擎",
    },
    marketContext: {
      noDataNote: "市场与行业背景需要外部市场研究数据——插件没有内部数据源，因此本章始终为 no_data，而非虚构概述。",
    },
    personas: {
      coreRoleLabel: "核心角色",
      anxietyLabel: "焦虑点",
      priceLabel: "价格敏感度",
      ageLabel: "年龄画像",
      ageNoData: "营销地图未收集",
      promptsLabel: "该画像的代表性 Prompt",
      opportunityLabel: "机会突破点",
      opportunityNoData: "no_data——无处推导",
      emptyNote: "尚无营销地图——先生成即可在此看到画像。",
    },
    topics: {
      emptyNote: "暂无追踪 Prompt——请先运行站点可见性监控。",
    },
    competition: {
      visibilityLabel: "可见性",
      ownBadge: "你的品牌",
      t1Title: "第一梯队——强势（可见性 ≥25%）",
      t2Title: "第二梯队——在场（5–25%）",
      t3Title: "第三梯队——弱势（<5%）",
    },
    platforms: {
      brandColumn: "你的品牌",
      noDataCell: "无数据",
      measuredBadge: "已实测",
      noDataBadge: "无数据",
      emptyNote: "尚无监控运行。",
    },
    perception: {
      indexLabel: "品牌情感指数",
      distributionLabel: "提及分布",
      positive: "正面",
      neutral: "中性",
      negative: "负面",
      competitorNote: "情感只在品牌被提及处记录——未提及的竞品保持空白（未建立认知），绝不计为负面。",
    },
    citations: {
      domainColumn: "域名",
      shareColumn: "份额",
      citationsColumn: "引用次数",
      attributeColumn: "属性",
      attributeNoData: "no_data——未分类",
      topShareLabel: "头部域名份额",
      top10ShareLabel: "Top 10 份额",
      insightLabel: "内容形态洞察",
      insightNoData: "需要引用分类能力（尚不存在）",
      emptyNote: "尚无实测引用。",
    },
    priorities: {
      gradeLabel: "评级",
      visibilityLabel: "话题可见性",
      gapLabel: "差距",
      factorsTitle: "因素模型",
      factors: { demand: "A — 搜索热度", business_fit: "B — 业务契合", visibility_gap: "C — 可见性差距" },
      weightedTotalLabel: "S+A 加权可见性总分",
      weightedNoData: "no_data——缺搜索热度权重",
      evidenceLabel: "依据",
    },
    actions: {
      impactLabel: "影响",
      costLabel: "成本",
      impactLabels: { high: "高", medium: "中", low: "低" },
      costLabels: { high: "高成本", medium: "中成本", low: "低成本" },
      evidenceLabel: "依据",
      baselineNote: "实测信号均健康——保持监控，下一轮运行后重新审计。",
    },
  },

  brandKnowledge: {
    title: "品牌知识",
    intro:
      "下游生成所消费的版本化知识库：由证据优先的站点研究（对公开页面的 robots 感知爬取、来源核验）生成，或由你自己上传。每个版本都携带来源标记。",
    statusLabel: "状态",
    status: { generating: "正在生成…", ready: "就绪", missing: "尚无知识库" },
    versionLabel: (version: number) => `知识库 v${version}`,
    provenanceLabel: "来源",
    sourceLabel: "来源地址",
    updatedLabel: "最后更新",
    charsLabel: "字符数",
    modeLabel: "数据模式",
    dataSourceLabel: "数据来源",
    previewTitle: "知识库内容",
    previewEmpty: "当前版本的 Markdown 在此渲染。",
    generateTitle: "从站点研究生成",
    generateIntro:
      "运行证据优先的站点研究流水线：对公开页面的 robots 感知爬取、来源核验，然后由模型写入带逐条证据引用的知识库。绝不越过证据编造；证据不足时以类型化失败收场，绝不填补空白。",
    generate: "从站点研究生成",
    regenerate: "重新运行站点研究",
    running: "正在研究…",
    jobLabel: "研究任务",
    jobStates: {
      queued: "排队中",
      fetching: "爬取中（robots 感知）",
      generating: "生成中",
      complete: "完成",
      failed: "失败",
    },
    failedTitle: "研究失败——没有任何静默写入。",
    uploadTitle: "上传知识库",
    uploadIntro:
      "自带你的 KB.md——最大 256 KiB 的 Markdown 或文本文件。上传会成为当前版本并标记为 user_uploaded；下一次地图生成将消费它。",
    fileLabel: "上传 .md / .markdown / .txt 文件",
    pasteLabel: "…或粘贴内容",
    pastePlaceholder: "在此粘贴你的知识库 Markdown…",
    filenameLabel: "文件名",
    upload: "上传知识库",
    uploading: "正在上传…",
    resetTitle: "重置",
    resetIntro:
      "删除所有已存储的知识库版本。下一次生成从零开始；营销地图保留其最后生成的版本，直到你重新生成。",
    reset: "重置知识库",
    resetting: "正在重置…",
    resetDone: (versions: number) => `重置完成——已删除 ${versions} 个版本。`,
    chainTitle: "从此知识库生成营销地图",
    chainDesc:
      "营销地图从当前知识库版本推导画像、使用场景与搜索意图——知识库更新后请在那边重新生成。",
    chainCta: "打开营销地图",
    emptyWhy:
      "知识库只从证据（站点研究）或你自己的上传写入——绝不编造，所以空库如实显示为空，而不是伪造的知识库。",
    uploadErrorExtension: "仅支持上传 .md、.markdown 与 .txt 文件——其他文件保留在你的电脑上。",
    uploadErrorTooLarge: "该文件超过 256 KiB 限制——请拆分或精简后重新上传。",
    uploadErrorEmpty: "没有可上传的内容——内容为空。",
    errorByReason: {
      generation_in_progress: "该店铺已有研究任务在运行——请等待其结束后再发起写入。",
      fetch_unreachable: "站点研究爬虫无法访问店铺的公开页面——任务以类型化失败收场，没有写入任何内容。",
      fetch_robots_disallowed: "爬取被店铺的 robots.txt 阻止——研究者绝不越权爬取。",
      extraction_empty: "爬取未找到可读取的公开页面。",
      no_evidence:
        "所收集的证据不足以支撑知识库——绝不编造填补空白。请补充来源页面或上传知识库。",
      llm_unavailable: "生成期间模型后端不可达——任务以类型化失败收场，没有写入任何内容。",
      llm_invalid_output: "模型返回了不可用的草稿——任务以类型化失败收场，没有写入任何内容。",
      generation_empty: "生成完成但没有内容——没有写入任何内容。",
      invalid_request: "请求被判定为无效——如果持续出现，这是插件的缺陷。",
      not_found: "未找到该知识库对应的店铺。",
      internal_error: "服务器内部错误——没有任何静默写入。",
    },
    errorFallback: (reason: string, detail: string) => `研究失败（${reason}）：${detail}`,
  },

  marketingMap: {
    title: "营销地图",
    intro:
      "一块看板上的市场结构：谁在买（用户画像）、在什么场景。由品牌知识库建模生成——每个论断都引用其证据或显式标记为假设，且来源标记注明生成所用模型。",
    columns: { persona: "用户画像", scenario: "使用场景" },
    personaFields: {
      demographics: "人群特征",
      coreFrustrations: "核心痛点",
      cognitiveBiases: "认知偏差",
      decisionTriggers: "决策触发",
      aiLanguageFingerprint: "AI 语言指纹",
    },
    scenarioTypes: {
      daily_pain: "日常痛点",
      acute_trigger: "急性触发",
      final_shelf_comparison: "最终货架比较",
    },
    assumptionChip: "假设",
    evidenceOpen: "证据",
    evidenceDrawerTitle: "该论断的证据",
    evidenceClose: "关闭",
    evidenceNone: "无证据链接——已标记为假设，并非引用事实。",
    siteIntentRecordsTitle: "意图 ↔ 页面匹配",
    legacyTitle: "这张地图由旧版本生成。",
    legacyHint:
      "它早于当前的证据引用图，其字段无法被诚实展示。重新生成可基于品牌知识库重建——在此之前不会伪造任何字段。",
    modelLabel: "模型",
    inventoryMissing: "生成该地图时没有可用的商品清单",
    generate: "生成地图",
    regenerate: "重新生成",
    generating: "正在生成…",
    emptyTitle: "还没有营销地图。",
    emptyHint: "从品牌知识库生成地图——用户画像与使用场景，每个论断都引用证据或标记为假设。",
    kbMissingHint: "品牌知识库尚未就绪——请先在品牌知识页面运行站点研究或上传知识库，然后再生成地图。",
    provenanceNote: (mapVersion: number, kbVersion: number) =>
      `地图 v${mapVersion}，生成自品牌知识库 v${kbVersion}——来源标记：llm_generated。`,
    provenanceLinkTitle: "打开品牌知识——知识库更新后在那里重新生成地图。",
  },

  siteIntent: {
    run: "将意图匹配到页面",
    running: "正在匹配…",
    rerun: "重新运行匹配",
    versionLabel: (version: number) => `第 ${version} 次匹配`,
    provenanceLabel: "来源",
    provenance: "generated",
    modeLabel: "模式",
    emptyHint:
      "将营销地图的搜索意图与站点盘点中的商品落地页关联。每次匹配都附带证据依据；没有匹配页面的意图会作为优化缺口如实报告，绝不强行匹配。",
    matchedPages: "匹配到的落地页",
    matchedBadge: "已匹配",
    unmatchedBadge: "暂无匹配页面",
    unmatchedTitle: "尚无匹配页面的意图",
    unmatchedSummary: (n: number) =>
      `${n} 个搜索意图没有匹配的落地页——这是真实的优化缺口，是如实的结果，绝不强行匹配。`,
    scoreLabel: "得分",
    rationaleTitle: "匹配依据",
    productAlignment: "产品契合",
    personaFit: "画像契合",
    scenarioFit: "场景契合",
    matchedIntents: "匹配到的意图",
    errorConflict: "匹配需要营销地图与商品清单同时就绪——请先生成地图并运行站点研究。",
  },

  buyerIntents: {
    title: "买家意图",
    intro: "AI 引擎视角的买家意图：谁在问、处于哪个阶段、想解决什么，以及每个意图当前的可见率。",
    unitCount: (n: number) => `${n} 个意图`,
    promptsTitle: "买家 prompts（AI 引擎看到的问题）：",
    primaryTag: "主 prompt",
    detailTitle: "买家意图详情",
    evidenceTitle: "证据链：",
    meta: (persona: string, stage: string, category: string, confidence: string) =>
      `画像：${persona} · 阶段：${stage} · 类目：${category} · 置信度：${confidence}`,
    empty: {
      title: "还没有买家意图。",
      hint: "站点研究从你自己的页面推导出意图后，这里就会出现意图条目。",
      why: "意图来自证据而非编造：必须先完成研究。在此之前，意图库如实为空。",
    },
  },

  products: {
    title: "商品与 SKU",
    intro: "哪些 SKU 可匹配哪些意图，库存如何参与匹配——Intent Match 评分请求时查询的是同一份资格数据。",
    headers: { sku: "SKU", product: "商品", intent: "映射意图", inventory: "库存", eligible: "匹配资格" },
    eligibleBadge: "可匹配",
    excludedBadge: "已排除",
    inStock: "有货",
    lowStock: "库存偏低",
    manyToManyNote: "意图 ↔ SKU 是多对多映射：一个 SKU 可承载多个意图，一个意图也可由多个 SKU 匹配。库存偏低会提前暴露，避免搜索与库存冲突。",
    intentCoverage: {
      title: "意图 ↔ 页面覆盖",
      intro: "意图列来自站点意图匹配运行，并关联意图库记录（已批准优先）。未匹配的意图如实列为覆盖缺口——绝不使用演示固定数据。",
      run: "运行意图匹配",
      headers: { intent: "意图", priority: "优先级", review: "审核", pages: "匹配页面", status: "状态" },
      statusMatched: "已匹配",
      statusUnmatched: "覆盖缺口",
      noRun: "尚未运行意图匹配——先完成产品清单与营销地图。",
      emptyLibrary: "意图库还没有记录——先生成意图库。",
      viewRecord: "查看详情",
      gapsTitle: "覆盖缺口",
      gapsNote: (n: number) => `${n} 个意图还没有匹配到任何页面`,
    },
    inventory: {
      title: "商品落地页",
      intro:
        "由站点研究发现：通过站点地图与站内链接找到店铺的商品页——绝不靠 URL 模式猜测。分类附带证据；证据不足的页面保持“不确定”。",
      run: "运行站点研究",
      running: "正在抓取…",
      rerun: "重新运行站点研究",
      empty: {
        title: "还没有商品清单。",
        hint: "运行站点研究，抓取店铺并盘点其商品落地页。",
        why: "抓取真正运行之前，这里不会列出任何内容——列表为空只表示尚未研究，绝不表示商品数为零。",
      },
      headers: { url: "页面", title: "标题", classification: "分类", evidence: "证据" },
      platformLabel: "平台",
      versionLabel: (version: number) => `第 ${version} 次运行`,
      provenanceLabel: "来源",
      crawlMeasured: "crawl_measured（实测）",
      heuristic: "heuristic（启发）",
      classification: {
        productLandingPage: "商品落地页",
        likelyProduct: "疑似商品页",
        collectionOrOther: "集合页或其他",
        uncertain: "不确定",
      },
    },
  },

  attribution: {
    title: "意图归因——Intent Yield · Demand Gap · Channel Quality",
    intro:
      "意图如何连接流量与订单——不重建现有工具（GA4、Shopify 报表）已覆盖的单指标分析。实测锚点来自 Shopify 订单账本；需求是估计值，并按估计标注。",
    yield: {
      title: "Intent Yield——订单 × 意图",
      desc: "测量窗口内哪些意图带来多少订单。销售额来自 Shopify 订单账本（实测）；退款冲抵毛额而非隐藏它。",
      headers: { intent: "意图", orders: "订单数", gross: "毛销售额", refunded: "退款", net: "净销售额", share: "占归因订单比" },
      empty: { title: "还没有归因订单。", hint: "佣金账本条目把订单与意图关联后，Intent Yield 就会填充。" },
    },
    demandGap: {
      title: "Demand Gap——流量 × 意图",
      desc: "估计的市场需求对比实测可见率。需求只是估计档位——绝不编造搜索量。",
      headers: { intent: "意图", demand: "需求（估计档位）", visibility: "可见率", gap: "缺口", bucket: "缺口分型" },
      notMeasuredTier: "未实测——不编造档位",
      empty: { title: "还没有需求对比。", hint: "意图带上可见率测量后，Demand Gap 就会出现。" },
    },
    channelQuality: {
      title: "Channel Quality——流量 × 订单",
      desc: "流量在哪里变成订单，哪些渠道承载高意图会话。",
      headers: { channel: "渠道", sessions: "会话", orders: "订单数", cvr: "转化率", net: "净销售额" },
      sessionsUnknown: "该数据未埋点",
      cvrUnknown: "——（会话未知）",
      empty: { title: "还没有渠道数据。", hint: "订单带上渠道归因依据后，Channel Quality 就会出现。" },
    },
    funnel: {
      title: "每意图 D → T → O 漏斗",
      desc: "每意图的需求 → 流量 → 订单。数值化覆盖需要数值化需求估计，本产品刻意不编造——如实展示保留状态。",
      headers: { intent: "意图", demand: "D（估计需求档位）", traffic: "T（实测会话）", orders: "O（归因订单）", coverage: "覆盖" },
      estimatedTier: (tier: string) => `${tier}（估计）`,
      empty: { title: "还没有漏斗行。", hint: "意图带上需求与流量数据后，漏斗就会出现。" },
    },
    opportunity: {
      title: "Opportunity Score 排序",
      allEstimated: "本表每个分数都是估计值",
      desc: "每意图的预期增量收入，用于排优先级。是估计值，不是账本事实。",
      headers: { intent: "意图", score: "Opportunity Score", derived: "推导方式" },
      withheld: "已保留——该意图不可测",
      empty: { title: "还没有机会分。", hint: "需求缺口与归因佣金存在后，Opportunity Score 就会对意图排序。" },
    },
    buckets: {
      revenue_expansion: "收入扩张（缺口 ≥ 50%）",
      market_expansion: "市场扩张（缺口 30–49%）",
      healthy: "健康",
      not_measured: "未实测",
    },
  },

  audit: {
    title: "落地页审计",
    intro: "意图系统的现状与下一步要修什么——每条建议都指名意图条目；就绪分是启发式，绝非效果保证。",
    hub: {
      cards: {
        readiness: {
          title: "意图就绪",
          desc: "落地页审计列表——每个意图的就绪分、状态与提升倍数——以及指名意图条目的 P0/P1/P2 修复建议。",
        },
        billing: {
          title: "效果计费",
          desc: "免费安装，只为效果付费：Track A 订单归因佣金锁定在 5–20% 区间；Track B 为第二阶段占位。",
        },
      },
    },
    readiness: {
      title: "落地页审计",
      headers: { intent: "意图", score: "分数", status: "状态", uplift: "可读性提升", action: "操作" },
      viewDetails: "查看详情",
      states: { ready: "已部署", needs_measurement: "待测量", pending_review: "待审核" },
      empty: {
        title: "还没有已审计意图。",
        hint: "落地页审计按生效意图运行，为每个页面能否承接该意图打分。",
        why: "意图条目生效且落地页被爬取后才会出现审计行。草稿与待审核意图暂不审计。",
      },
    },
    recommendations: {
      title: "具体要修什么",
      empty: {
        title: "没有待处理建议。",
        hint: "每个意图条目都已完成审核与测量。",
        why: "建议按意图条目规则触发。当前没有触发的规则——不是审计没有运行。",
      },
    },
    billing: {
      title: "效果计费",
      intro: "免费安装，只为效果付费。Track A 按归因订单计提、费率锁定在 5–20% 区间；Track B 仅在基线验证后计提。",
      headers: { track: "计费轨", model: "模式", rate: "费率", gross: "毛额", refunds: "退款冲抵", net: "净额" },
      trackA: "Track A——订单归因佣金",
      trackB: "Track B——广告优化效果费",
      tiered: "分层",
      detailNote: "逐笔计费明细在 设置 ▸ 账单 与 意图匹配 ▸ 订单与佣金。",
      stubReason: "Track B（广告优化效果费）仅在基线验证后计提；目前是第二阶段占位，没有任何账单条目。",
    },
  },

  match: {
    title: "意图 → 页面",
    intro: "买家的 AI 提问如何变成商品页：场景与信号经硬过滤到匹配分，商品卡卖点来自意图库的证据链。",
    hub: {
      title: "意图匹配",
      cards: {
        replays: {
          title: "意图 → 页面",
          desc: "匹配请求回放：场景与信号经硬过滤到匹配分，商品卡预览的卖点来自意图库的证据链。",
        },
        affiliateVisit: {
          title: "联盟访问",
          desc: "意图匹配带来的外部联盟流量——按渠道、伙伴与意图拆分，通过追踪号与订单关联。",
        },
        channels: {
          title: "渠道",
          desc: "哪些意图匹配渠道可以向你的意图页导流：Play 与 Ads 渠道、伙伴白名单、市场/类目范围。",
        },
      },
    },
    headers: { scenario: "场景（买家的 AI 提问）", signals: "信号", filter: "硬过滤", score: "match_score", card: "商品卡预览" },
    excludedBeforeScoring: "评分前已被排除",
    empty: {
      title: "还没有匹配回放。",
      hint: "匹配 worker 处理 AI 引擎请求后，回放会出现在这里。",
      why: "回放链路依赖匹配 worker 的请求日志，第一阶段尚未接入——当前行是带标记的演示固定数据。",
    },
  },

  channels: {
    title: "渠道",
    intro: "哪些意图匹配渠道可以向你的意图页导流：Play 与 Ads 渠道、伙伴白名单、市场/类目范围。",
    switches: { title: "渠道开关", stateNote: "第一阶段渠道状态只读展示——渠道启停随渠道写入器上线。", headers: { channel: "渠道", state: "状态", partner: "伙伴" }, enabled: "已启用" },
    whitelist: {
      title: "伙伴白名单与范围",
      body: "伙伴只能按渠道加入白名单，市场/类目范围约束可匹配的请求。任何伙伴上线前，披露文案强制预览。",
    },
    byChannel: "按渠道的访问与订单",
    byPartner: "按伙伴的访问与订单",
    emptyWindow: "该窗口内没有联盟流量记录。",
    headers: { visits: "访问", orders: "订单" },
  },

  affiliateVisit: {
    title: "联盟访问",
    howItWorks:
      "工作方式：意图匹配的渠道与伙伴向你的意图页导流。本页展示到访了多少次、来自哪里、落在哪些意图页、以及每次访问如何关联订单。",
    sessionsNote: "会话来自联盟侧追踪，与 UTM / click-id / referrer 参数拼接。",
    visits: {
      title: "按渠道 / 伙伴 / 意图的联盟访问",
      empty: "还没有联盟访问——意图匹配渠道向意图页导流后，访问会落到这里。",
      headers: { visit: "访问", channel: "渠道", partner: "伙伴", tracking: "追踪号", landed: "落地意图", order: "订单", landedAt: "落地时间" },
      noIntentPage: "无意图页",
      noOrderYet: "尚无订单——去诊断",
      joinNote: "访问 → 订单 → 佣金：每行访问都通过追踪号与佣金页关联。",
      joinLink: "打开佣金账本",
    },
    settlement: {
      withheldTitle: "结算——已保留",
      withheldBody: (reason: string) => `该数据不展示结算：${reason}`,
      withheldNote: "结算只对服务商实测数据计算——用模拟会话算出的数字是虚构。佣金页仍展示账本并标注数据模式。",
      title: "按追踪号结算",
      headers: { code: "追踪号", gross: "毛额", refunds: "退款", net: "净额" },
    },
  },

  commission: {
    title: "订单与佣金",
    promise: "每笔佣金都可对应到具体订单号，并与 Shopify 核对。",
    promiseNote: "计费基数为净销售额（订单金额减退款），费率分层 5–20%——免费安装，只为效果付费。",
    billingSummaryTitle: "账单汇总",
    statAllOrders: "全部归属订单",
    statChannels: (channels: string) => `渠道（${channels}）`,
    statNet: "已计提佣金净额",
    statRefunds: "退款冲抵（自动抵扣）",
    ledgerTitle: "逐单佣金账本",
    filter: {
      searchLabel: "搜索订单号",
      searchPlaceholder: "订单号…",
      dateRangeLabel: "订单日期范围",
      sinceCommissionStarted: "订单日期：自计佣开始",
      statusLabel: "状态",
      all: "状态：全部",
      attributionLabel: "归因渠道",
      allChannels: "归因：全部渠道",
      export: "导出 CSV",
    },
    headers: {
      order: "订单",
      orderDate: "订单日期",
      billedPeriod: "计费周期",
      attribution: "归因",
      orderTotal: "订单金额",
      rate: "费率",
      billedCommission: "计提佣金（USD）",
      status: "状态",
      details: "明细",
    },
    noIntent: "无意图",
    noTracking: "无追踪号",
    grossOffsets: (gross: string, offsets: string) => `（毛额 ${gross} − 冲抵 ${offsets}）`,
    empty: {
      title: "还没有归属订单——不会产生任何计费。",
      hint: "订单经账本归属后，才会逐单出现佣金。",
      why: "计费行来自账本条目与归属订单的关联。若联盟流量在来但订单没有，意图归因 ▸ 渠道质量会诊断流失；未归属订单绝不计费。",
    },
    noMatch: {
      title: "没有符合筛选条件的订单。",
      hint: "放宽搜索、状态或渠道筛选即可看到其余账本。",
      why: "账本中存在当前筛选组合之外的订单——清除一个筛选即可扩大视图。",
    },
    statusNote: (unbilled: number) =>
      `状态机：待确认 → 已确认 → 已退款。退款逐单冲回——账本绝不破坏性修改。${unbilled} 笔未归属订单绝不计费。`,
    entries: "明细",
  },

  pageTypes: {
    products: "商品页",
    collections: "系列页",
    blog: "博客页",
    home: "首页",
  },

  aiTraffic: {
    title: "意图流量",
    intro:
      "AI 引擎如何在你店内移动：爬取覆盖、按页面类型的访问，以及按平台或页面分类的趋势。第一阶段渲染模拟爬虫数据——实时爬虫访问尚未接入，每个版块均明确标注。",
    guardrail: "仅访问份额——绝不是转化或收入预测。",
    coverageTitle: "AI 爬取覆盖",
    coverageHeadline: (collected: number, total: number) => `AI 已收集 ${collected} / ${total} 个页面`,
    coverageByTypeTitle: "已收集 / 总数——按页面类型",
    coverageRow: (collected: number, total: number) => `${collected}/${total}`,
    byTypeTitle: "按页面类型的 AI 流量",
    visitsLabel: "AI 访问",
    shareLabel: (pct: number) => `${pct}%`,
    trendTitle: "AI 流量趋势",
    byPlatform: "按平台",
    byCategory: "按分类",
    platforms: {
      claude: "Claude",
      chatgpt: "ChatGPT",
      perplexity: "Perplexity",
      others: "其他",
    },
    topPagesTitle: "AI 访问前 10 页面",
    topPagesHeaders: { page: "页面", type: "页面类型", visits: "AI 访问", share: "访问份额" },
  },

  plan: {
    title: "方案",
    intro: "你付什么、如何计算，以及到哪里核对每一笔费用。",
    headline: "意图页面佣金",
    payWhen: "只有当归属订单真正落地时你才付费",
    monthlyFeeLabel: "月费",
    billingCycleTitle: "当前计费周期",
    billingCycle: (start: string, end: string) => `${start} – ${end}`,
    manageButton: "在 Shopify 中管理方案",
    rulesLink: "查看佣金规则详情",
    checklist: {
      noMonthlyFee: "无月费",
      rateBand: "归属订单价值的 5–20%，按商品分类（锁定区间）",
      refundsCredited: "退款订单自动冲抵",
    },
    ratesTitle: "按商品分类查看佣金费率",
    ratesExpand: "费率详情",
    rateBandRow: "锁定区间：归属订单价值的 5–20%，按商品分类——绝不出区间。",
    rateBaseRow: "计费基数：每单净销售额（毛额减退款），与 Shopify 对账。",
    ratesNote:
      "分类费率随合作渠道上线在锁定区间内分配。计费引擎尚未配置“前 N 单免费”减免——若将来配置，本页会在此给出实际数值。",
    growthKicker: "从 AI 发现到结账",
    growthHeadline: "把 AI 发现变成更多订单",
    growthBandTitle: "IntentVisible 为你的增长做什么",
    growthSteps: [
      "AI 发现你的商品",
      "购物者访问你的店铺",
      "归属订单被记录",
    ],
    exampleChartTitle: "意图页面归因订单",
    exampleBadge: "示例",
  },

  settings: {
    title: "设置",
    intro: "语言、连接、账单与卸载——插件的全局配置。",
    language: {
      title: "语言",
      body: "整个插件界面以所选语言渲染。默认英文；选择会保存在本设备与店铺设置中。",
      en: "English",
      zh: "中文",
      pickerLabel: "插件语言",
    },
    market: {
      title: "目标市场",
      body: "每次生成（营销地图、意图库、提示词）所针对的国家与语言。未设置时回退到美区/英文——回退会记录日志，绝不静默。",
      countryLabel: "国家代码（ISO 3166-1，如 US、AU、DE）",
      languageLabel: "语言代码（ISO 639-1，如 en、de）",
      save: "保存市场",
      clear: "清除",
      saved: "市场已保存——下一次生成将面向 {country}/{language}。",
      cleared: "市场已清除——在设置之前，生成将回退到 US/en。",
      current: (country: string | null, language: string | null) =>
        country !== null && language !== null ? `已配置：${country}/${language}` : "未配置——生成将回退到 US/en。",
    },
    links: {
      integrations: "Shopify、Nango 与 treg.to 的连接状态——每个连接各能看到什么。",
      billing: "费率、对账窗口与账单计划汇总。",
      uninstall: "卸载与数据删除承诺，以及各项数据何时删除。",
    },
    openCta: "打开",
    permissions: {
      title: "已安装权限",
      body: "插件默认只申请只读权限，从不申请主题写入或客户数据。每项权限都在安装时逐条说明，并在此处列出。",
    },
  },

  integrations: {
    title: "集成连接",
    intro: "IntentVisible 连接了什么、每个连接各被允许看到什么。商家私有数据只走授权连接器；公共情报是独立的按次付费通道。",
    shopify: {
      title: "Shopify",
      connected: "已连接",
      body: "Shopify 店铺连接提供订单账本——全系统的实测锚点——以及 Web Pixel 事件流。权限以只读起步，每一项都在安装时说明。",
    },
    nango: {
      title: "Nango——私有分析与广告连接",
      badge: "第二阶段占位",
      body: "GA4、Meta、Google、TikTok Ads 的授权将经 Nango（nango.proxy()）路由：你的私有数据与授权范围内的操作在那里加密、按租户隔离地流转。第一阶段尚不可连接——没有线上 OAuth。",
    },
    treg: {
      title: "treg.to——公共市场情报",
      badge: "开发者密钥 · 按次计费",
      body: "公共市场情报调用按次计入我们的开发者密钥——你无需为此付费，你的任何私有数据也绝不经过 treg.to。第一阶段未启用。",
    },
  },

  intentDetail: {
    title: "购买意图详情",
    evidenceChain: "证据链",
    fields: { persona: "人群", stage: "阶段", category: "类目", confidence: "置信度" },
    chain: {
      map: (id: string, version: number) => `营销地图 ${id}（v${version}）——生成本条记录所依据的锚定模型`,
      mapNote: (note: string) => note,
      persona: "建模中的人群",
      scenario: "建模中的场景",
      prompts: "买家 prompts",
      landingUrls: "落地页",
      noLandingUrls: "尚无匹配页面——这是覆盖缺口，绝不编造 URL",
      evidence: "页面证据",
      audit: "版本历史",
    },
    funnel: {
      title: "按漏斗阶段分组的买家 prompts",
      category_discovery: "品类发现",
      use_case_scenario: "使用场景",
      head_to_head_comparison: "产品对比",
      trust_support_purchase_validation: "信任与购买验证",
      branded: "含品牌",
    },
    edit: {
      title: "编辑记录",
      intentName: "意图名称",
      painPoint: "痛点",
      promptText: (n: number) => `Prompt ${n}`,
      angle: "建议内容角度",
      requiredProof: "必备证明",
      recommendedCta: "建议 CTA",
      reviewStatus: "审核状态",
      save: "保存修改",
      saving: "保存中…",
      cancel: "取消",
      saved: "已保存——修改已记入版本历史，重新生成时会保留。",
      error: (detail: string) => `修改被拒绝：${detail}`,
    },
    audit: {
      version: (from: number, to: number) => `v${from} → v${to}`,
      merchant_patch: "商家修改",
      regeneration: "重新生成（保留商家修改）",
      initial_generation: "首次生成",
      import: "导入",
      // FIX-10: one human sentence per audit changeSource — the version
      // history renders these instead of the raw patch JSON. Unknown
      // sources fall back to their machine name on the page.
      sentence: {
        merchant_edit: (fields: string) => `商家修改了${fields}。`,
        regeneration: () => "从品牌知识库重新生成——内容字段已刷新；商家修改已保留。",
        regeneration_retired: () => "已退役——重新生成不再产出该意图；其历史记录仍可查看。",
        demand_enrichment: (runId: string) => `搜索需求来自关键词扩展运行 ${runId}。`,
        prompt_generation: (model: string) => `买家 prompts 由模型 ${model} 生成。`,
        site_intent_match: (runId: string) => `落地页来自站点意图匹配运行 ${runId}。`,
        visibility_run: (runId: string) => `可见率来自监测运行 ${runId}。`,
        rescore: () => "优先级基于已存储的搜索需求、契合度与可见率重新计算。",
      },
    },
    review: { draft: "草稿", approved: "已批准", rejected: "已驳回", retired: "已退役" },
  },

  libraryReport: {
    filters: { stage: "阶段", category: "类目", persona: "人群", priority: "优先级", reviewStatus: "审核状态", all: "全部" },
    columns: {
      intent: "意图",
      stage: "阶段",
      category: "类目",
      priority: "优先级",
      volume: "月搜索量",
      visibility: "可见率",
      landingPage: "落地页",
      reviewStatus: "审核",
    },
    notMeasured: "未测量",
    unscored: (reason: string) => `未评分——${reason}`,
    unscoredReasons: { volume_not_measured: "搜索量未测量", gap_not_measured: "可见率缺口未测量", fit_not_estimated: "契合度未估算" },
    landingCovered: "✓ 已覆盖",
    landingGap: "缺口",
    bulk: {
      selected: (n: number) => `已选 ${n} 条`,
      approve: "批准所选",
      reject: "驳回所选",
      working: "提交中…",
      error: (detail: string) => `批量更新失败：${detail}`,
    },
    review: { draft: "草稿", approved: "已批准", rejected: "已驳回", retired: "已退役" },
    merchantEdited: "已编辑",
    regenerate: "重新生成意图库",
    regenerating: "重新生成中…",
    rescore: "重新计算优先级",
    rescoring: "重新计算中…",
    rescored: (written: number) => `优先级已重新计算——更新 ${written} 条记录`,
    rescoreError: (detail: string) => `重新计算失败：${detail}`,
    failedStep: (step: string, reason: string) => `生成在 ${step} 阶段失败（${reason}）。`,
    empty: {
      title: "还没有意图库。",
      body: "从你的品牌知识库和产品清单生成意图库：人群、场景、买家原声 prompts 和实测搜索需求——每条记录都携带证据。",
      cta: "生成你的意图库",
      generating: "正在生成你的意图库…",
      recordsWritten: (n: number) => `已写入 ${n} 条记录`,
      failed: "生成失败",
      retry: "重试",
    },
  },
  billing: {
    title: "账单",
    intro: "免费安装，只为效果付费。费率与对账窗口在这里常驻可见——账单没有任何黑箱。",
    planTitle: "计划",
    planName: "第一阶段——免费安装",
    planNote: "无固定费、无订阅",
    planSummary:
      "Track A（订单归因佣金）在伙伴渠道上线后，按归因订单以锁定的 5–20% 区间计提——逐单账本见订单与佣金页。Track B 保持第二阶段灰度；只对经基线验证的效果计费。",
    trackA: {
      title: "Track A——订单归因佣金",
      band: (min: string, max: string) => `${min}–${max}%（按类目 / 伙伴等级分层）`,
      headers: { band: "费率区间", gross: "佣金毛额", refunds: "退款冲抵", net: "计提净额" },
      basisNote: "计费基数：净销售额，绝不按整单毛额。逐单账本——带订单可追溯承诺——在 意图匹配 ▸ 订单与佣金。",
    },
    trackB: {
      title: "Track B——广告优化效果费",
      badge: "第二阶段占位",
      body: "效果费只在存在已验证基线后计提（pre-period 窗口，或商家接受的 holdout 对照）。首个效果费产生之前，基线方法会公布在这里。",
    },
  },

  uninstall: {
    title: "卸载与数据删除",
    promiseTitle: "卸载不留残余代码或数据。",
    promiseBody: "这是一项长期产品承诺：不改主题、不注入脚本、不改写 canonical、几周后也没有\"可恢复\"副本。",
    deletedTitle: "删除什么、何时删除",
    deleted: [
      { heading: "卸载立即生效：", body: "插件停止响应；你店铺的结构化层与 llms.txt 发布一并停用。" },
      { heading: "30 天内：", body: "Web Pixel 事件数据、身份缝合记录与衍生报告从我们的系统删除。" },
      { heading: "绝不残留：", body: "主题里没有我们的代码——结构化层就在你店铺已有的 URL 上，模板里没有任何需要清理的东西。" },
    ],
    neverHadTitle: "我们从未拿过的数据",
    neverHadBody: "客户联系方式、店主凭证、主题写权限、订单导出存档——第一阶段只读权限从未收集过这些，卸载也就不存在删不掉的问题。",
  },

  adOptimization: {
    title: "广告优化",
    intro: "广告诊断、Conversions API 回传与一键预算操作将在第二阶段、商家授权的广告账户经 Nango（nango.proxy()）连通后到来。这里没有任何已启用的东西——也没有任何东西假装已启用。",
    roas: {
      title: "渠道 ROAS 对齐",
      badge: "第二阶段——需经 Nango 的广告花费",
      body: "平台自报 ROAS vs 真实多触点 ROAS vs GA4 校准覆盖率——待真实广告花费经授权连接器流入后计算。平台自报数字永远与 Shopify 账本对照展示，绝不直接采信。",
    },
    capi: {
      title: "CAPI 服务端回传",
      badge: "第二阶段",
      body: "第一方意图事件（加购、发起结账、高客单价订单）连同点击 ID，经 Conversions API 回传 Meta / Google / TikTok——先过政策与法务走查。",
    },
    execution: {
      title: "一键执行",
      badge: "第二阶段——单独写权限",
      body: "每个 campaign 行旁的\"暂停 / 预算 ±\"操作，经 Nango 在商家授权范围内执行——这是单独一项权限，连接时说明。",
    },
  },

  aiInsights: {
    title: "AI 洞察",
    intro: "每周三条白话诊断——收入漏点、意图流失或搜索缺口——各带数据窗口，第二阶段起每条背后有可执行动作。",
    weekly: {
      title: "本周诊断",
      badge: "第二阶段——ai_insights 尚未生成",
      body: "诊断任务在实测归因数据上运行后，每周诊断开始生成。届时每条洞察都带生成时间、数据窗口，以及执行按钮将应用的确切 campaign 参数。",
    },
  },

  simLabels: {
    platformDistribution: "平台分布",
    trend: "趋势",
    demoDates: "演示日期",
    demoTotals: "演示金额",
    cadence: "节奏状态",
    skuMappings: "SKU 映射（固定数据）",
    channelState: "通道状态",
    matchTrace: "匹配回放（固定数据）",
    demoUplift: "演示提升值",
    reauditDelta: "复检差值",
    loadingIntents: "买家意图",
    loadingChannelSplits: "通道拆分",
    loadingAffiliateVisits: "联盟访问",
    loadingAudit: "意图审计",
    loadingIntent: "该意图",
    loadingAttribution: "归因模型",
    crawlCoverage: "爬取覆盖（固定数据）",
    visitsByType: "按页面类型访问（固定数据）",
    visitTrend: "访问趋势（固定数据）",
    topPages: "热门页面（固定数据）",
    monitoredPages: "监控落地页（固定数据）",
    exampleChart: "示例图表——非你的数据",
  },

  blindSpots: {
    library: [
      "本页卡片上的指标与趋势图为演示数据——实时意图计数在各子页面渲染。",
      "关联模型只读取安装范围内数据，不存在安装前历史。",
    ],
    settings: [
      "除 Shopify 外的连接状态均为第二阶段占位——第一阶段没有线上 OAuth 流程。",
    ],
    overview: [
      "Web Pixel 事件自安装日起记录——没有安装前的行为历史。",
      "无 UTM / 点击 ID 的暗社交与口碑流量、以及自然搜索关键词，第一阶段不可见。",
      "广告花费是第二阶段连接——商家授权广告账户前没有 ROAS 数字。",
    ],
    audit: [
      "就绪分是启发式——按此标注呈现，绝不作为转化预测。",
      "真实广告花费与平台自报指标在第二阶段经授权连接器到来。",
    ],
    attribution: [
      "Web Pixel 自安装日起记录——没有安装前的行为历史。",
      "需求估计是估计档位，不是实测搜索量。",
    ],
    commission: [
      "佣金总额只覆盖归属订单——没有归因依据的订单绝不计费。",
      "订单日期与金额是带模拟标记的演示值；只有计提佣金金额是实测。",
    ],
    intents: [
      "可见率只对已开启监控的意图测量——条目在其监控运行前按 not_measured 展示。",
      "绝不编造搜索量；需求只以估计档位出现在意图归因页。",
    ],
    match: [
      "匹配回放是演示固定数据——线上匹配 worker 尚未持久化请求链路。",
      "商品卡文案来自意图库证据链，不来自广告话术。",
    ],
    channels: [
      "渠道拆分只覆盖带联盟标记的流量——暗社交与自然推荐第一阶段不可见。",
      "渠道启停在此只读，待渠道写入器上线。",
    ],
    affiliateVisit: [
      "联盟访问来自伙伴侧追踪——无追踪参数的暗社交流量不可见。",
      "爬虫级覆盖是第二阶段课题；第一阶段只统计来源会话。",
    ],
    brandKnowledge: [
      "生成只读取公开页面与安装范围内数据；绝不读取客户数据。",
      "失败任务是终态且类型化——界面绝不渲染证据不支撑的知识库。上传正是为了带入你自己核实过的内容。",
    ],
    marketingMap: [
      "地图由品牌知识库推导；知识库无法支撑的画像、场景与意图字段为第一阶段模拟值，绝非实测。",
      "新地图版本绝不自动发布——重新生成的意图先进入审核，之后才会上线。",
    ],
    products: [
      "映射行是带标记的固定数据——线上目录同步在仪表盘 Shopify 页渲染。",
      "资格开关在此只读，待映射写入器上线。",
    ],
    integrations: [
      "连接状态仅反映第一阶段——Nango 与 treg.to 卡片在第二阶段激活。",
      "权限清单展示每个连接能读什么；安装范围之外的任何读取都不会发生。",
    ],
    billing: [
      "第一阶段账单总额只覆盖归属订单——未归属订单绝不计费。",
      "按类目 / 伙伴等级的分层归属尚未定稿（设计待确认 #4）。",
    ],
    uninstall: [
      "删除时间线反映第一阶段数据清单（pixel 事件、账本关联、报告）。",
      "卸载之外的数据删除请求走插件隐私页中的隐私路径。",
    ],
    adOptimization: [
      "第一阶段没有广告花费数据——三个版块都显式停用而非模拟。",
      "升级卡片在意图归因页内；连接可选，绝不强制。",
    ],
    aiInsights: [
      "第一阶段还没有 LLM 诊断——本页展示诚实的空态而非套话建议。",
      "洞察生成绝不编造测量；每条洞察都引用其数据窗口与来源标签。",
    ],
    aiTraffic: [
      "第一阶段爬虫访问数据尚未上线——本页每个版块渲染的是带标注的固定数据，绝非实测。",
      "AI 访问仅为访问份额：本页任何内容都不预测转化或收入。",
    ],
    plan: [
      "示例归因订单图表仅为示意，已标注“示例”——不是你店铺的数据。",
      "计费引擎锁定的 5–20% 区间是唯一费率承诺；分类费率分配尚未最终确定。",
    ],
  },
};

export const DICTIONARIES: Record<Locale, Dictionary> = { en, zh };

export function dictionaryFor(locale: Locale): Dictionary {
  return DICTIONARIES[locale];
}
