import Link from "next/link";
import { contactDisplayName } from "@/lib/format";
import type { ProfileContact, ProfileSummary } from "@/lib/crm/customer-profile";

export function FooterBreadcrumbs({ s, contact }: { s: ProfileSummary; contact: ProfileContact | null }) {
  return (
    <nav aria-label="Breadcrumb" className="mt-6 border-t pt-4 text-sm text-muted-foreground">
      <ol className="flex flex-wrap items-center gap-1.5">
        <li>
          <Link href="/contacts" className="hover:text-foreground hover:underline">Contacts</Link>
        </li>
        {contact?.company ? (
          <>
            <li aria-hidden>/</li>
            <li>
              <Link
                href={`/companies/${encodeURIComponent(contact.company)}`}
                className="hover:text-foreground hover:underline"
              >
                {contact.company}
              </Link>
            </li>
          </>
        ) : null}
        <li aria-hidden>/</li>
        <li className="font-medium text-foreground">{contactDisplayName(s, s.customerKey)}</li>
      </ol>
    </nav>
  );
}
