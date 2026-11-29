"use client";

import Link from "next/link";

/**
 * Back navigation (design v1.5 §2.1): every final page reached from a
 * module hub carries a left-arrow link back to its parent hub, placed
 * top-left above the page title.
 */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="iv-back-link" data-testid="back-link">
      <span aria-hidden="true">←</span> {label}
    </Link>
  );
}
