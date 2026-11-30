import { ActivityIcon, CreditCardIcon, EyeIcon, FileTextIcon, MousePointer2Icon, ShoppingCartIcon, UserCheckIcon } from "lucide-react";
import { formatRelative } from "@/lib/format";
import type { CustomerEvent } from "@/lib/crm/tracking";

const ICON: Record<string, typeof EyeIcon> = {
  pageview: EyeIcon,
  product_view: FileTextIcon,
  add_to_cart: ShoppingCartIcon,
  checkout_started: CreditCardIcon,
  checkout: CreditCardIcon,
  popup_shown: MousePointer2Icon,
  popup_clicked: MousePointer2Icon,
  identify: UserCheckIcon,
};
const LABEL: Record<string, string> = {
  pageview: "Viewed page",
  product_view: "Viewed product",
  add_to_cart: "Added to cart",
  checkout_started: "Started checkout",
  checkout: "Checked out",
  popup_shown: "Saw popup",
  popup_clicked: "Clicked popup",
  identify: "Identified",
};

/** Recent on-site behaviour for this customer (§ tracking) — page/product views,
 * cart, checkout and popup interactions captured by the website snippet. */
export function WebsiteActivityPanel({ events }: { events: CustomerEvent[] }) {
  if (!events.length) {
    return <p className="text-sm text-muted-foreground">No website activity tracked yet — install the tracking snippet and identified visits will appear here.</p>;
  }

  const lastSeen = events[0]?.createdAt ?? null;
  const pathCounts = new Map<string, number>();
  for (const e of events) {
    const key = e.path || e.name;
    if (key) pathCounts.set(key, (pathCounts.get(key) ?? 0) + 1);
  }
  const topPath = [...pathCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{events.length} recent event{events.length === 1 ? "" : "s"}</span>
        {lastSeen ? <span>Last seen {formatRelative(lastSeen)}</span> : null}
        {topPath ? <span className="truncate">Most viewed: {topPath}</span> : null}
      </div>
      <ul className="space-y-1.5">
      {events.map((e, i) => {
        const Icon = ICON[e.type] ?? ActivityIcon;
        const label = LABEL[e.type] ?? e.type;
        const detail = e.name || e.path || "";
        return (
          <li key={i} className="flex items-center gap-2 text-sm">
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="shrink-0 font-medium">{label}</span>
            {detail ? <span className="truncate text-muted-foreground">{detail}</span> : null}
            {e.value ? <span className="shrink-0 text-muted-foreground">· £{e.value}</span> : null}
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{e.createdAt ? formatRelative(e.createdAt) : ""}</span>
          </li>
        );
      })}
      </ul>
    </>
  );
}
