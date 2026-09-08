import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine, RiFlaskLine, RiPaletteLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { StatCard } from "@/components/tremor/stat";
import { CategoryBar } from "@/components/tremor/category-bar";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { looksLikeHtml } from "@/lib/html";
import { CampaignActions } from "@/components/campaigns/campaign-actions";
import { AutoRefresh } from "@/components/campaigns/auto-refresh";
import { getCampaign, listSends, campaignEngagement, resendInfo, type SendEngagementFilter } from "@/lib/campaigns/store";
import { ResendCta } from "@/components/campaigns/resend-cta";
import { attributionForCampaign, attributedOrders } from "@/lib/messaging/attribution";
import { storeCurrency } from "@/lib/analytics/queries";
import { channelMeta } from "@/lib/channels";
import { CAMPAIGN_STATUS_LABEL, SKIP_REASON_LABEL, type CampaignSendStatus } from "@/lib/campaigns/types";
import { formatCurrency, formatDateTime, formatNumber, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const PAGE = 50;

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "—");

export default async function CampaignDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; eng?: string; offset?: string }>;
}) {
  if (!(await isPluginEnabled("campaigns"))) return <PluginDisabled title="Campaigns" name="Campaigns" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Campaigns" min="sales" />;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound(); // /campaigns/abc → 404, not a NaN DB param crash
  const sp = await searchParams;
  const status = (sp.status || undefined) as CampaignSendStatus | undefined;
  const eng = (["opened", "clicked", "unopened"].includes(sp.eng ?? "") ? sp.eng : undefined) as
    | SendEngagementFilter
    | undefined;
  const rawOffset = Number(sp.offset);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;

  const campaign = await getCampaign(id);
  if (!campaign) notFound();
  const isEmail = campaign.channel === "email";
  const showEngagement = isEmail && !["draft", "scheduled"].includes(campaign.status);
  const showResend = isEmail && ["sent", "partial"].includes(campaign.status);
  const [{ rows: sends, total }, engagement, attribution, attributed, currency, resend] = await Promise.all([
    listSends(id, { status, engagement: eng, limit: PAGE, offset }),
    showEngagement ? campaignEngagement(id) : Promise.resolve(null),
    showEngagement ? attributionForCampaign(id) : Promise.resolve(null),
    showEngagement ? attributedOrders(id, { limit: 10 }) : Promise.resolve(null),
    storeCurrency(),
    showResend ? resendInfo(id) : Promise.resolve(null),
  ]);

  const meta = channelMeta(campaign.channel);
  const ab = campaign.abTest;
  const testing = ab?.phase === "testing" && campaign.status === "sending";
  const heldCount = engagement?.heldCount ?? 0;
  const pendingCount = Math.max(
    campaign.recipientCount - campaign.sentCount - campaign.failedCount - campaign.skippedCount,
    0,
  );
  const canSend = atLeastRole(me.role, "manager");
  const filterHref = (patch: { status?: string; eng?: string; offset?: number }) => {
    const q = new URLSearchParams();
    const s = patch.status ?? status ?? "";
    const e = patch.eng ?? eng ?? "";
    if (s) q.set("status", s);
    if (e) q.set("eng", e);
    if (patch.offset) q.set("offset", String(patch.offset));
    const str = q.toString();
    return `/campaigns/${id}${str ? `?${str}` : ""}`;
  };
  const decideAt =
    testing && campaign.startedAt && ab
      ? new Date(campaign.startedAt.getTime() + ab.decideAfterHours * 3_600_000)
      : null;

  const sendFilters: { key: string; label: string }[] = [
    { key: "", label: "All" },
    { key: "sent", label: "Sent" },
    { key: "failed", label: "Failed" },
    { key: "skipped", label: "Skipped" },
    { key: "pending", label: "Pending" },
    ...(ab ? [{ key: "held", label: "Held (A/B)" }] : []),
  ];
  const engFilters: { key: string; label: string }[] = [
    { key: "", label: "Everyone" },
    { key: "opened", label: "Opened" },
    { key: "clicked", label: "Clicked" },
    { key: "unopened", label: "Didn't open" },
  ];

  return (
    <div className="space-y-5">
      <SetBreadcrumb label={campaign.name} />
      {campaign.status === "sending" ? <AutoRefresh intervalMs={testing ? 30_000 : 5000} /> : null}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <RiArrowLeftLine className="size-4" /> Campaigns
          </Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 font-heading text-2xl font-semibold tracking-tight">
            {campaign.name}
            <Badge variant="outline" className="capitalize">{CAMPAIGN_STATUS_LABEL[campaign.status]}</Badge>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", meta.badge)}>{meta.label}</span>
            {ab ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-violet-400/40 bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-300">
                <RiFlaskLine className="size-3" /> A/B
              </span>
            ) : null}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {campaign.segmentName ? <>Audience: {campaign.segmentName} · </> : null}
            {campaign.status === "scheduled" && campaign.scheduledAt ? <>sends {formatDateTime(campaign.scheduledAt)} · </> : null}
            {campaign.completedAt ? <>finished {formatRelative(campaign.completedAt)} · </> : null}
            created {campaign.createdAt ? formatRelative(campaign.createdAt) : "—"}
          </p>
        </div>
        <CampaignActions
          id={campaign.id}
          status={campaign.status}
          channel={campaign.channel}
          canSend={canSend}
          recipientCount={campaign.recipientCount}
        />
      </div>

      <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Recipients" value={formatNumber(campaign.recipientCount)} accentClass="before:bg-sky-500" />
        <StatCard label="Sent" value={formatNumber(campaign.sentCount)} accentClass="before:bg-emerald-500" />
        <StatCard
          label="Failed"
          value={formatNumber(campaign.failedCount)}
          dotClass={campaign.failedCount > 0 ? "bg-red-500" : undefined}
        />
        <StatCard label="Skipped" value={formatNumber(campaign.skippedCount)} sub="opt-outs & missing details" />
      </div>

      {showEngagement ? (
        <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            label="Open rate"
            value={pct(campaign.openCount, campaign.sentCount)}
            sub={`${formatNumber(campaign.openCount)} unique · incl. Apple Mail auto-opens`}
            accentClass="before:bg-violet-500"
          />
          <StatCard
            label="Click rate"
            value={pct(campaign.clickCount, campaign.sentCount)}
            sub={`${formatNumber(campaign.clickCount)} unique — the reliable metric`}
            accentClass="before:bg-primary"
          />
          <StatCard label="Click-to-open" value={pct(campaign.clickCount, campaign.openCount)} sub="of openers who clicked" />
          <StatCard
            label="Unsubscribed"
            value={formatNumber(campaign.unsubscribeCount)}
            dotClass={campaign.unsubscribeCount > 0 ? "bg-amber-500" : undefined}
          />
        </div>
      ) : null}

      {attribution ? (
        <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            label="Attributed revenue"
            value={formatCurrency(attribution.revenue, currency)}
            sub="orders after a click, inc-VAT net of refunds"
            accentClass="before:bg-emerald-500"
          />
          <StatCard label="Attributed orders" value={formatNumber(attribution.orders)} sub="click-attributed" />
          <StatCard label="Buyers" value={formatNumber(attribution.buyers)} sub="unique customers who ordered" />
          <StatCard
            label="Conversion"
            value={attribution.conversionPct != null ? `${attribution.conversionPct}%` : "—"}
            sub="buyers ÷ delivered"
          />
        </div>
      ) : null}

      {resend && resend.nonOpeners > 0 && !resend.existingResendId ? (
        <ResendCta campaignId={id} nonOpeners={resend.nonOpeners} canSend={canSend} />
      ) : null}
      {resend?.existingResendId ? (
        <p className="text-xs text-muted-foreground">
          A resend of this campaign exists —{" "}
          <Link href={`/campaigns/${resend.existingResendId}`} className="underline hover:text-foreground">
            view it
          </Link>
          .
        </p>
      ) : null}

      {campaign.recipientCount > 0 ? (
        <Card>
          <CardContent className="pt-4">
            <CategoryBar
              values={[campaign.sentCount, campaign.failedCount, campaign.skippedCount, pendingCount]}
              labels={["Sent", "Failed", "Skipped", "Pending"]}
            />
          </CardContent>
        </Card>
      ) : null}

      {ab ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <RiFlaskLine className="size-4 text-violet-500" /> Subject A/B test
              {ab.phase === "decided" ? (
                <Badge variant="outline" className="border-emerald-300 text-emerald-700 dark:text-emerald-400">
                  Winner: {ab.winner === "b" ? "B" : "A"}
                  {ab.decidedAt ? ` · ${formatRelative(ab.decidedAt)}` : ""}
                </Badge>
              ) : testing ? (
                <Badge variant="outline" className="border-violet-300 text-violet-700 dark:text-violet-300">
                  Testing — winner by {ab.winnerMetric}
                  {decideAt ? ` at ${formatDateTime(decideAt)}` : ""}
                </Badge>
              ) : (
                <Badge variant="outline">Configured — starts with the send</Badge>
              )}
              {heldCount > 0 ? (
                <span className="text-xs font-normal text-muted-foreground">
                  {formatNumber(heldCount)} recipients held for the winner
                </span>
              ) : null}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {(["a", "b"] as const).map((v) => {
              const stats = engagement?.variants.find((x) => x.variant === v);
              const isWinner = ab.phase === "decided" && ab.winner === v;
              return (
                <div
                  key={v}
                  className={cn(
                    "rounded-lg border p-3",
                    isWinner ? "border-emerald-400/60 bg-emerald-500/5" : "bg-muted/20",
                  )}
                >
                  <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Subject {v.toUpperCase()}
                    {isWinner ? <span className="text-emerald-600 dark:text-emerald-400">— winner</span> : null}
                  </div>
                  <p className="text-sm font-medium">{v === "a" ? campaign.subject || campaign.name : ab.subjectB}</p>
                  {stats ? (
                    <p className="mt-2 text-xs tabular-nums text-muted-foreground">
                      {formatNumber(stats.sent)} sent · {formatNumber(stats.opens)} opened ({pct(stats.opens, stats.sent)}) ·{" "}
                      {formatNumber(stats.clicks)} clicked ({pct(stats.clicks, stats.sent)})
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">No test sends yet.</p>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {engagement && engagement.perLink.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Link clicks</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Link</th>
                  <th className="px-4 py-2 text-right font-medium">Unique clickers</th>
                  <th className="px-4 py-2 text-right font-medium">Total clicks</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {engagement.perLink.map((l) => (
                  <tr key={l.url}>
                    <td className="max-w-[420px] truncate px-4 py-2 font-mono text-xs" title={l.url}>
                      {l.url}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatNumber(l.uniques)}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{formatNumber(l.clicks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {attributed ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Attributed orders
              {attributed.total > 0 ? (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {formatNumber(attributed.total)} total · latest 10
                </span>
              ) : null}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {attributed.rows.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-muted-foreground">
                No orders attributed yet — orders placed within the attribution window after a click appear here.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Order</th>
                    <th className="px-4 py-2 font-medium">Customer</th>
                    <th className="hidden px-4 py-2 font-medium sm:table-cell">Clicked → ordered</th>
                    <th className="px-4 py-2 text-right font-medium">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {attributed.rows.map((o) => (
                    <tr key={o.orderId}>
                      <td className="px-4 py-2 tabular-nums">#{o.number ?? o.orderId}</td>
                      <td className="max-w-[240px] truncate px-4 py-2">
                        <Link href={`/contacts/${encodeURIComponent(o.customerKey)}`} className="hover:underline">
                          {o.customerName ?? o.customerKey}
                        </Link>
                      </td>
                      <td className="hidden px-4 py-2 text-xs text-muted-foreground sm:table-cell">
                        {formatRelative(o.clickedAt)} → {formatRelative(o.dateCreated)}
                      </td>
                      <td className="px-4 py-2 text-right font-medium tabular-nums">{formatCurrency(o.revenue, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base">Message</CardTitle>
          {campaign.status === "draft" && campaign.channel === "email" ? (
            <Link href={`/campaigns/${id}/design`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <RiPaletteLine className="size-4" /> Design email
            </Link>
          ) : null}
        </CardHeader>
        <CardContent className="text-sm">
          {campaign.subject ? <div className="mb-2 border-b pb-2 font-medium">{campaign.subject}</div> : null}
          {campaign.body && looksLikeHtml(campaign.body) ? (
            // Sandboxed, script-free preview of the designed HTML email.
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={campaign.body}
              className="h-[28rem] w-full rounded-md border bg-white"
            />
          ) : (
            <p className="whitespace-pre-wrap">
              {campaign.body || <span className="text-muted-foreground">No content yet.</span>}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="space-y-2">
          <CardTitle className="flex flex-wrap items-center gap-3 text-base">
            Recipients
            <span className="flex gap-1">
              {sendFilters.map((f) => (
                <Link
                  key={f.key}
                  href={filterHref({ status: f.key })}
                  className={cn(
                    "rounded-md border px-2 py-0.5 text-xs font-medium transition-colors",
                    (status ?? "") === f.key ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {f.label}
                </Link>
              ))}
            </span>
          </CardTitle>
          {showEngagement ? (
            <div className="flex gap-1 text-xs">
              {engFilters.map((f) => (
                <Link
                  key={f.key}
                  href={filterHref({ eng: f.key })}
                  className={cn(
                    "rounded-md border px-2 py-0.5 font-medium transition-colors",
                    (eng ?? "") === f.key ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {f.label}
                </Link>
              ))}
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="p-0">
          {sends.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">
              {campaign.recipientCount === 0 ? "The audience materializes when the campaign is scheduled or sent." : "No rows match this filter."}
            </p>
          ) : (
            <>
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Contact</th>
                    <th className="hidden px-4 py-2 font-medium sm:table-cell">To</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    {showEngagement ? <th className="hidden px-4 py-2 font-medium md:table-cell">Engagement</th> : null}
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Detail</th>
                    <th className="hidden px-4 py-2 text-right font-medium lg:table-cell">When</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {sends.map((s) => (
                    <tr key={s.id} className="transition-colors hover:bg-muted/40">
                      <td className="max-w-[220px] px-4 py-2">
                        <Link href={`/contacts/${encodeURIComponent(s.customerKey)}`} className="truncate font-medium hover:underline">
                          {s.customerName ?? s.customerKey}
                        </Link>
                        {s.variant ? (
                          <span className="ml-1.5 rounded border px-1 text-[10px] uppercase text-muted-foreground">{s.variant}</span>
                        ) : null}
                      </td>
                      <td className="hidden max-w-[200px] truncate px-4 py-2 text-muted-foreground sm:table-cell">{s.toAddr ?? "—"}</td>
                      <td className="px-4 py-2">
                        <Badge
                          variant="outline"
                          className={cn(
                            "capitalize",
                            s.status === "sent" && "border-emerald-300 text-emerald-700 dark:text-emerald-400",
                            s.status === "failed" && "border-red-300 text-red-700 dark:text-red-400",
                            s.status === "skipped" && "text-muted-foreground",
                            s.status === "held" && "border-violet-300 text-violet-700 dark:text-violet-300",
                          )}
                        >
                          {s.status === "held" ? "held (A/B)" : s.status}
                        </Badge>
                      </td>
                      {showEngagement ? (
                        <td className="hidden px-4 py-2 text-xs text-muted-foreground md:table-cell">
                          {s.unsubscribedAt ? (
                            <span className="text-amber-600 dark:text-amber-400">unsubscribed</span>
                          ) : s.clickedAt ? (
                            <span className="text-emerald-600 dark:text-emerald-400">clicked {formatRelative(s.clickedAt)}</span>
                          ) : s.openedAt ? (
                            <>opened {formatRelative(s.openedAt)}</>
                          ) : s.status === "sent" ? (
                            "—"
                          ) : (
                            ""
                          )}
                        </td>
                      ) : null}
                      <td className="hidden max-w-[260px] truncate px-4 py-2 text-xs text-muted-foreground md:table-cell">
                        {s.skipReason ? SKIP_REASON_LABEL[s.skipReason] : (s.error ?? "—")}
                      </td>
                      <td className="hidden px-4 py-2 text-right text-xs text-muted-foreground lg:table-cell">
                        {s.sentAt ? formatRelative(s.sentAt) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > PAGE ? (
                <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
                  <span>
                    {offset + 1}–{Math.min(offset + PAGE, total)} of {formatNumber(total)}
                  </span>
                  <span className="flex gap-2">
                    {offset > 0 ? (
                      <Link className="hover:underline" href={filterHref({ offset: Math.max(offset - PAGE, 0) })}>
                        ← Newer
                      </Link>
                    ) : null}
                    {offset + PAGE < total ? (
                      <Link className="hover:underline" href={filterHref({ offset: offset + PAGE })}>
                        Older →
                      </Link>
                    ) : null}
                  </span>
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
