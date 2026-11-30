"use client";

import Link from "next/link";
import { ChevronDownIcon, EllipsisIcon, ExternalLinkIcon, PencilLineIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLinkItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";


/** Overflow menu for the wizard's step bar. */
export function BuilderMenu({ detailsHref, onRename }: { detailsHref: string; onRename: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="gap-1.5" />}>
        <EllipsisIcon className="size-4" />
        <span className="hidden sm:inline">More</span>
        <ChevronDownIcon className="size-3 transition-transform group-data-[popup-open]/button:rotate-180" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={onRename}>
          <PencilLineIcon className="size-4 text-muted-foreground" /> Rename…
        </DropdownMenuItem>
        <DropdownMenuLinkItem render={<Link href={detailsHref} />}>
          <ExternalLinkIcon className="size-4 text-muted-foreground" /> Campaign details
        </DropdownMenuLinkItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A live audience estimate, tagged with the audience it answers for (the
 * segment id, or -1 for a resend) so a result that arrived for a since-changed
 * segment is simply not shown. `suppressed` is null when the route didn't
 * compute one. */
