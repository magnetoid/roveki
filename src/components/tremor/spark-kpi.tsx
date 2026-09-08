// src/components/tremor/spark-kpi.tsx
"use client";
import Link from "next/link";
import { Area, AreaChart, ResponsiveContainer } from "recharts";
import { RiArrowRightDownLine, RiArrowRightUpLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { deltaPct } from "@/lib/analytics/chart-utils";

export function SparkKpi({
  label,
  value,
  spark,
  current,
  prior,
  accentClass,
  href,
}: {
  label: string;
  value: string;
  spark: number[];
  current: number;
  prior: number;
  accentClass?: string;
  href?: string; // when set, the KPI card drills into a filtered view
}) {
  const d = deltaPct(current, prior);
  const up = (d ?? 0) >= 0;
  const data = spark.map((y, i) => ({ i, y }));
  const cardCls = cn(
    "relative block overflow-hidden rounded-xl border bg-card p-4 transition-all",
    href && "transition-all duration-300 ease-out hover:-translate-y-1 hover:border-foreground/15 hover:shadow-md",
    accentClass && `before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-[''] ${accentClass}`,
  );
  const inner = (
    <>
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 flex items-end justify-between gap-2">
        <div className="text-2xl font-semibold tabular-nums">{value}</div>
        <div className="h-8 w-20">
          {/* initialDimension matches the fixed h-8 w-20 wrapper so the SSR pass
              doesn't warn about a -1×-1 container. */}
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 80, height: 32 }}>
            <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
              <Area type="linear" dataKey="y" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.15} strokeWidth={1.5} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
      {d != null ? (
        <div className={cn("mt-0.5 flex items-center gap-0.5 text-xs", up ? "text-emerald-600" : "text-rose-600")}>
          {up ? <RiArrowRightUpLine className="size-3" /> : <RiArrowRightDownLine className="size-3" />} {Math.abs(d)}% vs prior
        </div>
      ) : (
        <div className="mt-0.5 text-xs text-muted-foreground">—</div>
      )}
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
