/**
 * Tiny external store for per-page breadcrumb label overrides. A detail page
 * (e.g. /contacts/[key]) renders <SetBreadcrumb label="Jane Doe" /> to supply the
 * human name for its dynamic segment; the top-bar <Breadcrumbs> reads this via
 * useSyncExternalStore and rebuilds the trail. Keyed by full pathname.
 *
 * It's an external store (not React state) so writing from a page effect does NOT
 * trip react-hooks/set-state-in-effect — same pattern as the client-prefs mirror.
 */
const EMPTY: Record<string, string> = {};
let overrides: Record<string, string> = EMPTY;
const listeners = new Set<() => void>();

export function setBreadcrumbOverride(path: string, label: string): void {
  if (overrides[path] === label) return;
  overrides = { ...overrides, [path]: label };
  listeners.forEach((l) => l());
}

export function clearBreadcrumbOverride(path: string): void {
  if (!(path in overrides)) return;
  const next = { ...overrides };
  delete next[path];
  overrides = Object.keys(next).length ? next : EMPTY;
  listeners.forEach((l) => l());
}

export function subscribeBreadcrumbs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Stable reference between changes — required by useSyncExternalStore. */
export function getBreadcrumbSnapshot(): Record<string, string> {
  return overrides;
}

/** Server + first client render see no overrides (avoids hydration mismatch). */
export function getBreadcrumbServerSnapshot(): Record<string, string> {
  return EMPTY;
}
