/**
 * The Members table — the account's contacts with their individual states.
 *
 * This is the page's primary table (an account can have dozens of members), so
 * it is the full `/deals`-and-contact-360 table idiom rather than the Briefing
 * `MiniTable`, which is the in-panel form for the four-to-six rows that support
 * a finding.
 *
 * Two columns the redesign drops are REHOMED onto the identity cell rather than
 * deleted: the phone number (md+ only), and `customer_profile.customer_type` —
 * the practitioner type staff maintain by hand, which the Type column no longer
 * carries now that it shows the derived frequency band. Neither has another
 * surface at account level.
 *
 * Server component.
 */
import Link from "next/link";
import type { CompanyContact } from "@/lib/crm/companies";
import { capitalize, formatCurrency, formatNumber, formatRelative } from "@/lib/format";
import { FREQUENCY_BAND_SHORT, labelize } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const TH = "px-[22px]";

/** The band pill. Only the top band takes the solid treatment — a table where
 *  every row is emphasised has emphasised nothing. */
function BandPill({ band }: { band: string | null }) {
  if (!band) return <span className="text-muted-foreground">—</span>;
  const label = FREQUENCY_BAND_SHORT[band] ?? capitalize(labelize(band));
  return (
    <span
      title="Purchase cadence, derived from this contact's own order history by the nightly recompute."
      className={cn(
        "inline-flex w-fit rounded-full px-2 py-[1px] text-2xs font-semibold",
        band === "frequent_vip" ? "bg-heading text-background" : "bg-muted text-label",
      )}
    >
      {label}
    </span>
  );
}

export function MembersTable({
  members,
  currency,
  basis,
  store = true,
}: {
  members: CompanyContact[];
  currency: string;
  /** The computed line saying what these columns are measured on (ADR 0011). */
  basis: string;
  /** False while the Online store is off: no Orders, Spend or Last order columns. */
  store?: boolean;
}) {
  return (
    <section id="members" className="scroll-mt-20 overflow-hidden rounded-xl border bg-card">
      <div className="px-[22px] pb-3 pt-4">
        <h3 className="text-base font-semibold text-foreground">Members</h3>
        <p className="mt-1 text-xs leading-[1.5] text-muted-foreground">{basis}</p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={TH}>Contact</TableHead>
            {store ? <TableHead className={TH}>Type</TableHead> : null}
            {store ? (
              <>
                <TableHead className={cn(TH, "text-right")}>Orders</TableHead>
                <TableHead className={cn(TH, "text-right")}>Spend</TableHead>
                <TableHead className={cn(TH, "text-right")}>Last order</TableHead>
              </>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m) => (
            <TableRow key={m.customerKey}>
              <TableCell className="max-w-[280px] px-[22px]">
                <Link href={`/contacts/${encodeURIComponent(m.customerKey)}`} className="hover:underline">
                  <span className="block truncate font-medium text-foreground">{m.name}</span>
                  <span className="mt-[1px] block truncate text-xs text-muted-foreground">
                    {m.email ?? m.customerKey}
                    {m.customerType ? ` · ${capitalize(labelize(m.customerType))}` : ""}
                    {m.phone ? <span className="hidden md:inline"> · {m.phone}</span> : null}
                  </span>
                </Link>
              </TableCell>
              {store ? (
                <TableCell className="px-[22px]">
                  <BandPill band={m.frequencyBand} />
                </TableCell>
              ) : null}
              {store ? (
                <>
              <TableCell className="px-[22px] text-right tabular-nums text-label">
                {formatNumber(m.orders ?? 0)}
              </TableCell>
              <TableCell className="px-[22px] text-right font-medium tabular-nums text-foreground">
                {formatCurrency(m.totalSpent, currency)}
              </TableCell>
              <TableCell className="px-[22px] text-right text-muted-foreground">
                {m.lastOrderAt ? formatRelative(m.lastOrderAt) : "—"}
              </TableCell>
                </>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
