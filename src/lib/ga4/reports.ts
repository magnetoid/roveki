/**
 * GA4 report shapes for the Website analytics page — sessions/users trend,
 * acquisition channels and top landing pages. Graceful-off: every function
 * returns null when GA4 isn't configured, and the page hides the section.
 */
import { getGa4Config, runReport, type Ga4Row } from "./client";
import { appLocale } from "@/lib/format";

export interface Ga4Overview {
  propertyId: string;
  byDay: { x: string; sessions: number; users: number }[];
  channels: { name: string; value: number }[];
  sources: { name: string; value: number }[];
  landingPages: { name: string; value: number }[];
  totals: { sessions: number; users: number; newUsers: number; engagementRate: number };
}

const dim = (r: Ga4Row, i = 0) => r.dimensionValues?.[i]?.value ?? "";
const met = (r: Ga4Row, i = 0) => Number(r.metricValues?.[i]?.value ?? 0);

/** "20260705" → "05 Jul" style short label (keeps chronological order server-side). */
function dayLabel(yyyymmdd: string): string {
  const d = new Date(`${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? yyyymmdd : d.toLocaleDateString(appLocale(), { day: "2-digit", month: "short" });
}

/** One round-trip per widget, all fired in parallel. Null = not configured. */
export async function ga4Overview(days = 28): Promise<Ga4Overview | null> {
  const cfg = await getGa4Config();
  if (!cfg) return null;
  const range = [{ startDate: `${days}daysAgo`, endDate: "today" }];
  try {
    const [byDayRows, channelRows, sourceRows, pageRows, totalRows] = await Promise.all([
      runReport(cfg, {
        dateRanges: range,
        dimensions: [{ name: "date" }],
        metrics: [{ name: "sessions" }, { name: "activeUsers" }],
        orderBys: [{ dimension: { dimensionName: "date" } }],
        limit: 200,
      }),
      runReport(cfg, {
        dateRanges: range,
        dimensions: [{ name: "sessionDefaultChannelGroup" }],
        metrics: [{ name: "sessions" }],
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
        limit: 8,
      }),
      runReport(cfg, {
        dateRanges: range,
        dimensions: [{ name: "sessionSourceMedium" }],
        metrics: [{ name: "sessions" }],
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
        limit: 8,
      }),
      runReport(cfg, {
        dateRanges: range,
        dimensions: [{ name: "landingPagePlusQueryString" }],
        metrics: [{ name: "sessions" }],
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
        limit: 8,
      }),
      runReport(cfg, {
        dateRanges: range,
        metrics: [
          { name: "sessions" },
          { name: "activeUsers" },
          { name: "newUsers" },
          { name: "engagementRate" },
        ],
      }),
    ]);
    const t = totalRows[0];
    return {
      propertyId: cfg.propertyId,
      byDay: byDayRows.map((r) => ({ x: dayLabel(dim(r)), sessions: met(r, 0), users: met(r, 1) })),
      channels: channelRows.map((r) => ({ name: dim(r) || "(other)", value: met(r) })),
      sources: sourceRows.map((r) => ({ name: dim(r) || "(direct)", value: met(r) })),
      landingPages: pageRows.map((r) => ({ name: dim(r) || "/", value: met(r) })),
      totals: {
        sessions: t ? met(t, 0) : 0,
        users: t ? met(t, 1) : 0,
        newUsers: t ? met(t, 2) : 0,
        engagementRate: t ? Math.round(met(t, 3) * 100) : 0,
      },
    };
  } catch (err) {
    // Enrichment must never take the analytics page down — log and hide.
    console.error("[ga4] overview failed:", err);
    return null;
  }
}
