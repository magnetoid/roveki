"use client";

import { useEffect } from "react";

/**
 * Last-resort boundary: catches errors thrown by the ROOT layout itself, where
 * app/error.tsx can't help (it renders inside that layout). Replaces the whole
 * document, so it must render its own <html>/<body> and use no app components
 * or styles — inline styles only, nothing that could itself fail.
 * Reports directly to the error intake (keepalive) so these otherwise-invisible
 * crashes land in Super Admin → Errors too.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    try {
      fetch("/api/errors/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: `[global] ${error.message}${error.digest ? ` (digest ${error.digest})` : ""}`.slice(0, 1000),
          stack: error.stack?.slice(0, 8000) ?? null,
          page: typeof window !== "undefined" ? window.location.pathname : null,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* reporting must never break the last-resort page */
    }
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "system-ui, -apple-system, sans-serif",
          background: "#0b0b0c",
          color: "#e7e7ea",
        }}
      >
        <div style={{ textAlign: "center", padding: 24, maxWidth: 420 }}>
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>Something went wrong</h1>
          <p style={{ fontSize: 14, opacity: 0.75, margin: "0 0 20px" }}>
            The app hit an unexpected error and couldn&apos;t recover on its own. It has been reported.
          </p>
          <button
            onClick={() => reset()}
            style={{
              font: "inherit",
              fontSize: 14,
              padding: "8px 16px",
              borderRadius: 8,
              border: "1px solid #3a3a3f",
              background: "#1c1c20",
              color: "inherit",
              cursor: "pointer",
              marginRight: 8,
            }}
          >
            Try again
          </button>
          <button
            // A full navigation on purpose: this boundary has replaced the root
            // layout, so there is no router left to push through.
            onClick={() => window.location.assign(new URL("/", window.location.origin).href)}
            style={{
              font: "inherit",
              fontSize: 14,
              padding: "8px 16px",
              borderRadius: 8,
              border: "1px solid #3a3a3f",
              background: "transparent",
              color: "inherit",
              cursor: "pointer",
            }}
          >
            Go home
          </button>
        </div>
      </body>
    </html>
  );
}
