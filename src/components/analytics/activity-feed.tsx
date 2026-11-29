import { RiChat1Line, RiCircleLine, RiListCheck2, RiShoppingBagLine, RiStickyNoteLine } from "@/lib/icons/remix-shim";
import { formatRelative } from "@/lib/format";

const ICON: Record<string, typeof RiCircleLine> = {
  order: RiShoppingBagLine,
  note: RiStickyNoteLine,
  task: RiListCheck2,
  message: RiChat1Line,
};

export function ActivityFeed({
  items,
}: {
  items: { kind: string; title: string; detail: string | null; ts: string | Date }[];
}) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="space-y-1">
      {items.map((it, i) => {
        const Icon = ICON[it.kind] ?? RiCircleLine;
        return (
          <li key={i} className="flex items-start gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/40">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
              <Icon className="size-3.5 text-muted-foreground" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-sm font-medium">{it.title}</span>
                <span className="text-xs text-muted-foreground">{formatRelative(it.ts)}</span>
              </div>
              {it.detail ? (
                <p className="line-clamp-1 text-sm text-muted-foreground">{it.detail}</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
