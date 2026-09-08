import type { Instrumentation } from "next";

/**
 * Next.js instrumentation hook — runs once when the server process starts.
 * Starts the in-process scheduler for LOCAL/self-hosted runs only. On Vercel
 * (serverless, no long-running process) scheduling is handled by Vercel Cron
 * hitting /api/cron — see vercel.json.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // Route every server-side console.error into the error log (Super Admin →
  // Errors) — captures the app's `console.error("[x] failed:", err)` catch
  // idiom everywhere without touching call sites. Deduped + rate-limited.
  try {
    const { installConsoleErrorCapture } = await import("@/lib/observability/error-log");
    installConsoleErrorCapture();
  } catch (err) {
    console.error("[instrumentation] console.error capture not installed:", err);
  }

  // Log otherwise-invisible uncaught crashes — they surface only as a platform
  // FUNCTION_INVOCATION_FAILED with no stack, so without this a module-load or
  // async crash is undiagnosable from the logs. (This is how the jsdom /
  // isomorphic-dompurify ERR_REQUIRE_ESM crash was found.) With the capture
  // above installed, these also land in the error log as `fatal`.
  process.on("uncaughtException", (err) => console.error("[uncaughtException]", err));
  process.on("unhandledRejection", (reason) => console.error("[unhandledRejection]", reason));

  // Loudly flag insecure production config rather than failing silently.
  if (process.env.NODE_ENV === "production") {
    if (!process.env.AUTH_SECRET) {
      console.warn("[security] AUTH_SECRET is not set — sessions use a known dev default and are forgeable. Set it.");
    }
    if (!process.env.CRON_SECRET) {
      console.warn("[security] CRON_SECRET is not set — /api/cron is unauthenticated.");
    }
  }

  // In-process scheduler is for local/self-hosted only; Vercel uses Vercel Cron.
  if (!process.env.VERCEL) {
    const { startScheduler } = await import("@/lib/runtime/scheduler");
    startScheduler();
  }
}

/** Uncaught server errors (RSC render, route handlers, server actions) → error log. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { recordRequestError } = await import("@/lib/observability/error-log");
    await recordRequestError(err, request, context);
  } catch {
    // Error logging must never take the request down with it.
  }
};
