import { RiAlertLine, RiInformationLine, RiLightbulbLine } from "@/lib/icons/remix-shim";
import type { Opportunity, OppLevel } from "@/lib/crm/opportunities";

const STYLE: Record<OppLevel, { ring: string; fg: string; icon: typeof RiInformationLine }> = {
  high: { ring: "bg-rose-100 dark:bg-rose-500/15", fg: "text-rose-600 dark:text-rose-400", icon: RiAlertLine },
  medium: { ring: "bg-amber-100 dark:bg-amber-500/15", fg: "text-amber-600 dark:text-amber-400", icon: RiLightbulbLine },
  info: { ring: "bg-blue-100 dark:bg-blue-500/15", fg: "text-blue-600 dark:text-blue-400", icon: RiInformationLine },
};

export function OpportunitiesPanel({ opportunities }: { opportunities: Opportunity[] }) {
  if (opportunities.length === 0) {
    return <p className="text-sm text-muted-foreground">No outstanding prompts — this account looks healthy.</p>;
  }
  return (
    <ul className="space-y-2.5">
      {opportunities.map((o, i) => {
        const s = STYLE[o.level];
        const Icon = s.icon;
        return (
          <li key={i} className="flex items-start gap-3">
            <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${s.ring}`}>
              <Icon className={`size-3.5 ${s.fg}`} />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-medium">{o.title}</div>
              <div className="text-sm text-muted-foreground">{o.action}</div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
