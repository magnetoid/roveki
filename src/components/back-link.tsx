"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

/**
 * A "back" affordance that returns to the exact page the user came from —
 * restoring its URL (list filters/sort/page) and scroll position — instead of a
 * hardcoded href that drops query state. Falls back to `fallbackHref` when there
 * is no in-app history to go back to (direct link, refresh, opened in a new tab)
 * so it always does something sensible. Rendered as a real anchor to the
 * fallback, so middle-click / modified-click / no-JS still work.
 */
export function BackLink({
  fallbackHref,
  className,
  children,
}: {
  fallbackHref: string;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <Link
      href={fallbackHref}
      className={className}
      onClick={(e) => {
        // Let the browser handle new-tab / modified / non-primary clicks.
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        // Only intercept when there's a previous entry to return to; otherwise
        // the anchor's fallbackHref navigation stands.
        if (typeof window !== "undefined" && window.history.length > 1) {
          e.preventDefault();
          router.back();
        }
      }}
    >
      {children}
    </Link>
  );
}
