"use client";

import { Fragment } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { buildTrail } from "@/lib/breadcrumbs";
import {
  subscribeBreadcrumbs,
  getBreadcrumbSnapshot,
  getBreadcrumbServerSnapshot,
} from "@/lib/breadcrumb-store";

/**
 * Top-bar breadcrumb trail. Parent crumbs are muted links; the active (current)
 * page is the last crumb, rendered slightly larger — it reads as the page title.
 * Detail pages feed their entity name in via <SetBreadcrumb>.
 */
export function Breadcrumbs() {
  const pathname = usePathname();
  const overrides = useSyncExternalStore(
    subscribeBreadcrumbs,
    getBreadcrumbSnapshot,
    getBreadcrumbServerSnapshot,
  );
  const trail = buildTrail(pathname, overrides);

  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
      {trail.map((c, i) => {
        const last = i === trail.length - 1;
        return (
          <Fragment key={`${c.label}-${i}`}>
            {i > 0 ? (
              <RiArrowRightSLine className="size-4 shrink-0 text-muted-foreground/50" />
            ) : null}
            {last ? (
              <span className="truncate text-base font-semibold tracking-tight text-foreground sm:text-lg">
                {c.label}
              </span>
            ) : c.href ? (
              <Link
                href={c.href}
                className="hidden shrink-0 text-sm text-muted-foreground transition-colors hover:text-foreground sm:inline"
              >
                {c.label}
              </Link>
            ) : (
              <span className="hidden shrink-0 text-sm text-muted-foreground sm:inline">{c.label}</span>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}
