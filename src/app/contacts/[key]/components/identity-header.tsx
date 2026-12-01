import Link from "next/link";
import { ArrowLeftIcon, MapPinIcon } from "lucide-react";
import { contactDisplayName, initials, toNumber } from "@/lib/format";
import { REORDER_LABELS } from "@/lib/ui/labels";
import { BackLink } from "@/components/back-link";
import { buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/briefing/chips";
import type { Tone } from "@/components/briefing/tone";
import { ContactPresenceDot } from "@/components/customers/contact-presence-dot";
import { OwnerAssign, type AssignableUser } from "@/components/customers/owner-assign";
import { LogCallButton } from "@/components/customers/log-call-button";
import { NewOrderButton } from "@/components/orders/start-order";
import { QuickActions } from "@/components/customers/quick-actions";
import type { HealthScore, ProfileContact, ProfileSummary } from "@/lib/crm/customer-profile";

/**
 * Who this is, in one band that stays on screen.
 *
 * The record page used to open with five stacked blocks — name, contact line,
 * status badges, segment chips, an action bar — before the first fact about the
 * account. They are one object, so they are drawn as one: the CLINIC is the
 * heading (the person is a contact AT it, which is how the sales team speaks
 * about the account), the badges say what state it is in, and the meta line
 * carries everything you would read out on a call.
 *
 * Sticky beneath the app shell's own header (`app-header-safe`, 3.5rem + the
 * status-bar inset, z-30), at z-20 so it slides under it rather than over the
 * breadcrumb bar. The negative gutters let its background reach the edges of
 * the content column while the text stays on the page's own margin.
 *
 * Empty fields are dropped silently. A header that prints "No phone" spends a
 * line of the most valuable space on the page saying nothing.
 */

const HEALTH_TONE: Record<string, Tone> = {
  VIP: "info",
  Healthy: "ok",
  "Needs attention": "warn",
  "At risk": "risk",
  Churned: "risk",
};

const LIFECYCLE_TONE: Record<string, Tone> = {
  Active: "ok",
  New: "info",
  "At-Risk": "warn",
  Lapsed: "warn",
  Churned: "risk",
};

const REORDER_TONE: Record<string, Tone> = {
  overdue: "risk",
  due_soon: "warn",
  coming_up: "info",
};

/** "Reorder 21 days overdue" / "Reorder due in 4 days" / "Reorder coming up". */
function reorderLabel(status: string, daysUntilDue: number | null): string {
  if (daysUntilDue != null) {
    const d = Math.abs(Math.round(daysUntilDue));
    if (daysUntilDue < 0) return `Reorder ${d} day${d === 1 ? "" : "s"} overdue`;
    if (status === "due_soon" || status === "coming_up") return `Reorder due in ${d} day${d === 1 ? "" : "s"}`;
  }
  return `Reorder ${(REORDER_LABELS[status] ?? status).toLowerCase()}`;
}

export function IdentityHeader({
  s,
  contact,
  health,
  users,
  canAssign,
  canOrder,
  lifecycleSegmentId,
  rfmSegmentId,
  reorderSegmentId,
  wooHref,
  addressLine,
  storeUrl,
  aiOn,
  storeOn,
}: {
  s: ProfileSummary;
  contact: ProfileContact | null;
  health: HealthScore;
  users: AssignableUser[];
  canAssign: boolean;
  canOrder: boolean;
  lifecycleSegmentId: number | null;
  rfmSegmentId: number | null;
  reorderSegmentId: number | null;
  wooHref: string | null;
  addressLine: string;
  storeUrl: string | null;
  /** An AI provider is configured — gates the menu's "Regenerate AI summary". */
  aiOn: boolean;
  /** The Online store switch: off hides reorder, Woo # and ordering. */
  storeOn: boolean;
}) {
  const person = contactDisplayName(s, s.customerKey);
  // The clinic is the account; the person is who you speak to at it. When there
  // is no company on file the person IS the account, and the meta line stops
  // repeating the heading back at the reader.
  const heading = contact?.company || person;
  const showPerson = Boolean(contact?.company) && person !== contact?.company;
  const daysUntilDue = toNumber(s.daysUntilDue);
  const place = [contact?.city, contact?.postcode?.split(" ")[0]].filter(Boolean).join(" ");
  const reorder = s.reorderStatus && s.reorderStatus !== "unknown" ? s.reorderStatus : null;

  const segLink = (id: number | null, chip: React.ReactNode, key: string) =>
    id ? (
      <Link key={key} href={`/segments/${id}`} className="hover:opacity-80">
        {chip}
      </Link>
    ) : (
      <span key={key}>{chip}</span>
    );

  return (
    <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 border-b bg-background px-4 pb-4 pt-1 sm:-mx-5 sm:px-5 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8 print:static">
      <BackLink
        fallbackHref="/contacts"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-3.5" /> Contacts
      </BackLink>

      <div className="mt-2.5 flex flex-wrap items-start gap-4">
        <span
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/12 text-base font-semibold text-primary"
          aria-hidden
        >
          {initials(heading)}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <h1 className="font-heading text-3xl font-semibold leading-tight tracking-tight text-heading">{heading}</h1>
            <ContactPresenceDot email={s.email ?? s.customerKey} />
            {!storeOn ? null : health.status === "VIP" ? (
              <span className="inline-flex items-center rounded-md bg-heading px-2 py-[3px] text-xs font-semibold text-background">
                VIP
              </span>
            ) : (
              <Chip tone={HEALTH_TONE[health.status] ?? "neutral"} why={`Health score ${health.score}/100`}>
                {health.status}
              </Chip>
            )}
            {storeOn && s.lifecycleStage
              ? segLink(
                  lifecycleSegmentId,
                  <Chip tone={LIFECYCLE_TONE[s.lifecycleStage] ?? "neutral"} why="Lifecycle stage, from recency against this store's own cadence">
                    {s.lifecycleStage}
                  </Chip>,
                  "lifecycle",
                )
              : null}
            {storeOn && reorder
              ? segLink(
                  reorderSegmentId,
                  <Chip tone={REORDER_TONE[reorder] ?? "neutral"} why="Predicted from this contact's own order cycle">
                    {reorderLabel(reorder, daysUntilDue)}
                  </Chip>,
                  "reorder",
                )
              : null}
            {storeOn && s.rfmSegment
              ? segLink(
                  rfmSegmentId,
                  <Chip why={`RFM score ${s.rfmScore ?? "—"}`}>
                    {s.rfmSegment} <span className="tabular-nums opacity-60">{s.rfmScore}</span>
                  </Chip>,
                  "rfm",
                )
              : null}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            {showPerson ? <span className="font-medium text-foreground">{person}</span> : null}
            {s.email ? (
              <>
                {showPerson ? <span aria-hidden>·</span> : null}
                <a href={`mailto:${s.email}`} className="hover:text-foreground hover:underline">
                  {s.email}
                </a>
              </>
            ) : null}
            {contact?.phone ? (
              <>
                <span aria-hidden>·</span>
                <a href={`tel:${contact.phone}`} className="hover:text-foreground hover:underline">
                  {contact.phone}
                </a>
              </>
            ) : null}
            {s.whatsapp ? (
              <>
                <span aria-hidden>·</span>
                <span>WhatsApp {s.whatsapp}</span>
              </>
            ) : null}
            {place && addressLine ? (
              <>
                <span aria-hidden>·</span>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLine)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={addressLine}
                  className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
                >
                  <MapPinIcon className="size-3.5" /> {place}
                </a>
              </>
            ) : null}
            {!storeOn ? null : s.wooCustomerId ? (
              <>
                <span aria-hidden>·</span>
                {wooHref ? (
                  <a href={wooHref} target="_blank" rel="noreferrer" className="hover:text-foreground hover:underline">
                    Woo #{s.wooCustomerId}
                  </a>
                ) : (
                  <span>Woo #{s.wooCustomerId}</span>
                )}
              </>
            ) : (
              <>
                <span aria-hidden>·</span>
                <span title="No WooCommerce account — these orders were placed as a guest">Guest</span>
              </>
            )}
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1.5">
              Owner
              <OwnerAssign
                customerKey={s.customerKey}
                currentOwnerId={s.ownerUserId}
                users={users}
                canAssign={canAssign}
              />
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 print:hidden">
          <LogCallButton customerKey={s.customerKey} contactName={person} contactPhone={contact?.phone ?? null} />
          <a
            href="#send-message"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Message
          </a>
          {storeOn && canOrder ? <NewOrderButton customerKey={s.customerKey} /> : null}
          <QuickActions
            customerKey={s.customerKey}
            email={s.email}
            wooCustomerId={s.wooCustomerId}
            storeUrl={storeUrl}
            name={person}
            clinic={contact?.company ?? null}
            canEdit={canAssign}
            aiConfigured={aiOn}
          />
        </div>
      </div>
    </div>
  );
}
