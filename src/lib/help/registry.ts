/**
 * Looking guides up — by slug, by href, or by the app route they document.
 *
 * Everything here is built once at module load from HELP_SECTIONS and is pure.
 * That is what lets breadcrumbs.ts generate its labels from the same data, and
 * what lets every test import the real registry instead of a fixture.
 */
import { HELP_SECTIONS } from "./sections";
import type { HelpArticle, HelpSection } from "./types";

export interface HelpHit {
  section: HelpSection;
  article: HelpArticle;
  href: string;
}

export function helpHref(sectionId: string, slug: string): string {
  return `/help/${sectionId}/${slug}`;
}

const BY_HREF = new Map<string, HelpHit>();
const BY_ROUTE = new Map<string, HelpHit>();

for (const section of HELP_SECTIONS) {
  for (const article of section.articles) {
    const href = helpHref(section.id, article.slug);
    const hit: HelpHit = { section, article, href };
    BY_HREF.set(href, hit);
    // First declaration wins. A duplicate would make the "?" button's answer
    // depend on section order, so freshness.test.ts fails the build instead.
    for (const route of article.routes ?? []) if (!BY_ROUTE.has(route)) BY_ROUTE.set(route, hit);
  }
}

export function getSection(id: string): HelpSection | null {
  return HELP_SECTIONS.find((s) => s.id === id) ?? null;
}

export function getArticle(sectionId: string, slug: string): HelpHit | null {
  return BY_HREF.get(helpHref(sectionId, slug)) ?? null;
}

/** Resolve an href to an article. Returns null for anything not in the registry —
 *  which is what stops an AI agent citing a guide it invented. */
export function getArticleByHref(href: string): HelpHit | null {
  return BY_HREF.get(href.split(/[?#]/)[0]) ?? null;
}

export function allArticles(): HelpHit[] {
  return [...BY_HREF.values()];
}

/**
 * Which guide covers a given app route.
 *
 * Longest-prefix, deliberately the SAME walk as getPageHelp() — exact, then the
 * two-segment parent, then the first segment — so the "?" modal's tabs all agree
 * on what "this page" means.
 */
export function articleForRoute(pathname: string): HelpHit | null {
  if (pathname === "/help" || pathname.startsWith("/help/")) return null; // don't offer a guide while reading one
  const parts = pathname.split("/");
  return (
    BY_ROUTE.get(pathname) ??
    BY_ROUTE.get(parts.slice(0, 3).join("/")) ??
    BY_ROUTE.get(`/${parts[1] ?? ""}`) ??
    null
  );
}

/** Curated next reads, resolved to real articles and silently dropping any that
 *  no longer exist (the registry test fails on those separately). */
export function relatedTo(hit: HelpHit): HelpHit[] {
  const out: HelpHit[] = [];
  for (const slug of hit.article.related ?? []) {
    const found = allArticles().find((a) => a.article.slug === slug);
    if (found) out.push(found);
  }
  return out;
}

/** Previous/next within a section, for reading straight through. */
export function neighbours(hit: HelpHit): { prev: HelpHit | null; next: HelpHit | null } {
  const list = hit.section.articles;
  const i = list.findIndex((a) => a.slug === hit.article.slug);
  const at = (n: number) => (list[n] ? getArticle(hit.section.id, list[n].slug) : null);
  return { prev: i > 0 ? at(i - 1) : null, next: i >= 0 && i < list.length - 1 ? at(i + 1) : null };
}
