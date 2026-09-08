"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

/** App theme provider (light/dark/system) — toggles the `.dark` class on <html>
 * that globals.css already styles. The user picks their theme in the avatar →
 * Quick settings popup; next-themes persists it and injects a pre-paint script so
 * there's no flash. `<html>` carries suppressHydrationWarning for that script. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      {children}
    </NextThemesProvider>
  );
}
