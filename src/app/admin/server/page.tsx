import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ServiceCostsEditor } from "@/components/admin/service-costs-editor";
import { hostingInfo, dbStats, storageStats, serviceCatalog, costSummary, cronHealth, appStructure, dataHealth } from "@/lib/observability/server-info";
import { formatBytes, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

function Fact({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate text-sm font-medium tabular-nums" title={value == null ? undefined : String(value)}>
        {value ?? "—"}
      </div>
    </div>
  );
}

function OnBadge({ on, yes = "configured", no = "not set up" }: { on: boolean; yes?: string; no?: string }) {
  return on ? <Badge className="bg-emerald-600">{yes}</Badge> : <Badge variant="outline" className="text-muted-foreground">{no}</Badge>;
}

export default async function ServerPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Server & app details are restricted to admin users.
      </div>
    );
  }

  const [host, db, storage, services, costs, crons, app, health] = await Promise.all([
    hostingInfo(),
    dbStats(),
    storageStats(),
    serviceCatalog(),
    costSummary(),
    cronHealth(),
    appStructure(),
    dataHealth(),
  ]);
  // Behind by more than the catch-up cadence means something is stuck, not slow.
  const behindMin = Math.round(health.behindMs / 60_000);
  const pipelineOk = health.behindMs <= 30 * 60_000 && health.backlogDeadLettered === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Server & app"
        description="What this app runs on: hosting, database, storage, external services with cost attribution, scheduled jobs and the codebase structure. Read-only; admin only."
      />

      {/* ---------------------------- Data health --------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Data health
            <Badge className={pipelineOk ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-amber-500/15 text-amber-700 dark:text-amber-300"}>
              {pipelineOk ? "Keeping up" : "Behind"}
            </Badge>
          </CardTitle>
          <CardDescription>
            Every figure in the app is derived from the WooCommerce mirror, so this answers the question the rest of
            this page can&apos;t: did the pipeline that produces those figures actually run?
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div>
            <div className="text-xs text-muted-foreground">Derived data behind</div>
            <div className="text-sm font-medium">{health.behindMs ? `${behindMin} min` : "Up to date"}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Last recompute</div>
            <div className="text-sm font-medium">
              {health.lastRecomputeAt ? formatRelative(health.lastRecomputeAt) : "—"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Last sync</div>
            <div className="text-sm font-medium">
              {health.lastSyncAt ? formatRelative(health.lastSyncAt) : "—"}
              {health.lastSyncStatus && health.lastSyncStatus !== "success" ? (
                <span className="ml-1 text-amber-700 dark:text-amber-400">({health.lastSyncStatus})</span>
              ) : null}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Order pushes queued</div>
            <div className="text-sm font-medium">
              {formatNumber(health.backlog)}
              {health.backlogDeadLettered > 0 ? (
                <span className="ml-1 text-amber-700 dark:text-amber-400">
                  ({formatNumber(health.backlogDeadLettered)} stuck)
                </span>
              ) : null}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Locks held</div>
            <div className="text-sm font-medium">
              {health.locks.length ? health.locks.map((l) => l.key).join(", ") : "None"}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------ Hosting ----------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle>Hosting & runtime</CardTitle>
          <CardDescription>
            Deploys build from GitHub pushes to <code className="text-xs">main</code>; database migrations apply during the production build. Rollback = Neon point-in-time restore.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Fact label="Platform" value={host.platform} />
          <Fact label="Environment" value={host.environment} />
          <Fact label="Region" value={host.region ?? "—"} />
          <Fact label="App version" value={`v${host.appVersion}${host.commitSha ? ` · ${host.commitSha}` : ""}`} />
          <Fact label="Public URL" value={host.publicUrl ?? host.productionUrl} />
          <Fact label="Node" value={host.nodeVersion} />
          <Fact label="Next.js" value={host.nextVersion} />
          <Fact label="Instance memory (RSS)" value={`${host.memory.rssMb} MB`} />
          <Fact label="Heap used / total" value={`${host.memory.heapUsedMb} / ${host.memory.heapTotalMb} MB`} />
          <Fact label="Instance uptime" value={`${host.instanceUptimeSec}s (per serverless instance)`} />
        </CardContent>
      </Card>

      {/* ------------------------------ Database ---------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle>Database</CardTitle>
          <CardDescription>{db.provider}{db.postgresVersion ? ` · Postgres ${db.postgresVersion}` : ""}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Fact label="Total size" value={db.totalSizeBytes != null ? formatBytes(db.totalSizeBytes) : null} />
            <Fact label="Tables" value={db.tableCount} />
            <Fact label="Migrations applied" value={db.migrationsApplied} />
            {/* The one thing on this page that reports a SILENT failure. The
                trigram indexes are installed inside a migration block that has to
                swallow its own errors, so "Fallback (slower)" here is the only way
                anyone learns search is scanning every row. */}
            <Fact
              label="Fast text search"
              value={db.trigramSearch == null ? null : db.trigramSearch ? "pg_trgm installed" : "Fallback (slower)"}
            />
            <Fact label="Largest table" value={db.topTables[0] ? `${db.topTables[0].name} (${formatBytes(db.topTables[0].sizeBytes)})` : null} />
          </div>
          {db.topTables.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Table</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead className="text-right">Rows (est.)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {db.topTables.map((t) => (
                  <TableRow key={t.name}>
                    <TableCell className="font-mono text-xs">{t.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatBytes(t.sizeBytes)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(t.rows)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}
        </CardContent>
      </Card>

      {/* ------------------------------ Storage ----------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle>File storage</CardTitle>
          <CardDescription>Documents, brand assets and landing images live on the app&apos;s storage volume; database archives go to Google Drive.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact label="Stored files" value={storage.blob.configured ? (storage.blob.files != null ? `${formatNumber(storage.blob.files)}${storage.blob.capped ? "+" : ""}` : "unavailable") : "not configured"} />
          <Fact label="Storage used" value={storage.blob.bytes != null ? formatBytes(storage.blob.bytes) : null} />
          <Fact label="Drive backup archives" value={storage.driveBackups ? `${storage.driveBackups.runs} (${formatBytes(storage.driveBackups.bytes)})` : null} />
          <Fact label="Last full backup" value={storage.driveBackups?.lastFullAt ? formatRelative(storage.driveBackups.lastFullAt) : null} />
        </CardContent>
      </Card>

      {/* ------------------------- Services + costs ------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle>External services & cost attribution</CardTitle>
          <CardDescription>
            Every third-party service the app depends on, what it does, and what it costs.
            {costs.twilioLive ? (
              <> Twilio spend this month (live from its billing API): <span className="font-medium tabular-nums">{costs.twilioLive.amount.toFixed(2)} {costs.twilioLive.currency}</span>.</>
            ) : null}{" "}
            Other providers expose no billing API — enter monthly estimates below to track the app&apos;s total running cost.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Service</TableHead>
                <TableHead>Used for</TableHead>
                <TableHead>Pricing model</TableHead>
                <TableHead className="text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {services.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="max-w-md text-sm text-muted-foreground">{s.purpose}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{s.pricing}</TableCell>
                  <TableCell className="text-right"><OnBadge on={s.configured} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div>
            <h3 className="mb-2 text-sm font-medium">Monthly cost estimates</h3>
            <ServiceCostsEditor services={services.map((s) => ({ id: s.id, name: s.name }))} initial={costs.estimates} />
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------- Crons ------------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle>Scheduled jobs</CardTitle>
          <CardDescription>
            Run in-process on a schedule; the <code>/api/cron/*</code> routes trigger the same work by hand
            (authenticated with CRON_SECRET). Last <strong>success</strong>, from each job&apos;s own heartbeat — this
            used to report the last time a job STARTED, which is why a pipeline killed at a platform time limit six
            nights running still read as healthy here. Full detail and failure reasons on{" "}
            <Link href="/admin/health" className="underline">App health</Link>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Job</TableHead>
                <TableHead>Schedule</TableHead>
                <TableHead>What it does</TableHead>
                <TableHead className="text-right">Last success</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {crons.map((j) => (
                <TableRow key={j.path}>
                  <TableCell className="font-mono text-xs">{j.path}</TableCell>
                  <TableCell className="font-mono text-xs">{j.schedule}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{j.what}</TableCell>
                  <TableCell className="text-right text-sm tabular-nums">
                    {j.lastSuccessAt ? formatRelative(j.lastSuccessAt) : "never"}
                    {j.overdue || j.status === "failing" ? (
                      <span className="ml-1 text-red-700 dark:text-red-400">
                        ({j.status === "failing" ? `failing ×${j.consecutiveFailures}` : "overdue"})
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* ------------------------------ Structure ---------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle>App structure</CardTitle>
          <CardDescription>
            v{app.version} · {app.releases} releases shipped · {app.dependencies} dependencies ·{" "}
            {app.plugins.filter((p) => p.enabled).length}/{app.plugins.length} plugins enabled
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {app.plugins.map((p) => (
              <Badge key={p.id} variant={p.enabled ? "default" : "outline"} className={p.enabled ? "bg-emerald-600" : "text-muted-foreground"}>
                {p.name}
              </Badge>
            ))}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Path</TableHead>
                <TableHead>What lives there</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {app.structure.map((s) => (
                <TableRow key={s.path}>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{s.path}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{s.what}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
