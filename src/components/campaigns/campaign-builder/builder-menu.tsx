"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RiMoreLine, RiExternalLinkLine, RiPencilLine, RiArrowDownSLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";


/**
 * Overflow menu for the wizard's step bar. Plain-React dropdown, not base-ui
 * Menu (see memory: base-ui's Menu crashes the page in this app) — and the same
 * pattern as the automation builder's toolbar menu, deliberately, since these
 * two full-screen builders sit side by side in the product.
 */
export function BuilderMenu({ detailsHref, onRename }: { detailsHref: string; onRename: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <RiMoreLine className="size-4" />
        <span className="hidden sm:inline">More</span>
        <RiArrowDownSLine className={cn("size-3 transition-transform", open ? "rotate-180" : "")} />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-1 w-52 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onRename();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-accent"
          >
            <RiPencilLine className="size-4 text-muted-foreground" /> Rename…
          </button>
          <Link
            href={detailsHref}
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-accent"
          >
            <RiExternalLinkLine className="size-4 text-muted-foreground" /> Campaign details
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/** A live audience estimate, tagged with the audience it answers for (the
 * segment id, or -1 for a resend) so a result that arrived for a since-changed
 * segment is simply not shown. `suppressed` is null when the route didn't
 * compute one. */
