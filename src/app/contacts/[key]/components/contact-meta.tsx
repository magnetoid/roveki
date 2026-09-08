import { RiMailLine, RiMapPinLine, RiPhoneLine } from "@/lib/icons/remix-shim";
import { formatDate } from "@/lib/format";
import { ENGAGEMENT_LABELS, engagementBadgeClass, type EngagementBand } from "@/lib/crm/engagement";
import type { ProfileContact, ProfileSummary } from "@/lib/crm/customer-profile";
import type { getOmnisendStatus } from "@/lib/omnisend/enrich";

type Omnisend = Awaited<ReturnType<typeof getOmnisendStatus>>;

export function ContactMeta({
  s,
  contact,
  addressLine,
  omnisend,
  band,
}: {
  s: ProfileSummary;
  contact: ProfileContact | null;
  addressLine: string;
  omnisend: Omnisend;
  band: EngagementBand | null;
}) {
  return contact?.phone || s.whatsapp || addressLine || omnisend?.status ? (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
      {omnisend?.status ? (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
            omnisend.status === "subscribed"
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : omnisend.status === "unsubscribed"
                ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                : "bg-muted text-muted-foreground"
          }`}
          title={omnisend.consentAt ? `Since ${formatDate(omnisend.consentAt)} · Omnisend` : "Omnisend"}
        >
          <RiMailLine className="size-3.5" />
          Email{" "}
          {omnisend.status === "subscribed"
            ? "subscribed"
            : omnisend.status === "unsubscribed"
              ? "unsubscribed"
              : "not subscribed"}
        </span>
      ) : null}
      {band ? (
        <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${engagementBadgeClass(band)}`}>
          {ENGAGEMENT_LABELS[band]}
        </span>
      ) : null}
      {contact?.phone ? (
        <span className="inline-flex items-center gap-2">
          <RiPhoneLine className="size-3.5" /> {contact.phone}
        </span>
      ) : null}
      {s.whatsapp ? (
        <span className="inline-flex items-center gap-2">
          <RiPhoneLine className="size-3.5" /> WhatsApp {s.whatsapp}
        </span>
      ) : null}
      {addressLine ? (
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLine)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-foreground hover:underline"
          title="Open in Google Maps"
        >
          <RiMapPinLine className="size-3.5 text-muted-foreground" /> {addressLine}
        </a>
      ) : null}
    </div>
  ) : null;
}
