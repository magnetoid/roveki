import Link from "next/link";
import { Chip } from "@/components/briefing/chips";
import { FREQUENCY_BAND_SHORT } from "@/lib/ui/labels";
import { formatDateTime, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LeadRow } from "@/lib/landing/stats";
import type { LandingLeadsEmpty } from "@/lib/landing/landing-copy";

/**
 * The leads table — every submission this page captured, with the contact
 * context a bare submission row lacks.
 *
 * Server component on purpose. The mockup shows no sorting and no filtering, so
 * nothing here needs state; promoting the table to a client component would
 * ship every lead's name, email and employer into the RSC payload as props for
 * no interaction at all.
 *
 * The chip in the contact cell answers the question the old table left open:
 * did this lead become a contact? "Not linked" is the important one — it means
 * `upsertContactFromLead()` threw during submit, so the lead was never tagged
 * and no automation enrolled it. Until now that failure was invisible.
 */

/** The name to lead the row with: what they typed, else what the CRM knows,
 *  else the address itself. */
function displayName(r: LeadRow): string {
  const typed = r.name?.trim();
  if (typed) return typed;
  const known = `${r.contactFirstName ?? ""} ${r.contactLastName ?? ""}`.trim();
  return known || r.email;
}

function LeadChip({ r }: { r: LeadRow }) {
  if (!r.customerKey) {
    return (
      <Chip tone="warn" why="The contact record could not be created for this lead, so no tag was applied and no automation enrolled it.">
        Not linked
      </Chip>
    );
  }
  if (r.isNew) {
    return (
      <Chip tone="info" why="No earlier order and no earlier lead existed for this address when the form was submitted.">
        New contact
      </Chip>
    );
  }
  const band = r.frequencyBand ? FREQUENCY_BAND_SHORT[r.frequencyBand] : undefined;
  return (
    <Chip
      tone="neutral"
      why={
        band
          ? `Already a contact, on the ${band} frequency band.`
          : "Already a contact before this submission — an earlier order or an earlier lead."
      }
    >
      {band ? `Existing · ${band}` : "Existing"}
    </Chip>
  );
}

export function LeadsTable({
  rows,
  empty,
  footer,
  exportHref,
}: {
  rows: LeadRow[];
  /** Shown in place of the table, with the reason there is nothing to show. */
  empty: LandingLeadsEmpty;
  /** The count + GDPR provenance line. Null hides the whole footer strip. */
  footer: string | null;
  /** Manager+ only — the CSV hands over raw lead PII. Null hides the link. */
  exportHref: string | null;
}) {
  if (rows.length === 0) {
    return (
      <div className="rounded-[10px] border bg-card px-6 py-10 text-center">
        <p className="text-sm font-medium text-foreground">{empty.title}</p>
        <p className="mx-auto mt-1.5 max-w-md text-12p5 leading-[1.6] text-muted-foreground">{empty.body}</p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-[10px] border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-12p5">
          <thead>
            <tr className="border-b bg-muted/30 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
              <th className="px-[18px] py-2 font-semibold">Contact</th>
              <th className="hidden w-[170px] px-[18px] py-2 font-semibold sm:table-cell">Company</th>
              <th className="hidden w-[110px] px-[18px] py-2 font-semibold md:table-cell">Consent</th>
              <th className="w-[110px] px-[18px] py-2 text-right font-semibold">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rows.map((r) => {
              const name = displayName(r);
              const secondary = name === r.email ? "no name given" : r.email;
              const company = r.company?.trim() || r.contactCompany?.trim() || null;
              return (
                <tr key={r.id} className="align-middle hover:bg-muted/30">
                  <td className="px-[18px] py-[11px]">
                    <div className="flex flex-wrap items-center gap-[7px]">
                      {r.customerKey ? (
                        <Link
                          href={`/contacts/${encodeURIComponent(r.customerKey)}`}
                          className="font-medium text-foreground hover:underline"
                        >
                          {name}
                        </Link>
                      ) : (
                        <span className="font-medium text-foreground">{name}</span>
                      )}
                      <LeadChip r={r} />
                    </div>
                    <div className="mt-[2px] text-11p5 text-muted-foreground">{secondary}</div>
                  </td>
                  <td className={cn("hidden px-[18px] py-[11px] sm:table-cell", company ? "text-label" : "text-muted-foreground/60")}>
                    {company ?? "—"}
                  </td>
                  <td className="hidden px-[18px] py-[11px] md:table-cell">
                    <span
                      // The exact wording they agreed to, snapshotted per row at
                      // submit time — one hover away rather than stored and never shown.
                      title={r.consentText ?? undefined}
                      className={cn(r.consentGiven ? "font-medium text-delta-up" : "text-muted-foreground")}
                    >
                      {r.consentGiven ? "Given" : "Not given"}
                    </span>
                  </td>
                  <td className="px-[18px] py-[11px] text-right text-muted-foreground">
                    <span title={formatDateTime(r.createdAt)}>{formatRelative(r.createdAt)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {footer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/30 px-[18px] py-3">
          <span className="text-xs text-muted-foreground">{footer}</span>
          {exportHref ? (
            <a href={exportHref} className="text-xs font-medium text-foreground hover:underline">
              Export CSV →
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
