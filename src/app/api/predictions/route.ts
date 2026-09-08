import { NextResponse } from "next/server";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { predictionAccuracy } from "@/lib/analytics/predictions/accuracy";
import { backtestReorder } from "@/lib/analytics/predictions/backtest";

export const dynamic = "force-dynamic";
// The backtest reads every paid order in the store (105k rows, ~3s). That is
// well inside the default, but it is not a page-load query — hence its own
// on-demand route rather than a loader on /admin/health.
export const maxDuration = 60;

/**
 * How well the app's own forecasts have held up.
 *
 * Read-only and admin-only: it grades the model, and a model's report card is
 * exactly the sort of thing that should not be quietly reshaped by whoever is
 * looking at it.
 */
export async function GET() {
  const denied = await guardRole(...ROLE_SETS.adminOnly);
  if (denied) return denied;
  const [accuracy, backtest] = await Promise.all([predictionAccuracy(), backtestReorder()]);
  return NextResponse.json({ accuracy, backtest });
}
