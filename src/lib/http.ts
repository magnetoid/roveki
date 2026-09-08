/** Shared fetch helper with timeout, retries and backoff (honours Retry-After). */

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit = {},
  opts: RetryOptions = {},
): Promise<Response> {
  const { retries = 3, baseDelayMs = 500, timeoutMs = 30_000 } = opts;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);

      // Retry transient failures (rate limit / server errors).
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        // Drain/discard the response body before retrying, else the underlying
        // socket can be held open until GC (keep-alive leak under retry volume).
        await res.body?.cancel().catch(() => {});
        const retryAfter = Number(res.headers.get("retry-after"));
        const delay = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : baseDelayMs * 2 ** attempt + Math.random() * 200;
        await sleep(delay);
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await sleep(baseDelayMs * 2 ** attempt + Math.random() * 200);
        continue;
      }
      throw err;
    }
  }
  // Unreachable: every iteration returns, continues, or throws — but the compiler
  // can't prove the loop always exits, so this satisfies the return type.
  throw lastErr ?? new Error("fetchWithRetry: retries exhausted");
}
