"use client";

import type { ReactNode } from "react";
import { setMoneyDecimals } from "@/lib/format";

/**
 * Applies the app-wide "Show pennies" money setting on the client. Calling the
 * setter in the render body is intentional and idempotent: a parent renders
 * before its children, so the module default is in place before any descendant
 * calls formatCurrency() during hydration — matching what the server rendered
 * (the root layout set the same value), so there's no hydration mismatch.
 * Fed once from the server layout; re-applies on navigation/refresh.
 */
export function MoneyFormatProvider({ showPennies, children }: { showPennies: boolean; children: ReactNode }) {
  setMoneyDecimals(showPennies);
  return <>{children}</>;
}
