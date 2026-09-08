/**
 * Client-side console ring buffer for the Send-feedback modal. Patches
 * console.error/console.warn and captures window errors + unhandled rejections
 * into the last 100 entries, so a feedback report can attach what actually
 * went wrong without asking the user to open DevTools.
 *
 * Installs itself on first import in the browser (this module is imported by
 * the app shell, so capture starts at page load). No-ops on the server.
 */

interface LogEntry {
  t: number;
  level: "error" | "warn";
  msg: string;
}

const MAX = 100;
const buffer: LogEntry[] = [];

function push(level: LogEntry["level"], parts: unknown[]) {
  const msg = parts
    .map((p) => {
      if (typeof p === "string") return p;
      if (p instanceof Error) return `${p.name}: ${p.message}`;
      try {
        return JSON.stringify(p);
      } catch {
        return String(p);
      }
    })
    .join(" ")
    .slice(0, 500);
  buffer.push({ t: Date.now(), level, msg });
  if (buffer.length > MAX) buffer.shift();
}

let installed = false;
function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...args: unknown[]) => {
    push("error", args);
    origError(...args);
  };
  console.warn = (...args: unknown[]) => {
    push("warn", args);
    origWarn(...args);
  };
  window.addEventListener("error", (e) => push("error", [e.message ?? "window error"]));
  window.addEventListener("unhandledrejection", (e) => push("error", ["Unhandled rejection:", e.reason]));
}
install();

/** The captured log tail as text (newest last), capped for transport. */
export function snapshotLogs(): string {
  return buffer
    .map((e) => `${new Date(e.t).toISOString()} [${e.level}] ${e.msg}`)
    .join("\n")
    .slice(-8000);
}
