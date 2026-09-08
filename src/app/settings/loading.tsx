import { Skeleton } from "@/components/ui/skeleton";

/** Settings-segment loading state. The settings layout is the app's only nested
 * layout, which puts its pages BELOW the root loading.tsx boundary — without
 * this file, clicking between settings tabs gives zero feedback while the
 * force-dynamic page resolves. */
export default function Loading() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
    </div>
  );
}
