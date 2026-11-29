"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RiErrorWarningLine, RiArrowLeftLine, RiRefreshLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { reportClientError } from "@/components/error-reporter";

/** Segment error boundary for the guides — turns any render throw into a visible,
 * recoverable message with a reference id, and reports it so it lands in
 * Super Admin → Errors. */
export default function HelpError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[help]", error);
    reportClientError({
      message: `[help] ${error.message}${error.digest ? ` (digest ${error.digest})` : ""}`,
      stack: error.stack ?? null,
    });
  }, [error]);

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
        <RiErrorWarningLine className="size-6" />
      </span>
      <div>
        <h1 className="font-heading text-14p5 font-semibold">Couldn&apos;t load this guide</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Something went wrong rendering this page. Try again, or go back to all guides.
        </p>
        {error.digest ? <p className="mt-2 text-xs text-muted-foreground/70">Ref: {error.digest}</p> : null}
      </div>
      <div className="flex gap-2">
        <Button onClick={reset}>
          <RiRefreshLine className="size-4" /> Try again
        </Button>
        <Button variant="outline" render={<Link href="/help" />}>
          <RiArrowLeftLine className="size-4" /> All guides
        </Button>
      </div>
    </div>
  );
}
