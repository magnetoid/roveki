"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCheckLine, RiPaletteLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { SEGMENT_PALETTE, segmentColor } from "@/lib/ui/segment-colors";

/** Inline swatch picker that saves the segment's colour. */
export function SegmentColorPicker({
  segmentId,
  color,
  category,
}: {
  segmentId: number;
  color: string | null;
  category: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState(color);
  const [pending, start] = useTransition();
  const active = segmentColor(current, category);

  function pick(key: string) {
    setCurrent(key);
    setOpen(false);
    start(async () => {
      const res = await fetch(`/api/segments/${segmentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ color: key }),
      });
      if (res.ok) {
        toast.success("Colour updated");
        router.refresh();
      } else {
        setCurrent(color);
        toast.error("Could not update colour");
      }
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={pending}
        className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
        title="Change segment colour"
      >
        <span className={cn("size-3 rounded-full", active.dot)} />
        <RiPaletteLine className="size-3.5" /> Colour
      </button>
      {open ? (
        <div className="absolute z-30 mt-1 w-44 rounded-lg border bg-popover p-2 shadow-lg">
          <div className="grid grid-cols-6 gap-1.5">
            {SEGMENT_PALETTE.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => pick(c.key)}
                title={c.label}
                className={cn(
                  "flex size-6 items-center justify-center rounded-full ring-offset-2 ring-offset-popover transition-transform hover:scale-110",
                  c.dot,
                  current === c.key && "ring-2 ring-foreground",
                )}
              >
                {current === c.key ? <RiCheckLine className="size-3.5 text-white" /> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
