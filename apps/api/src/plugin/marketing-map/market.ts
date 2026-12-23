/**
 * Market resolution (FIX-7): the country/language every generation runs
 * for. The ladder is the owner decision recorded in the FIX spec —
 * shop row first, US/en last with a logged warning; the KB carries no
 * market field (the findings map verified this), so there is no KB rung.
 */

import type { PluginShopRow } from "../store.js";

/** The last-resort market — logged as a fallback, never silent. */
export const DEFAULT_MARKET = { country: "US", language: "en" } as const;

/** The resolved market plus whether it fell back (the warning's trigger). */
export interface ResolvedMarket {
  country: string;
  language: string;
  /** True when no shop configuration existed and US/en was substituted. */
  fellBack: boolean;
}

/** True when the value is an ISO 3166-1 alpha-2 code (core-schema's COUNTRY_PATTERN). */
export function isCountryCode(value: string | null): value is string {
  return value !== null && /^[A-Z]{2}$/.test(value);
}

/** True when the value is an ISO 639-1 code (core-schema's LANGUAGE_PATTERN). */
export function isLanguageCode(value: string | null): value is string {
  return value !== null && /^[a-z]{2}$/.test(value);
}

/**
 * Resolves the market for a shop: both columns from the shop row when
 * configured, else the US/en default with `fellBack` — the caller logs
 * the warning. A half-configured row (one column null, one malformed)
 * falls back as a whole: a market is a pair, never a mix.
 */
export function resolveMarket(shop: Pick<PluginShopRow, "country" | "language"> | null): ResolvedMarket {
  if (shop !== null && isCountryCode(shop.country) && isLanguageCode(shop.language)) {
    return { country: shop.country, language: shop.language, fellBack: false };
  }
  return { country: DEFAULT_MARKET.country, language: DEFAULT_MARKET.language, fellBack: true };
}
