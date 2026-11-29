import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { enabledPluginIds } from "@/lib/plugins";
import { getArticle, relatedTo, neighbours, tocFor, TOC_MIN, decodeSlug } from "@/lib/help";
import { ArticleBody } from "@/components/help/article-body";
import { GateBadges } from "@/components/help/gate-badge";
import { LivePluginsPanel, LiveRolesPanel } from "@/components/help/live-panels";
import { isRole } from "@/lib/roles";
import { Button } from "@/components/ui/button";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { RiArrowLeftLine, RiArrowRightLine, RiBookOpenLine } from "@/lib/icons/remix-shim";

export const dynamic = "force-dynamic";

/**
 * One guide.
 *
 * Renders an inline header rather than PageHeader — the house convention for a
 * detail page whose title is data, and it lets the gate badges sit with the
 * title where they are actually read.
 */
export default async function HelpArticlePage({ params }: { params: Promise<{ section: string; article: string }> }) {
  const [me, enabledPlugins, p] = await Promise.all([requirePageUser(), enabledPluginIds(), params]);
  const hit = getArticle(decodeSlug(p.section), decodeSlug(p.article));
  if (!hit) notFound();

  const { section, article } = hit;
  const toc = tocFor(article.body);
  const related = relatedTo(hit);
  const { prev, next } = neighbours(hit);

  return (
    <div className="mx-auto w-full max-w-5xl">
      {/* Labels both crumbs: the section (whose own page isn't in the static map)
          and this article. */}
      <SetBreadcrumb path={`/help/${section.id}`} label={section.title} />
      <SetBreadcrumb label={article.title} />
      <Link
        href={`/help/${section.id}`}
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <RiArrowLeftLine className="size-3.5" /> {section.title}
      </Link>

      <div className="mt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_14rem] lg:gap-10">
        <article className="min-w-0 max-w-3xl">
          <header className="space-y-3 border-b pb-5">
            <span className="text-11 font-semibold uppercase tracking-[0.07em] text-primary">{section.title}</span>
            <h1 className="font-heading text-19 font-semibold tracking-[-0.02em] sm:text-23">{article.title}</h1>
            <p className="text-muted-foreground">{article.summary}</p>
            <GateBadges gates={article.gates} enabledPlugins={enabledPlugins} />
          </header>

          <div className="pt-6">
            <ArticleBody body={article.body} />
          </div>

          {/* Live registry panels. An article that would otherwise hand-list the
              roles or the plugins renders the real thing instead, so it cannot
              fall behind them the way the old About page did. */}
          {article.live === "plugins" ? (
            <div className="mt-6">
              <LivePluginsPanel />
            </div>
          ) : null}
          {article.live === "roles" ? (
            <div className="mt-6">
              <LiveRolesPanel me={isRole(me.role) ? me.role : undefined} />
            </div>
          ) : null}

          {related.length ? (
            <section className="mt-10 border-t pt-5">
              <h2 className="font-heading text-sm font-medium text-muted-foreground">Related</h2>
              <ul className="mt-2 space-y-1.5">
                {related.map((r) => (
                  <li key={r.href}>
                    <Link href={r.href} className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
                      <RiBookOpenLine className="size-3.5" />
                      {r.article.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {prev || next ? (
            <nav className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t pt-5">
              {prev ? (
                <Button variant="outline" size="sm" render={<Link href={prev.href} />}>
                  <RiArrowLeftLine className="size-4" />
                  {prev.article.title}
                </Button>
              ) : (
                <span />
              )}
              {next ? (
                <Button variant="outline" size="sm" render={<Link href={next.href} />}>
                  {next.article.title}
                  <RiArrowRightLine className="size-4" />
                </Button>
              ) : null}
            </nav>
          ) : null}
        </article>

        {toc.length >= TOC_MIN ? (
          <aside className="hidden lg:block">
            <div className="sticky top-24">
              <p className="text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">On this page</p>
              <ul className="mt-2 space-y-1.5 border-l">
                {toc.map((entry) => (
                  <li key={entry.id}>
                    <a
                      href={`#${entry.id}`}
                      className="-ml-px block border-l border-transparent pl-3 text-sm text-muted-foreground hover:border-primary hover:text-foreground"
                    >
                      {entry.text}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
