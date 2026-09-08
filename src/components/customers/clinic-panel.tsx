import Link from "next/link";
import { RiBuilding2Line } from "@/lib/icons/remix-shim";
import { formatCurrency } from "@/lib/format";
import type { ClinicMate } from "@/lib/crm/customer-profile";

/** Other contacts at the same clinic/company (§23 clinic grouping). Page renders
 * only when there are mates. */
export function ClinicPanel({
  company,
  mates,
  currency,
}: {
  company: string | null;
  mates: ClinicMate[];
  currency: string;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <RiBuilding2Line className="size-3.5" /> Other contacts at {company ?? "this clinic"}
      </div>
      <ul className="space-y-1">
        {mates.map((mt) => (
          <li key={mt.customerKey} className="flex items-center justify-between gap-3 text-sm">
            <Link
              href={`/contacts/${encodeURIComponent(mt.customerKey)}`}
              className="truncate hover:underline"
            >
              {mt.name}
            </Link>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {formatCurrency(mt.totalSpent, currency)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
