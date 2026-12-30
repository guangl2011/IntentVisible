"use client";

import { intentLabel } from "../../../../lib/plugin/insights";
import { useT } from "../../../../lib/plugin/i18n/locale";
import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type {
  AuditProvenance,
  AuditSectionStatus,
  SiteAuditActionCard,
  SiteAuditBrandRow,
  SiteAuditPersona,
  SiteAuditReport,
  SiteAuditTopicsSection,
} from "../../../../lib/plugin/types";

/**
 * Site Audit report view (task todo_k5QzZwrY deliverable 3): renders the
 * §00–§11 GEO audit report the /v1/plugin/site-audit route serves, in the
 * uploaded standard format skill's structure. Every section carries its
 * provenance badge; a section without data renders its explicit no_data
 * state — never zeros in place of a measurement that does not exist.
 * All labels come from the active locale's dictionary (zh section titles
 * are the report spec's original Chinese headings).
 */

/** Percent with one decimal, or the dash placeholder for a missing value. */
export function fmtPct(value: number | null, digits = 1): string {
  return value === null ? "—" : `${value.toFixed(digits)}%`;
}

/** The localized label for a provenance value. Pure in provenance. */
function provLabel(provenance: AuditProvenance, t: Dictionary): string {
  return t.siteAudit.provenanceLabels[provenance];
}

function NoDataChip({ note }: { note?: string }) {
  const t = useT();
  return (
    <span className="iv-chip iv-chip-nodata" title={note}>
      {t.siteAudit.badgeNoData}
    </span>
  );
}

function Section({
  num,
  status,
  provenance,
  note,
  children,
}: {
  num: string;
  status: AuditSectionStatus;
  provenance: AuditProvenance;
  note?: string;
  children?: React.ReactNode;
}) {
  const t = useT();
  const title = t.siteAudit.sections[`s${num}` as keyof typeof t.siteAudit.sections];
  return (
    <section className="iv-card iv-sa-section" data-testid={`sa-section-${num}`} data-status={status}>
      <header className="iv-sa-section-head">
        <h2>
          §{num} {title}
        </h2>
        <span className="iv-chip iv-chip-prov">{provLabel(provenance, t)}</span>
        <span className={`iv-chip ${status === "ok" ? "iv-chip-ok" : "iv-chip-nodata"}`}>
          {status === "ok" ? t.siteAudit.badgeOk : t.siteAudit.badgeNoData}
        </span>
      </header>
      {note ? <p className="iv-sa-nodata-note">{note}</p> : null}
      {status === "ok" ? children : null}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="iv-stat-tile">
      <div className="iv-stat-label">{label}</div>
      <div className="iv-stat-value">{value}</div>
      {hint ? <div className="iv-stat-hint">{hint}</div> : null}
    </div>
  );
}

function windowLabel(start: string | null, end: string | null): string {
  if (start === null || end === null) return "—";
  return `${start.slice(0, 10)} – ${end.slice(0, 10)}`;
}

function Cover({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.cover;
  return (
    <Section num="00" status={s.status} provenance={s.provenance} note={s.status === "no_data" ? t.siteAudit.cover.noDataIntro : undefined}>
      <div className="iv-sa-tiles">
        <Stat label={t.siteAudit.cover.brandLabel} value={s.brand ?? "—"} />
        <Stat
          label={t.siteAudit.cover.marketLabel}
          value={s.market ?? t.siteAudit.cover.marketNoData}
        />
        <Stat label={t.siteAudit.cover.roundLabel} value={s.round_label ?? "—"} />
        <Stat label={t.siteAudit.cover.windowLabel} value={windowLabel(s.window_start, s.window_end)} />
        <Stat
          label={t.siteAudit.cover.platformLabel}
          value={s.engines.map((engine) => t.siteAudit.engineNames[engine as keyof typeof t.siteAudit.engineNames] ?? engine).join(", ")}
        />
        <Stat label={t.siteAudit.cover.sampleLabel} value={s.sample_replies ?? "—"} />
        <Stat label={t.siteAudit.cover.modeLabel} value={s.data_mode ?? "—"} />
      </div>
    </Section>
  );
}

function BigValue({ label, value, suffix }: { label: string; value: number | null; suffix?: string }) {
  return (
    <div className="iv-sa-bigvalue">
      <div className="iv-sa-bigvalue-label">{label}</div>
      <div className="iv-sa-bigvalue-number">
        {value === null ? "—" : value.toFixed(1)}
        <span className="iv-sa-bigvalue-suffix">{suffix}</span>
      </div>
    </div>
  );
}

function ExecutiveSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.executive;
  return (
    <Section num="01" status={s.status} provenance={s.provenance}>
      <div className="iv-sa-exec">
        <BigValue label={t.siteAudit.executive.bigValueLabel} value={s.overall_visibility_pct} suffix="%" />
        <div className="iv-sa-tiles">
          <Stat
            label={t.siteAudit.executive.rankLabel}
            value={
              s.market_rank === null || s.brand_count === null
                ? "—"
                : t.siteAudit.executive.rankValue(s.market_rank, s.brand_count)
            }
          />
          <Stat label={t.siteAudit.executive.competitorsLabel} value={s.competitor_count === null ? "—" : String(s.competitor_count)} />
          <Stat
            label={t.siteAudit.executive.gapLabel}
            value={s.leader_gap_pp === null ? "—" : s.leader_gap_pp <= 0 ? t.siteAudit.executive.leading : `−${s.leader_gap_pp.toFixed(1)} pp`}
          />
          <Stat
            label={t.siteAudit.executive.sentimentLabel}
            value={s.sentiment_index === null ? "—" : `${s.sentiment_index.toFixed(0)}/100`}
          />
        </div>
      </div>
      <div className="iv-sa-tiles iv-sa-strip">
        <Stat label={t.siteAudit.executive.promptsLabel} value={s.prompt_count === null ? "—" : String(s.prompt_count)} />
        <Stat label={t.siteAudit.executive.answersLabel} value={s.answer_count === null ? "—" : String(s.answer_count)} />
        <Stat
          label={t.siteAudit.executive.domainsLabel}
          value={s.distinct_citation_domains === null ? "—" : String(s.distinct_citation_domains)}
        />
      </div>
    </Section>
  );
}

function ScopeSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.scope;
  return (
    <Section num="02" status={s.status} provenance={s.provenance} note={s.note ?? undefined}>
      <div className="iv-sa-tiles">
        <Stat
          label={t.siteAudit.scope.optimizationUnitsLabel}
          value={t.siteAudit.scope.optimizationUnitsNoData}
        />
        <Stat label={t.siteAudit.scope.promptsLabel} value={s.tracked_prompt_count === null ? "—" : String(s.tracked_prompt_count)} />
        <Stat label={t.siteAudit.scope.platformsLabel} value={s.platform_count === null ? "—" : String(s.platform_count)} />
        <Stat label={t.siteAudit.scope.topicsLabel} value={s.topic_count === null ? "—" : String(s.topic_count)} />
      </div>
    </Section>
  );
}

function MarketContextSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.marketContext;
  return <Section num="03" status={s.status} provenance={s.provenance} note={t.siteAudit.marketContext.noDataNote} />;
}

function PersonaCard({ persona }: { persona: SiteAuditPersona }) {
  const t = useT();
  return (
    <div className="iv-card iv-sa-persona">
      <h3>{persona.name}</h3>
      <dl>
        <dt>{t.siteAudit.personas.coreRoleLabel}</dt>
        <dd>{persona.core_role}</dd>
        {persona.anxiety ? (
          <>
            <dt>{t.siteAudit.personas.anxietyLabel}</dt>
            <dd>{persona.anxiety}</dd>
          </>
        ) : null}
        {persona.price_sensitivity ? (
          <>
            <dt>{t.siteAudit.personas.priceLabel}</dt>
            <dd>{persona.price_sensitivity}</dd>
          </>
        ) : null}
        <dt>{t.siteAudit.personas.ageLabel}</dt>
        <dd>
          <NoDataChip note={t.siteAudit.personas.ageNoData} />
        </dd>
        <dt>{t.siteAudit.personas.opportunityLabel}</dt>
        <dd>
          <NoDataChip note={t.siteAudit.personas.opportunityNoData} />
        </dd>
      </dl>
      <p className="iv-sa-persona-prompts">
        {t.siteAudit.personas.promptsLabel}
        {persona.example_prompts.map((prompt) => (
          <span key={prompt} className="iv-sa-prompt">
            “{prompt}”
          </span>
        ))}
      </p>
    </div>
  );
}

function PersonasSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.personas;
  return (
    <Section
      num="04"
      status={s.status}
      provenance={s.provenance}
      note={s.status === "ok" && s.personas.length === 0 ? t.siteAudit.personas.emptyNote : undefined}
    >
      <div className="iv-sa-personas">
        {s.personas.map((persona) => (
          <PersonaCard key={persona.persona_id} persona={persona} />
        ))}
      </div>
    </Section>
  );
}

function TopicsSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s: SiteAuditTopicsSection = report.sections.topics;
  return (
    <Section
      num="05"
      status={s.status}
      provenance={s.provenance}
      note={s.status === "ok" && s.topics.length === 0 ? t.siteAudit.topics.emptyNote : undefined}
    >
      <ul className="iv-sa-topics">
        {s.topics.map((topic) => (
          <li key={topic.intent_id}>
            <strong>{intentLabel(topic.topic)}</strong>
            <ul>
              {topic.representative_prompts.map((prompt) => (
                <li key={prompt} className="iv-sa-prompt">
                  “{prompt}”
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function BrandBar({ row }: { row: SiteAuditBrandRow }) {
  const t = useT();
  return (
    <div className={`iv-sa-brandrow ${row.is_own_brand ? "iv-sa-brandrow-own" : ""}`}>
      <span className="iv-sa-brandrow-name">
        {row.brand}
        {row.is_own_brand ? <span className="iv-chip iv-chip-ok">{t.siteAudit.competition.ownBadge}</span> : null}
      </span>
      <span className="iv-sa-brandrow-bar" aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(100, row.visibility_pct ?? 0))}%` }} />
      </span>
      <span className="iv-sa-brandrow-pct">{fmtPct(row.visibility_pct)}</span>
    </div>
  );
}

function TierCard({ title, rows }: { title: string; rows: SiteAuditBrandRow[] }) {
  return (
    <div className="iv-card iv-sa-tier">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="iv-sa-nodata-note">—</p>
      ) : (
        rows.map((row) => (
          <div key={row.brand} className="iv-sa-tier-row">
            {row.brand} · {fmtPct(row.visibility_pct)}
          </div>
        ))
      )}
    </div>
  );
}

function CompetitionSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.competition;
  return (
    <Section num="06" status={s.status} provenance={s.provenance}>
      <div className="iv-sa-ranking">
        {s.ranking.map((row) => (
          <BrandBar key={row.brand} row={row} />
        ))}
      </div>
      <div className="iv-sa-tiers">
        <TierCard title={t.siteAudit.competition.t1Title} rows={s.tiers.t1} />
        <TierCard title={t.siteAudit.competition.t2Title} rows={s.tiers.t2} />
        <TierCard title={t.siteAudit.competition.t3Title} rows={s.tiers.t3} />
      </div>
    </Section>
  );
}

function PlatformsSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.platforms;
  return (
    <Section
      num="07"
      status={s.status}
      provenance={s.provenance}
      note={s.status === "ok" && s.matrix.length === 0 ? t.siteAudit.platforms.emptyNote : undefined}
    >
      <table className="iv-sa-table">
        <thead>
          <tr>
            <th>Platform</th>
            <th>{t.siteAudit.platforms.brandColumn}</th>
            <th>Competitors</th>
          </tr>
        </thead>
        <tbody>
          {s.matrix.map((row) => (
            <tr key={row.engine}>
              <td>{t.siteAudit.engineNames[row.engine as keyof typeof t.siteAudit.engineNames] ?? row.engine}</td>
              <td data-testid={`sa-platform-${row.engine}`}>
                {fmtPct(row.brand_visibility_pct)}{" "}
                <span className="iv-chip iv-chip-prov">
                  {row.engine_status === "measured" ? t.siteAudit.platforms.measuredBadge : t.siteAudit.platforms.noDataBadge}
                </span>
              </td>
              <td>
                {row.competitors.length === 0
                  ? t.siteAudit.platforms.noDataCell
                  : row.competitors.map((competitor) => `${competitor.competitor} ${fmtPct(competitor.visibility_pct)}`).join(" · ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function PerceptionSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.perception;
  return (
    <Section num="08" status={s.status} provenance={s.provenance} note={t.siteAudit.perception.competitorNote}>
      <div className="iv-sa-tiles">
        <Stat
          label={t.siteAudit.perception.indexLabel}
          value={s.brand_sentiment_index === null ? "—" : `${s.brand_sentiment_index.toFixed(0)}/100`}
        />
        <Stat
          label={t.siteAudit.perception.distributionLabel}
          value={`${s.distribution.positive ?? 0} ↑ / ${s.distribution.neutral ?? 0} = / ${s.distribution.negative ?? 0} ↓`}
        />
      </div>
      <ul className="iv-sa-comp-sentiment">
        {s.competitors.map((competitor) => (
          <li key={competitor.competitor}>
            {competitor.competitor}: <NoDataChip />
          </li>
        ))}
      </ul>
    </Section>
  );
}

function CitationsSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.citations;
  return (
    <Section
      num="09"
      status={s.status}
      provenance={s.provenance}
      note={
        s.status === "ok"
          ? `${t.siteAudit.citations.insightLabel}: ${t.siteAudit.citations.insightNoData}`
          : undefined
      }
    >
      {s.top_domains.length === 0 ? (
        <p className="iv-sa-nodata-note">{t.siteAudit.citations.emptyNote}</p>
      ) : (
        <>
          <div className="iv-sa-tiles">
            <Stat label={t.siteAudit.citations.topShareLabel} value={fmtPct(s.top_domain_share_pct)} />
            <Stat label={t.siteAudit.citations.top10ShareLabel} value={fmtPct(s.top10_share_pct)} />
          </div>
          <table className="iv-sa-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t.siteAudit.citations.domainColumn}</th>
                <th>{t.siteAudit.citations.citationsColumn}</th>
                <th>{t.siteAudit.citations.shareColumn}</th>
                <th>{t.siteAudit.citations.attributeColumn}</th>
              </tr>
            </thead>
            <tbody>
              {s.top_domains.map((domain) => (
                <tr key={domain.domain}>
                  <td>{domain.rank}</td>
                  <td>{domain.domain}</td>
                  <td>{domain.citations}</td>
                  <td>{fmtPct(domain.share_pct, 0)}</td>
                  <td>
                    <NoDataChip note={t.siteAudit.citations.attributeNoData} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Section>
  );
}

function GradeBadge({ grade }: { grade: "S" | "A" | "B" | null }) {
  if (grade === null) return <NoDataChip />;
  return <span className={`badge badge-${grade}`}>{grade}</span>;
}

function PrioritiesSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.priorities;
  return (
    <Section num="10" status={s.status} provenance={s.provenance}>
      <div className="iv-sa-factors">
        <h3>{t.siteAudit.priorities.factorsTitle}</h3>
        <ul>
          <li>
            {t.siteAudit.priorities.factors.demand}: <NoDataChip note={s.factors.demand.note} />
          </li>
          <li>
            {t.siteAudit.priorities.factors.business_fit}:{" "}
            <span className="iv-chip iv-chip-prov">{provLabel(s.factors.business_fit.provenance, t)}</span>
          </li>
          <li>
            {t.siteAudit.priorities.factors.visibility_gap}:{" "}
            <span className="iv-chip iv-chip-prov">{provLabel(s.factors.visibility_gap.provenance, t)}</span>
          </li>
          <li>
            {t.siteAudit.priorities.weightedTotalLabel}: <NoDataChip note={t.siteAudit.priorities.weightedNoData} />
          </li>
        </ul>
      </div>
      <table className="iv-sa-table">
        <thead>
          <tr>
            <th>Topic</th>
            <th>{t.siteAudit.priorities.visibilityLabel}</th>
            <th>{t.siteAudit.priorities.gapLabel}</th>
            <th>{t.siteAudit.priorities.gradeLabel}</th>
            <th>{t.siteAudit.priorities.evidenceLabel}</th>
          </tr>
        </thead>
        <tbody>
          {s.topics.map((topic) => (
            <tr key={topic.intent_id}>
              <td>{intentLabel(topic.topic)}</td>
              <td>{fmtPct(topic.topic_visibility_pct)}</td>
              <td>{fmtPct(topic.visibility_gap_pct)}</td>
              <td>
                <GradeBadge grade={topic.grade} />
              </td>
              <td>
                <ul className="iv-sa-evidence">
                  {topic.evidence.demand === null ? <li>{t.siteAudit.priorities.factors.demand}: <NoDataChip /></li> : null}
                  {topic.evidence.business_fit ? <li>{topic.evidence.business_fit}</li> : null}
                  {topic.evidence.visibility_gap ? <li>{topic.evidence.visibility_gap}</li> : null}
                </ul>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function ActionCard({ card }: { card: SiteAuditActionCard }) {
  const t = useT();
  return (
    <div className={`iv-card iv-sa-action iv-sa-action-${card.code.toLowerCase()}`}>
      <h3>
        <span className="badge badge-HIGH">{card.code}</span> {card.name}
      </h3>
      <ul className="iv-sa-action-list">
        {card.actions.map((action) => (
          <li key={action}>{action}</li>
        ))}
      </ul>
      <p className="iv-sa-action-meta">
        {t.siteAudit.actions.impactLabel}: {t.siteAudit.actions.impactLabels[card.impact]} · {t.siteAudit.actions.costLabel}:{" "}
        {t.siteAudit.actions.costLabels[card.cost]}
      </p>
      <ul className="iv-sa-evidence">
        {card.evidence.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function ActionsSection({ report }: { report: SiteAuditReport }) {
  const t = useT();
  const s = report.sections.actions;
  return (
    <Section
      num="11"
      status={s.status}
      provenance={s.provenance}
      note={s.status === "ok" && s.campaigns.length === 0 ? t.siteAudit.actions.baselineNote : undefined}
    >
      <div className="iv-sa-actions">
        {s.campaigns.map((card) => (
          <ActionCard key={card.code} card={card} />
        ))}
      </div>
    </Section>
  );
}

export function SiteAuditView({ report }: { report: SiteAuditReport }) {
  return (
    <div className="iv-sa-report" data-testid="site-audit-report">
      <Cover report={report} />
      <ExecutiveSection report={report} />
      <ScopeSection report={report} />
      <MarketContextSection report={report} />
      <PersonasSection report={report} />
      <TopicsSection report={report} />
      <CompetitionSection report={report} />
      <PlatformsSection report={report} />
      <PerceptionSection report={report} />
      <CitationsSection report={report} />
      <PrioritiesSection report={report} />
      <ActionsSection report={report} />
    </div>
  );
}
