import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS, canSeeCommerce } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { getDraftView, claimDraftForSend, releaseDraftClaim, linkDraftOrder } from "@/lib/crm/order-drafts";
import { createWooOrderFromDraft, CREATE_ORDER_STATUSES } from "@/lib/wp/actions/create-order";
import { WpActionUnavailable } from "@/lib/wp/actions/channel";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ status: z.enum(CREATE_ORDER_STATUSES).optional() });

function parseId(v: string): number | null {
  const id = Number(v);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Retry a critical write a few times (neon-http uses a fresh connection per
 * query, so an immediate retry recovers from a transient connection reset). */
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/**
 * Turn a draft into a native PENDING WooCommerce order and return its pay-link
 * (ADR 0026 — the one audited store-write path). Safety model:
 *  - Role AND commerce access (crm is deliberately barred from commerce).
 *  - `claimDraftForSend` atomically flips a fresh 'draft' → 'sending' so
 *    concurrent / double-clicked / retried POSTs can't create two orders, and a
 *    cancelled/expired/paid/sent draft is never (re)sent.
 *  - On a gating error or an explicit store REJECTION (a 4xx — nothing created)
 *    the claim is released so the operator can fix and retry. On anything
 *    ambiguous — a timeout, a network failure, or a 5xx that may have fatalled
 *    partway through building a real order — the claim is KEPT 'sending', because
 *    a stuck draft is recoverable and a duplicate store order is not.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await parseBody(req, bodySchema);
    if (!parsed.ok) return parsed.response;
    const status = parsed.data.status;
    const id = parseId((await ctx.params).id);
    if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });

    const draft0 = await getDraftView(id);
    if (!draft0) return NextResponse.json({ error: "not found" }, { status: 404 });

    // Already linked — return the stored order + pay-link (never double-create).
    if (draft0.wooOrderId) {
      return NextResponse.json({ ok: true, reused: true, orderId: draft0.wooOrderId, payUrl: draft0.payUrl });
    }

    // Atomic claim: only ONE caller wins, and only a fresh 'draft' is claimable.
    const claimed = await claimDraftForSend(id);
    if (!claimed) {
      const cur = await getDraftView(id);
      if (cur?.wooOrderId) {
        return NextResponse.json({ ok: true, reused: true, orderId: cur.wooOrderId, payUrl: cur.payUrl });
      }
      return NextResponse.json(
        {
          error: "This draft can't be sent to the store right now — it may already be sending, or it's cancelled/expired.",
          reason: "not_claimable",
        },
        { status: 409 },
      );
    }

    // Re-read the claimed draft (status now 'sending') for the payload.
    const draft = await getDraftView(id);
    if (!draft) return NextResponse.json({ error: "not found" }, { status: 404 });

    try {
      const created = await createWooOrderFromDraft(draft, { status });
      // Persist the link robustly — the store order already exists, so losing the
      // link would orphan it. Idempotent, so retrying is safe.
      await withRetry(() => linkDraftOrder(id, { wooOrderId: created.orderId, payUrl: created.payUrl }));
      await audit({
        userId: user.id,
        action: "wp.command.create_order",
        entity: "order_draft",
        entityId: String(id),
        detail: {
          wooOrderId: created.orderId,
          orderNumber: created.orderNumber,
          status: status ?? "pending",
          lineItems: draft.items.filter((it) => it.productId != null).length,
        },
      });
      return NextResponse.json({
        ok: true,
        reused: created.reused,
        orderId: created.orderId,
        orderNumber: created.orderNumber,
        payUrl: created.payUrl,
        ...(created.payUrlRejected ? { payUrlRejected: true } : {}),
      });
    } catch (err) {
      if (err instanceof WpActionUnavailable) {
        if (err.reason === "store_ambiguous") {
          // The store errored in a way that does NOT prove the order was never
          // created (a 5xx can come from a fatal partway through the build, after
          // the order row exists). Keep the claim so a retry can't duplicate it.
          return NextResponse.json({ error: err.message, reason: err.reason, stuck: true }, { status: 502 });
        }
        // Gating error or explicit store rejection → NO order was created →
        // release the claim so the operator can fix and retry.
        await releaseDraftClaim(id);
        return NextResponse.json({ error: err.message, reason: err.reason }, { status: 409 });
      }
      // Ambiguous failure (timeout/network after the store may have created the
      // order): keep the draft 'sending' so a retry can't duplicate it. Surface a
      // 500 — a stuck 'sending' draft is rare and recoverable, a duplicate order
      // is not.
      throw err;
    }
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] create-order failed:" });
  }
}
