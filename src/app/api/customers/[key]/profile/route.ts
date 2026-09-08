import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customerContact, customerMetrics, customerProfile } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { pinnedFieldsSql } from "@/lib/crm/contact-learn";
import { CUSTOMER_TYPE_VALUES, ACCOUNT_STATUS_VALUES, DEAL_STAGE_VALUES } from "@/lib/crm/constants";
import { registerCustomerType, getCustomCustomerTypes } from "@/lib/crm/project-preferences";

export const dynamic = "force-dynamic";

// All fields optional — the quick-edit sends only the fields it touched, and the
// handler upserts exactly those (a single-field send drives the audit action).
const patchProfileSchema = z.object({
  customerType: z.string().nullish(),
  whatsapp: z.string().nullish(),
  agreedPricing: z.string().nullish(),
  accountStatusOverride: z.string().nullish(),
  pipelineStage: z.string().nullish(),
  phone: z.string().nullish(),
  company: z.string().nullish(),
  firstName: z.string().max(120).nullish(),
  lastName: z.string().max(120).nullish(),
});

/** The editable quick-edit fields for one contact — used to pre-fill the
 * quick-edit modal when opened from the contacts list (where the row data
 * doesn't carry these), so a save never clobbers hidden existing values. */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    const db = await getDb();
    const [profile] = await db
      .select({
        whatsapp: customerProfile.whatsapp,
        agreedPricing: customerProfile.agreedPricing,
        customerType: customerProfile.customerType,
        accountStatusOverride: customerProfile.accountStatusOverride,
        pipelineStage: customerProfile.pipelineStage,
      })
      .from(customerProfile)
      .where(eq(customerProfile.customerKey, customerKey))
      .limit(1);
    const [contact] = await db
      .select({ phone: customerContact.phone, company: customerContact.company })
      .from(customerContact)
      .where(eq(customerContact.customerKey, customerKey))
      .limit(1);
    const [metrics] = await db
      .select({
        firstName: customerMetrics.firstName,
        lastName: customerMetrics.lastName,
        email: customerMetrics.email,
        source: customerMetrics.source,
      })
      .from(customerMetrics)
      .where(eq(customerMetrics.customerKey, customerKey))
      .limit(1);
    return NextResponse.json({
      firstName: metrics?.firstName ?? "",
      lastName: metrics?.lastName ?? "",
      email: metrics?.email ?? "",
      // Woo-sourced identity is rebuilt from order billing on every sync — a CRM
      // edit would be silently overwritten, so only CRM-created contacts
      // (manual / subscriber / leads) get an editable name.
      nameEditable: Boolean(metrics) && metrics.source !== "woo",
      company: contact?.company ?? "",
      phone: contact?.phone ?? "",
      whatsapp: profile?.whatsapp ?? "",
      agreedPricing: profile?.agreedPricing ?? "",
      customerType: profile?.customerType ?? "",
      accountStatusOverride: profile?.accountStatusOverride ?? "",
      pipelineStage: profile?.pipelineStage ?? "",
      // Team-added practitioner types, so the quick-edit dropdown lists them too.
      customCustomerTypes: await getCustomCustomerTypes(),
    });
  } catch (err) {
    return handleApiError(err, { tag: "[profile] get failed:" });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    // phone/company are CRM-owned contact-record fields (customer_contact); name /
    // email stay read-only — they're the Woo-sourced identity / dedup key.
    const parsed = await parseBody(req, patchProfileSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const set: Record<string, unknown> = { updatedBy: user.id, updatedAt: new Date() };
    if ("customerType" in b) {
      const raw = b.customerType?.trim() || "";
      if (!raw) set.customerType = null;
      else if (CUSTOMER_TYPE_VALUES.includes(raw)) set.customerType = raw;
      // A type outside the built-in list is a team-added custom type: register it
      // (idempotent, admin-extendable) so it persists and reappears in the dropdown.
      else set.customerType = await registerCustomerType(raw);
    }
    if ("whatsapp" in b) set.whatsapp = b.whatsapp?.trim() || null;
    if ("agreedPricing" in b) set.agreedPricing = b.agreedPricing?.trim() || null;
    if ("accountStatusOverride" in b) {
      const v = b.accountStatusOverride?.trim() || null;
      set.accountStatusOverride = v && ACCOUNT_STATUS_VALUES.includes(v) ? v : null;
    }
    if ("pipelineStage" in b) {
      const v = b.pipelineStage?.trim() || null;
      set.pipelineStage = v && DEAL_STAGE_VALUES.includes(v) ? v : null;
    }

    const db = await getDb();
    await db
      .insert(customerProfile)
      .values({ customerKey, ...set })
      .onConflictDoUpdate({ target: customerProfile.customerKey, set });

    // The contact's own name. Editable only for CRM-created contacts — a
    // Woo-sourced name is rebuilt from order billing on every sync, so an edit
    // here would silently vanish; refuse loudly instead.
    let nameEdited = false;
    let displayName: string | null = null;
    if ("firstName" in b || "lastName" in b) {
      const [m] = await db
        .select({ source: customerMetrics.source, firstName: customerMetrics.firstName, lastName: customerMetrics.lastName })
        .from(customerMetrics)
        .where(eq(customerMetrics.customerKey, customerKey))
        .limit(1);
      if (!m) return NextResponse.json({ error: "Unknown contact." }, { status: 404 });
      if (m.source === "woo") {
        return NextResponse.json(
          { error: "This contact's name comes from the store record and can't be edited here." },
          { status: 400 },
        );
      }
      const nameSet: Record<string, string | null> = {};
      if ("firstName" in b) nameSet.firstName = b.firstName?.trim() || null;
      if ("lastName" in b) nameSet.lastName = b.lastName?.trim() || null;
      await db.update(customerMetrics).set(nameSet).where(eq(customerMetrics.customerKey, customerKey));
      const first = ("firstName" in b ? b.firstName?.trim() : m.firstName) ?? "";
      const last = ("lastName" in b ? b.lastName?.trim() : m.lastName) ?? "";
      displayName = `${first} ${last}`.trim() || null;
      nameEdited = true;
    }

    // phone/company live in customer_contact — upsert only the provided fields so
    // we never clobber the row's name/address.
    const contactSet: Record<string, unknown> = {};
    if ("phone" in b) contactSet.phone = b.phone?.trim() || null;
    if ("company" in b) contactSet.company = b.company?.trim() || null;
    // Keep the contact record's display name in step with an edited name.
    if (nameEdited) contactSet.name = displayName;
    if (Object.keys(contactSet).length > 0) {
      contactSet.updatedAt = new Date();
      // Record WHICH fields a human set, so the Woo billing upsert stops
      // overwriting them on the next order import. Additive: editing the phone
      // must not un-pin a company someone pinned last week.
      //
      // This expression used to be written out here as `${edited}::text[]`,
      // which does NOT bind an array: drizzle expands a JS array into one
      // parameter each, so Postgres saw `($1, $2)::text[]`, read it as a
      // RECORD, and refused the whole statement — meaning saving a phone or a
      // company on a contact failed outright. It now shares one definition with
      // the other writer, so there is no second copy to be wrong.
      const edited = Object.keys(contactSet).filter((k) => k === "phone" || k === "company" || k === "name");
      if (edited.length) {
        contactSet.manualFields = pinnedFieldsSql(customerContact.manualFields, edited);
      }
      await db
        .insert(customerContact)
        .values({
          customerKey,
          phone: (contactSet.phone as string | null | undefined) ?? null,
          company: (contactSet.company as string | null | undefined) ?? null,
          manualFields: edited.length ? edited : null,
        })
        .onConflictDoUpdate({ target: customerContact.customerKey, set: contactSet });
    }

    const only = Object.keys(b).length === 1 ? Object.keys(b)[0] : null;
    const action =
      only === "accountStatusOverride"
        ? "customer.status"
        : only === "pipelineStage"
          ? "customer.pipeline_stage"
          : "customer.profile_update";
    await audit({
      userId: user.id,
      action,
      entity: "customer",
      entityId: customerKey,
      detail: nameEdited ? { ...set, name: displayName } : set,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[profile] update failed:" });
  }
}
