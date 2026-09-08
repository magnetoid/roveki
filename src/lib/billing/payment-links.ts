/**
 * Payment links (Super Payments plugin). Raised from a deal: create a Super
 * Payments hosted-payment link for an amount, store it, share the URL, and mark
 * it paid from the webhook. Graceful-off: with the plugin/keys unconfigured, the
 * create call throws a clear error (surfaced by the API/UI).
 */
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { paymentLinks, type PaymentLink } from "@/db/schema";
import { publicAppUrl } from "@/lib/settings";
import { createSuperPaymentLink, type SuperPaymentLink } from "@/lib/superpayments/client";

/** Map a Super Payments status string to our stored status. */
function mapStatus(s: string | undefined): PaymentLink["status"] {
  switch ((s ?? "").toUpperCase()) {
    case "PAID":
      return "paid";
    case "CANCELLED":
      return "cancelled";
    case "EXPIRED":
      return "expired";
    case "FAILED":
      return "failed";
    default:
      return "unpaid";
  }
}

export async function listPaymentLinksForDeal(dealId: number): Promise<PaymentLink[]> {
  const db = await getDb();
  return db.select().from(paymentLinks).where(eq(paymentLinks.dealId, dealId)).orderBy(desc(paymentLinks.createdAt));
}

export interface CreatePaymentLinkInput {
  dealId: number;
  customerKey?: string | null;
  email?: string | null;
  description?: string | null;
  amountMinor: number; // pence
  currency?: string;
}

/** Create a Super Payments link and mirror it locally. */
export async function createPaymentLink(input: CreatePaymentLinkInput, userId: number): Promise<PaymentLink> {
  const db = await getDb();
  const currency = (input.currency || "gbp").toLowerCase();
  const base = publicAppUrl();
  // A stable reference the webhook can also use as a lookup helper.
  const externalReference = `deal-${input.dealId}-${Date.now()}`;

  const link: SuperPaymentLink = await createSuperPaymentLink({
    amountMinor: input.amountMinor,
    externalReference,
    email: input.email ?? undefined,
    successUrl: base ? `${base}/deals/${input.dealId}?paid=1` : undefined,
    cancelUrl: base ? `${base}/deals/${input.dealId}` : undefined,
    failureUrl: base ? `${base}/deals/${input.dealId}?failed=1` : undefined,
    metadata: { dealId: String(input.dealId) },
  });

  const [row] = await db
    .insert(paymentLinks)
    .values({
      provider: "superpayments",
      dealId: input.dealId,
      customerKey: input.customerKey?.trim() || null,
      email: input.email?.trim() || null,
      description: input.description?.trim() || null,
      amountMinor: Math.round(input.amountMinor),
      currency,
      status: mapStatus(link.status),
      url: link.url,
      externalReference,
      providerLinkId: link.id,
      createdBy: userId,
    })
    .returning();
  return row;
}

/** Apply a webhook/refresh: set status + paymentId, stamp paidAt on success. */
export async function markPaymentLink(opts: {
  providerLinkId?: string | null;
  externalReference?: string | null;
  providerPaymentId?: string | null;
  status: PaymentLink["status"];
}): Promise<void> {
  const db = await getDb();
  // Match by providerLinkId first, then FALL BACK to externalReference. A
  // payment.success webhook can carry a providerLinkId that doesn't match our row
  // (e.g. a different provider id) while still carrying our externalReference —
  // previously that left the link (and its deal) permanently unmarked as paid.
  let current: typeof paymentLinks.$inferSelect | undefined;
  if (opts.providerLinkId) {
    [current] = await db.select().from(paymentLinks).where(eq(paymentLinks.providerLinkId, opts.providerLinkId)).limit(1);
  }
  if (!current && opts.externalReference) {
    [current] = await db.select().from(paymentLinks).where(eq(paymentLinks.externalReference, opts.externalReference)).limit(1);
  }
  if (!current) return;
  // Never regress a paid link on a late/out-of-order event.
  if (current.status === "paid" && opts.status !== "paid") return;
  await db
    .update(paymentLinks)
    .set({
      status: opts.status,
      providerPaymentId: opts.providerPaymentId ?? current.providerPaymentId,
      paidAt: opts.status === "paid" ? (current.paidAt ?? new Date()) : current.paidAt,
      updatedAt: new Date(),
    })
    .where(eq(paymentLinks.id, current.id));
}
