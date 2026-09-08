import { RiAlertLine } from "@/lib/icons/remix-shim";
import { contactDisplayName, formatDate, formatDays } from "@/lib/format";
import type { ProfileSummary } from "@/lib/crm/customer-profile";

export function ReorderOverdueAlert({ isOverdue, s }: { isOverdue: boolean; s: ProfileSummary }) {
  return isOverdue ? (
    <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <RiAlertLine className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <div>
        <span className="font-medium">Reorder overdue.</span>{" "}
        {contactDisplayName(s, s.customerKey)} usually reorders about every{" "}
        <span className="font-medium">{formatDays(s.medianInterpurchaseDays)}</span> — last order was{" "}
        <span className="font-medium">{formatDays(s.recencyDays)}</span> ago
        {s.predictedNextOrderAt ? <> (predicted {formatDate(s.predictedNextOrderAt)})</> : null}. Good
        candidate for a reorder reminder or a sales follow-up.
      </div>
    </div>
  ) : null;
}
