/** §7 Pure presenters for account-level Omnisend campaign stats. No DB / no fetch.
 * `revenue` arrives as a STRING from Drizzle money(); counts may be null. */
import type { OmnisendCampaign } from "@/db/schema";
import { toNumber } from "@/lib/format";

export interface CampaignView {
  id: string;
  name: string | null;
  type: string | null;
  status: string | null;
  sendDate: Date | string | null;
  sent: number;
  opened: number;
  clicked: number;
  revenue: number;
  openRate: number | null; // null when sent === 0
  clickRate: number | null;
}

export interface CampaignAggregates {
  campaigns: number;
  sent: number;
  opened: number;
  clicked: number;
  revenue: number;
  openRate: number | null;
  clickRate: number | null;
}

function count(v: number | null | undefined): number {
  const n = toNumber(v);
  return n == null ? 0 : n;
}

function rate(part: number, whole: number): number | null {
  return whole > 0 ? part / whole : null;
}

export function toCampaignView(row: OmnisendCampaign): CampaignView {
  const sent = count(row.sent);
  const opened = count(row.opened);
  const clicked = count(row.clicked);
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    status: row.status,
    sendDate: row.sendDate,
    sent,
    opened,
    clicked,
    revenue: count(row.revenue as unknown as number | null), // money() STRING → number
    openRate: rate(opened, sent),
    clickRate: rate(clicked, sent),
  };
}

export function aggregateCampaigns(rows: OmnisendCampaign[]): CampaignAggregates {
  let sent = 0;
  let opened = 0;
  let clicked = 0;
  let revenue = 0;
  for (const r of rows) {
    sent += count(r.sent);
    opened += count(r.opened);
    clicked += count(r.clicked);
    revenue += count(r.revenue as unknown as number | null);
  }
  return {
    campaigns: rows.length,
    sent,
    opened,
    clicked,
    revenue,
    openRate: rate(opened, sent),
    clickRate: rate(clicked, sent),
  };
}
