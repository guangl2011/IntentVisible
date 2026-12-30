"use client";

import Link from "next/link";

import { useT } from "../../../../lib/plugin/i18n/locale";
import { BlindSpotFooter } from "../components/red-lines";
import { IconAlert, IconAudit, IconCard, IconTraffic } from "../components/icons";

/**
 * Intent Audit hub (design v1.5 §2.4): the card grid into the module's
 * sub-pages — Landing Page Audit readiness (with the P0/P1/P2 fixes) and
 * the performance-billing Track A / Track B state. Cards carry an icon,
 * a one-line description, and the link — the sub-pages own their data.
 */

export default function IntentAuditPage() {
  const t = useT();
  const cards: { href: string; icon: React.ReactNode; title: string; desc: string }[] = [
    {
      href: "/plugin/audit/readiness",
      icon: <IconAudit />,
      title: t.audit.hub.cards.readiness.title,
      desc: t.audit.hub.cards.readiness.desc,
    },
    {
      href: "/plugin/audit/billing",
      icon: <IconCard />,
      title: t.audit.hub.cards.billing.title,
      desc: t.audit.hub.cards.billing.desc,
    },
    {
      href: "/plugin/ad-optimization",
      icon: <IconTraffic />,
      title: t.subNav.adOptimization,
      desc: t.audit.hub.cards.adOptimization,
    },
    {
      href: "/plugin/ai-insights",
      icon: <IconAlert />,
      title: t.subNav.aiInsights,
      desc: t.audit.hub.cards.aiInsights,
    },
  ];

  return (
    <>
      <h1>{t.audit.title}</h1>
      <p className="muted">{t.audit.intro}</p>
      <div className="iv-module-grid">
        {cards.map((card) => (
          <Link key={card.href} href={card.href} className="iv-card iv-module-card iv-link-card">
            <div className="intent-head">
              <span className="iv-module-icon iv-module-audit" aria-hidden="true">
                {card.icon}
              </span>
              <h3>{card.title}</h3>
            </div>
            <p className="iv-module-desc">{card.desc}</p>
            <span className="iv-card-cta">{t.library.openCta} →</span>
          </Link>
        ))}
      </div>
      <BlindSpotFooter items={t.blindSpots.audit} />
    </>
  );
}
