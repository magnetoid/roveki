import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { canSeeCommerce } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { guardPlugin } from "@/lib/plugins";
import { listOrders, orderStatusCounts } from "@/lib/crm/orders";
import { storeCurrency } from "@/lib/analytics/queries";

export const dynamic = "force-dynamic";

/**
 * Store Pulse orders widget feed. `breakdown` is every status in the window
 * (so the toggle chips stay stable); `rows` is the recent orders with the
 * turned-off statuses excluded server-side (?exclude=cancelled,failed).
 */
export async function GET(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireUser();
    // Store Pulse is commerce data — mirror products/export exactly: the commerce
    // PLUGIN gate first (feed unreachable when Commerce analytics is off), then the
    // role matrix (a commerce-blind role must not read order revenue).
    const off = await guardPlugin("commerce");
    if (off) return off;
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const url = new URL(req.url);
    const from = url.searchParams.get("from") || undefined;
    const to = url.searchParams.get("to") || undefined;
    const rawExclude = url.searchParams.get("exclude");
    const excludeStatuses = rawExclude
      ? rawExclude.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;

    const [breakdown, list, currency] = await Promise.all([
      orderStatusCounts({ from, to }),
      listOrders({ from, to, excludeStatuses, limit: 8 }),
      storeCurrency(),
    ]);

    return NextResponse.json({
      currency,
      breakdown: breakdown.map((b) => ({
        status: b.status,
        count: b.count,
        total: Number(b.total) || 0,
      })),
      rows: list.rows.map((r) => ({
        id: r.id,
        number: r.number,
        status: r.status,
        dateCreated: r.dateCreated,
        total: r.total,
        customerKey: r.customerKey,
        customerName: r.customerName,
      })),
    });
  } catch (err) {
    return handleApiError(err, { tag: "[pulse/orders] failed:" });
  }
}
