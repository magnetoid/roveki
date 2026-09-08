import type { FeedbackContext } from "./types";

/**
 * Snapshot the browser environment at report time so an admin can reproduce the
 * issue without a back-and-forth. Client-only; returns just the app version on
 * the server. Everything here is best-effort — a missing API never throws.
 */
export function collectFeedbackContext(appVersion?: string): FeedbackContext {
  if (typeof window === "undefined") return appVersion ? { appVersion } : {};

  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const root = document.documentElement;
  const theme = root.classList.contains("dark")
    ? "dark"
    : root.classList.contains("light")
      ? "light"
      : window.matchMedia?.("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";

  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timezone = undefined;
  }

  return {
    url: window.location.href,
    referrer: document.referrer || undefined,
    appVersion,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    screen: { w: window.screen.width, h: window.screen.height },
    dpr: window.devicePixelRatio,
    theme,
    language: nav.language,
    timezone,
    platform: nav.userAgentData?.platform || nav.platform || undefined,
    online: nav.onLine,
    reportedAt: new Date().toISOString(),
  };
}
