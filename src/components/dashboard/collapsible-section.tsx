"use client";

import { useState, ReactNode } from "react";
import { RiArrowDownSLine, RiArrowUpSLine } from "@/lib/icons/remix-shim";

export function CollapsibleSection({ title, children, defaultOpen = false }: { title: string | ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <section className="animate-rise">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex min-h-10 items-center gap-2 rounded-md text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-expanded={isOpen}
      >
        {isOpen ? (
          <RiArrowUpSLine className="size-4 transition-transform duration-200" />
        ) : (
          <RiArrowDownSLine className="size-4 transition-transform duration-200" />
        )}
        {title}
      </button>
      <div
        className={`grid transition-all duration-300 ease-out ${isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
      >
        <div className="overflow-hidden">
          <div className="pt-1">{children}</div>
        </div>
      </div>
    </section>
  );
}
