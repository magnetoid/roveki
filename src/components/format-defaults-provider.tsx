"use client";

import type { ReactNode } from "react";
import { setFormatDefaults, type FormatDefaults } from "@/lib/format";

/**
 * Applies the app-wide formatting defaults on the client: currency, timezone
 * and the "Show pennies" setting. Calling the setter in the render body is
 * intentional and idempotent: a parent renders before its children, so the
 * module defaults are in place before any descendant formats a value during
 * hydration — matching what the server rendered (the root layout set the same
 * values), so there is no hydration mismatch. Fed once from the server layout;
 * re-applies on navigation and refresh.
 */
export function FormatDefaultsProvider({ defaults, children }: { defaults: Partial<FormatDefaults>; children: ReactNode }) {
  setFormatDefaults(defaults);
  return <>{children}</>;
}
