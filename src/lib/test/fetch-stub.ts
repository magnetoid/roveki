/**
 * Recording fetch stub for characterization tests: every outgoing request is
 * captured (method/url/body) and answered from a route table. Unmatched
 * requests THROW — a test must declare everything its module is allowed to
 * call, which is exactly how the read-only invariants (Woo GET-only, Omnisend
 * no-channels) become executable.
 *
 *   const stub = installFetchStub([
 *     { match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [] } },
 *   ]);
 *   ... run the module ...
 *   assert.ok(stub.calls.every((c) => c.method === "GET"));
 *   restoreFetch();
 */
export interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, string>;
}

export interface StubRoute {
  match: RegExp;
  reply: { status?: number; json?: unknown; text?: string };
  /**
   * Hold the response for this long before answering.
   *
   * Exists so a SLOW upstream can be simulated, which is a different failure
   * from an upstream that errors — and the one this app has actually been hurt
   * by. Every catch block in the sync path handles a throw; none of them handles
   * a listing that simply takes longer than the function is allowed to live,
   * because a platform kill raises nothing at all. Budget behaviour can only be
   * tested by making the clock the thing that runs out.
   */
  delayMs?: number;
}

export interface FetchStub {
  calls: RecordedCall[];
  routes: StubRoute[];
}

const realFetch = globalThis.fetch;

export function installFetchStub(routes: StubRoute[] = []): FetchStub {
  const stub: FetchStub = { calls: [], routes };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    let body: unknown = null;
    const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
    if (typeof raw === "string" && raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach((v, k) => {
      headers[k] = v;
    });
    stub.calls.push({ method, url, body, headers });

    const route = stub.routes.find((r) => r.match.test(url));
    if (!route) throw new Error(`fetch-stub: unexpected ${method} ${url} — add a StubRoute for it`);
    if (route.delayMs) await new Promise((r) => setTimeout(r, route.delayMs));
    const { status = 200, json, text } = route.reply;
    return new Response(json !== undefined ? JSON.stringify(json) : (text ?? ""), {
      status,
      headers: { "content-type": json !== undefined ? "application/json" : "text/plain" },
    });
  }) as typeof fetch;
  return stub;
}

export function restoreFetch(): void {
  globalThis.fetch = realFetch;
}
