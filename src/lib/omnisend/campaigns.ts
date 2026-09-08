/** §7 Omnisend READ sync for account-level campaign stats. Pages the Campaigns
 * API (GET only) and upserts aggregates into omnisend_campaigns. Never writes to
 * Omnisend; the API exposes account-level stats only (no per-contact engagement). */
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { omnisendCampaigns } from "@/db/schema";
import { listCampaigns, type OmnisendCampaignApi } from "./client";
import { tsOrNull } from "./util";

type Insert = typeof omnisendCampaigns.$inferInsert;

function num(v?: number): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function toRow(c: OmnisendCampaignApi): Insert | null {
  const id = c.campaignID ?? c.id;
  if (!id) return null;
  const ch = c.byChannels?.email;
  const revenue = num(ch?.revenue ?? c.revenue);
  return {
    id,
    name: c.name ?? null,
    type: c.type ?? null,
    status: c.status ?? null,
    sendDate: tsOrNull(c.sentDate ?? c.startDate),
    sent: num(ch?.sent ?? c.sent),
    opened: num(ch?.opened ?? c.opened),
    clicked: num(ch?.clicked ?? c.clicked),
    revenue: revenue == null ? null : String(revenue), // money() expects string
  };
}

export async function syncCampaigns(
  opts: { max?: number; budgetMs?: number; after?: string | null } = {},
): Promise<{ scanned: number; upserted: number; truncated: boolean; nextAfter: string | null }> {
  const db = await getDb();
  const {
    campaigns: apiRows,
    truncated,
    nextAfter,
  } = await listCampaigns({ max: opts.max, budgetMs: opts.budgetMs, after: opts.after });
  const rows = apiRows.map(toRow).filter((r): r is Insert => r !== null);
  if (!rows.length) return { scanned: apiRows.length, upserted: 0, truncated, nextAfter };

  // Batch upsert (mirrors enrich.ts flush) in chunks of 500.
  let upserted = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await db
      .insert(omnisendCampaigns)
      .values(chunk)
      .onConflictDoUpdate({
        target: omnisendCampaigns.id,
        set: {
          name: sql`excluded.name`,
          type: sql`excluded.type`,
          status: sql`excluded.status`,
          sendDate: sql`excluded.send_date`,
          sent: sql`excluded.sent`,
          opened: sql`excluded.opened`,
          clicked: sql`excluded.clicked`,
          revenue: sql`excluded.revenue`,
          syncedAt: sql`now()`,
        },
      });
    upserted += chunk.length;
  }
  return { scanned: apiRows.length, upserted, truncated, nextAfter };
}
