import Link from "next/link";
import { cn } from "@/lib/utils";
import { segmentColor } from "@/lib/ui/segment-colors";

export interface SegmentChipData {
  id: number;
  name: string;
  color?: string | null;
  category?: string | null;
}

/**
 * A subtle, colour-coded segment pill that links to the segment page.
 * Used everywhere a segment is referenced so the colour + link are consistent.
 */
export function SegmentChip({
  segment,
  size = "default",
  className,
  asLink = true,
}: {
  segment: SegmentChipData;
  size?: "sm" | "default";
  className?: string;
  asLink?: boolean;
}) {
  const c = segmentColor(segment.color, segment.category);
  const base = cn(
    "inline-flex items-center gap-1.5 rounded-full border font-medium transition-colors",
    size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs",
    c.chip,
    asLink && "hover:brightness-95 dark:hover:brightness-110",
    className,
  );
  const inner = (
    <>
      <span className={cn("size-2 shrink-0 rounded-full", c.dot)} />
      {segment.name}
    </>
  );
  if (!asLink) return <span className={base}>{inner}</span>;
  return (
    <Link href={`/segments/${segment.id}`} className={base} title={`View segment: ${segment.name}`}>
      {inner}
    </Link>
  );
}
