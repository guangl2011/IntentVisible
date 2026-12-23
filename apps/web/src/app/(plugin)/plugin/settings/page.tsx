"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useLocale, useT } from "../../../../lib/plugin/i18n/locale";
import { LOCALES } from "../../../../lib/plugin/settings";
import type { Locale } from "../../../../lib/plugin/i18n/dictionary";
import type { ShopMarketResponse } from "../../../../lib/plugin/types";
import { BlindSpotFooter } from "../components/red-lines";
import { usePluginPage } from "../use-plugin-page";
import { loadPlugin, type LoadResult } from "../../../../lib/plugin/load";
import { IconCard, IconKey, IconLanguage, IconLink, IconTrash } from "../components/icons";

/**
 * Settings (design v1.5 §0.6 rule 2, §2.6): the Language section —
 * English (default) or Chinese, persisted to cookie + settings record,
 * the whole plugin tree re-renders on change — plus the integrations,
 * billing, and uninstall entries that link to their dedicated pages.
 */

/** The Language section: two options, active one checked, immediate apply. */
function LanguageSection() {
  const t = useT();
  const { locale, setLocale } = useLocale();

  const options: { value: Locale; label: string }[] = [
    { value: "en", label: t.settings.language.en },
    { value: "zh", label: t.settings.language.zh },
  ];

  return (
    <div className="card" data-testid="language-section">
      <div className="intent-head">
        <h3>
          <IconLanguage /> {t.settings.language.title}
        </h3>
        <span className="muted">{t.settings.language.pickerLabel}</span>
      </div>
      <div className="language-options" role="radiogroup" aria-label={t.settings.language.pickerLabel}>
        {LOCALES.map((value) => {
          const option = options.find((o) => o.value === value);
          return (
            <label key={value} className={`language-option ${locale === value ? "is-active" : ""}`}>
              <input
                type="radio"
                name="plugin-locale"
                value={value}
                checked={locale === value}
                onChange={() => setLocale(value)}
                data-testid={`language-${value}`}
              />
              <span>{option?.label ?? value}</span>
            </label>
          );
        })}
      </div>
      <p className="muted">{t.settings.language.body}</p>
    </div>
  );
}

/** The Settings market read: the shop's configured country/language. */
function loadMarket(shopId: string): Promise<LoadResult<{ market: ShopMarketResponse }>> {
  return loadPlugin(async () => {
    const read = await getPluginClient().shopMarket(shopId);
    return { market: read.payload };
  });
}

/** The Target Market section (FIX-7): country/language inputs persisted to the shop row. */
function MarketSection() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadMarket(shopId), []);
  const { binding, result, reload } = usePluginPage(loader);
  const [country, setCountry] = useState("");
  const [language, setLanguage] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (result?.ok === true) {
      setCountry(result.data.market.country ?? "");
      setLanguage(result.data.market.language ?? "");
    }
  }, [result]);

  const save = useCallback(async () => {
    if (binding === null || saving) {
      return;
    }
    const trimmedCountry = country.trim().toUpperCase();
    const trimmedLanguage = language.trim().toLowerCase();
    if (!/^[A-Z]{2}$/.test(trimmedCountry) || !/^[a-z]{2}$/.test(trimmedLanguage)) {
      setError(`${t.settings.market.countryLabel} / ${t.settings.market.languageLabel}`);
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await getPluginClient().updateShopMarket(binding.shopId, {
        country: trimmedCountry,
        language: trimmedLanguage,
      });
      setMessage(t.settings.market.saved.replace("{country}", trimmedCountry).replace("{language}", trimmedLanguage));
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }, [binding, country, language, saving, t, reload]);

  const clear = useCallback(async () => {
    if (binding === null || saving) {
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      // The PATCH route nulls both halves together — a market is a pair.
      await getPluginClient().clearShopMarket(binding.shopId);
      setMessage(t.settings.market.cleared);
      setCountry("");
      setLanguage("");
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }, [binding, saving, t, reload]);

  const market = result?.ok === true ? result.data.market : null;

  return (
    <div className="card" data-testid="market-section">
      <div className="intent-head">
        <h3>
          <IconLanguage /> {t.settings.market.title}
        </h3>
        <span className="muted" data-testid="market-current">
          {t.settings.market.current(market?.country ?? null, market?.language ?? null)}
        </span>
      </div>
      <div className="language-options">
        <label className="language-option">
          <input
            type="text"
            value={country}
            onChange={(event) => setCountry(event.target.value)}
            placeholder="US"
            aria-label={t.settings.market.countryLabel}
            data-testid="market-country"
          />
          <span className="muted">{t.settings.market.countryLabel}</span>
        </label>
        <label className="language-option">
          <input
            type="text"
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
            placeholder="en"
            aria-label={t.settings.market.languageLabel}
            data-testid="market-language"
          />
          <span className="muted">{t.settings.market.languageLabel}</span>
        </label>
      </div>
      <p className="muted">{t.settings.market.body}</p>
      <div style={{ display: "flex", gap: "0.5rem" }}>
        <button type="button" onClick={() => void save()} disabled={saving} data-testid="market-save">
          {t.settings.market.save}
        </button>
        <button type="button" onClick={() => void clear()} disabled={saving} data-testid="market-clear">
          {t.settings.market.clear}
        </button>
      </div>
      {message !== null && (
        <p className="muted" data-testid="market-message">
          {message}
        </p>
      )}
      {error !== null && (
        <p className="muted" role="alert" data-testid="market-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Settings entries that link into their dedicated pages. */
export default function SettingsPage() {
  const t = useT();
  const links: { href: string; icon: React.ReactNode; title: string; desc: string }[] = [
    { href: "/plugin/integrations", icon: <IconLink />, title: t.integrations.title, desc: t.settings.links.integrations },
    { href: "/plugin/billing", icon: <IconCard />, title: t.billing.title, desc: t.settings.links.billing },
    { href: "/plugin/uninstall", icon: <IconTrash />, title: t.uninstall.title, desc: t.settings.links.uninstall },
  ];

  return (
    <>
      <h1>{t.settings.title}</h1>
      <p className="muted">{t.settings.intro}</p>

      <LanguageSection />
      <MarketSection />

      <div className="iv-module-grid">
        {links.map((link) => (
          <Link key={link.href} href={link.href} className="iv-card iv-module-card iv-link-card">
            <div className="intent-head">
              <span className="iv-module-icon iv-module-library" aria-hidden="true">
                {link.icon}
              </span>
              <h3>{link.title}</h3>
            </div>
            <p className="iv-module-desc">{link.desc}</p>
            <span className="iv-card-cta">{t.settings.openCta} →</span>
          </Link>
        ))}
      </div>

      <div className="card">
        <div className="intent-head">
          <h3>
            <IconKey /> {t.settings.permissions.title}
          </h3>
        </div>
        <p className="muted">{t.settings.permissions.body}</p>
      </div>

      <BlindSpotFooter items={t.blindSpots.settings} />
    </>
  );
}
