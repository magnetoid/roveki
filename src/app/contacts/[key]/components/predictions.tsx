import { StatCard } from "@/components/tremor/stat";
import { formatCurrency } from "@/lib/format";
import type { ProfileSummary } from "@/lib/crm/customer-profile";

export function Predictions({ s, currency }: { s: ProfileSummary; currency: string }) {
  return s.predictedClv != null || s.churnRisk != null ? (
    <div className="dc-stagger mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <StatCard
        label="Predicted value (12m)"
        value={s.predictedClv != null ? formatCurrency(s.predictedClv, currency) : "—"}
        sub="estimated ex-VAT, next 12 months"
        accentClass="before:bg-violet-500"
      />
      <StatCard
        label="Churn risk"
        value={s.churnRisk != null ? `${s.churnRisk}%` : "—"}
        sub={
          s.churnRisk == null
            ? undefined
            : s.churnRisk < 34
              ? "low — buying on cadence"
              : s.churnRisk < 67
                ? "watch — slipping overdue"
                : "high — well past due"
        }
        accentClass={
          s.churnRisk == null
            ? undefined
            : s.churnRisk < 34
              ? "before:bg-emerald-500"
              : s.churnRisk < 67
                ? "before:bg-amber-500"
                : "before:bg-rose-500"
        }
      />
    </div>
  ) : null;
}
