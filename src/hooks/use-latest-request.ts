import { useCallback, useRef } from "react";

/**
 * Guards against out-of-order async responses (a fetch race). Call `next()` right
 * before starting an async load to claim a token; after it resolves, `isStale(token)`
 * is true when a newer request has since started — drop the result instead of
 * letting a slow response for an old selection overwrite a newer one.
 *
 *   const { next, isStale } = useLatestRequest();
 *   const token = next();
 *   const data = await fetch(...);
 *   if (isStale(token)) return;   // superseded — ignore
 *   setState(data);
 *
 * Both returned callbacks are stable, so they're safe in effect/callback deps.
 */
export function useLatestRequest() {
  const ref = useRef(0);
  const next = useCallback(() => {
    ref.current += 1;
    return ref.current;
  }, []);
  const isStale = useCallback((token: number) => token !== ref.current, []);
  return { next, isStale };
}
