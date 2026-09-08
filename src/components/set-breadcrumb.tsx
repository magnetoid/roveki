"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { setBreadcrumbOverride, clearBreadcrumbOverride } from "@/lib/breadcrumb-store";

/**
 * Renders nothing — it just tells the top-bar breadcrumb what to call the current
 * (usually dynamic) page. Drop it on a detail page with the entity's display name:
 *   <SetBreadcrumb label={contact.name} />
 * Sub-pages of a detail route (e.g. a full-screen builder at /campaigns/42/build)
 * pass `path` to label the PARENT crumb instead of their own:
 *   <SetBreadcrumb path={`/campaigns/${id}`} label={name} />
 * Cleared automatically on navigate away.
 */
export function SetBreadcrumb({ label, path }: { label: string; path?: string }) {
  const pathname = usePathname();
  const target = path ?? pathname;
  useEffect(() => {
    if (!label) return;
    setBreadcrumbOverride(target, label);
    return () => clearBreadcrumbOverride(target);
  }, [target, label]);
  return null;
}
