import Link from "next/link";
import { RiAlertLine } from "@/lib/icons/remix-shim";
import type { DuplicateContact } from "@/lib/crm/customer-profile";

export function PossibleDuplicatesBanner({ possibleDuplicates }: { possibleDuplicates: DuplicateContact[] }) {
  return possibleDuplicates.length > 0 ? (
    <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <RiAlertLine className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <div className="min-w-0">
        <span className="font-medium">Possible duplicate{possibleDuplicates.length > 1 ? "s" : ""}.</span>{" "}
        This account may be the same person/clinic under another email — review before messaging or reporting:
        <ul className="mt-1.5 space-y-0.5">
          {possibleDuplicates.map((d) => (
            <li key={d.customerKey} className="flex flex-wrap items-center gap-x-2">
              <Link href={`/contacts/${encodeURIComponent(d.customerKey)}`} className="font-medium hover:underline">
                {d.name}
              </Link>
              <span className="text-xs text-muted-foreground">· {d.reason}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  ) : null;
}
