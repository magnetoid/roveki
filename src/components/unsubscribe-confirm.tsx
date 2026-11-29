"use client";

import { useState } from "react";

/** The unsubscribe page's confirm step — the opt-out only happens on this
 * explicit POST, never on the page load (scanner-prefetch safety). */
export function UnsubscribeConfirm({
  token,
  maskedEmail,
  alreadyUnsubscribed,
}: {
  token: string;
  maskedEmail: string;
  alreadyUnsubscribed: boolean;
}) {
  const [state, setState] = useState<"idle" | "working" | "done" | "error">(
    alreadyUnsubscribed ? "done" : "idle",
  );

  async function unsubscribe() {
    setState("working");
    try {
      const res = await fetch(`/api/public/e/u/${encodeURIComponent(token)}`, { method: "POST" });
      setState(res.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">You&apos;re unsubscribed.</p>
        <p className="text-sm text-muted-foreground">
          {maskedEmail} won&apos;t receive marketing emails from us any more. If this was a mistake, just reply to
          any of our emails and we&apos;ll add you back.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Stop marketing emails to <span className="font-medium text-foreground">{maskedEmail}</span>? Order and
        service emails are unaffected.
      </p>
      <button
        onClick={unsubscribe}
        disabled={state === "working"}
        className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/85 disabled:opacity-60"
      >
        {state === "working" ? "Unsubscribing…" : "Unsubscribe"}
      </button>
      {state === "error" ? (
        <p className="text-sm text-rose-600">That didn&apos;t work — please try again, or reply to the email and ask to be removed.</p>
      ) : null}
    </div>
  );
}
