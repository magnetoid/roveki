import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { enabledPluginIds } from "@/lib/plugins";
import { getSection, helpHref, decodeSlug } from "@/lib/help";
import { HelpIcon } from "@/components/help/help-icon";
import { GateBadges } from "@/components/help/gate-badge";
import { PageHeader } from "@/components/page-header";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";

export const dynamic = "force-dynamic";

/**
 * A section index.
 *
 * PageHeader behaves normally here — there is no exact `PAGE_HELP["/help/x"]`
 * key, so it renders its own title rather than deferring to PageIntro.
 */
export default async function HelpSectionPage({ params }: { params: Promise<{ section: string }> }) {
  // Guard before the 404: a deactivated user holding a valid cookie should be
  // redirected to sign in, not told the guide doesn't exist.
  const [, enabledPlugins, p] = await Promise.all([requirePageUser(), enabledPluginIds(), params]);
  const section = getSection(decodeSlug(p.section));
  if (!section) notFound();

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <SetBreadcrumb label={section.title} />
      <Link href="/help" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <RiArrowLeftLine className="size-3.5" /> All guides
      </Link>

      <PageHeader title={section.title} description={section.summary} />

      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <HelpIcon name={section.icon} className="size-4" />
        {section.articles.length} guide{section.articles.length === 1 ? "" : "s"}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {section.articles.map((a) => (
          <Card key={a.slug} className="transition-colors hover:bg-accent/30">
            <CardHeader>
              <CardTitle>
                <Link href={helpHref(section.id, a.slug)} className="hover:underline">
                  {a.title}
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">{a.summary}</p>
              <GateBadges gates={a.gates} enabledPlugins={enabledPlugins} />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
