"use client";

import { useState, type RefObject } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Eyebrow } from "@/components/briefing/primitives";
import { MERGE_FIELD_CAPTION, mergeFieldsFor } from "@/lib/campaigns/merge-fields";
import { useStoreOn } from "@/components/plugins-provider";
import { cn } from "@/lib/utils";

/**
 * The designer's left rail: the block palette, then the personalization fields.
 *
 * The two mount points are filled by GrapesJS itself — `BlockManager.render()`
 * appends the real, draggable block views into them once the editor is up.
 * Hand-drawn tiles were the obvious alternative and are wrong: a tile that
 * looks like a block but cannot be dragged onto the canvas is a picture of a
 * feature.
 *
 * "More blocks" holds everything the curated eight leaves out — Social, Hero,
 * Navbar, Spacer, Wrapper, the 1- and 3-column variants, the single product
 * card and the discount code. Collapsed, not deleted: curating a palette by
 * throwing blocks away removes them from the product.
 */
export function BlocksRail({
  primaryRef,
  moreRef,
  onInsertField,
  disabled,
}: {
  primaryRef: RefObject<HTMLDivElement | null>;
  moreRef: RefObject<HTMLDivElement | null>;
  /** Appends `{token}` to the selected text block. */
  onInsertField: (token: string) => void;
  /** The editor is still loading — nothing here does anything yet. */
  disabled: boolean;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const fields = mergeFieldsFor(useStoreOn());

  return (
    <div className="flex flex-col gap-3 p-3">
      <Eyebrow>Blocks</Eyebrow>
      {/* GrapesJS renders into these; they must exist before the editor inits. */}
      <div ref={primaryRef} />

      <div className="border-t pt-2">
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
          className="flex w-full items-center justify-between gap-2 rounded-sm text-xs font-semibold text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          More blocks
          <ChevronDownIcon className={cn("size-4 transition-transform", moreOpen && "rotate-180")} />
        </button>
        <div ref={moreRef} className={cn("mt-2", !moreOpen && "hidden")} />
      </div>

      <div className="border-t pt-3">
        <Eyebrow>Fields</Eyebrow>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {fields.map((f) => (
            <button
              key={f.token}
              type="button"
              disabled={disabled}
              onClick={() => onInsertField(`{${f.token}}`)}
              title={`${f.label} — e.g. “${f.sample}”`}
              className="rounded-full bg-muted px-[9px] py-[3px] font-mono text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              {`{${f.token}}`}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs leading-[1.45] text-muted-foreground">{MERGE_FIELD_CAPTION}</p>
      </div>
    </div>
  );
}
