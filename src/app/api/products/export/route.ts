import { NextRequest, NextResponse } from "next/server";
import { listProducts } from "@/lib/analytics/queries";
import { toCsv } from "@/lib/export/csv";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { canSeeCommerce } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { audit } from "@/lib/audit";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const off = await guardPlugin("commerce");
    if (off) return off;
    // Commerce-blind roles (per the Roles & access matrix) must not export store
    // revenue/buyer data via the API even though they're barred from the page.
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const categoryId = req.nextUrl.searchParams.get("category");
    const rows = await listProducts({ categoryId: categoryId ? Number(categoryId) : undefined });
    await audit({ userId: user.id, action: "data.export", entity: "products", detail: { count: rows.length } });
  const csv = toCsv(rows, [
    { header: "product_id", get: (r) => r.productId },
    { header: "name", get: (r) => r.name },
    { header: "sku", get: (r) => r.sku },
    { header: "brand", get: (r) => r.brand },
    { header: "buyers", get: (r) => r.buyersCount },
    { header: "repeat_buyers", get: (r) => r.repeatBuyersCount },
    { header: "units_sold", get: (r) => r.unitsSold },
    { header: "revenue_ex_vat", get: (r) => r.revenue },
    { header: "median_cycle_days", get: (r) => r.medianCycleDays },
    { header: "p25_cycle_days", get: (r) => r.p25CycleDays },
    { header: "p75_cycle_days", get: (r) => r.p75CycleDays },
    { header: "intervals_count", get: (r) => r.intervalsCount },
    ]);
    return new NextResponse(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="product-intervals.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[products/export] failed:", message: "Export failed — please try again." });
  }
}
