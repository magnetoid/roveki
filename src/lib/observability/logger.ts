import { currentContext } from "@/lib/observability/context";

/**
 * Structured, leveled app logger — dependency-free (no pino) but following the
 * same production rules: one JSON line per event in production (searchable in
 * Vercel logs / any drain), human-readable lines in dev, and the request
 * context (requestId, userId, path) merged into every line automatically so a
 * single correlation id ties a request's whole story together.
 *
 * Levels: debug < info < warn < error. Minimum level comes from LOG_LEVEL
 * (default: debug in dev, info in prod). `error` is emitted through
 * console.error, so the instrumentation capture also folds it into the Super
 * Admin error log — one write path, no duplicates.
 *
 * Logging must never throw and never block: serialization failures degrade to
 * String(), and everything funnels through process.stdout/stderr.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function minLevel(): number {
  const env = (process.env.LOG_LEVEL || "").toLowerCase() as LogLevel;
  if (env && env in LEVEL_RANK) return LEVEL_RANK[env];
  return process.env.NODE_ENV === "production" ? LEVEL_RANK.info : LEVEL_RANK.debug;
}

const jsonOutput = () => process.env.NODE_ENV === "production" || process.env.LOG_FORMAT === "json";

function safeFields(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!fields) return {};
  try {
    JSON.stringify(fields);
    return fields;
  } catch {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      try {
        JSON.stringify(v);
        out[k] = v;
      } catch {
        out[k] = String(v);
      }
    }
    return out;
  }
}

function emit(level: LogLevel, tag: string, message: string, fields?: Record<string, unknown>): void {
  try {
    if (LEVEL_RANK[level] < minLevel()) return;
    const ctx = currentContext();
    const base = {
      ts: new Date().toISOString(),
      level,
      tag,
      msg: message,
      ...(ctx?.requestId ? { requestId: ctx.requestId } : {}),
      ...(ctx?.userId != null ? { userId: ctx.userId } : {}),
      ...(ctx?.path ? { path: ctx.path } : {}),
      ...safeFields(fields),
    };

    if (level === "error") {
      // Through console.error so the instrumentation capture also lands it in
      // the Super Admin error log (deduped there); plain stderr otherwise.
      // The request id goes in the printed line too: error lines are the ones an
      // admin greps for after taking a rid off a user's 500, and they were the
      // only level that didn't carry it — the correlation trail broke exactly
      // where it mattered. (It reaches the stored row separately, via context.)
      const rid = ctx?.requestId ? ` rid=${ctx.requestId}` : "";
      console.error(`[${tag}] ${message}${rid}`, fields ?? "");
      return;
    }

    if (jsonOutput()) {
      process.stdout.write(JSON.stringify(base) + "\n");
    } else {
      const extras = Object.entries(safeFields(fields))
        .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
        .join(" ");
      const rid = ctx?.requestId ? ` rid=${ctx.requestId}` : "";
      process.stdout.write(
        `${base.ts.slice(11, 19)} ${level.toUpperCase().padEnd(5)} [${tag}] ${message}${extras ? " " + extras : ""}${rid}\n`,
      );
    }
  } catch {
    /* logging must never break the app */
  }
}

export const log = {
  debug: (tag: string, message: string, fields?: Record<string, unknown>) => emit("debug", tag, message, fields),
  info: (tag: string, message: string, fields?: Record<string, unknown>) => emit("info", tag, message, fields),
  warn: (tag: string, message: string, fields?: Record<string, unknown>) => emit("warn", tag, message, fields),
  error: (tag: string, message: string, fields?: Record<string, unknown>) => emit("error", tag, message, fields),
};

/** A tag-bound logger for modules that log a lot: `const lg = getLogger("woo")`. */
export function getLogger(tag: string) {
  return {
    debug: (message: string, fields?: Record<string, unknown>) => emit("debug", tag, message, fields),
    info: (message: string, fields?: Record<string, unknown>) => emit("info", tag, message, fields),
    warn: (message: string, fields?: Record<string, unknown>) => emit("warn", tag, message, fields),
    error: (message: string, fields?: Record<string, unknown>) => emit("error", tag, message, fields),
  };
}
