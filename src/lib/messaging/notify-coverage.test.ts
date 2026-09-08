import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Every notification that names a customer must say WHO it is about.
 *
 * `notifications.customer_key` is what makes a bell row reachable by erasure and
 * by a subject-access request. `notify()` derives it from an `/contacts/<key>`
 * href, which covers the emitters that happen to link to a profile — and
 * silently covers none of the others. Those others are not the minor cases:
 *
 *   - the paid/cancelled draft notice puts the customer's address in the TITLE
 *     and links to the draft;
 *   - a landing-page lead puts a stranger's name, email and employer in the
 *     body and links to the page;
 *   - an inbound email from an UNMATCHED sender puts their address in the title
 *     and 140 characters of what they wrote in the body, and links to /inbox;
 *   - an automation approval names the customer in the body and links to the
 *     approvals queue.
 *
 * All four held real personal data with nothing to erase it by, and all four
 * were invisible to every sweep that keys on customer_key. Three were found by
 * review; the fourth was found by writing THIS test — which is the point of it.
 * A hand-enumerated fix to a class of bug has shipped incomplete here before.
 *
 * So: enumerate the call sites from the source (the tree), not from memory, and
 * make an emitter declare itself. Adding a notification that names someone and
 * links somewhere other than their profile now fails the build until it either
 * sets `about` or is written down here as genuinely about nobody.
 */

const SRC = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Notifications that are genuinely about NOBODY — a system event, a colleague's
 * action, a queue that happens to be waiting. These carry no customer PII in the
 * title, body or href, so a customer_key would be a fiction.
 *
 * Each entry is a claim that has to stay true; the second test below rereads
 * them and fails if one starts naming a customer. Keyed by notification `type`,
 * which is what the emitter itself declares.
 */
const ABOUT_NOBODY: Record<string, string> = {
  // Staff feedback about the app itself.
  feedback: "a staff member's bug report — no customer involved",
  feedback_update: "a reply to a staff member's own report",
  // Error alerting and data health, sent to admins. The message is an exception
  // fingerprint, already redacted before it reaches the log this reads from.
  error_new: "an exception fingerprint, not a person",
  error_fatal: "an exception fingerprint, not a person",
  error_spike: "a rate of exceptions, not a person",
  data_stale: "the age of a sync, not a person",
  job_overdue: "a cron path and how long since it last succeeded",
  backup_failed: "the nightly backup job",
  // Assignment of a conversation: the text names the COLLEAGUE who assigned it,
  // never the customer, and the href is the inbox.
  conversation_assigned: "names the assigning colleague, not the customer",
};

/** Strip comments, so prose in a `//` explanation can neither satisfy the
 * `about:` check nor be mistaken for a `type:`. */
function decomment(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** Matches `notify(` / `notifySafe(` and captures the whole call, so multi-line
 * option objects and ternaries are seen as one block. */
function emitters(raw: string): { type: string; block: string }[] {
  const src = decomment(raw);
  const found: { type: string; block: string }[] = [];
  const re = /notify(?:Safe)?\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    const block = src.slice(m.index, i + 1);
    // Read every literal on a `type:` line rather than just one directly after
    // the colon — error-alerts.ts writes `type: fatal ? "error_fatal" :
    // "error_new"`, and a scan that only understood the simple form silently
    // skipped that whole call site. A guard blind to a case is worse than none.
    for (const line of block.split("\n")) {
      const t = /^\s*type:\s*(.+)$/.exec(line);
      if (!t) continue;
      for (const lit of t[1].matchAll(/"([a-z_]+)"/g)) found.push({ type: lit[1], block });
    }
  }
  return found;
}

test("every notification that can name a customer declares who it is about", () => {
  const offenders: string[] = [];
  const seen = new Set<string>();

  for (const file of walk(SRC)) {
    const src = readFileSync(file, "utf8");
    if (!/notify(?:Safe)?\s*\(/.test(src)) continue;
    for (const { type, block } of emitters(src)) {
      seen.add(type);
      if (type in ABOUT_NOBODY) continue;
      // Either it says so outright, or its href IS the customer profile — which
      // is where notify()'s fallback can derive the key from.
      // `about:` or the shorthand `about,` — order-draft-events computes it once
      // and spreads it across a ternary's two branches.
      const declares = /\babout\s*[:,}]/.test(block);
      const contactHref = /href:[^,]*\/contacts\//.test(block);
      if (!declares && !contactHref) {
        offenders.push(`${file.replace(`${process.cwd()}/`, "")} — "${type}"`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `These notifications can carry customer PII but set no \`about\`, so the row lands with a NULL ` +
      `customer_key — unreachable by erasure and undisclosed by a subject-access request. Set ` +
      `\`about\`, or add the type to ABOUT_NOBODY with the reason it names no one:\n  ${offenders.join("\n  ")}`,
  );

  // A guard on the guard. A scan that finds nothing passes, and this one already
  // went blind once: the first version's `notifySafe?\s*\(` reads as "notifySaf"
  // plus an optional "e", so it never matched a plain `notify(` and skipped the
  // error-alert emitters entirely while reporting all-clear. 17 types exist
  // today; well below that means the matching has broken again, not that
  // notifications were deleted.
  assert.ok(seen.size >= 15, `expected the scan to reach the known emitters, found ${seen.size}`);
});

test("the ABOUT_NOBODY list is honest — every entry still exists", () => {
  const live = new Set<string>();
  for (const file of walk(SRC)) {
    const src = readFileSync(file, "utf8");
    if (!/notify(?:Safe)?\s*\(/.test(src)) continue;
    for (const { type } of emitters(src)) live.add(type);
  }
  const stale = Object.keys(ABOUT_NOBODY).filter((t) => !live.has(t));
  assert.deepEqual(stale, [], `exempted notification types that no longer exist — delete them: ${stale.join(", ")}`);
});
