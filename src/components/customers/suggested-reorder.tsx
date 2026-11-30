"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";

/** Per-product suggested reorder line (§17): a ready-to-send sentence plus a
 * copy action and an optional store reorder link. Pure presentation + clipboard. */
export function SuggestedReorder({ text, link }: { text: string; link: string | null }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link ? `${text} ${link}` : text);
      setCopied(true);
      toast.success("Suggested message copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy — copy it manually");
    }
  }

  return (
    <div className="mt-2 rounded-md bg-muted/50 p-2 text-xs">
      <p className="text-foreground">{text}</p>
      <div className="mt-1.5 flex items-center gap-2">
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />} Copy
        </button>
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-muted-foreground hover:bg-muted"
          >
            <ExternalLinkIcon className="size-3" /> Reorder link
          </a>
        ) : null}
      </div>
    </div>
  );
}
