"use client";

import { useState, ReactNode } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";

export function CollapsibleSection({ title, children, defaultOpen = false }: { title: string | ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <section className="animate-rise">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex min-h-10 items-center gap-2 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-expanded={isOpen}
      >
        {isOpen ? (
          <ChevronUpIcon className="size-4 transition-transform duration-200" />
        ) : (
          <ChevronDownIcon className="size-4 transition-transform duration-200" />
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
