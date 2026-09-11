/**
 * The campaign report — what one broadcast did.
 *
 * Three labelled bands (Delivery / Engagement / Money) replaced sixteen stat
 * cards. The cards were not wrong, they were unranked: a reader looking for
 * "did it make any money" had to find one card among sixteen that all shouted
 * equally. A band names what its cells are ABOUT, and a band with nothing to
 * say is omitted rather than zero-filled — an SMS campaign has no open rate and
 * a draft has no revenue, and printing "0%" for either would be a measurement
 * that was never taken.
 *
 * Everything here is a SELECT. The only writes this screen offers are the
 * existing audited ones behind CampaignActions and ResendCta (duplicate,
 * schedule, cancel, delete), which reach our own API routes and nothing else.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine, RiFlaskLine, RiPaletteLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { CategoryBar } from "@/components/tremor/category-bar";
import { buttonVariants } from "@/components/ui/button";
import { MetricRow, Panel } from "@/components/briefing/primitives";
import { MicroBar } from "@/components/briefing/bars";
import { Chip } from "@/components/briefing/chips";
import { TONE_VAR, type Tone } from "@/components/briefing/tone";
import { looksLikeHtml } from "@/lib/html";
import { CampaignActions } from "@/components/campaigns/campaign-actions";
import { AutoRefresh } from "@/components/campaigns/auto-refresh";
import { ResendCta } from "@/components/campaigns/resend-cta";
import { AbTestPanel, type AbVariantBlock } from "@/components/campaigns/report/ab-verdict";
import { RecipientsTable } from "@/components/campaigns/report/recipients-table";
import { getCampaign, listSends, campaignEngagement, resendInfo, type SendEngagementFilter } from "@/lib/campaigns/store";
import { attributionForCampaign, attributedOrders, attributedBuyerKeys } from "@/lib/messaging/attribution";
import { abVerdict, clickToOrderGap, skipNote } from "@/lib/campaigns/report-copy";
import { storeCurrency } from "@/lib/analytics/queries";
import { getAttributionWindowDays } from "@/lib/settings";
import { getUserById } from "@/lib/auth/users";
import { channelMeta } from "@/lib/channels";
import { CAMPAIGN_STATUS_LABEL, type CampaignSendStatus, type CampaignStatus } from "@/lib/campaigns/types";
import { formatCurrency, formatDateTime, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

const PAGE = 50;

/** The top N links shown before the list folds into "+N more". Twenty rows of
 *  tracking URLs is a log; six is the answer to "what did people press". */
const LINKS_SHOWN = 6;

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "—");

const STATUS_TONE: Record<CampaignStatus, Tone> = {
  draft: "neutral",
  scheduled: "neutral",
  sending: "info",
  sent: "ok",
  partial: "ok",
  failed: "risk",
  canceled: "neutral",
};

const STATUS_WHY: Record<CampaignStatus, string> = {
  draft: "Not scheduled — nothing has been sent and the audience is not frozen yet.",
  scheduled: "The audience is frozen and the send is waiting on its clock.",
  sending: "In flight. The counters below move as batches drain.",
  sent: "Every recipient was attempted; consent skips are expected.",
  partial: "Finished with failures — see the Failed cell and the recipient log.",
  failed: "Nothing sent. The provider or the audience blocked the whole run.",
  canceled: "Stopped before finishing; remaining recipients were skipped.",
};

/** Shorten a tracking URL to what a person reads, keeping the path and query —
 *  the query string is usually the whole point of the link. */
function linkLabel(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/^www\./, "");
}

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
  const [{ rows: sends, total }, engagement, attribution, attributed, buyerKeys, currency, attrWindow, resend, author] =
    await Promise.all([
      listSends(id, { status, engagement: eng, limit: PAGE, offset }),
      // Not gated on showEngagement any more: the Delivery band renders for
      // every channel and every state, and its skip-reason note comes from here.
      // A campaign with no audience has no send rows to group, so the gate that
      // matters is recipientCount, not the channel.
      campaign.recipientCount > 0 ? campaignEngagement(id) : Promise.resolve(null),
      showEngagement ? attributionForCampaign(id) : Promise.resolve(null),
      showEngagement ? attributedOrders(id, { limit: 10 }) : Promise.resolve(null),
      showEngagement ? attributedBuyerKeys(id) : Promise.resolve(new Set<string>()),
      storeCurrency(),
      getAttributionWindowDays(),
      showResend ? resendInfo(id) : Promise.resolve(null),
      getUserById(campaign.createdBy),
    ]);

  const meta = channelMeta(campaign.channel);
  const ab = campaign.abTest;
  const heldCount = engagement?.heldCount ?? 0;
  const releasedCount = engagement?.releasedCount ?? 0;
  const pendingCount = Math.max(
    campaign.recipientCount - campaign.sentCount - campaign.failedCount - campaign.skippedCount - heldCount,
    0,
  );
  const canSend = atLeastRole(me.role, "manager");
  const inFlight = ["sending", "scheduled"].includes(campaign.status);

  // The resend pair lives in the header now. CampaignActions carries its own
  // "Resend to non-openers" behind `canSend`, and for a sent/partial email
  // campaign that is the ONLY button `canSend` still gates (send/cancel/delete
  // all need a non-terminal status) — so handing it `canSend={false}` here
  // suppresses exactly the duplicate and nothing else.
  const headerResend = Boolean(resend && resend.nonOpeners > 0 && !resend.existingResendId);

  // When the winner is decided the engine's clock is history; before that it is
  // the answer to "when will I know", so it is only computed while it is still
  // ahead of us.
  const decideAt =
    ab && ab.phase !== "decided" && campaign.startedAt
      ? new Date(campaign.startedAt.getTime() + ab.decideAfterHours * 3_600_000)
      : null;

  const verdict = ab
    ? abVerdict({
        phase: ab.phase,
        winner: ab.winner,
        winnerMetric: ab.winnerMetric,
        // testVariants, never variants: after a decision the released remainder
        // is stamped with the winner's letter, which dilutes its lifetime rates
        // with recipients who were never part of the test.
        test: engagement?.testVariants ?? [],
        releasedCount,
        heldCount,
        decideAtLabel: decideAt ? formatDateTime(decideAt) : null,
      })
    : null;

  const abBlocks: AbVariantBlock[] = ab
    ? (ab.phase === "decided" && ab.winner
        ? ([ab.winner, ab.winner === "a" ? "b" : "a"] as const)
        : (["a", "b"] as const)
      ).map((v) => ({
        variant: v,
        eyebrow: ab.phase === "decided" && ab.winner === v ? `${v.toUpperCase()} — winner` : v.toUpperCase(),
        subject: v === "a" ? campaign.subject || campaign.name : ab.subjectB,
        winner: ab.phase === "decided" && ab.winner === v,
        stat: engagement?.testVariants.find((t) => t.variant === v) ?? null,
      }))
    : [];

  const abCohort =
    ab?.phase === "decided"
      ? releasedCount > 0
        ? `${formatNumber(releasedCount)} received the winner`
        : null
      : heldCount > 0
        ? `${formatNumber(heldCount)} held for the winner`
        : null;
  const abCaption = [`decided by ${ab?.winnerMetric ?? "clicks"} after ${ab?.decideAfterHours ?? 0} h`, abCohort]
    .filter(Boolean)
    .join(" · ");

  const perLink = engagement?.perLink ?? [];
  const linkPanel =
    showEngagement && perLink.length > 0 ? (
      // "across N links" would be a lie at the cap: the query takes the top 20,
      // so N is what was RETURNED, not what exists. "the N most-pressed" is
      // true either way.
      <Panel
        title="Link clicks"
        caption={`${formatNumber(campaign.clickCount)} unique clicker${campaign.clickCount === 1 ? "" : "s"} · the ${formatNumber(perLink.length)} most-pressed link${perLink.length === 1 ? "" : "s"}, by the URL people actually pressed.`}
      >
        <div className="flex flex-col gap-[11px]">
          {perLink.slice(0, LINKS_SHOWN).map((l) => (
            <div key={l.url} className="flex flex-col gap-[5px]">
              <div className="flex justify-between gap-3">
                {/* Mono + truncate + title rather than BarRows' plain label: a
                    tracking URL runs past 100 characters and its tail is the
                    part that distinguishes it from the link above. */}
                <span className="min-w-0 truncate font-mono text-[11px] text-foreground" title={l.url}>
                  {linkLabel(l.url)}
                </span>
                <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
                  {formatNumber(l.uniques)} · {formatNumber(l.clicks)} clicks
                </span>
              </div>
              <MicroBar
                pct={campaign.clickCount > 0 ? (l.uniques / campaign.clickCount) * 100 : 0}
                colorVar={TONE_VAR.info}
                title={`${formatNumber(l.uniques)} of ${formatNumber(campaign.clickCount)} clickers pressed this link`}
              />
            </div>
          ))}
          {perLink.length > LINKS_SHOWN ? (
            <p className="text-[11.5px] text-muted-foreground">
              +{formatNumber(perLink.length - LINKS_SHOWN)} more link{perLink.length - LINKS_SHOWN === 1 ? "" : "s"}
            </p>
          ) : null}
        </div>
      </Panel>
    ) : null;

  const ordersPanel = attributed ? (
    <Panel
      title="Attributed orders"
      caption={`Last-touch: an order counts here when it followed this campaign's click within ${attrWindow} day${attrWindow === 1 ? "" : "s"}.`}
      action={
        attributed.total > 0 ? (
          <span className="text-[11.5px] tabular-nums text-muted-foreground">
            {formatNumber(attributed.total)} total
          </span>
        ) : null
      }
    >
      {attributed.rows.length === 0 ? (
        <p className="text-[12.5px] leading-[1.5] text-muted-foreground">
          No orders attributed yet — orders placed within the {attrWindow}-day window after a click appear here.
        </p>
      ) : (
        <div className="flex flex-col gap-[10px]">
          {attributed.rows.map((o) => (
            <div key={o.orderId} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                <Link
                  href={`/contacts/${encodeURIComponent(o.customerKey)}`}
                  className="text-[12.5px] font-bold text-foreground hover:underline"
                >
                  {o.customerName ?? o.customerKey}
                </Link>{" "}
                {/* The order number stays: it is the only route from this panel
                    to the order the revenue came from. */}
                <Link
                  href={`/orders/${o.orderId}`}
                  className="text-[11.5px] tabular-nums text-muted-foreground hover:text-foreground hover:underline"
                >
                  #{o.number ?? o.orderId}
                </Link>
                <span className="text-[11.5px] text-muted-foreground">
                  {" "}
                  · clicked → ordered {clickToOrderGap(o.clickedAt, o.dateCreated)}
                </span>
              </span>
              <span className="shrink-0 text-[12.5px] font-black tabular-nums text-foreground">
                {formatCurrency(o.revenue, currency)}
              </span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  ) : null;

  return (
    <div className="space-y-5">
      <SetBreadcrumb label={campaign.name} />
      {campaign.status === "sending" ? <AutoRefresh intervalMs={ab?.phase === "testing" ? 30_000 : 5000} /> : null}

      <Link
        href="/campaigns"
        className="inline-flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground"
      >
        <RiArrowLeftLine className="size-4" /> Campaigns
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-[19px] font-black tracking-[-0.02em] text-foreground">
            {campaign.name}
            <Chip tone={STATUS_TONE[campaign.status]} dot why={STATUS_WHY[campaign.status]}>
              {CAMPAIGN_STATUS_LABEL[campaign.status]}
            </Chip>
            <Chip why={`Sent over ${meta.label}.`}>{meta.label}</Chip>
            {ab ? (
              <Chip tone="info" why="Two subject lines were tested on a sample; the winner went to everyone else.">
                <RiFlaskLine className="size-3" /> A/B
              </Chip>
            ) : null}
          </h1>
          <p className="mt-1.5 text-[12.5px] text-muted-foreground">
            {campaign.segmentName ? (
              <>
                Audience:{" "}
                {/* A non-openers audience has no segment behind it — its name
                    already says what it is, so it must not pretend to link. */}
                {campaign.segmentId && campaign.audienceKind === "segment" ? (
                  <Link href={`/segments/${campaign.segmentId}`} className="font-bold text-foreground hover:underline">
                    {campaign.segmentName}
                  </Link>
                ) : (
                  <span className="font-bold text-foreground">{campaign.segmentName}</span>
                )}
              </>
            ) : null}
            {campaign.completedAt ? (
              <>
                {campaign.segmentName ? " · " : ""}
                finished {formatRelative(campaign.completedAt)}
              </>
            ) : campaign.status === "scheduled" && campaign.scheduledAt ? (
              <>
                {campaign.segmentName ? " · " : ""}
                sends {formatDateTime(campaign.scheduledAt)}
              </>
            ) : null}
            {author ? <> · created by {author.name}</> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CampaignActions
            id={campaign.id}
            status={campaign.status}
            channel={campaign.channel}
            canSend={canSend && !headerResend}
            recipientCount={campaign.recipientCount}
          />
          {headerResend && resend ? (
            <ResendCta campaignId={id} nonOpeners={resend.nonOpeners} canSend={canSend} variant="header" />
          ) : null}
        </div>
      </div>

      {resend?.existingResendId ? (
        <p className="text-[12px] text-muted-foreground">
          A resend of this campaign exists —{" "}
          <Link href={`/campaigns/${resend.existingResendId}`} className="font-bold text-foreground hover:underline">
            view it
          </Link>
          .
        </p>
      ) : null}

      <MetricRow
        label="Delivery"
        cells={[
          {
            key: "recipients",
            label: "Recipients",
            value: formatNumber(campaign.recipientCount),
            note: campaign.recipientCount > 0 ? "frozen when it was scheduled" : "materializes at schedule time",
          },
          {
            key: "sent",
            label: "Sent",
            value: formatNumber(campaign.sentCount),
            note: "accepted by the provider",
          },
          {
            key: "failed",
            label: "Failed",
            value: formatNumber(campaign.failedCount),
            // A zero is not a problem, and colouring it red would teach the
            // reader to ignore the colour.
            tone: campaign.failedCount > 0 ? "risk" : undefined,
            note: campaign.failedCount > 0 ? "rejected — reasons in the log" : "none rejected",
            href: campaign.failedCount > 0 ? `/campaigns/${id}?status=failed` : undefined,
          },
          {
            key: "skipped",
            label: "Skipped",
            value: formatNumber(campaign.skippedCount),
            note: skipNote(engagement?.skipReasons ?? []) ?? undefined,
            href: campaign.skippedCount > 0 ? `/campaigns/${id}?status=skipped` : undefined,
          },
        ]}
      />

      {/* Progress only while there is progress to watch. On a finished campaign
          the bar re-states the Delivery band above it in a second visual
          language, which is where the old 16-card layout spent its room. */}
      {inFlight && campaign.recipientCount > 0 ? (
        <Panel
          title="Send progress"
          caption={
            campaign.status === "sending"
              ? "Where the frozen audience stands right now — this page refreshes itself until the send finishes."
              : "The audience is frozen and every recipient is waiting on the clock above."
          }
        >
          {/* The held segment only appears where holding is a thing that
              happens. A legend entry reading "Held (A/B) 0" on a campaign with
              no test is a category the reader has to rule out. */}
          <CategoryBar
            values={[
              campaign.sentCount,
              campaign.failedCount,
              campaign.skippedCount,
              pendingCount,
              ...(ab ? [heldCount] : []),
            ]}
            labels={["Sent", "Failed", "Skipped", "Pending", ...(ab ? ["Held (A/B)"] : [])]}
          />
        </Panel>
      ) : null}

      {showEngagement ? (
        <MetricRow
          label="Engagement"
          cells={[
            {
              key: "opened",
              label: "Opened",
              value: pct(campaign.openCount, campaign.sentCount),
              note: `${formatNumber(campaign.openCount)} unique · incl. Apple auto-opens`,
            },
            {
              key: "clicked",
              label: "Clicked",
              value: pct(campaign.clickCount, campaign.sentCount),
              tone: "ok",
              note: `${formatNumber(campaign.clickCount)} unique — the reliable metric`,
            },
            {
              key: "cto",
              label: "Click-to-open",
              value: pct(campaign.clickCount, campaign.openCount),
              note: "of openers who clicked",
            },
            {
              key: "unsub",
              label: "Unsubscribed",
              value: formatNumber(campaign.unsubscribeCount),
              tone: campaign.unsubscribeCount > 0 ? "warn" : undefined,
              note: "left the list from this send",
            },
          ]}
        />
      ) : null}

      {attribution ? (
        <MetricRow
          label="Money"
          cells={[
            {
              key: "revenue",
              label: "Attributed revenue",
              value: formatCurrency(attribution.revenue, currency),
              note:
                attribution.orders === 0
                  ? `no orders attributed yet — orders within the ${attrWindow}-day window after a click land here`
                  : `${attrWindow}-day click window · inc-VAT, net of refunds`,
            },
            {
              key: "orders",
              label: "Orders",
              value: formatNumber(attribution.orders),
              note: "last-touch after a click",
            },
            {
              key: "buyers",
              label: "Buyers",
              value: formatNumber(attribution.buyers),
              note: "unique customers who ordered",
            },
            {
              key: "conversion",
              label: "Conversion",
              value: attribution.conversionPct != null ? `${attribution.conversionPct}%` : "—",
              tone: attribution.conversionPct != null && attribution.conversionPct > 0 ? "ok" : undefined,
              // "delivered" would imply a bounce signal. Nothing ingests provider
              // delivery events, so the denominator is sent_count and says so.
              note: "buyers ÷ sent",
            },
          ]}
        />
      ) : null}

      {ab || linkPanel || ordersPanel ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {ab && verdict ? (
            <AbTestPanel caption={abCaption} winnerMetric={ab.winnerMetric} verdict={verdict} blocks={abBlocks} />
          ) : null}
          {/* With an A/B panel taking the left half these stack on the right;
              without one they share the row. */}
          {ab ? (
            linkPanel || ordersPanel ? (
              <div className="flex flex-col gap-4">
                {linkPanel}
                {ordersPanel}
              </div>
            ) : null
          ) : (
            <>
              {linkPanel}
              {ordersPanel}
            </>
          )}
        </div>
      ) : null}

      <RecipientsTable
        campaignId={id}
        rows={sends}
        total={total}
        offset={offset}
        pageSize={PAGE}
        status={status}
        eng={eng}
        showEngagement={showEngagement}
        counts={{
          sent: campaign.sentCount,
          failed: campaign.failedCount,
          skipped: campaign.skippedCount,
          pending: pendingCount,
          held: heldCount,
        }}
        buyerKeys={buyerKeys}
        recipientCount={campaign.recipientCount}
        hasAb={Boolean(ab)}
      />

      {/* The only place staff can read the HTML that actually went out, and the
          only entry point to the designer from this page — so it is collapsed,
          not dropped. */}
      <details className="rounded-[10px] border bg-card">
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-3 text-[13px] font-bold text-foreground">
          What we sent
          {campaign.subject ? (
            <span className="min-w-0 truncate font-normal text-muted-foreground">{campaign.subject}</span>
          ) : null}
        </summary>
        <div className="border-t px-4 py-3.5 text-[13px]">
          {campaign.status === "draft" && isEmail ? (
            <Link
              href={`/campaigns/${id}/design`}
              className={buttonVariants({ variant: "outline", size: "sm", className: "mb-3" })}
            >
              <RiPaletteLine className="size-4" /> Design email
            </Link>
          ) : null}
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
        </div>
      </details>
    </div>
  );
}
