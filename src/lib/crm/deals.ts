/** Sales pipeline / deals (§14): per-customer list + the full board, plus create/update. */
import { eq, desc, or, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { deals, users, customerMetrics, customerContact } from "@/db/schema";

/** Coerce an API payload's deal value (number | string | junk) into the
 * numeric-string shape the deals.value column stores, or null. */
export function money(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string" && v.trim()) {
    // The column is numeric — "£1,250.50" is normalized, but junk like "abc"
    // must become null here, not reach Postgres and 500 the whole request.
    const n = Number(v.trim().replace(/[£$€,\s]/g, ""));
    return Number.isFinite(n) ? String(n) : null;
  }
  return null;
}

export interface DealView {
  id: number;
  customerKey: string | null;
  companyName: string | null;
  title: string;
  stage: string;
  value: string | null;
  productsInterest: string | null;
  competitor: string | null;
  expectedCloseAt: Date | null;
  reasonLost: string | null;
  ownerId: number | null;
  ownerName: string | null;
  closedAt: Date | null;
  createdAt: Date | null;
}

export interface BoardDeal extends DealView {
  customerName: string | null;
}

export async function listDealsForCustomer(customerKey: string): Promise<DealView[]> {
  const db = await getDb();
  return db
    .select({
      id: deals.id,
      customerKey: deals.customerKey,
      companyName: deals.companyName,
      title: deals.title,
      stage: deals.stage,
      value: deals.value,
      productsInterest: deals.productsInterest,
      competitor: deals.competitor,
      expectedCloseAt: deals.expectedCloseAt,
      reasonLost: deals.reasonLost,
      ownerId: deals.ownerId,
      ownerName: users.name,
      closedAt: deals.closedAt,
      createdAt: deals.createdAt,
    })
    .from(deals)
    .leftJoin(users, eq(users.id, deals.ownerId))
    .where(eq(deals.customerKey, customerKey))
    .orderBy(desc(deals.createdAt));
}

/** The board display name for a deal's customer: full name → email → the key
 * itself, mirroring the customer_metrics join. Kept as a SQL expression (the
 * column-level coalesce/nullif has no clean drizzle-operator equivalent) but
 * threaded through the query builder like every other column. */
const customerNameExpr = sql<string | null>`coalesce(nullif(trim(coalesce(${customerMetrics.firstName}, '') || ' ' || coalesce(${customerMetrics.lastName}, '')), ''), ${customerMetrics.email}, ${deals.customerKey})`;

/** Shared BoardDeal projection: the deal columns + owner/customer display names.
 * The two leftJoins below feed users.name and the customerNameExpr. */
const boardDealCols = {
  id: deals.id,
  customerKey: deals.customerKey,
  companyName: deals.companyName,
  title: deals.title,
  stage: deals.stage,
  value: deals.value,
  productsInterest: deals.productsInterest,
  competitor: deals.competitor,
  expectedCloseAt: deals.expectedCloseAt,
  reasonLost: deals.reasonLost,
  ownerId: deals.ownerId,
  ownerName: users.name,
  closedAt: deals.closedAt,
  createdAt: deals.createdAt,
  customerName: customerNameExpr,
} as const;

/** Deals attached to a company — by company_name, plus any member contact's deals. */
export async function listDealsForCompany(companyName: string): Promise<BoardDeal[]> {
  const db = await getDb();
  const memberKeys = db
    .select({ customerKey: customerContact.customerKey })
    .from(customerContact)
    .where(eq(customerContact.company, companyName));
  return db
    .select(boardDealCols)
    .from(deals)
    .leftJoin(users, eq(users.id, deals.ownerId))
    .leftJoin(customerMetrics, eq(customerMetrics.customerKey, deals.customerKey))
    .where(or(eq(deals.companyName, companyName), inArray(deals.customerKey, memberKeys)))
    .orderBy(desc(deals.createdAt));
}

/** One deal with owner + customer display names, for the detail page. */
export async function getDealById(id: number): Promise<BoardDeal | null> {
  const db = await getDb();
  const rows = await db
    .select(boardDealCols)
    .from(deals)
    .leftJoin(users, eq(users.id, deals.ownerId))
    .leftJoin(customerMetrics, eq(customerMetrics.customerKey, deals.customerKey))
    .where(eq(deals.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/** All deals for the pipeline board, with customer + owner names. */
export async function listBoardDeals(): Promise<BoardDeal[]> {
  const db = await getDb();
  return db
    .select(boardDealCols)
    .from(deals)
    .leftJoin(users, eq(users.id, deals.ownerId))
    .leftJoin(customerMetrics, eq(customerMetrics.customerKey, deals.customerKey))
    .orderBy(desc(deals.updatedAt));
}
