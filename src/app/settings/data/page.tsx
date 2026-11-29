import { requirePageUser } from "@/lib/session";
import { getClient } from "@/db";
import { recentSyncRuns } from "@/lib/analytics/queries";
import { PageHeader } from "@/components/page-header";
import { SyncButton } from "@/components/sync-button";
import { SyncStatus } from "@/components/sync-status";
import { RecomputeButton } from "@/components/recompute-button";
import { PipelineButton } from "@/components/pipeline-button";
import { OmnisendSyncButton } from "@/components/omnisend-sync-button";
import { OmnisendPullStatus } from "@/components/omnisend-pull-status";
import { CampaignsPanel } from "@/components/connections/campaigns-panel";
import { getRecentCampaigns } from "@/lib/omnisend/campaigns-read";
import { storeCurrency } from "@/lib/analytics/queries";
import { HistoryWindowForm } from "@/components/settings/history-window-form";
import { AttributionWindowForm } from "@/components/settings/attribution-window-form";
import { ContactDataTool } from "@/components/settings/contact-data-tool";
import { getSyncHistoryMonths, getAttributionWindowDays } from "@/lib/settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRelative, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

function statusBadge(status: string) {
  const cls =
    status === "success"
      ? "bg-emerald-600"
      : status === "error"
        ? "bg-rose-600"
        : status === "running"
          ? "bg-sky-600"
          : status === "partial"
            ? "bg-amber-600"
            : "bg-muted text-foreground";
  return <Badge className={cls}>{status}</Badge>;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-19 leading-none font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
    </div>
  );
}

export default async function DataPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Data management is restricted to admin users.
      </div>
    );
  }

  const c = getClient();
  const count = async (t: string) =>
    (await c.query<{ n: number }>(`SELECT count(*)::int n FROM ${t}`)).rows[0]?.n ?? 0;
  const [orders, items, customers, products, profiles, runs, historyMonths, attributionDays, campaignData, currency] =
    await Promise.all([
      count("woo_orders"),
      count("woo_order_items"),
      count("woo_customers"),
      count("woo_products"),
      count("customer_metrics"),
      recentSyncRuns(10),
      getSyncHistoryMonths(),
      getAttributionWindowDays(),
      getRecentCampaigns(),
      storeCurrency(),
    ]);
  const span = (
    await c.query<{ oldest: string | null; newest: string | null }>(
      `SELECT min(date_created)::date AS oldest, max(date_created)::date AS newest FROM woo_orders`,
    )
  ).rows[0];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Data"
        description="Sync from WooCommerce and rebuild every analytic — RFM, lifecycle, reorder cycles, health and segments. Long jobs run in the background; you can leave this page."
      >
        <PipelineButton />
      </PageHeader>

      {/* Live progress while a sync is running */}
      <SyncStatus />

      {/* What's in the database right now */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">Current data</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Stat label="Orders" value={formatNumber(orders)} />
          <Stat label="Order items" value={formatNumber(items)} />
          <Stat label="Customers" value={formatNumber(customers)} />
          <Stat label="Products" value={formatNumber(products)} />
          <Stat label="Computed profiles" value={formatNumber(profiles)} />
        </div>
        {span?.oldest ? (
          <p className="text-xs text-muted-foreground">
            Order history spans <span className="font-medium text-foreground">{span.oldest}</span> →{" "}
            <span className="font-medium text-foreground">{span.newest}</span>.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">No orders synced yet — run a full sync to backfill.</p>
        )}

        <div className="mt-2 rounded-xl border bg-muted/20 p-4">
          <div className="mb-2">
            <div className="text-sm font-medium">Order history window</div>
            <p className="text-xs text-muted-foreground">
              How far back a full sync pulls orders — this bounds every downstream view. <strong>Save &amp;
              re-import</strong> re-pulls the window and rebuilds <em>everything</em> from it: orders &amp; refunds,
              profitability, RFM, cohorts, reorder cycles, health, contacts and segments. A very large all-history
              re-import can exceed the serverless time limit — if it doesn&apos;t finish, run{" "}
              <code className="rounded bg-muted px-1">pnpm backfill</code> locally (it now does the same complete
              rebuild with no time limit).
            </p>
          </div>
          <HistoryWindowForm current={historyMonths} />
          <div className="border-t pt-3">
            <AttributionWindowForm current={attributionDays} />
          </div>
        </div>
      </section>

      {/* Rebuild actions */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">Rebuild</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="flex flex-col">
            <CardHeader>
              <CardTitle className="text-base">Full sync &amp; rebuild</CardTitle>
              <CardDescription>
                Pull every order, customer and product from WooCommerce, then recompute all analytics. The big
                &ldquo;rebuild everything&rdquo; button.
              </CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <SyncButton type="full" label="Full sync + rebuild" />
            </CardContent>
          </Card>

          <Card className="flex flex-col">
            <CardHeader>
              <CardTitle className="text-base">Quick sync</CardTitle>
              <CardDescription>
                Pull only what changed since the last sync, then recompute. Fast day-to-day catch-up.
              </CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <SyncButton type="incremental" variant="outline" label="Sync changes" />
            </CardContent>
          </Card>

          <Card className="flex flex-col">
            <CardHeader>
              <CardTitle className="text-base">Recompute analytics</CardTitle>
              <CardDescription>
                Rebuild RFM, lifecycle, reorder cycles, health and segments from the orders already stored — no
                re-download.
              </CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <RecomputeButton />
            </CardContent>
          </Card>
        </div>
        <p className="text-xs text-muted-foreground">
          A very large first backfill can exceed the serverless time limit — for the initial full import, run{" "}
          <code className="rounded bg-muted px-1">pnpm backfill</code> from the server instead.
        </p>
      </section>

      {/* Per-contact data export / erasure (GDPR) — moved here off the contact 360 */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">Privacy &amp; data requests</h2>
        <ContactDataTool />
      </section>

      {/* Marketing data — Omnisend (read-only) */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">Marketing data (Omnisend)</h2>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              Pull from Omnisend
              <Badge variant="secondary" className="font-normal">Read-only</Badge>
            </CardTitle>
            <CardDescription>
              A safe, read-only pull from Omnisend — no data is ever written back. It refreshes:
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>
                <span className="font-medium text-foreground">Contacts</span> — subscription status, consent date,
                tags, segment membership, and contact details (phone, city, country), matched to your customers by
                email.
              </li>
              <li>
                <span className="font-medium text-foreground">Gap-fill</span> — backfills missing CRM phone / city /
                country from the matched Omnisend contacts.
              </li>
              <li>
                <span className="font-medium text-foreground">Campaign stats</span> — account-level sends, opens,
                clicks and revenue per campaign.
              </li>
            </ul>
            <p className="text-xs text-muted-foreground">
              Per-contact opens/clicks aren&apos;t exposed by the Omnisend public API, so engagement is derived from
              subscription status and your own on-site tracking. Campaign stats also refresh automatically on the
              scheduled sync. The pull runs in the background — a very large contact base may take a few minutes.
            </p>
            <OmnisendPullStatus />
            <OmnisendSyncButton />
          </CardContent>
        </Card>
        <CampaignsPanel
          campaigns={campaignData.campaigns}
          totals={campaignData.totals}
          syncedAt={campaignData.syncedAt}
          currency={currency}
        />
      </section>

      {/* Recent runs */}
      <section>
        <h2 className="mb-3 text-sm font-medium text-muted-foreground">Recent sync / recompute runs</h2>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead className="hidden sm:table-cell">Trigger</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>When</TableHead>
                <TableHead className="text-right">Duration</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                    No runs yet.
                  </TableCell>
                </TableRow>
              ) : (
                runs.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium capitalize">{r.type}</TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">{r.trigger ?? "—"}</TableCell>
                    <TableCell>{statusBadge(r.status)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {r.startedAt ? formatRelative(r.startedAt) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {r.durationMs != null ? `${(r.durationMs / 1000).toFixed(1)}s` : "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
