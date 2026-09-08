/**
 * Invoices data + orchestration (§payments). Stripe is the initial payment
 * processor. When Stripe is configured, creating an invoice creates a Stripe
 * draft (customer + line items) and mirrors it here; "send" finalizes + emails
 * it; a webhook flips it to paid. When Stripe is NOT configured, invoices are
 * kept as local drafts so the flow is visible (graceful-off).
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { mayActOnDeal } from "@/lib/crm/deal-access";
import { deals, invoices, type Invoice } from "@/db/schema";
import { lineSubtotal, type InvoiceLineItem, type InvoiceStatus } from "@/lib/stripe/types";
import {
  isStripeConfigured,
  upsertStripeCustomer,
  createDraftInvoice,
  finalizeAndSendInvoice,
  voidStripeInvoice,
  deleteStripeDraftInvoice,
  getStripeInvoice,
  type StripeInvoice,
} from "@/lib/stripe/client";

/** Stripe amounts are minor units (pence); we store major units as numeric strings. */
function toMajor(minor: number | null | undefined): string {
  return minor == null ? "0" : (minor / 100).toFixed(2);
}

/** Invoices raised from a specific deal, newest first. */
export async function listInvoicesForDeal(dealId: number): Promise<Invoice[]> {
  const db = await getDb();
  return db.select().from(invoices).where(eq(invoices.dealId, dealId)).orderBy(desc(invoices.createdAt));
}

export async function getInvoiceById(id: number): Promise<Invoice | null> {
  const db = await getDb();
  const [row] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
  return row ?? null;
}

/**
 * May this person void or send this invoice?
 *
 * Pure, so the rule is testable without a session. Mirrors the deal guard in
 * `api/deals/[id]/route.ts` exactly — same roles, same "creator or owner"
 * test — because an invoice belongs to a deal and the two must not disagree
 * about who owns the work.
 *
 * Voiding and sending had NO ownership check at all: both took a role and an id
 * straight from the URL, so any sales account could void a colleague's invoice
 * (reversing revenue) or email an unapproved one to a customer, by counting
 * upwards through invoice ids. The deals route had guarded exactly this for the
 * same role set, with a comment explaining why; invoices — the customer-facing,
 * financial, hard-to-undo half — never got the equivalent.
 *
 * Admins and managers may act on anything, as everywhere else in the app.
 */
export function mayActOnInvoice(
  user: { id: number; role: string },
  invoice: { createdBy: number | null },
  deal: { ownerId: number | null; createdBy: number | null } | null,
): boolean {
  if (invoice.createdBy != null && invoice.createdBy === user.id) return true;
  // Otherwise it comes down to the deal: raised by someone else, but on a deal
  // this person owns or created — they are running that deal, so the invoice on
  // it is theirs to act on. Delegated so the rule has ONE definition; three
  // inline copies of it is how the invoice routes ended up with none.
  return mayActOnDeal(user, deal);
}

/** The invoice plus the deal it was raised from, for the guard above. */
export async function loadInvoiceForAccess(
  id: number,
): Promise<{ invoice: Invoice; deal: { ownerId: number | null; createdBy: number | null } | null } | null> {
  const db = await getDb();
  const invoice = await getInvoiceById(id);
  if (!invoice) return null;
  if (invoice.dealId == null) return { invoice, deal: null };
  const [deal] = await db
    .select({ ownerId: deals.ownerId, createdBy: deals.createdBy })
    .from(deals)
    .where(eq(deals.id, invoice.dealId))
    .limit(1);
  return { invoice, deal: deal ?? null };
}

/** Reuse the Stripe customer id we already created for this CRM customer. */
async function findStripeCustomerId(customerKey: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select({ id: invoices.stripeCustomerId })
    .from(invoices)
    .where(and(eq(invoices.customerKey, customerKey)))
    .orderBy(desc(invoices.createdAt))
    .limit(1);
  return row?.id ?? null;
}

export interface CreateInvoiceInput {
  dealId?: number | null;
  customerKey?: string | null;
  email: string;
  name?: string | null;
  currency?: string;
  memo?: string | null;
  dueDays?: number;
  lineItems: InvoiceLineItem[];
}

export async function createInvoice(input: CreateInvoiceInput, userId: number): Promise<Invoice> {
  const db = await getDb();
  const currency = (input.currency || "gbp").toLowerCase();
  const subtotal = lineSubtotal(input.lineItems);
  const base = {
    dealId: input.dealId ?? null,
    customerKey: input.customerKey?.trim() || null,
    email: input.email.trim(),
    name: input.name?.trim() || null,
    currency,
    memo: input.memo?.trim() || null,
    lineItems: input.lineItems,
    subtotal: subtotal.toFixed(2),
    total: subtotal.toFixed(2),
    createdBy: userId,
    dueDate: input.dueDays ? new Date(Date.now() + input.dueDays * 86_400_000) : null,
  };

  if (!(await isStripeConfigured())) {
    const [row] = await db.insert(invoices).values(base).returning();
    return row;
  }

  const existingId = base.customerKey ? await findStripeCustomerId(base.customerKey) : null;
  const customerId = await upsertStripeCustomer({ email: base.email, name: base.name, existingId });
  const inv = await createDraftInvoice({
    customerId,
    currency,
    memo: base.memo,
    daysUntilDue: input.dueDays ?? 14,
    lines: input.lineItems.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitAmountMinor: Math.round((Number(l.unitAmount) || 0) * 100),
    })),
  });
  const [row] = await db
    .insert(invoices)
    .values({
      ...base,
      stripeInvoiceId: inv.id,
      stripeCustomerId: customerId,
      status: (inv.status as InvoiceStatus) ?? "draft",
      number: inv.number ?? null,
      subtotal: toMajor(inv.subtotal),
      total: toMajor(inv.total ?? inv.amount_due),
      tax: inv.tax != null ? toMajor(inv.tax) : null,
      hostedInvoiceUrl: inv.hosted_invoice_url ?? null,
      invoicePdf: inv.invoice_pdf ?? null,
    })
    .returning();
  return row;
}

export async function sendInvoice(id: number): Promise<Invoice> {
  const db = await getDb();
  const inv = await getInvoiceById(id);
  if (!inv) throw new Error("Invoice not found.");
  if (!inv.stripeInvoiceId) {
    throw new Error("Connect Stripe (STRIPE_SECRET_KEY) to finalize and email this invoice.");
  }
  if (inv.status !== "draft") throw new Error("Only draft invoices can be sent.");
  const s = await finalizeAndSendInvoice(inv.stripeInvoiceId);
  const [row] = await db
    .update(invoices)
    .set({
      status: (s.status as InvoiceStatus) ?? "open",
      number: s.number ?? inv.number,
      total: toMajor(s.total ?? s.amount_due),
      amountPaid: toMajor(s.amount_paid),
      hostedInvoiceUrl: s.hosted_invoice_url ?? inv.hostedInvoiceUrl,
      invoicePdf: s.invoice_pdf ?? inv.invoicePdf,
      finalizedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(invoices.id, id))
    .returning();
  return row;
}

export async function voidInvoice(id: number): Promise<Invoice> {
  const db = await getDb();
  const inv = await getInvoiceById(id);
  if (!inv) throw new Error("Invoice not found.");
  if (inv.status === "paid") throw new Error("Paid invoices cannot be voided.");
  if (inv.stripeInvoiceId) {
    if (inv.status === "draft") {
      // Stripe drafts can't be voided — delete them so no orphan draft lingers
      // in Stripe. If it was finalized behind our back, fall through to void.
      try {
        await deleteStripeDraftInvoice(inv.stripeInvoiceId);
      } catch {
        await voidStripeInvoice(inv.stripeInvoiceId);
      }
    } else {
      await voidStripeInvoice(inv.stripeInvoiceId);
    }
  }
  const [row] = await db
    .update(invoices)
    .set({ status: "void", voidedAt: new Date(), updatedAt: new Date() })
    .where(eq(invoices.id, id))
    .returning();
  return row;
}

/** Update a mirrored invoice from a Stripe object (webhook or manual refresh). */
export async function updateInvoiceFromStripe(s: StripeInvoice): Promise<void> {
  const db = await getDb();
  const [current] = await db
    .select()
    .from(invoices)
    .where(eq(invoices.stripeInvoiceId, s.id))
    .limit(1);
  if (!current) return;
  // Webhook events can arrive out of order — status only ever moves FORWARD:
  // draft(0) → open(1) → paid/void/uncollectible(2). A late/retried event with a
  // lower rank (e.g. a stale invoice.created → 'draft' after we already finalized
  // to 'open', or 'open' after 'paid') must not regress the mirror.
  const incoming = (s.status as InvoiceStatus) ?? "open";
  const rank = (st: string) => (st === "paid" || st === "void" || st === "uncollectible" ? 2 : st === "open" ? 1 : 0);
  const status = rank(incoming) < rank(current.status) ? (current.status as InvoiceStatus) : incoming;
  const paid = status === "paid";
  await db
    .update(invoices)
    .set({
      status,
      number: s.number ?? undefined,
      total: toMajor(s.total ?? s.amount_due),
      amountPaid: toMajor(s.amount_paid),
      hostedInvoiceUrl: s.hosted_invoice_url ?? undefined,
      invoicePdf: s.invoice_pdf ?? undefined,
      // Keep paidAt consistent with status: preserve the first paid timestamp,
      // clear it if the invoice is genuinely no longer paid.
      paidAt: paid ? (current.paidAt ?? new Date()) : null,
      updatedAt: new Date(),
    })
    .where(eq(invoices.id, current.id));
}

/** Pull the latest state for one invoice from Stripe (used by the detail page refresh). */
export async function refreshInvoice(id: number): Promise<Invoice | null> {
  const inv = await getInvoiceById(id);
  if (!inv?.stripeInvoiceId) return inv;
  const s = await getStripeInvoice(inv.stripeInvoiceId);
  await updateInvoiceFromStripe(s);
  return getInvoiceById(id);
}
