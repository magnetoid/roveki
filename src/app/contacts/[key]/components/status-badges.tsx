import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { REORDER_LABELS, lifecycleBadgeClass, reorderBadgeClass } from "@/lib/ui/labels";
import type { ProfileSummary } from "@/lib/crm/customer-profile";

export function StatusBadges({
  s,
  lifecycleSegmentId,
  rfmSegmentId,
  reorderSegmentId,
  wooHref,
}: {
  s: ProfileSummary;
  lifecycleSegmentId: number | null;
  rfmSegmentId: number | null;
  reorderSegmentId: number | null;
  wooHref: string | null;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2.5">
      {s.lifecycleStage ? (
        lifecycleSegmentId ? (
          <Link href={`/segments/${lifecycleSegmentId}`}>
            <Badge className={`text-sm px-3 py-1 ${lifecycleBadgeClass(s.lifecycleStage)}`}>{s.lifecycleStage}</Badge>
          </Link>
        ) : (
          <Badge className={`text-sm px-3 py-1 ${lifecycleBadgeClass(s.lifecycleStage)}`}>{s.lifecycleStage}</Badge>
        )
      ) : null}
      {s.rfmSegment ? (
        rfmSegmentId ? (
          <Link href={`/segments/${rfmSegmentId}`}>
            <Badge variant="outline" className="text-sm px-3 py-1">
              {s.rfmSegment} <span className="ml-1 text-muted-foreground">{s.rfmScore}</span>
            </Badge>
          </Link>
        ) : (
          <Badge variant="outline" className="text-sm px-3 py-1">
            {s.rfmSegment} <span className="ml-1 text-muted-foreground">{s.rfmScore}</span>
          </Badge>
        )
      ) : null}
      {s.reorderStatus && s.reorderStatus !== "unknown" ? (
        reorderSegmentId ? (
          <Link href={`/segments/${reorderSegmentId}`}>
            <Badge className={`text-sm px-3 py-1 ${reorderBadgeClass(s.reorderStatus)}`}>
              {REORDER_LABELS[s.reorderStatus] ?? s.reorderStatus}
            </Badge>
          </Link>
        ) : (
          <Badge className={`text-sm px-3 py-1 ${reorderBadgeClass(s.reorderStatus)}`}>
            {REORDER_LABELS[s.reorderStatus] ?? s.reorderStatus}
          </Badge>
        )
      ) : null}
      {s.wooCustomerId ? (
        wooHref ? (
          <a
            href={wooHref}
            target="_blank"
            rel="noreferrer"
            className="ml-1 inline-flex"
          >
            <Badge variant="outline" className="text-sm px-3 py-1 hover:bg-muted/50">
              Woo #{s.wooCustomerId}
            </Badge>
          </a>
        ) : (
          <Badge variant="outline" className="ml-1 text-sm px-3 py-1">
            Woo #{s.wooCustomerId}
          </Badge>
        )
      ) : (
        <span className="text-sm text-muted-foreground ml-1">Guest</span>
      )}
    </div>
  );
}
