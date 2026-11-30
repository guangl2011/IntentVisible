"use client";

import Link from "next/link";

import { useT } from "../../../../lib/plugin/i18n/locale";
import { BlindSpotFooter } from "../components/red-lines";
import { IconAudit, IconMap, IconPackage, IconSearch, IconSpark, IconYield } from "../components/icons";

/**
 * Intent Library hub (design v1.5 §2.1, Build module): the six-card grid —
 * Brand Knowledge, Marketing Map, Site Audit, Buyer Intent Report, Product
 * Landing Pages, Attribution, in that order. Cards carry an icon, a
 * one-line description, and the link — the pages own their data. Site
 * Audit opens the initial AI-search visibility (GEO) audit report
 * (/plugin/site-audit); the Intent Audit hub (/plugin/audit) is a
 * different surface (readiness/billing) and is not linked from here.
 */

export default function LibraryPage() {
  const t = useT();
  const cards: { href: string; icon: React.ReactNode; title: string; desc: string }[] = [
    { href: "/plugin/brand-knowledge", icon: <IconSearch />, title: t.library.cards.brandKnowledge.title, desc: t.library.cards.brandKnowledge.desc },
    { href: "/plugin/marketing-map", icon: <IconMap />, title: t.library.cards.marketingMap.title, desc: t.library.cards.marketingMap.desc },
    { href: "/plugin/site-audit", icon: <IconAudit />, title: t.library.cards.siteAudit.title, desc: t.library.cards.siteAudit.desc },
    { href: "/plugin/intents", icon: <IconSpark />, title: t.library.cards.buyerIntentReport.title, desc: t.library.cards.buyerIntentReport.desc },
    { href: "/plugin/products", icon: <IconPackage />, title: t.library.cards.productLandingPages.title, desc: t.library.cards.productLandingPages.desc },
    { href: "/plugin/attribution", icon: <IconYield />, title: t.library.cards.attribution.title, desc: t.library.cards.attribution.desc },
  ];

  return (
    <>
      <h1>{t.library.title}</h1>
      <p className="muted">{t.library.intro}</p>
      <div className="iv-module-grid">
        {cards.map((card) => (
          <Link key={card.href} href={card.href} className="iv-card iv-module-card iv-link-card">
            <div className="intent-head">
              <span className="iv-module-icon iv-module-library" aria-hidden="true">
                {card.icon}
              </span>
              <h3>{card.title}</h3>
            </div>
            <p className="iv-module-desc">{card.desc}</p>
            <span className="iv-card-cta">{t.library.openCta} →</span>
          </Link>
        ))}
      </div>
      <BlindSpotFooter items={t.blindSpots.library} />
    </>
  );
}
