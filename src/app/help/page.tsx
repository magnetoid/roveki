import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { enabledPluginIds } from "@/lib/plugins";
import { HELP_SECTIONS, allArticles, searchHelp, helpHref } from "@/lib/help";
import { HelpIcon } from "@/components/help/help-icon";
import { GateBadges } from "@/components/help/gate-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RiSearchLine, RiArrowRightLine } from "@/lib/icons/remix-shim";

export const dynamic = "force-dynamic";

/**
 * The guides home.
 *
 * Renders its own <h1> rather than using PageHeader. `PAGE_HELP["/help"]` exists
 * so the top-bar "?" resolves sensibly on every /help route via its prefix walk —
 * but PageHeader SUPPRESSES its own title whenever a PAGE_HELP key matches the
 * exact path, and PageIntro is suppressed here too. With both silent, an inline
 * heading is the only one that renders. /dashboard hit exactly this.
 *
 * `?q=` is the landing spot for ⌘K's "search the guides for …" fallback, so a
 * search that finds nothing elsewhere still has somewhere useful to go.
 */
export default async function HelpHome({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [, enabledPlugins, sp] = await Promise.all([requirePageUser(), enabledPluginIds(), searchParams]);
  const q = (sp.q ?? "").trim();
  const results = q ? searchHelp(q, 12) : [];
  const total = allArticles().length;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Help &amp; guides</h1>
        <p className="mt-1.5 max-w-2xl text-muted-foreground">
          How to use this app — the daily work, what the numbers mean, and the things that surprise people.
        </p>
      </div>

      <form action="/help" className="relative max-w-xl">
        <RiSearchLine className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder={`Search ${total} guides…`}
          aria-label="Search the guides"
          className="h-10 w-full rounded-lg border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </form>

      {q ? (
        <section className="space-y-3">
          <h2 className="font-heading text-base font-semibold">
            {results.length ? `${results.length} result${results.length === 1 ? "" : "s"} for “${q}”` : `Nothing found for “${q}”`}
          </h2>
          {results.length ? (
            <ul className="space-y-2">
              {results.map((r) => (
                <li key={r.href}>
                  <Link href={r.href} className="block rounded-lg border p-3 transition-colors hover:bg-accent/50">
                    <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">{r.section}</span>
                    <span className="mt-0.5 block font-medium">{r.title}</span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">{r.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Try a different word, or browse the sections below. If the guides genuinely don&apos;t cover it,
              use <strong>Send feedback</strong> under your avatar and we&apos;ll add it.
            </p>
          )}
        </section>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        {HELP_SECTIONS.map((section) => (
            <Card key={section.id}>
              <CardHeader>
                <div className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <HelpIcon name={section.icon} className="size-4.5" />
                  </span>
                  <div className="min-w-0">
                    <CardTitle>
                      <Link href={`/help/${section.id}`} className="hover:underline">
                        {section.title}
                      </Link>
                    </CardTitle>
                    <p className="mt-1 text-sm text-muted-foreground">{section.summary}</p>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5">
                  {section.articles.map((a) => (
                    <li key={a.slug}>
                      <Link
                        href={helpHref(section.id, a.slug)}
                        className="group flex items-start gap-1.5 text-sm text-muted-foreground hover:text-foreground"
                      >
                        <RiArrowRightLine className="mt-1 size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                        <span className="-ml-4.5 group-hover:ml-0">{a.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {section.articles.some((a) => a.gates?.length) ? (
                  <div className="mt-3 border-t pt-3">
                    <GateBadges
                      gates={section.articles.flatMap((a) => a.gates ?? []).slice(0, 3)}
                      enabledPlugins={enabledPlugins}
                    />
                  </div>
                ) : null}
              </CardContent>
            </Card>
        ))}
      </div>

      <p className="text-sm text-muted-foreground">
        Nothing here is hidden from you. Articles about features your role or this shop doesn&apos;t have carry a
        badge saying so, rather than disappearing — so you can always see what the app is capable of.
      </p>
    </div>
  );
}
