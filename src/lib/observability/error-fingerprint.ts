import { createHash } from "node:crypto";

/**
 * Pure fingerprint helpers for the error log — kept dependency-free so the
 * grouping rules are unit-testable without touching the database.
 *
 * Goal: the same defect fingerprints identically across occurrences even when
 * the message embeds volatile values (ids, uuids, emails, line numbers), while
 * different defects stay apart.
 */

/** Strip volatile values so message variants of the same defect fold together. */
export function normalizeErrorMessage(message: string): string {
  return message
    .slice(0, 300)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\S+@\S+\.\S+/g, "<email>") // also keeps PII out of the grouping key
    .replace(/[0-9a-f]{12,}/gi, "<hex>")
    .replace(/\d+/g, "<n>")
    .trim();
}

/**
 * First real stack frame, normalized so the SAME defect keeps the SAME
 * fingerprint across deploys.
 *
 * Beyond stripping line:col, this erases the build-hashed parts of a client
 * frame. A browser stack points at `/_next/static/chunks/app/page-a1b2c3d4.js`,
 * and that hash changes on every build — so an old, recurring client error used
 * to re-fingerprint on each deploy: a fresh row with count 1, a "new error"
 * alert to every admin after every push, and release tracking that always named
 * the latest deploy as the one that introduced it. The origin goes too, so the
 * same error from the app domain and a white-label domain groups together.
 */
export function topStackFrame(stack: string | null | undefined): string {
  if (!stack) return "";
  const frame = stack.split("\n").find((l) => l.trim().startsWith("at "));
  if (!frame) return "";
  return frame
    .trim()
    .replace(/:\d+:\d+\)?$/, "")
    .replace(/\?\S*/g, "") // webpack ?hash query suffixes
    .replace(/https?:\/\/[^/\s)]+/g, "") // origin — same bundle, any domain
    .replace(/-[0-9a-f]{8,}(?=\.\w+\b|$)/gi, "-<build>") // page-a1b2c3d4.js
    .replace(/\/[0-9a-f]{16,}\//g, "/<build>/") // /_next/static/<hash>/
    .slice(0, 200);
}

export function fingerprintError(input: { source: string; message: string; stack?: string | null }): string {
  const key = `${input.source}\n${normalizeErrorMessage(input.message)}\n${topStackFrame(input.stack)}`;
  return createHash("sha1").update(key).digest("hex").slice(0, 20);
}
