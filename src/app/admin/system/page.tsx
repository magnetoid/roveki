import { recentSyncRuns, recentPushLog } from "@/lib/analytics/queries";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";
import { PageHeader } from "@/components/page-header";
import { PipelineButton } from "@/components/pipeline-button";
import { PrintButton } from "@/components/print-button";
import { IntegrityCheck } from "@/components/admin/integrity-check";
import { MfaPolicyControl } from "@/components/admin/mfa-policy-control";
import { getMfaPolicy } from "@/lib/settings";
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
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

function statusBadge(status: string) {
  const cls =
    status === "success"
      ? "bg-emerald-600"
      : status === "error"
        ? "bg-rose-600"
        : status === "running"
          ? "bg-sky-600"
          : "bg-muted text-foreground";
  return <Badge className={cls}>{status}</Badge>;
}

export default async function SystemPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        System status is restricted to admin users.
      </div>
    );
  }

  const cron = process.env.SYNC_CRON ?? "0 */6 * * * (every 6 hours)";
  const schedulerOff = process.env.DISABLE_SCHEDULER === "1";
  const [runs, pushes, mfaPolicy] = await Promise.all([
    recentSyncRuns(10),
    recentPushLog(10),
    getMfaPolicy(),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="System"
        description="Tune the auto-refresh schedule and scoring thresholds, and review recent sync and push activity. Admin only."
      >
        <PipelineButton />
        <PrintButton title="Settings" />
      </PageHeader>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Security</h2>
        <MfaPolicyControl policy={mfaPolicy} />
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Auto-refresh schedule</CardTitle>
            <CardDescription>
              In-process scheduler (runs inside the Next.js server). Override with the{" "}
              <code className="rounded bg-muted px-1">SYNC_CRON</code> env var.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Cron</span>
              <code className="rounded bg-muted px-1.5 py-0.5">{cron}</code>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Status</span>
              {schedulerOff ? (
                <Badge variant="outline" className="border-amber-500 text-amber-600">disabled</Badge>
              ) : (
                <Badge className="bg-emerald-600">enabled</Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Pipeline: incremental sync → recompute analytics → re-evaluate segments → push enabled segments.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Analytics thresholds</CardTitle>
            <CardDescription>Defaults from the analytics engine.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <Row k="Paid statuses" v={cfg.paidStatuses.join(", ")} />
            <Row k="Lifecycle (new / active / at-risk / lapsed)" v={`${cfg.newDays} / ${cfg.activeDays} / ${cfg.atRiskDays} / ${cfg.lapsedDays} days`} />
            <Row k="Frequency bands (occasional ≤ / regular ≤)" v={`${cfg.occasionalMax} / ${cfg.regularMax} orders`} />
            <Row k="Reorder windows (due soon / coming up)" v={`${cfg.reorderDueSoonDays} / ${cfg.reorderComingUpDays} days`} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Data integrity</CardTitle>
          <CardDescription>
            Reconcile derived analytics (customer metrics, RFM, cohorts, segments) against the raw order data.
            Read-only.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <IntegrityCheck />
        </CardContent>
      </Card>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Recent sync / recompute runs</h2>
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
                    <TableCell className="font-medium">{r.type}</TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">{r.trigger ?? "—"}</TableCell>
                    <TableCell>{statusBadge(r.status)}</TableCell>
                    <TableCell className="text-muted-foreground">{formatRelative(r.startedAt)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.durationMs != null ? `${(r.durationMs / 1000).toFixed(1)}s` : "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Recent Omnisend pushes</h2>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Segment</TableHead>
                <TableHead>Action</TableHead>
                <TableHead className="hidden text-right md:table-cell">Tagged</TableHead>
                <TableHead className="hidden text-right md:table-cell">Untagged</TableHead>
                <TableHead className="hidden text-right md:table-cell">Properties</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pushes.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                    No pushes yet.
                  </TableCell>
                </TableRow>
              ) : (
                pushes.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.segmentSlug ?? `#${p.segmentId}`}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {p.action}
                      {p.dryRun ? " (dry)" : ""}
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{formatNumber(p.tagsAdded)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{formatNumber(p.tagsRemoved)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{formatNumber(p.propertiesUpdated)}</TableCell>
                    <TableCell>{statusBadge(p.status)}</TableCell>
                    <TableCell className="text-muted-foreground">{formatRelative(p.createdAt)}</TableCell>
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

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right font-medium">{v}</span>
    </div>
  );
}
