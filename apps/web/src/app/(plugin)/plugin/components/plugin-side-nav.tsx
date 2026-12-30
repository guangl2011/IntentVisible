"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useT } from "../../../../lib/plugin/i18n/locale";
import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type { ReactNode } from "react";
import {
  IconAudit,
  IconLibrary,
  IconMatch,
  IconPlan,
  IconSettings,
  IconTraffic,
  IconYield,
  PluginLogo,
} from "./icons";

/**
 * Left sidebar menu (DeepLumen-embedded style, per the Nov 26 brief that
 * supersedes design v1.5's top-nav decision): a fixed rail inside the
 * plugin frame with exactly seven items, and a full-width content area
 * to the right. The plugin home (/plugin) stays the post-login landing
 * page, reached through the brand link — deliberately not a menu item,
 * so the menu itself is exactly the seven surfaces. Marketing Map is a
 * Library-level surface, not a top-level item: it is entered through its
 * card on the Intent Library hub, with its own back link to /plugin/library.
 *
 * The seven stay the only top-level items; a module's own pages appear
 * indented under it while the merchant is inside that module.
 */

export interface SidebarItem {
  href: string;
  labelKey: keyof Dictionary["nav"];
  icon: ReactNode;
  children?: { href: string; label: (t: Dictionary) => string }[];
}

/** The 7-item IA, in menu order. Exported so tests assert it without rendering. */
export const SIDEBAR_ITEMS: SidebarItem[] = [
  { href: "/plugin/library", labelKey: "library", icon: <IconLibrary />, children: [
    { href: "/plugin/brand-knowledge", label: (t) => t.subNav.brandKnowledge },
    { href: "/plugin/marketing-map", label: (t) => t.subNav.marketingMap },
    { href: "/plugin/intents", label: (t) => t.subNav.intents },
    { href: "/plugin/products", label: (t) => t.subNav.products },
    { href: "/plugin/attribution", label: (t) => t.subNav.attribution },
    { href: "/plugin/site-audit", label: (t) => t.subNav.siteAudit },
  ] },
  { href: "/plugin/audit", labelKey: "audit", icon: <IconAudit />, children: [
    { href: "/plugin/audit/readiness", label: (t) => t.subNav.readiness },
    { href: "/plugin/ad-optimization", label: (t) => t.subNav.adOptimization },
    { href: "/plugin/ai-insights", label: (t) => t.subNav.aiInsights },
    { href: "/plugin/audit/billing", label: (t) => t.subNav.performanceBilling },
  ] },
  { href: "/plugin/match", labelKey: "match", icon: <IconMatch />, children: [
    { href: "/plugin/match/replays", label: (t) => t.subNav.replays },
    { href: "/plugin/channels", label: (t) => t.subNav.channels },
    { href: "/plugin/affiliate-visit", label: (t) => t.subNav.affiliateVisit },
  ] },
  { href: "/plugin/ai-traffic", labelKey: "intentTraffic", icon: <IconTraffic /> },
  { href: "/plugin/commission", labelKey: "commission", icon: <IconYield /> },
  { href: "/plugin/plan", labelKey: "plan", icon: <IconPlan /> },
  { href: "/plugin/settings", labelKey: "settings", icon: <IconSettings />, children: [
    { href: "/plugin/integrations", label: (t) => t.subNav.integrations },
    { href: "/plugin/billing", label: (t) => t.subNav.billing },
    { href: "/plugin/uninstall", label: (t) => t.subNav.uninstall },
  ] },
];

/** Pure helper: whether the sidebar item owns the given path (its own href or a child route). */
export function sidebarItemIsActive(itemHref: string, pathname: string): boolean {
  return pathname === itemHref || pathname.startsWith(`${itemHref}/`);
}

/** Pure helper: whether the path is the module itself or any page in it. */
export function sidebarModuleIsOpen(item: SidebarItem, pathname: string): boolean {
  return (
    sidebarItemIsActive(item.href, pathname) ||
    (item.children ?? []).some((child) => sidebarItemIsActive(child.href, pathname))
  );
}

export function PluginSideNav() {
  const t = useT();
  const pathname = usePathname() ?? "/plugin";

  return (
    <nav className="iv-sidebar" aria-label="plugin" data-testid="plugin-sidebar">
      <Link href="/plugin" className="iv-sidebar-brand" data-testid="sidebar-home-link">
        <PluginLogo />
        <span className="iv-sidebar-suffix">{t.nav.appSuffix}</span>
      </Link>
      <ul className="iv-sidebar-items">
        {SIDEBAR_ITEMS.map((item) => {
          const active = sidebarModuleIsOpen(item, pathname);
          return (
            <li key={item.href}>
              <Link href={item.href} aria-label={t.nav[item.labelKey]} className={`iv-sidebar-link${active ? " is-active" : ""}`}>
                {item.icon}
                <span>{t.nav[item.labelKey]}</span>
              </Link>
              {active && item.children !== undefined ? (
                <ul className="iv-subnav">
                  {item.children.map((child) => (
                    <li key={child.href}>
                      <Link
                        href={child.href}
                        className="iv-subnav-link"
                        aria-current={sidebarItemIsActive(child.href, pathname) ? "page" : undefined}
                      >
                        {child.label(t)}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
