import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { StatCard } from "@/components/tremor/stat";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LandingSettings } from "@/components/landing/landing-settings";
import { LandingDetailActions } from "@/components/landing/landing-detail-actions";
import { getLandingPage, listSubmissions, conversionRate } from "@/lib/landing/store";
import { publicBaseUrl } from "@/lib/settings";
import { formatDateTime, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function LandingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("landing-pages"))) return <PluginDisabled title="Landing pages" name="Landing pages" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Landing pages" min="sales" />;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const [page, base] = await Promise.all([getLandingPage(id), publicBaseUrl()]);
  if (!page) notFound();
  const submissions = await listSubmissions(id);
  const publicUrl = `${base}/p/${page.slug}`;
  const conv = conversionRate(page);
  const canManage = atLeastRole(me.role, "manager");

  return (
    <div className="space-y-5">
      <SetBreadcrumb label={page.name} />
      <Link href="/landing-pages" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <RiArrowLeftLine className="size-4" /> Landing pages
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 font-heading text-2xl font-semibold tracking-tight">
            {page.name}
            <Badge variant="outline" className="capitalize">{page.status}</Badge>
          </h1>
          <p className="mt-1 font-mono text-sm text-muted-foreground">{publicUrl}</p>
        </div>
        <LandingDetailActions
          id={page.id}
          status={page.status}
          slug={page.slug}
          publicUrl={publicUrl}
          hasDesign={Boolean(page.html.trim())}
          canManage={canManage}
        />
      </div>

      <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Views" value={formatNumber(page.viewCount)} accentClass="before:bg-sky-500" />
        <StatCard label="Leads" value={formatNumber(page.submissionCount)} accentClass="before:bg-primary" />
        <StatCard label="Conversion" value={conv != null ? `${Math.round(conv * 1000) / 10}%` : "—"} sub="leads / views" />
        <StatCard label="Published" value={page.publishedAt ? formatDateTime(page.publishedAt) : "—"} />
      </div>

      <Tabs defaultValue="submissions">
        <TabsList>
          <TabsTrigger value="submissions" className="gap-1.5">
            Leads {submissions.length > 0 ? <Badge variant="secondary">{submissions.length}</Badge> : null}
          </TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>

        <TabsContent value="submissions" className="mt-4">
          <Card>
            <CardContent className="p-0">
              {submissions.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">No leads captured yet.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2 font-medium">Contact</th>
                      <th className="hidden px-4 py-2 font-medium sm:table-cell">Company</th>
                      <th className="hidden px-4 py-2 font-medium md:table-cell">Consent</th>
                      <th className="px-4 py-2 text-right font-medium">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {submissions.map((s) => (
                      <tr key={s.id} className="hover:bg-muted/30">
                        <td className="px-4 py-2">
                          {s.customerKey ? (
                            <Link href={`/contacts/${encodeURIComponent(s.customerKey)}`} className="font-medium hover:underline">
                              {s.name || s.email}
                            </Link>
                          ) : (
                            <span className="font-medium">{s.name || s.email}</span>
                          )}
                          <div className="text-xs text-muted-foreground">{s.email}</div>
                        </td>
                        <td className="hidden px-4 py-2 text-muted-foreground sm:table-cell">{s.company ?? "—"}</td>
                        <td className="hidden px-4 py-2 md:table-cell">
                          <span className={cn("text-xs", s.consentGiven ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                            {s.consentGiven ? "Given" : "Not given"}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-right text-xs text-muted-foreground">{formatDateTime(s.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="settings" className="mt-4">
          <LandingSettings
            id={page.id}
            publicBase={base}
            initial={{ name: page.name, slug: page.slug, seo: page.seo, form: page.form }}
          />
        </TabsContent>

        <TabsContent value="preview" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Preview</CardTitle>
            </CardHeader>
            <CardContent>
              {page.html.trim() ? (
                <iframe
                  title="Landing preview"
                  sandbox="allow-same-origin"
                  srcDoc={`<style>${page.css}</style>${page.html}`}
                  className="h-[36rem] w-full rounded-md border bg-white"
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nothing designed yet — open the <Link href={`/landing-pages/${page.id}/design`} className="underline">designer</Link> to build the page.
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
