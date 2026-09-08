/**
 * CONSENT EVIDENCE FOR ONE CONTACT.
 *
 * The question this answers is the one asked in a complaint or an ICO enquiry:
 * *why did you think you were allowed to email this person?* The app could not
 * answer it. The pieces were in five places — an opt-out tag, an Omnisend
 * status mirror, a landing-page submission, unsubscribe events, and the audit
 * log — and no surface joined them. The GDPR export dumps most of the tables but
 * deliberately omits `audit_log`, which is the only place a consent *history*
 * exists at all.
 *
 * WHY THIS IS SEPARATE FROM gdprExport(). That export maintains a hard
 * invariant — everything it discloses, erasure deletes. `audit_log` is retained
 * precisely so it survives erasure (Art. 17(3)(b)), so adding it there would
 * break the invariant in the dangerous direction. This is a second artefact: a
 * narrative, ordered by time, for a different question.
 *
 * THE DESIGN RULE HERE IS HONESTY ABOUT ABSENCE.
 *
 * For most contacts this app CANNOT evidence the original opt-in, because
 * consent was collected in Omnisend or at the till and only the current state
 * was ever mirrored here. A document that lists what we do hold and quietly
 * omits that limitation would read as proof of consent we do not have — which is
 * worse than producing nothing. So `gaps` is a first-class part of the record,
 * every claim carries its source table, and `originalOptIn` is null unless there
 * is an actual artefact behind it.
 */
import { getClient } from "@/db";
import { DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";

/** One dated thing that happened, with where it is recorded. */
export interface ConsentEvent {
  at: string | null;
  /** What happened, in plain words — this is read by a person, not a machine. */
  what: string;
  /** opt_in | opt_out | status | delivery — for grouping, not for logic. */
  kind: "opt_in" | "opt_out" | "status" | "contact";
  /** How it reached us: a landing form, a one-click unsubscribe, a staff edit… */
  how: string | null;
  /** Named user, "system", or null when unrecorded. */
  who: string | null;
  ip: string | null;
  /** The table this is evidenced by, so any line can be traced. */
  source: string;
  detail?: Record<string, unknown>;
}

export interface ConsentRecord {
  customerKey: string;
  producedAt: string;
  /** What the app would decide right now, and on what basis. */
  currentState: {
    email: { allowed: boolean; because: string };
    phoneAndSms: { allowed: boolean; because: string };
  };
  /**
   * The strongest artefact of an original opt-in, or null. Null is the common
   * case and must be shown as such, never inferred from "they are subscribed".
   */
  originalOptIn: {
    at: string | null;
    consentText: string | null;
    ip: string | null;
    userAgent: string | null;
    sourceUrl: string | null;
    source: string;
  } | null;
  /** Everything dated, newest first. */
  timeline: ConsentEvent[];
  /** What this record CANNOT show. Never empty in practice — read it. */
  gaps: string[];
}

const asIso = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : typeof v === "string" && v ? v : null;

export async function consentRecord(customerKey: string): Promise<ConsentRecord> {
  const c = getClient();

  const [tags, landing, auditRows, emailEvents, omnisend, push, inbound] = await Promise.all([
    c.query(
      `select tag, created_at, created_by,
              (select name from users u where u.id = customer_tags.created_by) as by_name
         from customer_tags where customer_key = $1 order by created_at desc`,
      [customerKey],
    ),
    c.query(
      `select consent_given, consent_text, ip, user_agent, source_url, created_at, email
         from landing_submissions
        where customer_key = $1 or lower(email) = lower($1)
        order by created_at asc`,
      [customerKey],
    ),
    // The audit log is the ONLY place a lifted opt-out survives — removeTag is a
    // hard delete, so without this the record would show a contact as never
    // having opted out at all.
    c.query(
      `select a.action, a.detail, a.ip, a.created_at, a.user_id,
              (select name from users u where u.id = a.user_id) as by_name
         from audit_log a
        where a.entity = 'customer' and a.entity_id = $1
          and (a.action like 'consent.%' or a.action in ('tag.add', 'tag.remove', 'landing.submit'))
        order by a.created_at desc
        limit 500`,
      [customerKey],
    ),
    c.query(
      `select type, url, user_agent, created_at, campaign_id
         from email_events where customer_key = $1 and type = 'unsubscribe'
        order by created_at desc`,
      [customerKey],
    ),
    c.query(
      `select status, email_status, consent_at, omnisend_created_at, synced_at
         from omnisend_contacts where customer_key = $1`,
      [customerKey],
    ),
    c.query(
      `select created_at, user_agent from push_subscriptions where customer_key = $1 order by created_at desc`,
      [customerKey],
    ),
    // A bare "STOP" is the customer's own words and is the best corroboration
    // there is for a keyword opt-out.
    c.query(
      `select created_at, channel, body from messages
        where customer_key = $1 and direction = 'in'
          and lower(regexp_replace(coalesce(body, ''), '[^a-zA-Z]', '', 'g'))
              in ('stop','stopall','unsubscribe','cancel','end','quit','optout','start','unstop','optin')
        order by created_at desc limit 50`,
      [customerKey],
    ),
  ]);

  const tagRows = tags.rows as { tag: string; created_at: unknown; created_by: number | null; by_name: string | null }[];
  const hasTag = (t: string) => tagRows.find((r) => r.tag === t);
  const dnc = hasTag(DO_NOT_CONTACT_TAG);
  const unsub = hasTag(EMAIL_UNSUBSCRIBED_TAG);
  const om = omnisend.rows[0] as
    | { status: string | null; email_status: string | null; consent_at: unknown; omnisend_created_at: unknown; synced_at: unknown }
    | undefined;
  const omUnsub = om?.email_status === "unsubscribed" || om?.status === "unsubscribed";

  const timeline: ConsentEvent[] = [];
  const who = (userId: number | null, name: string | null) => (userId ? (name ?? `user #${userId}`) : "system");

  for (const r of tagRows) {
    const isConsent = r.tag === DO_NOT_CONTACT_TAG || r.tag === EMAIL_UNSUBSCRIBED_TAG;
    timeline.push({
      at: asIso(r.created_at),
      kind: isConsent ? "opt_out" : "contact",
      what: isConsent ? `Opted out — “${r.tag}” applied` : `Tagged “${r.tag}”`,
      how: r.created_by ? "applied by a person in the CRM" : "applied automatically",
      who: who(r.created_by, r.by_name),
      ip: null,
      source: "customer_tags",
    });
  }

  for (const r of landing.rows as Record<string, unknown>[]) {
    timeline.push({
      at: asIso(r.created_at),
      kind: r.consent_given ? "opt_in" : "contact",
      what: r.consent_given
        ? `Opted in on a landing page — agreed to: “${String(r.consent_text ?? "").trim() || "(no wording recorded)"}”`
        : "Submitted a landing-page form WITHOUT ticking the consent box",
      how: (r.source_url as string) ?? "landing page",
      who: "the customer",
      ip: (r.ip as string) ?? null,
      source: "landing_submissions",
      detail: { userAgent: r.user_agent, email: r.email },
    });
  }

  for (const r of auditRows.rows as Record<string, unknown>[]) {
    const action = String(r.action);
    const detail = (r.detail ?? {}) as Record<string, unknown>;
    const via = typeof detail.via === "string" ? detail.via : null;
    const tag = typeof detail.tag === "string" ? detail.tag : null;

    // ONLY the two consent tags may be described as an opt-out.
    //
    // /api/customers/[key]/tags audits tag.add and tag.remove for EVERY tag, so
    // matching on the action alone described tagging a clinic "VIP" as an
    // opt-out, and later untagging it as `Opt-out LIFTED — "VIP" removed`: a
    // flat assertion, in the document this file exists to put in front of a
    // regulator, that an opt-out existed when none ever did.
    const isConsentTag = tag === DO_NOT_CONTACT_TAG || tag === EMAIL_UNSUBSCRIBED_TAG;

    // Likewise, match the two consent actions exactly rather than by prefix.
    // `consent.record_export` — written by the route that produces THIS
    // document — also starts with "consent.", so every previous download
    // appeared in the next one as an opt-out, and fell through the chain below
    // to be captioned "Landing-page submission recorded": an event that never
    // happened, attributed by name to the colleague who ran the export.
    const isOptOut = action === "consent.opt_out" || (action === "tag.add" && isConsentTag);
    const isOptIn = action === "consent.opt_in" || (action === "tag.remove" && isConsentTag);

    // tag.remove on a consent tag is the one that matters most and is easiest to
    // miss: it is the only surviving evidence that an opt-out was LIFTED,
    // because the tag row itself is deleted outright.
    const what = isOptIn
      ? action === "tag.remove"
        ? `Opt-out LIFTED — “${tag}” removed`
        : `Opted back in (${String(detail.channel ?? "all channels")})`
      : isOptOut
        ? action === "tag.add"
          ? `Opted out — “${tag}” applied`
          : `Opted out (${String(detail.channel ?? "all channels")})`
        : action === "tag.add"
          ? `Tagged “${tag ?? "?"}”`
          : action === "tag.remove"
            ? `Tag “${tag ?? "?"}” removed`
            : action === "consent.record_export"
              ? "This consent record was exported"
              : `Recorded: ${action}`;

    timeline.push({
      at: asIso(r.created_at),
      kind: isOptIn ? "opt_in" : isOptOut ? "opt_out" : action.startsWith("consent.") ? "status" : "contact",
      what,
      how: via,
      who: who(r.user_id as number | null, r.by_name as string | null),
      ip: (r.ip as string) ?? null,
      source: "audit_log",
      detail,
    });
  }

  for (const r of emailEvents.rows as Record<string, unknown>[]) {
    timeline.push({
      at: asIso(r.created_at),
      kind: "opt_out",
      what: "Clicked unsubscribe in one of our emails",
      how: r.campaign_id ? `campaign #${String(r.campaign_id)}` : "email footer",
      who: "the customer",
      ip: null,
      source: "email_events",
    });
  }

  if (om) {
    timeline.push({
      at: asIso(om.consent_at),
      kind: omUnsub ? "opt_out" : "status",
      what: omUnsub
        ? "Marked unsubscribed in Omnisend"
        : `Marketing status in Omnisend: ${om.email_status ?? om.status ?? "unknown"}`,
      how: "recorded in Omnisend, mirrored here",
      who: null,
      ip: null,
      source: "omnisend_contacts",
      detail: { status: om.status, emailStatus: om.email_status, lastMirrored: asIso(om.synced_at) },
    });
  }

  for (const r of push.rows as Record<string, unknown>[]) {
    timeline.push({
      at: asIso(r.created_at),
      kind: "opt_in",
      what: "Allowed browser notifications",
      how: "browser permission prompt",
      who: "the customer",
      ip: null,
      source: "push_subscriptions",
      detail: { userAgent: r.user_agent },
    });
  }

  for (const r of inbound.rows as Record<string, unknown>[]) {
    timeline.push({
      at: asIso(r.created_at),
      kind: "opt_out",
      what: `Sent us “${String(r.body ?? "").trim().slice(0, 40)}” by ${String(r.channel ?? "message")}`,
      how: "inbound keyword, in the customer's own words",
      who: "the customer",
      ip: null,
      source: "messages",
    });
  }

  timeline.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));

  // The best artefact of an ORIGINAL opt-in — an actual ticked box with the
  // wording that was on screen. Anything weaker stays null on purpose.
  const firstConsented = (landing.rows as Record<string, unknown>[]).find((r) => r.consent_given);
  const originalOptIn = firstConsented
    ? {
        at: asIso(firstConsented.created_at),
        consentText: (firstConsented.consent_text as string) ?? null,
        ip: (firstConsented.ip as string) ?? null,
        userAgent: (firstConsented.user_agent as string) ?? null,
        sourceUrl: (firstConsented.source_url as string) ?? null,
        source: "landing_submissions",
      }
    : null;

  const gaps: string[] = [];
  if (!originalOptIn) {
    gaps.push(
      "No record of an original opt-in is held in this system. Consent for this contact was either " +
        "collected in Omnisend, captured at the point of order, or predates this CRM — only the current " +
        "subscription state was ever mirrored here, not how or when it was first given.",
    );
  }
  if (om) {
    gaps.push(
      "Omnisend is the system of record for email marketing consent. This CRM stores its current status " +
        "and the date of the most recent status change, and does not receive the original opt-in method, " +
        "wording or IP address. A change made in Omnisend appears here as an updated status with no event.",
    );
  }
  if (!om && !originalOptIn) {
    gaps.push("This contact has no Omnisend record either, so there is no marketing-consent source to point to at all.");
  }
  gaps.push(
    "Spam complaints and bounces reported by the email provider are not recorded anywhere in this system.",
  );
  gaps.push(
    "There is no double opt-in (confirmation email) step, so no contact has a confirmed-opt-in artefact.",
  );
  if (tagRows.length && !auditRows.rows.length) {
    gaps.push(
      "No audit entries were found for this contact, so if an opt-out was ever lifted, that event cannot be shown — " +
        "removing a tag deletes the row and leaves the audit log as the only trace.",
    );
  }

  const emailAllowed = !dnc && !unsub && !omUnsub;
  const phoneAllowed = !dnc;

  return {
    customerKey,
    producedAt: new Date().toISOString(),
    currentState: {
      email: {
        allowed: emailAllowed,
        because: dnc
          ? `blocked by the “${DO_NOT_CONTACT_TAG}” tag`
          : unsub
            ? `blocked by the “${EMAIL_UNSUBSCRIBED_TAG}” tag`
            : omUnsub
              ? "blocked — Omnisend has them as unsubscribed"
              : om
                ? `permitted — Omnisend has them as ${om.email_status ?? om.status ?? "subscribed"}`
                : "permitted — no opt-out recorded (note: no positive opt-in evidence either, see gaps)",
      },
      phoneAndSms: {
        allowed: phoneAllowed,
        because: dnc ? `blocked by the “${DO_NOT_CONTACT_TAG}” tag` : "permitted — no opt-out recorded",
      },
    },
    originalOptIn,
    timeline,
    gaps,
  };
}
