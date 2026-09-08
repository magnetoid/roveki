/**
 * Per-user email mailboxes (§email). A user self-connects a PRIVATE mailbox
 * (IMAP receive + SMTP send); its mail is visible only to them (+ admins/
 * managers). The org SHARED mailbox still lives in the `credentials` blob and is
 * unchanged — this module owns the additive private-mailbox model.
 *
 * Passwords are encrypted at rest (lib/crypto). Nothing here returns a decrypted
 * password to a read model; only the send path (resolveMailboxSmtp) and the
 * poller (listActiveImapConfigs) decrypt, server-side.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { emailAccounts, type EmailAccount } from "@/db/schema";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { assertPublicHost } from "@/lib/net/host-guard";
import { getGcalAccount, getValidAccessToken, hasGmailScope } from "@/lib/gcal/accounts";

/** Who is looking — drives private-mailbox visibility. */
export interface MailboxViewer {
  userId: number;
  isAdmin: boolean; // may see mail on EVERYONE's private mailboxes (cross-user)
}

/**
 * CUSTOMER-RECORD viewer. Used only where a customer's whole communication history
 * is a shared CRM asset (the Contact 360 timeline): a super-admin sees every
 * touchpoint with that customer — shared inbox OR any operator's isolated mailbox.
 * Managers are deliberately NOT admins here.
 */
export function mailboxViewer(user: { id: number; role: string }): MailboxViewer {
  return { userId: user.id, isAdmin: user.role === "admin" };
}

/**
 * PERSONAL viewer. Used for the Conversations inbox and every "my view" surface
 * (activity feeds, sending). ALWAYS owner-scoped — even a super-admin only sees the
 * shared company inbox (mailbox_id IS NULL) + their OWN private mailboxes here, never
 * a colleague's inbox. The inbox is a personal workspace; cross-user visibility of a
 * customer's comms lives on the Contact 360 page (which uses mailboxViewer above).
 */
export function personalMailboxViewer(user: { id: number }): MailboxViewer {
  return { userId: user.id, isAdmin: false };
}

/** Password-free read model for the UI. */
export interface MailboxView {
  id: number;
  ownerUserId: number | null;
  provider: string; // "imap" (manual) | "google" (XOAUTH2)
  label: string;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpSecure: boolean;
  smtpFrom: string | null;
  active: boolean;
  lastPolledAt: Date | null;
  lastError: string | null;
}

export interface MailboxInput {
  label: string;
  imapHost: string;
  imapPort?: number;
  imapUser: string;
  imapPassword?: string; // omit on update to keep the stored one
  imapSecure?: boolean;
  smtpHost: string;
  smtpPort?: number;
  smtpUser: string;
  smtpPassword?: string; // omit on update to keep the stored one
  smtpSecure?: boolean;
  smtpFrom?: string | null;
}

function bool(v: unknown, dflt: boolean): boolean {
  if (typeof v === "boolean") return v;
  if (v == null || v === "") return dflt;
  return String(v) === "true";
}

/** A valid TCP port, else undefined (so the caller's default applies). Guards
 * against `Number("993x") === NaN` slipping through to ImapFlow/nodemailer. */
function portOrUndef(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : undefined;
}

/** Parse an untrusted request body into a MailboxInput (passwords optional so an
 * edit can keep the stored ones). */
export function parseMailboxInput(raw: unknown): MailboxInput {
  const b = (raw ?? {}) as Record<string, unknown>;
  return {
    label: String(b.label ?? "").trim(),
    imapHost: String(b.imapHost ?? "").trim(),
    imapPort: portOrUndef(b.imapPort),
    imapUser: String(b.imapUser ?? "").trim(),
    imapPassword: b.imapPassword ? String(b.imapPassword) : undefined,
    imapSecure: bool(b.imapSecure, true),
    smtpHost: String(b.smtpHost ?? "").trim(),
    smtpPort: portOrUndef(b.smtpPort),
    smtpUser: String(b.smtpUser ?? "").trim(),
    smtpPassword: b.smtpPassword ? String(b.smtpPassword) : undefined,
    smtpSecure: bool(b.smtpSecure, true),
    smtpFrom: b.smtpFrom ? String(b.smtpFrom).trim() : null,
  };
}

function toView(r: EmailAccount): MailboxView {
  return {
    id: r.id,
    ownerUserId: r.ownerUserId,
    provider: r.provider,
    label: r.label,
    imapHost: r.imapHost,
    imapPort: r.imapPort,
    imapUser: r.imapUser,
    imapSecure: r.imapSecure,
    smtpHost: r.smtpHost,
    smtpPort: r.smtpPort,
    smtpUser: r.smtpUser,
    smtpSecure: r.smtpSecure,
    smtpFrom: r.smtpFrom,
    active: r.active,
    lastPolledAt: r.lastPolledAt,
    lastError: r.lastError,
  };
}

/** The private mailboxes a user owns (their "My Email" connections). Soft-deleted
 * mailboxes (active=false) are hidden here but their received mail stays visible
 * on timelines — see deleteMailbox. */
export async function listMyMailboxes(userId: number): Promise<MailboxView[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(emailAccounts)
    .where(and(eq(emailAccounts.ownerUserId, userId), eq(emailAccounts.active, true)))
    .orderBy(desc(emailAccounts.createdAt));
  return rows.map(toView);
}

/** A single mailbox by id (internal — includes encrypted secrets). */
async function getRow(id: number): Promise<EmailAccount | null> {
  const db = await getDb();
  const [row] = await db.select().from(emailAccounts).where(eq(emailAccounts.id, id)).limit(1);
  return row ?? null;
}

/** Create a private mailbox owned by `userId`. */
export async function createMailbox(userId: number, input: MailboxInput): Promise<MailboxView> {
  const db = await getDb();
  if (!input.imapPassword || !input.smtpPassword) {
    throw new Error("IMAP and SMTP passwords are required to connect a mailbox.");
  }
  // SSRF: the server will connect to these hosts (poll + send), so refuse
  // internal targets before persisting them.
  await assertPublicHost(input.imapHost);
  await assertPublicHost(input.smtpHost);
  const [row] = await db
    .insert(emailAccounts)
    .values({
      ownerUserId: userId,
      label: input.label.trim() || input.smtpUser,
      imapHost: input.imapHost.trim(),
      imapPort: input.imapPort ?? 993,
      imapUser: input.imapUser.trim(),
      imapPasswordEnc: encryptSecret(input.imapPassword),
      imapSecure: input.imapSecure ?? true,
      smtpHost: input.smtpHost.trim(),
      smtpPort: input.smtpPort ?? 465,
      smtpUser: input.smtpUser.trim(),
      smtpPasswordEnc: encryptSecret(input.smtpPassword),
      smtpSecure: input.smtpSecure ?? true,
      smtpFrom: input.smtpFrom?.trim() || null,
    })
    .returning();
  return toView(row);
}

/** Connect (or re-activate) the user's Google mailbox — an XOAUTH2 mailbox backed by
 * their Google connection, so no password is stored. Idempotent: one Google mailbox
 * per user (a reconnect flips it back to active). Isolation is unchanged — it's a
 * normal email_accounts row with ownerUserId set, so visibleMailboxSql keeps it
 * owner-only in Conversations. */
export async function createGoogleMailbox(userId: number, googleEmail: string): Promise<void> {
  const db = await getDb();
  const blank = encryptSecret(""); // password columns are notNull but unused for XOAUTH2
  const [existing] = await db
    .select({ id: emailAccounts.id })
    .from(emailAccounts)
    .where(and(eq(emailAccounts.ownerUserId, userId), eq(emailAccounts.provider, "google")))
    .limit(1);
  if (existing) {
    await db
      .update(emailAccounts)
      .set({ active: true, label: googleEmail, imapUser: googleEmail, smtpUser: googleEmail, smtpFrom: googleEmail, lastError: null, updatedAt: new Date() })
      .where(eq(emailAccounts.id, existing.id));
    return;
  }
  await db.insert(emailAccounts).values({
    ownerUserId: userId,
    provider: "google",
    label: googleEmail,
    imapHost: "imap.gmail.com",
    imapPort: 993,
    imapUser: googleEmail,
    imapPasswordEnc: blank,
    imapSecure: true,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    smtpUser: googleEmail,
    smtpPasswordEnc: blank,
    smtpSecure: true,
    smtpFrom: googleEmail,
  });
}

/** A fresh Google access token for a `provider:"google"` mailbox's owner (XOAUTH2 on
 * the poll + send paths). Throws a clear message if the connection is gone or lost the
 * Gmail scope, which surfaces as the mailbox's lastError. */
export async function mailboxAccessToken(ownerUserId: number | null): Promise<string> {
  if (ownerUserId == null) throw new Error("Google mailbox has no owner.");
  const acct = await getGcalAccount(ownerUserId);
  if (!acct) throw new Error("Google account not connected — reconnect Gmail on the Mail tab.");
  if (!hasGmailScope(acct)) throw new Error("Google connection is missing the Gmail scope — reconnect Gmail.");
  return getValidAccessToken(acct);
}

/** Update a mailbox the user owns. Passwords are only re-encrypted when provided
 * (an omitted password keeps the stored one, matching the "Saved: ••••" UX). */
export async function updateMailbox(userId: number, id: number, input: MailboxInput): Promise<MailboxView> {
  const existing = await getRow(id);
  if (!existing || existing.ownerUserId !== userId) throw new Error("Mailbox not found.");
  await assertPublicHost(input.imapHost);
  await assertPublicHost(input.smtpHost);
  const db = await getDb();
  const [row] = await db
    .update(emailAccounts)
    .set({
      label: input.label.trim() || input.smtpUser,
      imapHost: input.imapHost.trim(),
      imapPort: input.imapPort ?? 993,
      imapUser: input.imapUser.trim(),
      ...(input.imapPassword ? { imapPasswordEnc: encryptSecret(input.imapPassword) } : {}),
      imapSecure: input.imapSecure ?? true,
      smtpHost: input.smtpHost.trim(),
      smtpPort: input.smtpPort ?? 465,
      smtpUser: input.smtpUser.trim(),
      ...(input.smtpPassword ? { smtpPasswordEnc: encryptSecret(input.smtpPassword) } : {}),
      smtpSecure: input.smtpSecure ?? true,
      smtpFrom: input.smtpFrom?.trim() || null,
      updatedAt: new Date(),
    })
    .where(and(eq(emailAccounts.id, id), eq(emailAccounts.ownerUserId, userId)))
    .returning();
  return toView(row);
}

/** Remove a mailbox — a SOFT delete (active=false). We keep the row so the mail
 * it already received stays visible to its owner: visibleMailboxSql resolves a
 * message's owner via `mailbox_id IN (SELECT id FROM email_accounts WHERE
 * owner_user_id = …)`, and a hard delete would orphan that mailbox_id and hide
 * the owner's own history. Inactive rows are never polled, listed, or sendable. */
export async function deleteMailbox(userId: number, id: number): Promise<void> {
  const db = await getDb();
  await db
    .update(emailAccounts)
    .set({ active: false, updatedAt: new Date() })
    .where(and(eq(emailAccounts.id, id), eq(emailAccounts.ownerUserId, userId)));
}

/** Can this viewer send from / see this mailbox? Shared (null) → yes; private →
 * owner or admin. A soft-deleted (inactive) mailbox can't be sent from. */
export async function canUseMailbox(viewer: MailboxViewer, mailboxId: number): Promise<boolean> {
  const row = await getRow(mailboxId);
  if (!row) return false;
  if (row.ownerUserId == null) return true;
  if (!row.active) return false;
  return viewer.isAdmin || row.ownerUserId === viewer.userId;
}

export interface MailboxSmtp {
  host: string;
  port: number;
  user: string;
  password: string;
  secure: boolean;
  from: string;
  mailboxId: number;
  /** XOAUTH2 token for a google mailbox — when set, the send path uses OAuth2, not the password. */
  accessToken?: string;
}

/** Decrypted SMTP config for sending from a private mailbox (send path only). A google
 * mailbox returns a fresh XOAUTH2 access token instead of a password. */
export async function resolveMailboxSmtp(mailboxId: number): Promise<MailboxSmtp | null> {
  const row = await getRow(mailboxId);
  if (!row || !row.active) return null;
  if (row.provider === "google") {
    return {
      host: row.smtpHost,
      port: row.smtpPort,
      user: row.smtpUser,
      password: "",
      secure: row.smtpSecure,
      from: row.smtpFrom?.trim() || row.smtpUser,
      mailboxId: row.id,
      accessToken: await mailboxAccessToken(row.ownerUserId),
    };
  }
  return {
    host: row.smtpHost,
    port: row.smtpPort,
    user: row.smtpUser,
    password: decryptSecret(row.smtpPasswordEnc),
    secure: row.smtpSecure,
    from: row.smtpFrom?.trim() || row.smtpUser,
    mailboxId: row.id,
  };
}

export interface MailboxImapConfig {
  id: number;
  ownerUserId: number | null;
  provider: string; // "imap" | "google"
  label: string;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPassword: string; // "" for google (XOAUTH2 — the poller fetches a token)
  imapSecure: boolean;
  /** Poller UID watermark (null until the first successful poll seeds it). */
  lastUid: number | null;
  uidValidity: string | null;
}

/** All active mailboxes to poll for inbound mail (decrypted IMAP creds). One row
 * whose secret can't be decrypted (e.g. AUTH_SECRET rotated) must not take down
 * polling for every other mailbox — skip it and surface the error on that row. */
export async function listActiveImapConfigs(): Promise<MailboxImapConfig[]> {
  const db = await getDb();
  // Least-recently-polled first (audit E7): the poll tick has a time budget, so
  // whoever it couldn't reach keeps an older lastPolledAt and goes FIRST next
  // tick — a fixed order would starve the same tail mailboxes forever. NULLS
  // FIRST so a newly-connected mailbox is picked up promptly.
  const rows = await db
    .select()
    .from(emailAccounts)
    .where(eq(emailAccounts.active, true))
    .orderBy(sql`${emailAccounts.lastPolledAt} ASC NULLS FIRST`);
  const out: MailboxImapConfig[] = [];
  for (const r of rows) {
    // Google mailboxes store no password — the poller authenticates via XOAUTH2.
    if (r.provider === "google") {
      out.push({
        id: r.id,
        ownerUserId: r.ownerUserId,
        provider: "google",
        label: r.label,
        imapHost: r.imapHost,
        imapPort: r.imapPort,
        imapUser: r.imapUser,
        imapPassword: "",
        imapSecure: r.imapSecure,
        lastUid: r.lastUid,
        uidValidity: r.uidValidity,
      });
      continue;
    }
    let imapPassword: string;
    try {
      imapPassword = decryptSecret(r.imapPasswordEnc);
    } catch (e) {
      console.error(`[email] mailbox ${r.id}: cannot decrypt IMAP password — skipping poll:`, e);
      await setMailboxPollResult(r.id, "Stored password can't be decrypted — reconnect this mailbox.").catch(
        () => {},
      );
      continue;
    }
    out.push({
      id: r.id,
      ownerUserId: r.ownerUserId,
      provider: "imap",
      label: r.label,
      imapHost: r.imapHost,
      imapPort: r.imapPort,
      imapUser: r.imapUser,
      imapPassword,
      imapSecure: r.imapSecure,
      lastUid: r.lastUid,
      uidValidity: r.uidValidity,
    });
  }
  return out;
}

/** Persist a mailbox's poller UID watermark (see lib/messaging/imap-watermark.ts). */
export async function setMailboxWatermark(id: number, wm: { lastUid: number; uidValidity: string }): Promise<void> {
  const db = await getDb();
  await db
    .update(emailAccounts)
    .set({ lastUid: wm.lastUid, uidValidity: wm.uidValidity, updatedAt: new Date() })
    .where(eq(emailAccounts.id, id));
}

export async function setMailboxPollResult(id: number, error: string | null): Promise<void> {
  const db = await getDb();
  await db
    .update(emailAccounts)
    .set({ lastPolledAt: new Date(), lastError: error, updatedAt: new Date() })
    .where(eq(emailAccounts.id, id));
}

/**
 * SQL fragment that keeps a message row visible to `viewer`: shared mail
 * (mailbox_id IS NULL) is visible to everyone; private mail only to its owner,
 * or to any admin/manager. `col` is the fully-qualified mailbox_id column (e.g.
 * "m.mailbox_id"). The user id is an integer we validate before inlining, so
 * there is no injection surface.
 */
export function visibleMailboxSql(viewer: MailboxViewer, col: string): string {
  if (viewer.isAdmin) return "TRUE";
  const uid = Number.isInteger(viewer.userId) ? viewer.userId : -1;
  return `(${col} IS NULL OR ${col} IN (SELECT id FROM email_accounts WHERE owner_user_id = ${uid}))`;
}

export interface MailboxTestResult {
  imap: { ok: boolean; error?: string };
  smtp: { ok: boolean; error?: string };
}

/** Test IMAP + SMTP connectivity for a set of credentials (no DB writes). Heavy
 * deps are lazy-imported so this module stays cheap to import elsewhere. */
export async function testMailboxConnection(cfg: {
  imapHost: string;
  imapPort?: number;
  imapUser: string;
  imapPassword: string;
  imapSecure?: boolean;
  smtpHost: string;
  smtpPort?: number;
  smtpUser: string;
  smtpPassword: string;
  smtpSecure?: boolean;
}): Promise<MailboxTestResult> {
  const result: MailboxTestResult = { imap: { ok: false }, smtp: { ok: false } };

  try {
    await assertPublicHost(cfg.imapHost); // SSRF: block internal targets (also stops port-scanning via the test endpoint)
    const { ImapFlow } = await import("imapflow");
    const client = new ImapFlow({
      host: cfg.imapHost,
      port: cfg.imapPort ?? 993,
      secure: cfg.imapSecure ?? true,
      auth: { user: cfg.imapUser, pass: cfg.imapPassword },
      logger: false,
    });
    await client.connect();
    await client.logout().catch(() => {});
    result.imap.ok = true;
  } catch (e) {
    result.imap = { ok: false, error: e instanceof Error ? e.message : "IMAP connection failed" };
  }

  try {
    await assertPublicHost(cfg.smtpHost); // SSRF: block internal targets
    const nodemailer = (await import("nodemailer")).default;
    const port = cfg.smtpPort ?? 465;
    const transport = nodemailer.createTransport({
      host: cfg.smtpHost,
      port,
      secure: cfg.smtpSecure ?? port === 465,
      auth: { user: cfg.smtpUser, pass: cfg.smtpPassword },
    });
    await transport.verify();
    result.smtp.ok = true;
  } catch (e) {
    result.smtp = { ok: false, error: e instanceof Error ? e.message : "SMTP connection failed" };
  }

  return result;
}
