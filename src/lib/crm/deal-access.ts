/**
 * Who may act on a deal, and on the things raised from one.
 *
 * The rule itself is old and was already enforced — inline, separately, in each
 * deals route — which is precisely why it kept being missed somewhere else. The
 * invoice routes are raised FROM deals and inherited none of it: voiding and
 * emailing an invoice took only a role check and an id from the URL, so any
 * sales account could count upwards through invoice numbers and reverse revenue
 * on a colleague's deal, or email an unapproved invoice to a customer. Both were
 * fixed in v0.5.241; `refresh` had the same shape and returns the whole invoice,
 * making it a read-only version of the same id-walk. `POST /api/invoices` takes
 * a `dealId` and never checked it either, so an invoice could be raised against
 * somebody else's deal.
 *
 * A rule that lives in one place can be applied to a new surface. A rule copied
 * into three routes is a rule the fourth route will not have.
 */
import { getDb } from "@/db";
import { deals } from "@/db/schema";
import { eq } from "drizzle-orm";

export interface Actor {
  id: number;
  role: string;
}

export interface DealOwnership {
  ownerId: number | null;
  createdBy: number | null;
}

/**
 * May this user act on this deal?
 *
 * Admins and managers may act on anything. Everyone else may act on a deal they
 * own or created. A missing deal is NOT a free pass — callers decide whether
 * that is a 404 or a 403, but it must never read as permission granted, which
 * is the same absence-means-yes mistake that runs through this codebase.
 */
export function mayActOnDeal(user: Actor, deal: DealOwnership | null): boolean {
  if (user.role === "admin" || user.role === "manager") return true;
  if (!deal) return false;
  return deal.ownerId === user.id || deal.createdBy === user.id;
}

/** A deal's ownership fields, or null when there is no such deal. */
export async function loadDealOwnership(dealId: number): Promise<DealOwnership | null> {
  const db = await getDb();
  const [row] = await db
    .select({ ownerId: deals.ownerId, createdBy: deals.createdBy })
    .from(deals)
    .where(eq(deals.id, dealId))
    .limit(1);
  return row ?? null;
}
