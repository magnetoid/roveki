/** IMAP receiver (e.g. iCloud / Gmail). Polls INBOX by UID watermark (every
 * message that ARRIVES after the last poll, read or not), stores it in the
 * unified inbox matched to a customer. Covers the SHARED org mailbox
 * (credentials blob) AND each user's PRIVATE mailbox (email_accounts) — private
 * mail is stamped with its mailbox so it stays visible only to the owner
 * (+ admins). Only shared-inbox mail is marked \Seen (a team handled-marker);
 * a private mailbox's read state is never touched. */
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import {
  getCredentials,
  getSharedGoogleMailbox,
  getSharedImapWatermark,
  setSharedImapWatermark,
} from "@/lib/settings";
import { storeInbound } from "@/lib/messaging/inbound";
import { inlineCidImages } from "@/lib/messaging/inline-images";
import { listActiveImapConfigs, setMailboxPollResult, setMailboxWatermark, mailboxAccessToken } from "@/lib/email/accounts";
import { sharedGoogleAccessToken } from "@/lib/email/shared-google";
import { planPoll, newUids, advanceThroughSuccesses, type PollWatermark } from "./imap-watermark";
import { tryAcquireLock, releaseLock } from "@/lib/db-lock";

/** First-run (or UIDVALIDITY-reset) catch-up window. Bounded so connecting a
 * years-old mailbox doesn't import its entire history into the inbox; wide
 * enough that reconnecting after a multi-day outage recovers the missed mail.
 * Re-scans are safe — storeInbound dedups by Message-ID. */
const CATCHUP_DAYS = 14;

export async function isImapConfigured(): Promise<boolean> {
  // The shared inbox can be connected either via Google (one-click OAuth) OR a
  // manual IMAP host/user/password — either one means "configured".
  if (await getSharedGoogleMailbox()) return true;
  const c = await getCredentials();
  return Boolean(c.imapHost && c.imapUser && c.imapPassword);
}

interface ImapConn {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass?: string;
  accessToken?: string; // XOAUTH2 (google mailboxes) — used instead of pass
}

/** Poll one INBOX. Every stored message is stamped with `mailboxId`/`ownerUserId`
 * (null for the shared org mailbox) so downstream visibility can isolate private
 * mail.
 *
 * Ingestion is driven by a UID WATERMARK, not the seen-flag: the old
 * `{ seen: false }` search silently skipped any mail the owner read in Gmail
 * before the next 10-minute tick — a mailbox could "poll clean" for days while
 * ingesting nothing. Messages are still marked seen after storing (the team's
 * handled-marker in the shared inbox), but being already-read no longer hides
 * mail from the CRM. */
async function pollConnection(
  conn: ImapConn,
  opts: { max?: number },
  stamp: { mailboxId: number | null; ownerUserId: number | null },
  watermark: {
    prev: PollWatermark | null;
    save: (next: PollWatermark) => Promise<void>;
  },
): Promise<{ fetched: number; stored: number }> {
  const client = new ImapFlow({
    host: conn.host,
    port: conn.port,
    secure: conn.secure,
    // A google mailbox authenticates via XOAUTH2 (a fresh access token); everything
    // else uses the stored password.
    auth: conn.accessToken ? { user: conn.user, accessToken: conn.accessToken } : { user: conn.user, pass: conn.pass ?? "" },
    logger: false,
  });

  let fetched = 0;
  let stored = 0;
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const box = client.mailbox && typeof client.mailbox === "object" ? client.mailbox : null;
      const boxValidity = String(box?.uidValidity ?? "");
      const plan = planPoll(watermark.prev, boxValidity);

      let candidates: number[];
      let base: number;
      if (plan.mode === "watermark") {
        // Everything ABOVE the watermark, read or not. (`n:*` echoes the last
        // message even when n exceeds it — newUids filters that quirk out.)
        const found = (await client.search({ uid: `${plan.fromUid + 1}:*` }, { uid: true })) || [];
        candidates = newUids(found, plan.fromUid);
        base = plan.fromUid;
      } else {
        // First run / mailbox re-indexed: bounded catch-up by arrival date.
        const found = (await client.search({ since: new Date(Date.now() - CATCHUP_DAYS * 86_400_000) }, { uid: true })) || [];
        candidates = newUids(found, 0);
        // Base just below the window (or at the mailbox's edge when empty) so a
        // first-message failure can't seed lastUid=0 — a zero watermark would
        // make the NEXT poll scan the mailbox's entire history.
        base = candidates.length ? candidates[0] - 1 : Math.max(0, Number(box?.uidNext ?? 1) - 1);
      }

      const uids = candidates.slice(0, opts.max ?? 50);
      const results: { uid: number; ok: boolean }[] = [];
      for (const uid of uids) {
        try {
          // The uid flag must be the THIRD (options) arg — passing it inside the
          // query makes imapflow treat `uid` as a sequence number and fetch the
          // wrong (usually no) message, silently ingesting zero mail.
          const msg = await client.fetchOne(uid, { source: true }, { uid: true });
          if (!msg || !msg.source) continue;
          fetched++;
          const parsed = await simpleParser(msg.source);
          const fromAddr = parsed.from?.value?.[0]?.address ?? null;
          const subject = parsed.subject ?? null;
          const text =
            (parsed.text ?? "").trim() ||
            (parsed.html ? String(parsed.html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "") ||
            subject ||
            "(no text)";
          // Inline cid: images (embedded logos/signatures) so they render in the
          // sandboxed preview — a browser can't resolve cid: URLs on its own.
          const html =
            typeof parsed.html === "string" ? inlineCidImages(parsed.html, parsed.attachments) : null;
          await storeInbound({
            channel: "email",
            from: fromAddr,
            to: conn.user,
            subject,
            body: text,
            // Keep the original HTML for a rich preview; body stays plain text.
            html,
            // Prefer the globally-unique Message-ID; the uid fallback is only
            // unique per-mailbox AND per UIDVALIDITY generation — a server
            // re-index resets UIDs, so `imap:${uid}` alone would dedup a brand-new
            // message against a stale row that reused the number. Namespace by the
            // mailbox generation too (audit E12); channel-prefixed to avoid
            // colliding with another channel's small integer ids.
            externalId: parsed.messageId ?? `imap:${boxValidity}:${uid}`,
            mailboxId: stamp.mailboxId,
            ownerUserId: stamp.ownerUserId,
          });
          stored++;
          // The message is stored (and dedup'd) — the watermark may advance past
          // it no matter what the flag write does. Record success BEFORE marking
          // \Seen so a flag-write rejection can't send this to the catch, mark it
          // failed, and pin the watermark (halting all newer mail).
          results.push({ uid, ok: true });
          // \Seen is only the SHARED inbox's team "handled" marker. NEVER mark a
          // PRIVATE per-user mailbox's mail read — that's the owner's personal
          // Gmail, and silently marking it read is user-visible damage.
          if (stamp.mailboxId == null) {
            try {
              await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
            } catch (err) {
              console.error(`[imap] mark-seen uid=${uid} failed (message already stored):`, err);
            }
          }
        } catch (err) {
          // One bad message must not strand the rest of the mailbox. The
          // watermark stops advancing at the first failure, so it (and
          // everything after it) retries next poll — storeInbound dedups by
          // externalId, so a store-then-crash can't double-insert. Deterministic
          // failures (e.g. NUL bytes) are neutralised in storeInbound so they
          // can't pin the watermark here.
          results.push({ uid, ok: false });
          console.error(`[imap] message uid=${uid} failed (will retry next poll):`, err);
        }
      }

      const nextUid = advanceThroughSuccesses(base, results);
      // Persist even on a quiet poll: it seeds the first watermark and records a
      // UIDVALIDITY change the moment it's observed.
      if (boxValidity && (watermark.prev?.lastUid !== nextUid || watermark.prev?.uidValidity !== boxValidity)) {
        await watermark.save({ lastUid: nextUid, uidValidity: boxValidity });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return { fetched, stored };
}

/** Poll the SHARED org mailbox. Prefers a one-click Google (XOAUTH2) connection
 * when present; otherwise falls back to the manual IMAP host/user/password in the
 * credentials blob. Either way its mail is stamped `mailboxId: null` so it lands
 * in the Shared inbox everyone sees. */
export async function pollImap(opts: { max?: number } = {}): Promise<{ fetched: number; stored: number }> {
  const sharedWm = {
    prev: await getSharedImapWatermark(),
    save: setSharedImapWatermark,
  };
  const google = await sharedGoogleAccessToken();
  if (google) {
    return pollConnection(
      { host: "imap.gmail.com", port: 993, secure: true, user: google.email, accessToken: google.accessToken },
      opts,
      { mailboxId: null, ownerUserId: null },
      sharedWm,
    );
  }
  const c = await getCredentials();
  if (!c.imapHost || !c.imapUser || !c.imapPassword) {
    throw new Error("IMAP isn't configured — connect Google or set host/user/password in Settings → Connectors.");
  }
  return pollConnection(
    {
      host: c.imapHost,
      port: Number(c.imapPort) || 993,
      secure: c.imapSecure ? c.imapSecure === "true" : true,
      user: c.imapUser,
      pass: c.imapPassword,
    },
    opts,
    { mailboxId: null, ownerUserId: null },
    sharedWm,
  );
}

/** Poll the shared mailbox (if configured) plus every active PRIVATE mailbox.
 * One mailbox failing never stops the others; per-mailbox errors are recorded.
 * The run carries a time budget (audit E7): mailboxes the budget can't reach are
 * deferred — NOT errored — and, because listActiveImapConfigs orders by
 * least-recently-polled, they go first on the next tick instead of starving. */
export async function pollAllMailboxes(
  opts: { max?: number; budgetMs?: number } = {},
): Promise<{ fetched: number; stored: number; mailboxes: number; errors: number; deferred?: number; skipped?: string }> {
  // Default budget sits under the cron route's 120s maxDuration with headroom
  // to finish the in-flight mailbox and write its watermark.
  const deadline = Date.now() + (opts.budgetMs ?? 100_000);
  // Cross-tick guard: the cron fires every ~10 min with a 120s budget, but a slow
  // poll can overrun and the next tick would then run concurrently — two polls
  // racing the same mailbox's UID watermark. Take one lock (TTL just above the
  // route budget, so a crashed poll frees it before the next tick) and back off
  // cleanly if another poll already holds it. Checked before any I/O so it's
  // deterministic to test.
  const lock = await tryAcquireLock("imap-poll", 300);
  if (!lock) return { fetched: 0, stored: 0, mailboxes: 0, errors: 0, skipped: "already running" };

  try {
    let fetched = 0;
    let stored = 0;
    let mailboxes = 0;
    let errors = 0;

    if (await isImapConfigured()) {
      try {
        const r = await pollImap(opts);
        fetched += r.fetched;
        stored += r.stored;
        mailboxes++;
      } catch (e) {
        errors++;
        console.error("[imap] shared mailbox poll failed:", e);
      }
    }

    let deferred = 0;
    const accounts = await listActiveImapConfigs();
    for (const a of accounts) {
      // Out of budget: defer WITHOUT touching lastPolledAt/lastError, so this
      // mailbox keeps its old stamp and sorts to the front of the next tick.
      if (Date.now() >= deadline) {
        deferred++;
        continue;
      }
      try {
        const conn =
          a.provider === "google"
            ? { host: a.imapHost, port: a.imapPort, secure: a.imapSecure, user: a.imapUser, accessToken: await mailboxAccessToken(a.ownerUserId) }
            : { host: a.imapHost, port: a.imapPort, secure: a.imapSecure, user: a.imapUser, pass: a.imapPassword };
        const r = await pollConnection(conn, opts, { mailboxId: a.id, ownerUserId: a.ownerUserId }, {
          prev: a.lastUid != null && a.uidValidity ? { lastUid: a.lastUid, uidValidity: a.uidValidity } : null,
          save: (wm) => setMailboxWatermark(a.id, wm),
        });
        fetched += r.fetched;
        stored += r.stored;
        mailboxes++;
        await setMailboxPollResult(a.id, null);
      } catch (e) {
        errors++;
        await setMailboxPollResult(a.id, e instanceof Error ? e.message : "poll failed");
        console.error(`[imap] private mailbox ${a.id} poll failed:`, e);
      }
    }

    if (deferred) {
      console.warn(`[imap] poll budget exhausted — ${deferred} mailbox(es) deferred to the next tick`);
    }
    return { fetched, stored, mailboxes, errors, ...(deferred ? { deferred } : {}) };
  } finally {
    await releaseLock("imap-poll", lock);
  }
}
