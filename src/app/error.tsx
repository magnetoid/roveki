"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RiRefreshLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { reportClientError } from "@/components/error-reporter";

/**
 * App-wide error boundary. Turns an unexpected server/render throw (e.g. a
 * malformed ?from=/?to= date param reaching a SQL cast) into a recoverable page
 * instead of Next's raw 500. Route errors are otherwise uncaught — there is no
 * other boundary between a page and the framework.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app error boundary]", error);
    // Render errors caught by a boundary never hit window.onerror — report
    // them explicitly so they land in Super Admin → Errors too.
    reportClientError({
      message: `[boundary] ${error.message}${error.digest ? ` (digest ${error.digest})` : ""}`,
      stack: error.stack ?? null,
    });
  }, [error]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6 text-center">
      <div>
        <h1 className="font-heading text-19 font-semibold tracking-[-0.02em]">Something went wrong</h1>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          This page hit an unexpected error. Trying again usually fixes it — if a link or filter brought you here, it may have been malformed.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button onClick={reset}>
          <RiRefreshLine className="size-4" /> Try again
        </Button>
        <Button variant="outline" render={<Link href="/" />}>
          Back to Store Pulse
        </Button>
      </div>
    </div>
  );
}
