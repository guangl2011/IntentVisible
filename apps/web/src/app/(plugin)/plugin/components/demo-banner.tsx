"use client";

import { useT } from "../../../../lib/plugin/i18n/locale";

/**
 * The Demo-data banner (correction spec §4 T6): persistent on every
 * Library page in fixtures mode — the merchant must never mistake
 * simulated fixture numbers for measurements. Live compositions render
 * nothing here; absence is the live state, presence is the honest label.
 */
export function DemoBanner({ dataMode }: { dataMode: "llm_simulated" | "provider_measured" }) {
  const t = useT();
  if (dataMode !== "llm_simulated") {
    return null;
  }
  return (
    <div className="demo-banner" data-testid="demo-banner" role="note">
      <strong>⚠ {t.common.demoBannerLabel}</strong> {t.common.demoBanner}
    </div>
  );
}
