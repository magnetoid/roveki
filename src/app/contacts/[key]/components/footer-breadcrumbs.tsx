import Link from "next/link";
import { contactDisplayName } from "@/lib/format";
import { companyHref } from "@/lib/crm/company-links";
import type { ProfileContact, ProfileSummary } from "@/lib/crm/customer-profile";

export function FooterBreadcrumbs({
  s,
  contact,
  companiesEnabled,
}: {
  s: ProfileSummary;
  contact: ProfileContact | null;
  /** Companies PLUGIN toggle — off, the company crumb is plain text. */
  companiesEnabled: boolean;
}) {
  const companyLink = companyHref(contact?.company, companiesEnabled);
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
              {companyLink ? (
                <Link href={companyLink} className="hover:text-foreground hover:underline">
                  {contact.company}
                </Link>
              ) : (
                contact.company
              )}
            </li>
          </>
        ) : null}
        <li aria-hidden>/</li>
        <li className="font-medium text-foreground">{contactDisplayName(s, s.customerKey)}</li>
      </ol>
    </nav>
  );
}
