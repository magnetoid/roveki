import { cn } from "@/lib/utils";

/**
 * Small layout + typography atoms shared across the Tremor-style set — the same
 * building blocks Tremor ships (Card, Title, Text, Metric, Flex…) adapted to the
 * app's tokens so a page can compose dashboard blocks without re-deriving chrome.
 */

/** A surface card — the standard container for a chart or metric block. */
export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-xl border bg-card p-4 text-card-foreground shadow-sm", className)} {...rest}>
      {children}
    </div>
  );
}

/** Section heading. */
export function Title({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h3 className={cn("text-sm font-medium text-foreground", className)}>{children}</h3>;
}

/** Muted supporting text. */
export function Text({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={cn("text-sm text-muted-foreground", className)}>{children}</p>;
}

/** A large, emphasized metric value. */
export function Metric({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <p className={cn("text-26 leading-none font-semibold tracking-[-0.02em] tabular-nums text-foreground", className)}>{children}</p>
  );
}

const JUSTIFY = {
  start: "justify-start",
  end: "justify-end",
  center: "justify-center",
  between: "justify-between",
  around: "justify-around",
} as const;
const ALIGN = {
  start: "items-start",
  end: "items-end",
  center: "items-center",
  stretch: "items-stretch",
  baseline: "items-baseline",
} as const;

/** A flex row helper mirroring Tremor's <Flex>. */
export function Flex({
  justify = "between",
  align = "center",
  className,
  children,
}: {
  justify?: keyof typeof JUSTIFY;
  align?: keyof typeof ALIGN;
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cn("flex w-full", JUSTIFY[justify], ALIGN[align], className)}>{children}</div>;
}
