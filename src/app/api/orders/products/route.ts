import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { searchCampaignProducts } from "@/lib/campaigns/products";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/** ?q=&limit= → { products } for the order-draft product picker. Reads the local
 * woo_products mirror only (WooCommerce is never called — read-only).
 * Gated by the Online store switch. */
export async function GET(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = Math.min(50, Number(url.searchParams.get("limit")) || 20);
    return NextResponse.json({ products: await searchCampaignProducts(q, limit) });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] product search failed:" });
  }
}
