import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { searchCampaignProducts } from "@/lib/campaigns/products";

export const dynamic = "force-dynamic";

/** ?q=&limit= → { products } for the email designer's commerce blocks.
 * Local woo_products mirror only — WooCommerce is never called (read-only). */
export async function GET(req: Request) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const storeOff = await guardPlugin("store");
    if (storeOff) return storeOff;
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = Number(url.searchParams.get("limit")) || 20;
    return NextResponse.json({ products: await searchCampaignProducts(q, limit) });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] product search failed:" });
  }
}
