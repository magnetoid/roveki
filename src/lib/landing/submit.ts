/**
 * Landing-form submission pipeline (the public POST handler calls this after
 * spam/rate checks). Each side effect is isolated in its own try/catch so a
 * single failure (a notify hiccup, a tracking write) can never lose the lead —
 * the submission row + contact upsert come first. The landing_submissions row
 * IS the opt-in consent record (consentGiven + consentText + ip + sourceUrl).
 */
import { getDb, getClient } from "@/db";
import { landingSubmissions, type LandingPage } from "@/db/schema";
import { upsertContactFromLead } from "@/lib/crm/contacts";
import { addSystemTag } from "@/lib/crm/tags";
import { createNote } from "@/lib/crm/notes";
import { storeEvent } from "@/lib/crm/tracking";
import { notifySafe } from "@/lib/messaging/notify";
import { audit } from "@/lib/audit";
import { incrementSubmissions } from "@/lib/landing/store";
import { DEFAULT_FORM_CONFIG } from "@/lib/landing/types";

export interface LeadSubmission {
  email: string;
  name?: string;
  phone?: string;
  company?: string;
  message?: string;
  consent: boolean;
  sourceUrl?: string;
  utm?: Record<string, string> | null;
  ip: string | null;
  userAgent: string | null;
}

export interface SubmitResult {
  message: string;
  redirectUrl?: string;
}

/** Split "Sarah Jones" → first/last for the contact upsert. */
function splitName(full?: string): { firstName: string | null; lastName: string | null } {
  const t = (full ?? "").trim();
  if (!t) return { firstName: null, lastName: null };
  const i = t.indexOf(" ");
  return i < 0 ? { firstName: t, lastName: null } : { firstName: t.slice(0, i), lastName: t.slice(i + 1) };
}

export async function processLandingSubmission(page: LandingPage, input: LeadSubmission): Promise<SubmitResult> {
  const form = page.form ?? DEFAULT_FORM_CONFIG;
  const db = await getDb();
  const { firstName, lastName } = splitName(input.name);

  // 1) The submission row — the consent record. Always written first.
  const [sub] = await db
    .insert(landingSubmissions)
    .values({
      pageId: page.id,
      email: input.email,
      name: input.name?.slice(0, 200) ?? null,
      phone: input.phone?.slice(0, 60) ?? null,
      company: input.company?.slice(0, 200) ?? null,
      message: input.message?.slice(0, 4000) ?? null,
      consentGiven: input.consent,
      consentText: form.consentText ?? null,
      sourceUrl: input.sourceUrl?.slice(0, 1000) ?? null,
      utm: input.utm ?? null,
      ip: input.ip,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
    })
    .returning({ id: landingSubmissions.id });

  // 2) Upsert the contact (fill-blank-only on existing).
  let key: string | null = null;
  try {
    const r = await upsertContactFromLead({ email: input.email, firstName, lastName, phone: input.phone, company: input.company });
    key = r.key;
    // 3) Backfill the submission with the resolved customer key.
    if (sub?.id) await getClient().query(`UPDATE landing_submissions SET customer_key = $1 WHERE id = $2`, [key, sub.id]);
  } catch (err) {
    console.error("[landing] contact upsert failed:", err);
  }

  if (key) {
    const tag = (form.tag || `Landing: ${page.name}`).slice(0, 80);
    // 4) Tag — fires tag_added automations (welcome series, etc.).
    try {
      await addSystemTag(key, tag);
    } catch (err) {
      console.error("[landing] tag failed:", err);
    }
    // 5) Activity note.
    try {
      const { rows } = await getClient().query<{ id: number }>("select id from users where active and role = 'admin' order by id limit 1");
      const authorId = rows[0]?.id;
      if (authorId) {
        const lines = [
          `Submitted the landing page “${page.name}”.`,
          input.company ? `Company: ${input.company}` : null,
          input.phone ? `Phone: ${input.phone}` : null,
          input.message ? `Message: ${input.message}` : null,
          `Consent: ${input.consent ? "given" : "not given"}.`,
        ].filter(Boolean);
        await createNote({ authorId, entityType: "contact", entityId: key, type: "note", body: lines.join("\n"), pinned: false, isPrivate: false, followUpAt: null });
      }
    } catch (err) {
      console.error("[landing] note failed:", err);
    }
  }

  // 6) Website event (links to the contact in Customer 360; carries utm).
  try {
    await storeEvent({ type: "landing_submit", email: input.email, url: input.sourceUrl, name: page.name, meta: { pageId: page.id, utm: input.utm } });
  } catch (err) {
    console.error("[landing] event failed:", err);
  }

  // 7) Counter.
  try {
    await incrementSubmissions(page.id);
  } catch (err) {
    console.error("[landing] counter failed:", err);
  }

  // 8) Notify staff.
  if (form.notify !== "none") {
    try {
      const { rows } = await getClient().query<{ id: number }>("select id from users where active and role in ('admin','manager')");
      await notifySafe(
        rows.map((r) => r.id),
        {
          type: "landing_lead",
          title: `New lead from “${page.name}”`,
          body: `${input.name || input.email}${input.company ? ` · ${input.company}` : ""}`,
          href: `/landing-pages/${page.id}`,
          // The body holds a name or an email and often an employer, and the href
          // points at the page rather than at /contacts/ — so without this the row
          // carried a stranger's details with nothing to erase it by. Landing
          // leads are the people MOST likely to ask: they filled in a form once
          // and never became a customer.
          //
          // The resolved key when the contact upsert produced one, else the
          // address they typed — so a failed upsert can't leave the row
          // unreachable, which is precisely when it would matter.
          about: key ?? (input.email.trim().toLowerCase() || null),
        },
      );
    } catch (err) {
      console.error("[landing] notify failed:", err);
    }
  }

  // 9) Audit — isolated like every other side effect so a failed audit write can't 500
  // the request AFTER the lead + consent record are already persisted (that would make
  // the visitor resubmit → duplicate consent rows + inflated submission_count, looping).
  try {
    await audit({ userId: null, action: "landing.submit", entity: "landing_page", entityId: page.id, detail: { email: input.email, key, consent: input.consent }, ip: input.ip });
  } catch (err) {
    console.error("[landing] audit failed:", err);
  }

  return { message: form.successMessage || DEFAULT_FORM_CONFIG.successMessage, redirectUrl: form.redirectUrl || undefined };
}
