import { NextResponse } from "next/server";
import { getClient } from "@/db";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/**
 * The delivery details we already hold for a customer, for prefilling a quote.
 *
 * The CRM has known this person's address and phone since their first order —
 * it is on `customer_contact`, kept current by the billing backfill — but the
 * quote editor asked for it again every time, so an order for an existing
 * customer meant re-typing an address that was already on file, or shipping
 * without one.
 *
 * Same role gate as the rest of the quote flow. This is customer PII, so it is
 * behind the same door as the orders it feeds and nothing wider.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    await requireRole(...ROLE_SETS.commerceSalesUp);
    // Next 16 does NOT decode dynamic params, and a customer key is an email —
    // so `jane%40x.com` arrives encoded and would match nothing. Guarded because
    // a malformed escape must 400, not throw (the `d2380db` company-404 bug).
    let key: string;
    try {
      key = decodeURIComponent((await params).key).trim().toLowerCase();
    } catch {
      return NextResponse.json({ error: "invalid customer key" }, { status: 400 });
    }
    if (!key) return NextResponse.json({ error: "invalid customer key" }, { status: 400 });

    // first/last come from customer_metrics (the store's own split); the single
    // `name` on customer_contact is the fallback for a contact created in-app
    // that has never ordered.
    const { rows } = await getClient().query<{
      first_name: string | null;
      last_name: string | null;
      name: string | null;
      phone: string | null;
      company: string | null;
      address_1: string | null;
      address_2: string | null;
      city: string | null;
      state: string | null;
      postcode: string | null;
      country: string | null;
    }>(
      `SELECT m.first_name, m.last_name,
              cc.name, cc.phone, cc.company,
              cc.address1 AS address_1, cc.address2 AS address_2,
              cc.city, cc.state, cc.postcode, cc.country
         FROM customer_metrics m
         LEFT JOIN customer_contact cc ON cc.customer_key = m.customer_key
        WHERE m.customer_key = $1`,
      [key],
    );

    const r = rows[0];
    if (!r) return NextResponse.json({ contact: null });

    // Split the fallback name only when there is no structured pair to use.
    const parts = (r.name ?? "").trim().split(/\s+/).filter(Boolean);
    const firstName = r.first_name?.trim() || parts[0] || "";
    const lastName = r.last_name?.trim() || (parts.length > 1 ? parts.slice(1).join(" ") : "");

    return NextResponse.json({
      contact: {
        first_name: firstName,
        last_name: lastName,
        address_1: r.address_1 ?? "",
        address_2: r.address_2 ?? "",
        city: r.city ?? "",
        state: r.state ?? "",
        postcode: r.postcode ?? "",
        country: r.country ?? "",
        phone: r.phone ?? "",
        company: r.company ?? "",
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[customers/contact] lookup failed:" });
  }
}
