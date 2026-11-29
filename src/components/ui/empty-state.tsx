import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { RemixiconComponentType } from "@/lib/icons/remix-shim";

/**
 * Standardised empty-state block: a tinted icon, a title, an optional
 * description and an optional action. Use everywhere a list/section is empty so
 * the pattern is consistent across the app.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: RemixiconComponentType;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-3 rounded-xl border border-dashed py-16 text-center", className)}>
      {Icon ? (
        <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Icon className="size-5" />
        </span>
      ) : null}
      <div>
        <div className="text-14p5 font-semibold">{title}</div>
        {description ? (
          <p className="mx-auto mt-1 max-w-md text-12p5 leading-[1.5] text-muted-foreground">{description}</p>
        ) : null}

      </div>
      {action}
    </div>
  );
}
