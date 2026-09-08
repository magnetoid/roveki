/**
 * Minimal, dependency-free Super Payments client (fetch + node:crypto) — mirrors
 * the Stripe client's library-free style. Super Payments is a UK payment method
 * where customers earn cashback; we use its Payment Links API to raise a
 * shareable hosted-payment URL from a deal and mark it paid via webhook.
 *
 * Grounded in the official docs (docs.superpayments.com, API 2026-04-01):
 * - Auth: `Authorization: <secret key>` (raw key, sk_prod_… / sk_test_…).
 * - Base URL is chosen from the key prefix (live vs test) — see getSuperConfig.
 * - Create link: POST /payment-links { brandId, amountInMinorUnits, ... }.
 * - Webhooks: `super-signature: t:<ms>,v1:<hex>`, HMAC-SHA256 keyed by the
 *   Confirmation ID (PWH_…) over `<timestamp><rawBody>`.
 *
 * Secrets live only in the DB (Super Admin → Plugins) / env, never the client bundle.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { getSuperConfig } from "@/lib/settings";

export class SuperError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "SuperError";
    this.status = status;
    this.code = code;
  }
}

async function superRequest<T = Record<string, unknown>>(
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const cfg = await getSuperConfig();
  if (!cfg.secretKey) {
    throw new SuperError("Super Payments isn't configured (add a secret key in Super Admin → Plugins).", 503);
  }
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method,
    headers: {
      // Docs show the raw key as the Authorization value (not a Bearer prefix).
      Authorization: cfg.secretKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as {
    message?: string;
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new SuperError(data.message ?? data.error ?? `Super Payments error (${res.status})`, res.status, data.code);
  }
  return data as T;
}

export interface SuperPaymentLink {
  id: string;
  url: string;
  status: string; // "UNPAID" | "PAID" | ...
  amountInMinorUnits: number;
  brandId?: string;
  createdAt?: string;
  expiresAt?: string | null;
}

/** Create a Super Payments payment link. Amount is in minor units (pence). */
export async function createSuperPaymentLink(input: {
  amountMinor: number;
  externalReference?: string | null;
  successUrl?: string | null;
  failureUrl?: string | null;
  cancelUrl?: string | null;
  email?: string | null;
  metadata?: Record<string, string>;
}): Promise<SuperPaymentLink> {
  const cfg = await getSuperConfig();
  if (!cfg.brandId) {
    throw new SuperError("Super Payments Brand ID isn't set (add it in Super Admin → Plugins).", 503);
  }
  const billingAddress = input.email ? { email: input.email } : undefined;
  return superRequest<SuperPaymentLink>("POST", "/payment-links", {
    brandId: cfg.brandId,
    amountInMinorUnits: Math.round(input.amountMinor),
    purpose: "PURCHASE",
    externalReference: input.externalReference ?? undefined,
    successUrl: input.successUrl ?? undefined,
    failureUrl: input.failureUrl ?? undefined,
    cancelUrl: input.cancelUrl ?? undefined,
    billingAddress,
    metadata: input.metadata,
  });
}

/** Validate the configured key + brand by attempting a tiny listing call. */
export async function verifySuperKey(): Promise<{ ok: boolean; mode?: "live" | "test"; error?: string }> {
  try {
    const cfg = await getSuperConfig();
    if (!cfg.secretKey) return { ok: false, error: "No secret key set." };
    // A GET with a page limit is a cheap authenticated call.
    await superRequest("GET", "/payment-links?limit=1");
    return { ok: true, mode: cfg.mode ?? undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "verification failed" };
  }
}

/**
 * Verify a Super Payments webhook signature. Header `super-signature` is
 * `t:<ms>,v1:<hex>`; the signed message is `<timestamp><rawBody>`, HMAC-SHA256
 * keyed by the Confirmation ID (PWH_…). Rejects when the timestamp is too old.
 */
export function verifySuperSignature(
  payload: string,
  sigHeader: string | null,
  secret: string,
  toleranceSec = 300,
): boolean {
  if (!sigHeader) return false;
  let t: string | undefined;
  const v1s: string[] = [];
  for (const part of sigHeader.split(",")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") v1s.push(v);
  }
  if (!t || !v1s.length) return false;
  const expected = createHmac("sha256", secret).update(`${t}${payload}`).digest("hex");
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
  // Timestamp is in milliseconds per the docs (e.g. 1669219987926).
  const ageSec = Math.abs(Date.now() - Number(t)) / 1000;
  return Number.isFinite(ageSec) ? ageSec <= toleranceSec : false;
}
