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

const TH = "px-[22px] py-2 text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground";

/** The band pill. Only the top band takes the solid treatment — a table where
 *  every row is emphasised has emphasised nothing. */
function BandPill({ band }: { band: string | null }) {
  if (!band) return <span className="text-muted-foreground">—</span>;
  const label = FREQUENCY_BAND_SHORT[band] ?? capitalize(labelize(band));
  return (
    <span
      title="Purchase cadence, derived from this contact's own order history by the nightly recompute."
      className={cn(
        "inline-flex w-fit rounded-full px-2 py-[1px] text-10p5 font-semibold",
        band === "frequent_vip" ? "bg-foreground text-background" : "bg-muted text-label",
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
}: {
  members: CompanyContact[];
  currency: string;
  /** The computed line saying what these columns are measured on (ADR 0011). */
  basis: string;
}) {
  return (
    <section id="members" className="scroll-mt-20 overflow-hidden rounded-[10px] border bg-card">
      <div className="px-[22px] pb-3 pt-4">
        <h3 className="text-14p5 font-semibold text-foreground">Members</h3>
        <p className="mt-1 text-xs leading-[1.5] text-muted-foreground">{basis}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-12p5">
          <thead className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
            <tr>
              <th className={TH}>Contact</th>
              <th className={TH}>Type</th>
              <th className={cn(TH, "text-right")}>Orders</th>
              <th className={cn(TH, "text-right")}>Spend</th>
              <th className={cn(TH, "text-right")}>Last order</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {members.map((m) => (
              <tr key={m.customerKey} className="transition-colors hover:bg-accent/40">
                <td className="max-w-[280px] px-[22px] py-2.5">
                  <Link href={`/contacts/${encodeURIComponent(m.customerKey)}`} className="hover:underline">
                    <span className="block truncate font-medium text-foreground">{m.name}</span>
                    <span className="mt-[1px] block truncate text-11 text-muted-foreground">
                      {m.email ?? m.customerKey}
                      {m.customerType ? ` · ${capitalize(labelize(m.customerType))}` : ""}
                      {m.phone ? <span className="hidden md:inline"> · {m.phone}</span> : null}
                    </span>
                  </Link>
                </td>
                <td className="px-[22px] py-2.5">
                  <BandPill band={m.frequencyBand} />
                </td>
                <td className="px-[22px] py-2.5 text-right tabular-nums text-label">
                  {formatNumber(m.orders ?? 0)}
                </td>
                <td className="px-[22px] py-2.5 text-right font-medium tabular-nums text-foreground">
                  {formatCurrency(m.totalSpent, currency)}
                </td>
                <td className="px-[22px] py-2.5 text-right text-muted-foreground">
                  {m.lastOrderAt ? formatRelative(m.lastOrderAt) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
