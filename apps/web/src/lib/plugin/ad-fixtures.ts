/**
 * Ad Optimization demo fixtures: the campaigns and Conversions API events
 * the demo store shows. Rendered only when the API names its data source
 * fixtures, always under a simulated label — never for a live store.
 */

export interface AdCampaignRow {
  campaign: string;
  platform: string;
  spend: number;
  /** What the ad platform claims it drove. */
  platformRevenue: number;
  /** What the store's order ledger ties to the campaign. */
  ledgerRevenue: number;
}

export const AD_CAMPAIGNS_FIXTURE: AdCampaignRow[] = [
  { campaign: "Home backup — retargeting", platform: "Meta Ads", spend: 1840, platformRevenue: 7912, ledgerRevenue: 1472 },
  { campaign: "12V fridge runtime — search", platform: "Google Ads", spend: 1260, platformRevenue: 3780, ledgerRevenue: 4284 },
  { campaign: "Van work day — video", platform: "TikTok Ads", spend: 920, platformRevenue: 2024, ledgerRevenue: 1932 },
  { campaign: "Brand terms", platform: "Google Ads", spend: 410, platformRevenue: 3690, ledgerRevenue: 1599 },
];

export const CAPI_EVENTS_FIXTURE: { event: string; sent: number; matched: number }[] = [
  { event: "add_to_cart", sent: 412, matched: 338 },
  { event: "checkout_started", sent: 164, matched: 146 },
  { event: "purchase", sent: 58, matched: 55 },
];

export type AdVerdict = "false_profit" | "underreported" | "aligned";

/** Losing money by the ledger while the platform reports a profit is the case that matters. */
export function adVerdict(row: AdCampaignRow): AdVerdict {
  if (row.ledgerRevenue < row.spend && row.platformRevenue >= row.spend) return "false_profit";
  return row.ledgerRevenue > row.platformRevenue ? "underreported" : "aligned";
}

/** Return on ad spend to one decimal; "—" without spend. */
export function roas(revenue: number, spend: number): string {
  return spend === 0 ? "—" : (revenue / spend).toFixed(1);
}
