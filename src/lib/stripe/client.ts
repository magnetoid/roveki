/**
 * Minimal, dependency-free Stripe client (fetch + node:crypto) — matches the
 * codebase's library-free ethos (custom auth, vendored Tremor). Stripe is the
 * initial payment processor. Graceful-off: with no STRIPE_SECRET_KEY the feature
 * degrades to local drafts and the UI prompts to connect. Secrets live only in
 * env (.env.local / Vercel), never the DB or client bundle.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { InvoiceStatus } from "./types";
import { getStripeConfig } from "@/lib/settings";

const STRIPE_API = "https://api.stripe.com/v1";
const STRIPE_VERSION = "2024-06-20";

// Stripe REST resource paths. Kept as named constants so a blanket page rename
// (e.g. the customers→contacts UI rename) can never rewrite an external API
// literal again — Stripe has no /contacts resource, so that mistake 404s every
// first-invoice customer creation. Guarded by client.test.ts.
const CUSTOMERS_PATH = "/customers";

// Keys are DB-backed (Super Admin → Plugins → Stripe) with env fallback — all
// async because they read the settings blob.
export async function getStripeSecretKey(): Promise<string | undefined> {
  return (await getStripeConfig()).secretKey ?? undefined;
}

export async function getStripeWebhookSecret(): Promise<string | undefined> {
  return (await getStripeConfig()).webhookSecret ?? undefined;
}

export async function isStripeConfigured(): Promise<boolean> {
  return (await getStripeConfig()).configured;
}

/** "live" | "test" from the key prefix, or null when unconfigured. */
export async function stripeMode(): Promise<"live" | "test" | null> {
  return (await getStripeConfig()).mode;
}

export class StripeError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "StripeError";
    this.status = status;
    this.code = code;
  }
}

/** Encode a (possibly nested) object into Stripe's bracketed form encoding. */
function encodeForm(obj: Record<string, unknown>, prefix = ""): string[] {
  const parts: string[] = [];
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null) continue;
    const k = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(val)) {
      val.forEach((v, i) => {
        if (v && typeof v === "object") {
          parts.push(...encodeForm(v as Record<string, unknown>, `${k}[${i}]`));
        } else {
          parts.push(`${encodeURIComponent(`${k}[${i}]`)}=${encodeURIComponent(String(v))}`);
        }
      });
    } else if (typeof val === "object") {
      parts.push(...encodeForm(val as Record<string, unknown>, k));
    } else {
      parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(val))}`);
    }
  }
  return parts;
}

async function stripeRequest<T = Record<string, unknown>>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  params?: Record<string, unknown>,
): Promise<T> {
  const key = await getStripeSecretKey();
  if (!key) throw new StripeError("Stripe is not configured (add a key in Super Admin → Plugins → Stripe).", 503);
  const body = params ? encodeForm(params).join("&") : undefined;
  const url = method === "GET" && body ? `${STRIPE_API}${path}?${body}` : `${STRIPE_API}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": STRIPE_VERSION,
    },
    body: method === "POST" ? body : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string } };
  if (!res.ok) {
    throw new StripeError(data.error?.message ?? `Stripe error (${res.status})`, res.status, data.error?.code);
  }
  return data as T;
}

/* ------------------------------------------------------------------ */
/* Invoice operations                                                  */
/* ------------------------------------------------------------------ */

export interface StripeInvoice {
  id: string;
  number?: string | null;
  status: InvoiceStatus | string;
  hosted_invoice_url?: string | null;
  invoice_pdf?: string | null;
  amount_due?: number;
  amount_paid?: number;
  subtotal?: number;
  total?: number;
  tax?: number | null;
  currency?: string;
  customer?: string;
}

/** Reuse an existing Stripe customer id, else create one for the billing email. */
export async function upsertStripeCustomer(input: {
  email: string;
  name?: string | null;
  existingId?: string | null;
}): Promise<string> {
  if (input.existingId) {
    // The stored id may be from an invoice sent long ago — sync email/name so a
    // repeat invoice reaches the contact's CURRENT billing address instead of
    // whatever it was the first time. If Stripe no longer knows the customer
    // (deleted in the dashboard), fall through and create a fresh one.
    try {
      await stripeRequest("POST", `${CUSTOMERS_PATH}/${input.existingId}`, {
        email: input.email,
        name: input.name ?? undefined,
      });
      return input.existingId;
    } catch (err) {
      if (!(err instanceof StripeError && err.status === 404)) throw err;
    }
  }
  const c = await stripeRequest<{ id: string }>("POST", CUSTOMERS_PATH, {
    email: input.email,
    name: input.name ?? undefined,
  });
  return c.id;
}

export interface StripeLine {
  description: string;
  quantity: number;
  /** Minor units (e.g. pence). */
  unitAmountMinor: number;
}

/** Create a DRAFT invoice (not finalized/sent) with the given lines. */
export async function createDraftInvoice(input: {
  customerId: string;
  currency: string;
  memo?: string | null;
  daysUntilDue?: number;
  lines: StripeLine[];
}): Promise<StripeInvoice> {
  // Draft first, excluding any unrelated pending items, then attach our lines.
  const inv = await stripeRequest<StripeInvoice>("POST", "/invoices", {
    customer: input.customerId,
    // Lock the draft's currency to the line items — otherwise a non-GBP invoice
    // is created in the account default currency and the EUR/USD items can't
    // attach, orphaning an empty draft.
    currency: input.currency,
    collection_method: "send_invoice",
    days_until_due: input.daysUntilDue ?? 14,
    description: input.memo ?? undefined,
    auto_advance: false,
    pending_invoice_items_behavior: "exclude",
  });
  for (const l of input.lines) {
    await stripeRequest("POST", "/invoiceitems", {
      customer: input.customerId,
      invoice: inv.id,
      currency: input.currency,
      quantity: Math.max(1, Math.round(l.quantity)),
      unit_amount: Math.round(l.unitAmountMinor),
      description: l.description,
    });
  }
  // Re-read so amount_due/total reflect the attached items.
  return getStripeInvoice(inv.id);
}

/** Finalize a draft and email it to the customer (status → open). */
export async function finalizeAndSendInvoice(invoiceId: string): Promise<StripeInvoice> {
  // A previous attempt may have finalized and then failed on send (finalize and
  // send are two calls); finalizing twice is a Stripe error, so only finalize
  // while still a draft, then (re)send.
  const current = await getStripeInvoice(invoiceId);
  if (current.status === "draft") {
    await stripeRequest("POST", `/invoices/${invoiceId}/finalize`, { auto_advance: false });
  }
  return stripeRequest<StripeInvoice>("POST", `/invoices/${invoiceId}/send`);
}

export async function voidStripeInvoice(invoiceId: string): Promise<StripeInvoice> {
  return stripeRequest<StripeInvoice>("POST", `/invoices/${invoiceId}/void`);
}

/** Drafts can't be voided in Stripe — they are deleted instead. */
export async function deleteStripeDraftInvoice(invoiceId: string): Promise<void> {
  await stripeRequest("DELETE", `/invoices/${invoiceId}`);
}

export async function getStripeInvoice(invoiceId: string): Promise<StripeInvoice> {
  return stripeRequest<StripeInvoice>("GET", `/invoices/${invoiceId}`);
}

/** Validate the configured secret key against Stripe (GET /account). */
export async function verifyStripeKey(): Promise<{
  ok: boolean;
  mode?: "live" | "test";
  account?: string;
  error?: string;
}> {
  try {
    const acct = await stripeRequest<{ id: string; livemode?: boolean }>("GET", "/account");
    return { ok: true, mode: acct.livemode ? "live" : "test", account: acct.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "verification failed" };
  }
}

/* ------------------------------------------------------------------ */
/* Webhook signature verification (t=…,v1=… scheme, HMAC-SHA256)        */
/* ------------------------------------------------------------------ */

export function verifyStripeSignature(
  payload: string,
  sigHeader: string | null,
  secret: string,
  toleranceSec = 300,
): boolean {
  if (!sigHeader) return false;
  // During webhook-secret rotation Stripe sends multiple v1 signatures; the
  // event is valid when ANY of them matches.
  let t: string | undefined;
  const v1s: string[] = [];
  for (const part of sigHeader.split(",")) {
    const [k, v] = part.split("=");
    if (!k || !v) continue;
    if (k.trim() === "t") t = v.trim();
    else if (k.trim() === "v1") v1s.push(v.trim());
  }
  if (!t || !v1s.length) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  const a = Buffer.from(expected);
  const anyMatch = v1s.some((v1) => {
    try {
      const b = Buffer.from(v1);
      return a.length === b.length && timingSafeEqual(a, b);
    } catch {
      return false;
    }
  });
  if (!anyMatch) return false;
  const age = Math.abs(Date.now() / 1000 - Number(t));
  return Number.isFinite(age) ? age <= toleranceSec : false;
}
