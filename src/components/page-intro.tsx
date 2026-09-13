"use client";

import { usePathname } from "next/navigation";
import { PAGE_HELP } from "@/lib/page-help";

/**
 * The friendly page header shown at the top of each main page: the page's name
 * plus a warm one-line description of what it's for. Copy comes from the single
 * PAGE_HELP registry (also used by the top-bar "?" help modal), so there's one
 * place to edit a page's wording.
 *
 * Only renders for routes with an EXACT registry entry — so list/section pages
 * get an intro, while detail pages (e.g. /contacts/[key], /deals/[id]) render
 * their own entity header instead and are skipped here.
 */
// Routes that keep their "?" help entry but suppress the on-page intro block —
// full-surface tools (Kaisha chat) where the heading only steals space, and
// My Day, which renders its own personalized rotating greeting instead.
const HIDE_INTRO = new Set(["/kaisha", "/dashboard", "/help"]);

export function PageIntro({ headingOnly = false }: { headingOnly?: boolean }) {
  const pathname = usePathname();
  const help = PAGE_HELP[pathname];
  if (!help) return null;
  // HIDE_INTRO pages draw their OWN h1 — My Day's greeting, Kaisha's hello, the
  // guides' title — so this must render nothing there or the page gets two.
  if (HIDE_INTRO.has(pathname)) return null;
  // The full-surface screens (inbox, the builders, super-admin) replace the
  // heading block with their own chrome and had no h1 at all, which leaves a
  // screen reader nothing to navigate by. The browser smoke run found /inbox
  // with no heading element on the page. Keep the name, hide it visually.
  if (headingOnly) return <h1 className="sr-only">{help.title}</h1>;
  return (
    <div className="mb-5">
      <h1 className="font-heading text-19 font-black tracking-[-0.02em]">{help.title}</h1>
      <p className="mt-1.5 max-w-[66ch] text-13p5 leading-[1.55] text-pretty text-label">{help.summary}</p>
    </div>
  );

}
