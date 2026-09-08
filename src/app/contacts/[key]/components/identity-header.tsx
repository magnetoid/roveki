import { contactDisplayName } from "@/lib/format";
import { RiBuilding2Line } from "@/lib/icons/remix-shim";
import { ContactPresenceDot } from "@/components/customers/contact-presence-dot";
import { QuickNoteButton } from "@/components/notes/quick-note-button";
import { OwnerAssign, type AssignableUser } from "@/components/customers/owner-assign";
import { RegenerateSummaryButton } from "@/components/customers/regenerate-summary-button";
import type { ProfileContact, ProfileSummary } from "@/lib/crm/customer-profile";

export function IdentityHeader({
  s,
  contact,
  users,
  canAssign,
  aiOn,
}: {
  s: ProfileSummary;
  contact: ProfileContact | null;
  users: AssignableUser[];
  canAssign: boolean;
  aiOn: boolean;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{contactDisplayName(s, s.customerKey)}</h1>
          <ContactPresenceDot email={s.email ?? s.customerKey} />
        </div>
        {contact?.company || s.email ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            {contact?.company ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <RiBuilding2Line className="size-3.5 text-muted-foreground" /> {contact.company}
              </span>
            ) : null}
            {contact?.company && s.email ? <span className="text-muted-foreground">·</span> : null}
            {s.email ? <span className="text-muted-foreground">{s.email}</span> : null}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <QuickNoteButton entity={{ type: "contact", id: s.customerKey, label: contactDisplayName(s, s.customerKey) }} />
        <OwnerAssign
          customerKey={s.customerKey}
          currentOwnerId={s.ownerUserId}
          users={users}
          canAssign={canAssign}
        />
        <RegenerateSummaryButton customerKey={s.customerKey} configured={aiOn} />
      </div>
    </div>
  );
}
