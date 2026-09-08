"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiCheckLine, RiFileCopyLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Copy-to-clipboard button with a transient "Copied" confirmation. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 gap-1 px-2 text-xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast.error("Copy failed");
        }
      }}
    >
      {done ? <RiCheckLine className="size-3.5 text-emerald-500" /> : <RiFileCopyLine className="size-3.5" />} {done ? "Copied" : label}
    </Button>
  );
}
