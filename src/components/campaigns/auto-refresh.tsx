"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-pulls the server data on an interval — used while a campaign is `sending`
 * so counters/progress advance live. No state: just router.refresh(). */
export function AutoRefresh({ intervalMs = 5000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(t);
  }, [router, intervalMs]);
  return null;
}
