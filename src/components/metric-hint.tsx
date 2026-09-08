import type { ReactNode } from "react";
import { RiInformationLine } from "@/lib/icons/remix-shim";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** A label with a dotted underline + info icon that explains the metric on hover. */
export function MetricHint({ label, help }: { label: ReactNode; help: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex cursor-help items-center gap-1 align-middle underline decoration-dotted decoration-muted-foreground/40 underline-offset-4" />
        }
      >
        {label}
        <RiInformationLine className="size-3 shrink-0 text-muted-foreground/60" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-pretty leading-relaxed">{help}</TooltipContent>
    </Tooltip>
  );
}
