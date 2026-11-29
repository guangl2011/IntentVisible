"use client";

import Link from "next/link";

import { useT } from "../../../../lib/plugin/i18n/locale";
import { BlindSpotFooter } from "../components/red-lines";
import { IconLink, IconMatch, IconTraffic } from "../components/icons";

/**
 * Intent Match hub (design v1.5 §2.5): the card grid into the module's
 * sub-pages — the Intent → Page matching replays, the affiliate traffic
 * the match route brings in, and the channel/whitelist controls. Cards
 * carry an icon, a one-line description, and the link — the sub-pages
 * own their data.
 */

export default function IntentMatchPage() {
  const t = useT();
  const cards: { href: string; icon: React.ReactNode; title: string; desc: string }[] = [
    {
      href: "/plugin/match/replays",
      icon: <IconMatch />,
      title: t.match.hub.cards.replays.title,
      desc: t.match.hub.cards.replays.desc,
    },
    {
      href: "/plugin/affiliate-visit",
      icon: <IconTraffic />,
      title: t.match.hub.cards.affiliateVisit.title,
      desc: t.match.hub.cards.affiliateVisit.desc,
    },
    {
      href: "/plugin/channels",
      icon: <IconLink />,
      title: t.match.hub.cards.channels.title,
      desc: t.match.hub.cards.channels.desc,
    },
  ];

  return (
    <>
      <h1>{t.match.hub.title}</h1>
      <p className="muted">{t.match.intro}</p>
      <div className="iv-module-grid">
        {cards.map((card) => (
          <Link key={card.href} href={card.href} className="iv-card iv-module-card iv-link-card">
            <div className="intent-head">
              <span className="iv-module-icon iv-module-match" aria-hidden="true">
                {card.icon}
              </span>
              <h3>{card.title}</h3>
            </div>
            <p className="iv-module-desc">{card.desc}</p>
            <span className="iv-card-cta">{t.library.openCta} →</span>
          </Link>
        ))}
      </div>
      <BlindSpotFooter items={t.blindSpots.match} />
    </>
  );
}
