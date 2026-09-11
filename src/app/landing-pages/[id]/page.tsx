import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { Answer, StatStrip, type Stat } from "@/components/briefing/primitives";
import { Chip } from "@/components/briefing/chips";
import type { Tone } from "@/components/briefing/tone";
import { CopyButton } from "@/components/ui/copy-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LandingSettings } from "@/components/landing/landing-settings";
import { LandingDetailActions } from "@/components/landing/landing-detail-actions";
import { LeadsTable } from "./components/leads-table";
import { getLandingPage, conversionRate } from "@/lib/landing/store";
import { landingPageStats, landingConversionBenchmark, listSubmissionsWithContext } from "@/lib/landing/stats";
import {
  landingAnswer,
  landingLeadsEmpty,
  landingLeadsFooter,
  landingStatNotes,
  type LandingAnswerInput,
} from "@/lib/landing/landing-copy";
import { DEFAULT_FORM_CONFIG } from "@/lib/landing/types";
import { publicBaseUrl } from "@/lib/settings";
import { formatDate, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

/** How many rows the table shows. The footer admits the cap when it bites. */
const TABLE_LIMIT = 200;

/** The status marker: a dot the reader can scan for, in the shared tone
 *  vocabulary rather than a fifth spelling of "green means live". */
const STATUS_TONE: Record<string, Tone> = { published: "ok", draft: "neutral", archived: "neutral" };
const STATUS_LABEL: Record<string, string> = { published: "Published", draft: "Draft", archived: "Archived" };
const STATUS_WHY: Record<string, string> = {
  published: "Live at its public URL and capturing leads.",
  draft: "Not live — nobody can reach the public URL yet.",
  archived: "Taken down. The leads it captured are kept.",
};

export default async function LandingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("landing-pages"))) return <PluginDisabled title="Landing pages" name="Landing pages" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Landing pages" min="sales" />;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const [page, base] = await Promise.all([getLandingPage(id), publicBaseUrl()]);
  if (!page) notFound();

  // Everything below is COUNTED from landing_submissions rather than read off
  // landing_pages.submission_count: that counter is bumped in an isolated
  // try/catch during submit, so it can sit below the true row count. Nothing
  // here writes it back — a render that mutates is a charter violation.
  const [stats, benchmark, rows] = await Promise.all([
    landingPageStats(page.id),
    landingConversionBenchmark(),
    listSubmissionsWithContext(page.id, TABLE_LIMIT),
  ]);

  const publicUrl = `${base}/p/${page.slug}`;
  const canManage = atLeastRole(me.role, "manager");
  const form = page.form ?? DEFAULT_FORM_CONFIG;

  const copyInput: LandingAnswerInput = {
    status: page.status,
    slug: page.slug,
    views: page.viewCount,
    leads: stats.leads,
    // The store owns the rate rule (submissions / views, null with no views);
    // the counted lead total is substituted for the drifting counter.
    rate: conversionRate({ viewCount: page.viewCount, submissionCount: stats.leads }),
    consent: stats.consent,
    newContacts: stats.newContacts,
    unlinked: stats.unlinked,
    medianRate: benchmark.medianRate,
    benchmarkPages: benchmark.pages,
    formEnabled: form.enabled,
    publishedLabel: page.publishedAt ? formatDate(page.publishedAt) : null,
  };
  const answer = landingAnswer(copyInput);
  const notes = landingStatNotes(copyInput);
  const compareClass =
    answer.compareDirection === "up"
      ? "text-delta-up"
      : answer.compareDirection === "down"
        ? "text-delta-down"
        : "text-foreground";

  const stats4: Stat[] = [
    // No deltas and no sparklines anywhere in this strip: these are lifetime
    // counters with no prior period and no series behind them, so a delta slot
    // would only advertise a comparison that does not exist. The caption under
    // each figure is what makes it mean something (ADR 0011).
    {
      key: "views",
      label: "Views",
      value: formatNumber(page.viewCount),
      sub: notes.viewsNote,
    },
    {
      key: "leads",
      label: "Leads",
      value: formatNumber(stats.leads),
      sub: notes.leadsNote,
    },
    {
      key: "conversion",
      label: "Conversion",
      value: notes.conversionValue ?? "—",
      sub: notes.conversionNote,
      // The one cell that can carry a verdict, because it is the one with
      // something to be measured against. The dot means "above the median in
      // the caption" — nothing more, and it is absent when there is no median.
      dot: notes.conversionTone === "up" ? "ok" : undefined,
    },
    {
      key: "consent",
      label: "Consent given",
      value: formatNumber(stats.consent),
      sub: notes.consentNote,
    },
  ];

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
            <Chip tone={STATUS_TONE[page.status] ?? "neutral"} dot why={STATUS_WHY[page.status]}>
              {STATUS_LABEL[page.status] ?? page.status}
            </Chip>
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="break-all font-mono text-[12.5px] text-muted-foreground">{publicUrl}</span>
            {/* No host configured means the "URL" is a path — there is nothing
                worth copying, and offering the button would hand over a string
                that goes nowhere. */}
            {base ? <CopyButton text={publicUrl} label="Copy" /> : null}
          </div>
          {base ? null : (
            <p className="mt-1 text-[12px] text-muted-foreground">
              Set a public domain in{" "}
              <Link href="/settings/domain" className="font-medium text-foreground underline">
                Settings → Domain
              </Link>{" "}
              to get a shareable link.
            </p>
          )}
        </div>
        <LandingDetailActions
          id={page.id}
          status={page.status}
          publicUrl={publicUrl}
          hasDesign={Boolean(page.html.trim())}
          canManage={canManage}
        />
      </div>

      {/* The page opens with what the numbers mean, not with the numbers. */}
      <Answer
        eyebrow={answer.eyebrow}
        lead={
          answer.compareWord ? (
            <>
              {answer.leadBefore}
              <span className={compareClass}>{answer.compareWord}</span>
              {answer.leadAfter}
            </>
          ) : (
            answer.leadBefore
          )
        }
        support={answer.support}
      />

      <StatStrip cols={4} stats={stats4} />

      <Tabs defaultValue="submissions">
        <TabsList>
          <TabsTrigger value="submissions" className="gap-1.5">
            Leads
            {stats.leads > 0 ? <span className="tabular-nums opacity-60">{formatNumber(stats.leads)}</span> : null}
          </TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>

        <TabsContent value="submissions" className="mt-4">
          <LeadsTable
            rows={rows}
            empty={landingLeadsEmpty(copyInput)}
            footer={landingLeadsFooter(stats.leads, rows.length)}
            // Manager+ only: the CSV carries raw lead PII, and every other bulk
            // export in the app is gated the same way. The route re-checks.
            exportHref={canManage ? `/api/landing-pages/${page.id}/submissions/export` : null}
          />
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
                  Nothing designed yet — open the{" "}
                  <Link href={`/landing-pages/${page.id}/design`} className="underline">
                    designer
                  </Link>{" "}
                  to build the page.
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
