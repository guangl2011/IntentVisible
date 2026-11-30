"use client";

import Link from "next/link";

import { useT } from "../../../../lib/plugin/i18n/locale";
import { HeuristicBadge } from "./badges";

/**
 * §2.9 DeepLumen-derived visual patterns, kept presentational:
 * the score ring for audit lists, the terminal-style step pipeline for
 * Site Research, and the gauge with expandable sub-scores for the
 * Intent Health Score card. Sub-score labels/details resolve from the
 * dictionary by key so the card renders in the active locale.
 */

/** Circular score ring (§2.9 pattern 2): ring color follows the score band. */
export function ScoreRing({ score, label }: { score: number; label: string }) {
  const clamped = Math.max(0, Math.min(100, score));
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const filled = (clamped / 100) * circumference;
  const tone = clamped >= 80 ? "ring-good" : clamped >= 60 ? "ring-fair" : "ring-poor";
  return (
    <span className={`score-ring ${tone}`} role="img" aria-label={`${label}: ${clamped} / 100`}>
      <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
        <circle cx="22" cy="22" r={radius} className="ring-track" strokeWidth="5" fill="none" />
        <circle
          cx="22"
          cy="22"
          r={radius}
          className="ring-fill"
          strokeWidth="5"
          fill="none"
          strokeDasharray={`${filled} ${circumference - filled}`}
          strokeLinecap="round"
          transform="rotate(-90 22 22)"
        />
        <text x="22" y="26" textAnchor="middle" className="ring-score">
          {clamped}
        </text>
      </svg>
    </span>
  );
}

export type HealthSubKey = "coverage" | "readiness" | "dataHealth";

/** Gauge sub-score resolved per dictionary key; score + link stay data. */
export interface GaugeSubScore {
  key: HealthSubKey;
  score: number;
  href: string;
}

/**
 * Gauge card with expandable sub-scores (§2.9 pattern 3): the 0–100
 * gauge stays visible; each sub-score is a disclosure row that links
 * into its module. A Diagnosis entry point links into the audit module.
 * Always labeled heuristic.
 */
export function GaugeWithSubScores({
  score,
  subScores,
  readinessMeasured,
}: {
  score: number;
  subScores: GaugeSubScore[];
  readinessMeasured: boolean;
}) {
  const t = useT();
  const clamped = Math.max(0, Math.min(100, score));
  return (
    <div className="card gauge-card" data-testid="health-gauge">
      <div className="intent-head">
        <h3>{t.overview.health.title}</h3>
        <HeuristicBadge />
      </div>
      <div className="gauge-visual">
        <div
          className="gauge-dial"
          role="img"
          aria-label={`${t.overview.health.title} ${clamped} / 100`}
          data-score={clamped}
        >
          <span className="gauge-value">{clamped}</span>
          <span className="gauge-max">/ 100</span>
        </div>
        <details className="gauge-subscores">
          <summary>{t.overview.health.expand}</summary>
          <ul>
            {subScores.map((sub) => (
              <li key={sub.href}>
                <Link href={sub.href}>
                  <strong>{t.overview.health.subs[sub.key].label}</strong> — {sub.score}
                </Link>
                <span className="muted"> {t.overview.health.subs[sub.key].detail}</span>
              </li>
            ))}
          </ul>
          {!readinessMeasured ? <p className="muted">{t.overview.health.readinessMissing}</p> : null}
        </details>
      </div>
      <div className="intent-head">
        <p className="muted">{t.overview.health.note}</p>
        <Link className="btn" href="/plugin/audit">
          {t.overview.health.diagnosisCta}
        </Link>
      </div>
    </div>
  );
}
