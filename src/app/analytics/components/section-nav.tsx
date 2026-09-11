"use client";

import { useEffect, useState } from "react";

/**
 * The sticky section rail on /analytics.
 *
 * The one client boundary on this screen, and it exists for exactly one reason:
 * nothing else in the app scroll-spies. `app-sidebar.tsx` highlights by
 * pathname, which cannot tell you which of five sections of a single page you
 * are currently looking at — and on a page this tall, a rail that never moves is
 * a table of contents rather than a position indicator.
 *
 * Deliberately props-only: label/href pairs and one PRE-FORMATTED freshness
 * string. No query module, no Date, no currency — so nothing here can drag a
 * server import across the boundary (see client-bundle-guard.test.ts).
 *
 * Below `lg` the rail becomes a horizontal scrolling chip row above the content;
 * the artboard's fixed 186px column would otherwise push the page sideways on a
 * phone.
 */
export function SectionNav({
  sections,
  freshness,
}: {
  sections: { id: string; label: string }[];
  /** "Data synced 4 min ago from WooCommerce." — already worded by the server. */
  freshness: string;
}) {
  const [active, setActive] = useState(sections[0]?.id ?? "");

  useEffect(() => {
    const nodes = sections
      .map((s) => document.getElementById(s.id))
      .filter((n): n is HTMLElement => n != null);
    if (nodes.length === 0) return;

    // Top-biased band: a section counts as "current" once its heading reaches the
    // upper third, which is where a reader's eye is — not when it merely appears.
    const io = new IntersectionObserver(
      (entries) => {
        const shown = entries.filter((e) => e.isIntersecting);
        if (shown.length === 0) return;
        const top = shown.reduce((a, b) => (a.boundingClientRect.top <= b.boundingClientRect.top ? a : b));
        setActive(top.target.id);
      },
      { rootMargin: "-72px 0px -60% 0px", threshold: 0 },
    );
    for (const n of nodes) io.observe(n);
    return () => io.disconnect();
  }, [sections]);

  return (
    <nav aria-label="Sections" className="lg:sticky lg:top-4">
      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
        {sections.map((s) => {
          const on = s.id === active;
          return (
            <a
              key={s.id}
              href={`#${s.id}`}
              aria-current={on ? "true" : undefined}
              className={[
                "shrink-0 whitespace-nowrap rounded-[7px] px-[11px] py-[7px] text-[12.5px] transition-colors",
                on ? "bg-foreground font-bold text-background" : "text-label hover:bg-accent",
              ].join(" ")}
            >
              {s.label}
            </a>
          );
        })}
      </div>
      <div className="mt-[10px] border-t pt-[10px]">
        <p className="text-[11.5px] leading-[1.5] text-muted-foreground lg:px-[11px]">{freshness}</p>
      </div>
    </nav>
  );
}
