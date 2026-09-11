import { SegmentChip } from "@/components/segments/segment-chip";
import type { listCustomerSegments } from "@/lib/segments/service";

type MemberSegment = Awaited<ReturnType<typeof listCustomerSegments>>[number];

/** The segments this contact is in, as chips. Renders nothing when there are
 *  none — the Attributes row above it already says "Segments 0". */
export function MemberSegments({ memberSegments }: { memberSegments: MemberSegment[] }) {
  if (memberSegments.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {memberSegments.map((seg) => (
        <SegmentChip key={seg.id} segment={seg} size="sm" />
      ))}
    </div>
  );
}
