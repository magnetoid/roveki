"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { RiFileList2Line, RiLayoutLeftLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";

/** Segmented List | Board switch shared by /deals (list) and /pipeline (board)
 * — one "Deals" surface, two views. */
export function DealsViewToggle() {
  const pathname = usePathname();
  const board = pathname.startsWith("/pipeline");
  const item = (href: string, active: boolean, Icon: typeof RiFileList2Line, label: string, first: boolean) => (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors",
        first ? "" : "border-l",
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/60",
      )}
    >
      <Icon className="size-3.5" /> {label}
    </Link>
  );
  return (
    <div className="inline-flex overflow-hidden rounded-md border">
      {item("/deals", !board, RiFileList2Line, "List", true)}
      {item("/pipeline", board, RiLayoutLeftLine, "Pipeline", false)}
    </div>
  );
}
