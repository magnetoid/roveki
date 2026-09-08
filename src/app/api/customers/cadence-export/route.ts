import { NextResponse } from "next/server";
import { allCustomerCadence } from "@/lib/analytics/queries";
import { toCsv } from "@/lib/export/csv";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const rows = await allCustomerCadence();
    await audit({ userId: user.id, action: "data.export", entity: "cadence", detail: { count: rows.length } });
    const csv = toCsv(rows, [
    { header: "email", get: (r) => r.email },
    { header: "first_name", get: (r) => r.firstName },
    { header: "last_name", get: (r) => r.lastName },
    { header: "paid_orders", get: (r) => r.paidOrdersCount },
    { header: "median_interval_days", get: (r) => r.medianInterpurchaseDays },
    { header: "days_since_last_order", get: (r) => r.recencyDays },
    {
      header: "overdue",
      get: (r) => (r.reorderStatus === "overdue" ? "yes" : "no"),
    },
    { header: "predicted_next_order", get: (r) => r.predictedNextOrderAt },
    { header: "total_spent_ex_vat", get: (r) => r.totalSpent },
    ]);
    return new NextResponse(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="customer-cadence.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[customers/cadence-export] failed:", message: "Export failed — please try again." });
  }
}
