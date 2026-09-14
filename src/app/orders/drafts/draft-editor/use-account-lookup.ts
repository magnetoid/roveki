"use client";

import { useEffect, useState } from "react";
import { fillBlanks, contactDisplayName, formatAddressLine, formatPhones } from "@/lib/orders/prefill";
import { ADDRESS_FIELDS } from "./types";

/**
 * Who the store says this email belongs to, and the delivery details already on
 * file for them.
 *
 * The account is held SEPARATELY from the address fields on purpose. The fields
 * are the operator's to change — this order may be shipping somewhere else
 * entirely — so a banner rendered from them would simply agree with whatever
 * was typed and confirm nothing. This reports the account, and keeps saying so.
 * An email typo shows up as the wrong person's name rather than a silently
 * empty form.
 *
 * `accountMiss` is a real state worth saying out loud: silence reads as "the
 * lookup hasn't happened yet", not "this is a new customer".
 */
export interface AccountLookup {
  account: { name: string | null; address: string | null; phones: string | null } | null;
  accountMiss: boolean;
  /** What was filled in from the account, said out loud — a form that fills
   * itself and says nothing is a form people stop checking. */
  prefilled: string | null;
}

export function useAccountLookup(
  customerKey: string,
  setAddr: (fn: (prev: Record<string, string>) => Record<string, string>) => void,
): AccountLookup {
  const [account, setAccount] = useState<AccountLookup["account"]>(null);
  const [accountMiss, setAccountMiss] = useState(false);
  const [prefilled, setPrefilled] = useState<string | null>(null);
  const [lookedUp, setLookedUp] = useState<string | null>(null);

  useEffect(() => {
    const key = customerKey.trim().toLowerCase();
    // Only once per address, and only for something that could be one.
    if (!key || key === lookedUp || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) return;
    let cancelled = false;
    // Debounced: this fires per keystroke while someone types an address.
    const t = setTimeout(async () => {
      setLookedUp(key);
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(key)}/contact`);
        if (!res.ok || cancelled) return;
        const { contact } = (await res.json()) as { contact?: Record<string, string> | null };
        if (cancelled) return;
        if (!contact) {
          setAccount(null);
          setAccountMiss(true);
          return;
        }
        setAccount({
          name: contactDisplayName(contact),
          address: formatAddressLine(contact),
          phones: formatPhones(contact),
        });
        setAccountMiss(false);
        // ONLY EMPTY FIELDS ARE FILLED. That is the whole safety rule: the
        // operator may be deliberately shipping somewhere else, or correcting a
        // bad address, and silently replacing what they just typed with what
        // the store happens to hold would be worse than filling nothing.
        let filled: string[] = [];
        setAddr((prev) => {
          const r = fillBlanks(prev, contact, ADDRESS_FIELDS);
          filled = r.filled;
          return r.next;
        });
        if (filled.length) setPrefilled(`Filled ${filled.join(", ")} from their account — check it's still current.`);
      } catch {
        /* graceful-off: they can still type it by hand */
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [customerKey, lookedUp, setAddr]);

  return { account, accountMiss, prefilled };
}
