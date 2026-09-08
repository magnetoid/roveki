/**
 * backgroundOp — run a best-effort background/sync side effect that must NOT
 * abort the surrounding flow if it fails, but must never fail *silently*.
 *
 * Replaces the `.catch(() => {})` anti-pattern in sync/background code: a bare
 * empty catch swallows API/DB failures so the app looks healthy while data
 * silently drifts from external services (Google Calendar/Tasks, Drive, …).
 * This logs the failure (so it surfaces in server logs / the error capture that
 * wraps console.error) and returns `undefined` so callers can carry on.
 *
 * Deliberately dependency-free (no DB import) so it is safe to call from the
 * lowest-level sync loops without risking an import cycle.
 */
export async function backgroundOp<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[background] ${label} failed:`, err);
    return undefined;
  }
}
