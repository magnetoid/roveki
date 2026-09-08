import { SegmentChip } from "@/components/segments/segment-chip";
import type { listCustomerSegments } from "@/lib/segments/service";

type MemberSegment = Awaited<ReturnType<typeof listCustomerSegments>>[number];

export function MemberSegments({ memberSegments }: { memberSegments: MemberSegment[] }) {
  return memberSegments.length > 0 ? (
    <div className="mb-4 flex flex-wrap items-center gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">In segments:</span>
      {memberSegments.map((seg) => (
        <SegmentChip key={seg.id} segment={seg} size="sm" />
      ))}
    </div>
  ) : null;
}
