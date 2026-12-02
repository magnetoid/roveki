/**
 * Task / reorder digest notifications (§9), driven by the nightly scheduler job.
 * Each run computes per-owner due-today + overdue tasks (and a due-to-reorder
 * count) and emails the owner. Delivery rides the standard messaging layer
 * (SMTP mailbox preferred, Resend fallback, simulation-aware); with neither
 * configured it computes + logs but sends nothing.
 */
import { getClient } from "@/db";
import { LOCAL_TOMORROW_START } from "@/lib/crm/time-sql";

/**
 * The user actually wants this email. `preferences.receiveDigest` is defaulted
 * true, exposed as a checkbox in Settings → Preferences and saved by its PATCH
 * route — but nothing ever READ it, so unticking it did nothing and the digest
 * was un-opt-out-able. Defaults to true when the key is absent (existing users).
 */
const DIGEST_OPTED_IN = `coalesce((u.preferences->>'receiveDigest')::boolean, true)`;
import { isStoreOn } from "@/lib/plugins";
import { escapeHtml } from "@/lib/html";
import { isEmailConfigured, sendEmail } from "@/lib/messaging";
import { tryAcquireLock } from "@/lib/db-lock";
import { wallDateKey } from "@/lib/automation/send-window";

interface DigestTask {
  id: number;
  title: string;
  dueAt: string | null;
  bucket: "overdue" | "today";
}

export interface Digest {
  userId: number;
  email: string;
  name: string | null;
  overdue: DigestTask[];
  today: DigestTask[];
  dueReorder: number;
}

export function notificationsConfigured(): Promise<boolean> {
  return isEmailConfigured(); // SMTP mailbox or Resend — either delivers digests
}

/** Owners who have ≥1 due-today or overdue task, with their items + reorder count. */
export async function buildDigests(): Promise<Digest[]> {
  const client = getClient();
  // Reorder figures are store figures: with the store off the digest is tasks only.
  const storeOn = await isStoreOn();

  const { rows: taskRows } = await client.query<{
    id: number;
    title: string;
    due_at: string | null;
    assigned_user_id: number;
    email: string;
    name: string | null;
    bucket: "overdue" | "today";
  }>(`
    SELECT t.id, t.title, t.due_at, t.assigned_user_id, u.email, u.name,
           CASE WHEN t.due_at < now() THEN 'overdue' ELSE 'today' END AS bucket
    FROM tasks t
    JOIN users u ON u.id = t.assigned_user_id AND u.active
    WHERE t.status = 'open'
      AND t.due_at IS NOT NULL
      AND t.due_at < ${LOCAL_TOMORROW_START}
      AND ${DIGEST_OPTED_IN}
    ORDER BY t.assigned_user_id, t.due_at
  `);

  // Joins users (not just the ownership id) so a reorder-only owner can get a
  // digest of their own — see the second pass below.
  const { rows: reorderRows } = storeOn ? await client.query<{
    assigned_user_id: number;
    email: string;
    name: string | null;
    n: number;
  }>(`
    SELECT o.assigned_user_id, u.email, u.name, count(*)::int AS n
    FROM customer_metrics m
    JOIN customer_ownership o ON o.customer_key = m.customer_key
    JOIN users u ON u.id = o.assigned_user_id AND u.active
    WHERE o.assigned_user_id IS NOT NULL
      AND m.reorder_status IN ('overdue','due_soon')
      AND ${DIGEST_OPTED_IN}
    GROUP BY o.assigned_user_id, u.email, u.name
  `) : { rows: [] as { assigned_user_id: number; email: string; name: string | null; n: number }[] };
  const reorderByUser = new Map(reorderRows.map((r) => [r.assigned_user_id, r.n]));

  const byUser = new Map<number, Digest>();
  for (const t of taskRows) {
    let d = byUser.get(t.assigned_user_id);
    if (!d) {
      d = {
        userId: t.assigned_user_id,
        email: t.email,
        name: t.name,
        overdue: [],
        today: [],
        dueReorder: reorderByUser.get(t.assigned_user_id) ?? 0,
      };
      byUser.set(t.assigned_user_id, d);
    }
    const item: DigestTask = { id: t.id, title: t.title, dueAt: t.due_at, bucket: t.bucket };
    (t.bucket === "overdue" ? d.overdue : d.today).push(item);
  }

  // Reorder-only owners: the loop above builds digests from TASKS alone, so a rep
  // with 40 customers due to reorder and no dated task got nothing — while the
  // settings copy promises "my open tasks AND due reorders each morning".
  for (const r of reorderRows) {
    if (r.n <= 0 || byUser.has(r.assigned_user_id)) continue;
    byUser.set(r.assigned_user_id, {
      userId: r.assigned_user_id,
      email: r.email,
      name: r.name,
      overdue: [],
      today: [],
      dueReorder: r.n,
    });
  }
  return [...byUser.values()];
}

/**
 * A warning line for the top of the digest when the figures behind it are old.
 *
 * The reorder count in this email comes straight from `customer_metrics`, which
 * is rebuilt by the nightly pipeline. When that pipeline stops, this email keeps
 * arriving every morning with a confident number in it — for seven days in
 * August 2026 it did exactly that, and the reps chasing those customers had no
 * way to know the list was a week old. An email that is wrong and silent is
 * worse than one that admits it.
 *
 * Returns "" when everything is fresh, so a healthy morning's digest is
 * unchanged. Also reports a job that has stopped, because an overdue backup or
 * mail poller is worth a line to the whole team, not only to admins.
 */
export async function digestHealthNote(): Promise<string> {
  const storeOn = await isStoreOn();
  try {
    const { derivedDataAgeMs, MAX_RECOMPUTE_GAP_MS } = await import("@/lib/analytics/recompute-queue");
    const { overdueJobs } = await import("@/lib/observability/heartbeat");
    const ageMs = await derivedDataAgeMs();
    const late = await overdueJobs();
    const parts: string[] = [];
    if (!Number.isFinite(ageMs)) parts.push("customer figures have never been built");
    else if (ageMs > MAX_RECOMPUTE_GAP_MS) parts.push(`customer figures were last rebuilt ${Math.round(ageMs / 3_600_000)} hours ago`);
    if (late.length) parts.push(`${late.length} scheduled job${late.length === 1 ? " has" : "s have"} stopped running`);
    if (!parts.length) return "";
    return (
      `<p style="margin:0 0 12px;padding:10px 12px;border-left:3px solid #d97706;background:#fffbeb;color:#92400e">` +
      `<strong>These numbers may be out of date.</strong> ${escapeHtml(parts.join("; "))}. ` +
      (storeOn ? `Reorder counts below are rebuilt nightly, so treat them as a guide until this is fixed.</p>` : `Treat them as a guide until this is fixed.</p>`)
    );
  } catch (err) {
    // Never let the health note stop the digest — but never fail silently
    // either; a quiet monitoring failure is the disease, not the cure.
    console.error("[notify] digest health note failed:", err);
    return "";
  }
}

/** Most task lines to print per section before summarising the rest.
 *
 * This email had no limit. With a saturating task generator upstream it grew to
 * 2,001 <li> elements for one recipient, under the subject "2001 overdue · 200
 * due today" — an email that cannot be read, cannot be acted on, and that most
 * clients clip anyway. The generator is bounded now; this is the belt to its
 * braces, because a digest that lists everything is a digest of nothing. */
const DIGEST_MAX_ROWS = 15;

function digestHtml(d: Digest, healthNote = ""): string {
  const base = process.env.APP_URL?.replace(/\/$/, "") ?? "";
  const link = base ? `${base}/dashboard` : "";
  const li = (t: DigestTask) => `<li>${escapeHtml(t.title)}</li>`;
  const section = (label: string, items: DigestTask[]) => {
    if (!items.length) return "";
    const shown = items.slice(0, DIGEST_MAX_ROWS);
    const rest = items.length - shown.length;
    const more = rest > 0 ? `<li style="list-style:none;opacity:.7">…and ${rest} more</li>` : "";
    return `<p style="margin:12px 0 4px"><strong>${label} (${items.length})</strong></p><ul>${shown.map(li).join("")}${more}</ul>`;
  };
  return [
    healthNote,
    `<p>Hi ${escapeHtml(d.name ?? "there")},</p>`,
    `<p>Your task summary:</p>`,
    section("Overdue", d.overdue),
    section("Due today", d.today),
    d.dueReorder > 0 ? `<p>${d.dueReorder} of your customers are due to reorder.</p>` : "",
    link ? `<p><a href="${link}">Open your dashboard →</a></p>` : "",
  ].join("");
}

export async function runDueDigests(): Promise<{ computed: number; sent: number }> {
  const digests = await buildDigests();
  if (!(await notificationsConfigured())) {
    if (digests.length)
      console.warn(
        `[notify] ${digests.length} digest(s) computed; email not configured (connect an SMTP mailbox or Resend in Settings → Connectors)`,
      );
    return { computed: digests.length, sent: 0 };
  }
  // Idempotency (audit G7): the daily cron can run more than once a day —
  // manual runs, deploys, platform retries — and every re-run re-emailed every
  // digest. One per-London-day claim guards the send loop; the TTL outlives
  // the day, so a second tick finds it held and skips. Deliberately AFTER the
  // configured check above: an unconfigured early-return must not burn the
  // day's claim (config arriving later the same day should still send).
  // Trade-off: a crash mid-loop skips the remainder until tomorrow —
  // acceptable, duplicates are worse.
  const claim = await tryAcquireLock(`digest:${wallDateKey(new Date())}`, 26 * 3600);
  if (!claim) return { computed: digests.length, sent: 0 };
  // Computed once, not per recipient: it is the same state for everyone, and
  // one read is one read whether there are three owners or thirty.
  const healthNote = await digestHealthNote();
  let sent = 0;
  for (const d of digests) {
    const subject = `${d.overdue.length} overdue · ${d.today.length} due today`;
    // The messaging layer prefers the SMTP mailbox, falls back to Resend,
    // respects simulation mode, applies timeouts and adds a text/plain part.
    const r = await sendEmail(d.email, subject, digestHtml(d, healthNote));
    if (r.ok) sent++;
    else console.error(`[notify] send failed for ${d.email}: ${r.error}`);
  }
  return { computed: digests.length, sent };
}
