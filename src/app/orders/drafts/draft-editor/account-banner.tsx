"use client";

import type { AccountLookup } from "./use-account-lookup";

/**
 * Who you are quoting, directly under the page title.
 *
 * "Draft #18" names the record; this names the person, in the size that
 * question deserves, before any field asks you to type anything. It reports the
 * ACCOUNT — the name, address and phone the store holds — not the form below
 * it, so an email typo shows up here as the wrong person's name rather than as
 * a silently empty form.
 *
 * Absent details are said out loud: a missing line is indistinguishable from a
 * line that failed to load.
 */
export function AccountBanner({ account, accountMiss }: Pick<AccountLookup, "account" | "accountMiss">) {
  if (!account && !accountMiss) return null;
  return (
  <div className="rounded-lg border bg-muted/40 px-4 py-3">
    {account ? (
      <>
        <div className="font-heading text-19 font-semibold tracking-[-0.02em] leading-tight tracking-tight">
          {account.name ?? "Existing customer"}
        </div>
        <div className="mt-1 text-sm text-muted-foreground">
          {account.address ?? "No address on their account yet."}
        </div>
        {/* Absent is said out loud rather than left blank — a missing line
            is indistinguishable from a line that failed to load. */}
        <div className="mt-0.5 text-sm text-muted-foreground">
          {account.phones ?? "No phone number on their account."}
        </div>
      </>
    ) : (
      <div className="text-sm text-muted-foreground">
        No account for this email yet — this will be a new customer. Fill the name and address below.
      </div>
    )}
  </div>
  );
}
