"use client";

import { useEffect } from "react";

/** Session-scoped guards: one report per distinct message, hard cap overall —
 * a render loop must not turn the reporter into a request storm. */
const seen = new Set<string>();
let sent = 0;
const MAX_PER_SESSION = 10;

/* ------------------------------------------------------------------ */
/* Breadcrumbs — the trail of events leading up to an error            */
/* ------------------------------------------------------------------ */

interface Crumb {
  t: number;
  type: string; // nav | click | fetch | console
  msg: string;
}

const CRUMB_CAP = 20;
const crumbs: Crumb[] = [];
let collecting = false; // true while OUR reporting fetch runs — don't self-crumb

/** Record one breadcrumb (bounded ring). Exposed for app code that wants to
 * mark notable moments (e.g. "opened composer") into future error reports. */
export function addBreadcrumb(type: string, msg: string) {
  try {
    if (!msg) return;
    crumbs.push({ t: Date.now(), type: type.slice(0, 16), msg: String(msg).slice(0, 200) });
    if (crumbs.length > CRUMB_CAP) crumbs.splice(0, crumbs.length - CRUMB_CAP);
  } catch {
    /* never break the app */
  }
}

/** Fire-and-forget browser error report → /api/errors/report (admin error log). */
export function reportClientError(input: { message: string; stack?: string | null; page?: string }) {
  try {
    const message = String(input.message ?? "").slice(0, 1000);
    if (!message.trim()) return;
    const key = message.slice(0, 200);
    if (seen.has(key) || sent >= MAX_PER_SESSION) return;
    seen.add(key);
    sent++;
    collecting = true;
    fetch("/api/errors/report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message,
        stack: typeof input.stack === "string" ? input.stack.slice(0, 8000) : null,
        page: input.page ?? window.location.pathname,
        breadcrumbs: crumbs.slice(),
      }),
      keepalive: true,
    })
      .catch(() => {})
      .finally(() => {
        collecting = false;
      });
  } catch {
    // Reporting must never break the app it's reporting on.
  }
}

/** Best-effort label for a clicked control ("Save", "Delete automation", …). */
function clickLabel(target: EventTarget | null): string | null {
  try {
    if (!(target instanceof Element)) return null;
    const el = target.closest("button, a, [role=button]");
    if (!el) return null;
    const label = el.getAttribute("aria-label") || el.textContent || "";
    const text = label.trim().replace(/\s+/g, " ").slice(0, 60);
    return text || el.tagName.toLowerCase();
  } catch {
    return null;
  }
}

/** Install the passive breadcrumb collectors (idempotent). */
let collectorsInstalled = false;
function installCollectors() {
  if (collectorsInstalled) return;
  collectorsInstalled = true;

  // Route changes: SPA navigations go through pushState/replaceState/popstate.
  addBreadcrumb("nav", window.location.pathname);
  const wrapHistory = (name: "pushState" | "replaceState") => {
    const orig = history[name].bind(history);
    history[name] = ((...args: Parameters<History["pushState"]>) => {
      const r = orig(...args);
      addBreadcrumb("nav", window.location.pathname);
      return r;
    }) as History["pushState"];
  };
  wrapHistory("pushState");
  wrapHistory("replaceState");
  window.addEventListener("popstate", () => addBreadcrumb("nav", window.location.pathname));

  // Clicks on interactive elements (capture phase so stopPropagation can't hide them).
  document.addEventListener(
    "click",
    (e) => {
      const label = clickLabel(e.target);
      if (label) addBreadcrumb("click", label);
    },
    { capture: true, passive: true },
  );

  // FAILED fetches only (status ≥ 400 or a thrown network error). If the JSON
  // body carries the server's correlation id (handleApiError puts it there for
  // 500s), record it — the admin then sees the exact server error row this
  // client trail led to.
  const origFetch = window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    let path = "";
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      path = new URL(url, window.location.origin).pathname.slice(0, 120);
    } catch {
      /* unparseable url — skip the crumb */
    }
    try {
      const res = await origFetch(input, init);
      if (!collecting && path && res.status >= 400) {
        let rid = "";
        try {
          const body = (await res.clone().json()) as { requestId?: string };
          if (body?.requestId) rid = ` rid=${body.requestId}`;
        } catch {
          /* non-JSON body */
        }
        addBreadcrumb("fetch", `${res.status} ${method} ${path}${rid}`);
      }
      return res;
    } catch (err) {
      if (!collecting && path) addBreadcrumb("fetch", `network-error ${method} ${path}`);
      throw err;
    }
  }) as typeof window.fetch;

  // console.warn/error — often the last signal before a crash.
  for (const level of ["warn", "error"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      orig(...args);
      try {
        const first = args[0];
        const msg = typeof first === "string" ? first : first instanceof Error ? first.message : "";
        if (msg) addBreadcrumb("console", `${level}: ${msg.slice(0, 150)}`);
      } catch {
        /* never break console */
      }
    };
  }
}

/** Mounted once in the root layout: forwards uncaught browser errors and
 * unhandled promise rejections to the admin error log, and collects the
 * breadcrumb trail (navigations, clicks, failed fetches, console noise)
 * attached to every report. Renders nothing. */
export function ErrorReporter() {
  useEffect(() => {
    installCollectors();
    const onError = (e: ErrorEvent) => {
      // Cross-origin scripts and resource loads surface as detail-free noise.
      if (!e.message || e.message === "Script error.") return;
      reportClientError({ message: e.message, stack: e.error instanceof Error ? e.error.stack : null });
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const r: unknown = e.reason;
      const msg = r instanceof Error ? r.message : typeof r === "string" ? r : "unknown reason";
      reportClientError({
        message: `Unhandled rejection: ${msg}`,
        stack: r instanceof Error ? (r.stack ?? null) : null,
      });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
