"use client";

import { useT } from "../../../../lib/plugin/i18n/locale";

/**
 * The Demo-data banner (correction spec §4 T6, FIX-6): persistent on every
 * Library page when the serving composition is the fixture server — the
 * merchant must never mistake simulated fixture numbers for measurements.
 *
 * Keyed on the transport's `x-data-source` flag, not on data_mode: "is
 * this demo data?" and "how was the data produced?" are different
 * questions, and the library mixes per-field provenance no single
 * data_mode can label. Live compositions render nothing here; absence is
 * the live state, presence is the honest label.
 */
export function DemoBanner({ dataSource }: { dataSource: "fixtures" | "live" }) {
  const t = useT();
  if (dataSource !== "fixtures") {
    return null;
  }
  return (
    <div className="demo-banner" data-testid="demo-banner" role="note">
      <strong>⚠ {t.common.demoBannerLabel}</strong> {t.common.demoBanner}
    </div>
  );
}
