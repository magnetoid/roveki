/** §7 Server read for the account-level campaigns panel. Reads omnisend_campaigns
 * (populated by syncCampaigns) and shapes it with the pure presenters. */
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { omnisendCampaigns, type OmnisendCampaign } from "@/db/schema";
import {
  toCampaignView,
  aggregateCampaigns,
  type CampaignView,
  type CampaignAggregates,
} from "./campaign-stats";

export async function getRecentCampaigns(
  limit = 10,
): Promise<{ campaigns: CampaignView[]; totals: CampaignAggregates; syncedAt: Date | null }> {
  const db = await getDb();
  // One ordered scan: aggregate over all rows, slice the top N for the table.
  const allRows = (await db
    .select()
    .from(omnisendCampaigns)
    .orderBy(desc(omnisendCampaigns.sendDate))) as OmnisendCampaign[];
  const syncedAt = allRows.reduce<Date | null>((acc, r) => {
    const t = r.syncedAt ? new Date(r.syncedAt) : null;
    return t && (!acc || t > acc) ? t : acc;
  }, null);
  return {
    campaigns: allRows.slice(0, limit).map(toCampaignView),
    totals: aggregateCampaigns(allRows),
    syncedAt,
  };
}
