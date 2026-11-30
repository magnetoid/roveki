"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PAGE_HELP } from "@/lib/page-help";
import { cn } from "@/lib/utils";

/**
 * Page header: renders the page title + description on the left and any action
 * buttons (children) on the right.
 *
 * It coordinates with <PageIntro> (mounted at the top of every main page):
 * on routes that have a PAGE_HELP registry entry, PageIntro already shows the
 * friendly title + description, so here we render ONLY the actions to avoid a
 * duplicate heading. On every other route (settings sub-pages, admin, and
 * detail pages without a registry entry) we render the page's own title +
 * description — so those pages keep their headings.
 *
 * Detail pages with a dynamic entity name (contact, deal, company, automation)
 * render their own inline header instead of using this component.
 */
export function PageHeader({
  title,
  description,
  children,
  titleClassName,
  descriptionClassName,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  titleClassName?: string;
  descriptionClassName?: string;
}) {
  const pathname = usePathname();
  const coveredByIntro = Boolean(PAGE_HELP[pathname]);
  const showText = !coveredByIntro && (title != null || description != null);

  if (!showText && !children) return null;

  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 print:hidden">
      {showText ? (
        <div className="min-w-0">
          {title != null ? (
            <h1 className={cn("font-heading text-3xl font-semibold tracking-tight text-heading", titleClassName)}>{title}</h1>
          ) : null}
          {description != null ? (
            <p
              className={cn(
                "mt-1.5 max-w-[66ch] text-sm leading-[1.55] text-pretty text-muted-foreground",
                descriptionClassName,
              )}
            >
              {description}
            </p>

          ) : null}
        </div>
      ) : null}
      {children ? (
        <div className={cn("flex flex-wrap items-center gap-2", !showText && "ml-auto")}>{children}</div>
      ) : null}
    </div>
  );
}
