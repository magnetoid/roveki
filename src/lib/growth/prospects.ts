/**
 * Lead Finder prospects — persistence + CRM import. Search results are
 * ephemeral until saved; saving upserts by Google place id so re-running a
 * search never duplicates. Import creates a manual contact (source stays
 * 'manual' — the analytics recompute treats it like any hand-added lead).
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { leadProspects, type LeadProspect } from "@/db/schema";
import type { PlaceResult, ProspectStatus } from "@/lib/leadfinder/types";
import { domainFromWebsite, enrichProspect } from "@/lib/leadfinder/enrich";
import { createManualContact, ContactExistsError } from "@/lib/crm/contacts";

/** Upsert search hits as prospects; keeps status/enrichment on re-save. */
export async function saveProspects(
  places: PlaceResult[],
  searchQuery: string,
  userId: number,
): Promise<LeadProspect[]> {
  if (!places.length) return [];
  const db = await getDb();
  const rows = places.map((p) => ({
    placeId: p.placeId,
    name: p.name,
    address: p.address,
    phone: p.phone,
    website: p.website,
    domain: domainFromWebsite(p.website),
    category: p.category,
    rating: p.rating != null ? String(p.rating) : null,
    ratingCount: p.ratingCount,
    mapsUrl: p.mapsUrl,
    businessStatus: p.businessStatus,
    searchQuery,
    createdBy: userId,
  }));
  // One bulk upsert instead of N. Dedupe by placeId first: Postgres ON CONFLICT
  // can't update the same target row twice within a single statement, so a search
  // that returned the same place twice would otherwise error. The SET pulls from
  // `excluded` (the proposed row) to refresh listing facts; status/emails/
  // enrichment are never touched.
  const uniqueRows = [...new Map(rows.map((r) => [r.placeId, r])).values()];
  return db
    .insert(leadProspects)
    .values(uniqueRows)
    .onConflictDoUpdate({
      target: [leadProspects.projectId, leadProspects.placeId],
      set: {
        name: sql`excluded.name`,
        address: sql`excluded.address`,
        phone: sql`excluded.phone`,
        website: sql`excluded.website`,
        domain: sql`excluded.domain`,
        category: sql`excluded.category`,
        rating: sql`excluded.rating`,
        ratingCount: sql`excluded.rating_count`,
        mapsUrl: sql`excluded.maps_url`,
        businessStatus: sql`excluded.business_status`,
        updatedAt: new Date(),
      },
    })
    .returning();
}

export async function listProspects(status?: ProspectStatus): Promise<LeadProspect[]> {
  const db = await getDb();
  return db
    .select()
    .from(leadProspects)
    .where(status ? eq(leadProspects.status, status) : undefined)
    .orderBy(desc(leadProspects.updatedAt))
    .limit(500);
}

export async function getProspectById(id: number): Promise<LeadProspect | null> {
  const db = await getDb();
  const [row] = await db.select().from(leadProspects).where(eq(leadProspects.id, id)).limit(1);
  return row ?? null;
}

/** Which of these place ids are already saved (place id → status). Lets the
 * search UI badge rows that are already prospects/contacts. */
export async function prospectStatusByPlaceIds(placeIds: string[]): Promise<Record<string, ProspectStatus>> {
  if (!placeIds.length) return {};
  const db = await getDb();
  const rows = await db
    .select({ placeId: leadProspects.placeId, status: leadProspects.status })
    .from(leadProspects)
    .where(inArray(leadProspects.placeId, placeIds));
  return Object.fromEntries(rows.map((r) => [r.placeId, r.status]));
}

/** Run enrichment for one prospect and persist what it found. */
export async function enrichProspectById(id: number): Promise<LeadProspect | null> {
  const prospect = await getProspectById(id);
  if (!prospect) return null;
  const { emails, enrichment } = await enrichProspect({
    name: prospect.name,
    website: prospect.website,
    existingEmails: prospect.emails,
    prior: prospect.enrichment,
  });
  const db = await getDb();
  const [row] = await db
    .update(leadProspects)
    .set({ emails, enrichment, enrichedAt: new Date(), updatedAt: new Date() })
    .where(eq(leadProspects.id, id))
    .returning();
  return row ?? null;
}

/** Toggle new ↔ dismissed. Imported prospects are terminal — left untouched. */
export async function setProspectStatus(id: number, status: "new" | "dismissed"): Promise<LeadProspect | null> {
  const db = await getDb();
  const [row] = await db
    .update(leadProspects)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(leadProspects.id, id), inArray(leadProspects.status, ["new", "dismissed"])))
    .returning();
  return row ?? null;
}

export async function deleteProspect(id: number): Promise<void> {
  const db = await getDb();
  await db.delete(leadProspects).where(eq(leadProspects.id, id));
}

export interface ImportProspectInput {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  customerType?: string | null;
}

/**
 * Import a prospect as a CRM contact. If the email already belongs to a
 * customer we link to it rather than failing — the point is to get the
 * prospect attached to a customer record either way.
 * Returns the customer key + whether the contact already existed.
 */
export async function importProspect(
  id: number,
  input: ImportProspectInput,
  userId: number,
): Promise<{ customerKey: string; existed: boolean; prospect: LeadProspect }> {
  const prospect = await getProspectById(id);
  if (!prospect) {
    const err = new Error("Prospect not found.");
    (err as Error & { status: number }).status = 404;
    throw err;
  }

  let customerKey: string;
  let existed = false;
  try {
    customerKey = await createManualContact(
      {
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: prospect.phone,
        company: prospect.name,
        customerType: input.customerType,
      },
      userId,
    );
  } catch (e) {
    if (e instanceof ContactExistsError) {
      customerKey = e.key;
      existed = true;
    } else {
      throw e;
    }
  }

  const db = await getDb();
  const [updated] = await db
    .update(leadProspects)
    .set({ status: "imported", customerKey, updatedAt: new Date() })
    .where(eq(leadProspects.id, id))
    .returning();
  return { customerKey, existed, prospect: updated ?? prospect };
}
