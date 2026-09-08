import Link from "next/link";
import { RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";

/** Tremor-style KPI card: muted label, large value, optional sub line + leading accent.
 * Pass `href` to make the whole card a drill-down link. */
export function StatCard({
  label,
  value,
  sub,
  accentClass,
  dotClass,
  className,
  href,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  accentClass?: string; // e.g. "before:bg-blue-500" for a left accent bar
  dotClass?: string; // e.g. "bg-amber-500" for a small status dot next to the label
  className?: string;
  href?: string; // when set, the card is a clickable drill-down
}) {
  const cardCls = cn(
    "group/stat relative block overflow-hidden rounded-xl border bg-card p-4 transition-all duration-300 ease-out hover:-translate-y-1 hover:border-foreground/15 hover:shadow-md",
    accentClass
      ? cn(
          "before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-[''] before:transition-[width] before:duration-300 group-hover/stat:before:w-1.5",
          accentClass,
        )
      : null,
    className,
  );
  const inner = (
    <>
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        {dotClass ? <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass)} /> : null}
        {label}
        {href ? (
          <RiArrowRightSLine className="ml-auto size-4 opacity-0 transition-opacity group-hover/stat:opacity-60" />
        ) : null}
      </div>
      <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div> : null}
    </>
  );
  return href ? (
    <Link href={href} className={cardCls}>
      {inner}
    </Link>
  ) : (
    <div className={cardCls}>{inner}</div>
  );
}
