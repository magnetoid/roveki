import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Request-scoped observability context, carried across every `await` with
 * AsyncLocalStorage — no parameter drilling. Gives each request a correlation
 * id (`requestId`) so one user's failing action can be tied together across
 * the structured logs, the error log, and the JSON body of a 500 response.
 *
 * Entry points:
 *  - the proxy stamps `x-request-id` on every request (edge, before routing);
 *  - `enterRequestContext()` is called from the auth funnel (`getCurrentUser`)
 *    and other well-known entries (cron), adopting that id — or minting one —
 *    via `enterWith`, which persists for the remainder of the request's async
 *    execution without having to wrap every handler.
 *
 * Everything here is best-effort: observability must never break a request.
 */

export interface RequestContext {
  requestId: string;
  userId?: number | null;
  path?: string | null;
  method?: string | null;
  startedAt: number;
}

const als = new AsyncLocalStorage<RequestContext>();

/** Short, log-friendly id (12 hex chars — collision-safe for correlation). */
export function newRequestId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  } catch {
    return Math.random().toString(16).slice(2, 14);
  }
}

/** The current request's context, or undefined outside a request. */
export function currentContext(): RequestContext | undefined {
  try {
    return als.getStore();
  } catch {
    return undefined;
  }
}

/** The current request's correlation id, if any. */
export function currentRequestId(): string | undefined {
  return currentContext()?.requestId;
}

/**
 * Enter (or update) the context for the remainder of this async execution.
 * Safe to call multiple times per request — the first call wins the id, later
 * calls only fill in blanks (e.g. userId once auth resolves).
 */
export function enterRequestContext(partial: Partial<RequestContext>): RequestContext {
  const existing = currentContext();
  if (existing) {
    if (partial.userId != null && existing.userId == null) existing.userId = partial.userId;
    if (partial.path && !existing.path) existing.path = partial.path;
    if (partial.method && !existing.method) existing.method = partial.method;
    return existing;
  }
  const ctx: RequestContext = {
    requestId: partial.requestId || newRequestId(),
    userId: partial.userId ?? null,
    path: partial.path ?? null,
    method: partial.method ?? null,
    startedAt: partial.startedAt ?? Date.now(),
  };
  try {
    als.enterWith(ctx);
  } catch {
    /* outside an async-hooks-capable scope — context just won't propagate */
  }
  return ctx;
}

/** Run `fn` inside a fresh context (tests / explicit scopes e.g. cron ticks). */
export function runWithRequestContext<T>(partial: Partial<RequestContext>, fn: () => T): T {
  const ctx: RequestContext = {
    requestId: partial.requestId || newRequestId(),
    userId: partial.userId ?? null,
    path: partial.path ?? null,
    method: partial.method ?? null,
    startedAt: partial.startedAt ?? Date.now(),
  };
  return als.run(ctx, fn);
}
