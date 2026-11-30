"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CloudDownloadIcon, DownloadIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatBytes, formatDateTime } from "@/lib/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface CodeBackupRunView {
  id: string;
  status: string;
  filename: string;
  sizeBytes: number;
  fileCount: number;
  checksum: string;
  createdAt: string;
  error?: string;
}

/** Super Admin → Backups: archive the app's own source to Google Drive. */
export function CodeBackupsPanel({ configured, available, initialRuns }: { configured: boolean; available: boolean; initialRuns: CodeBackupRunView[] }) {
  const [runs, setRuns] = useState<CodeBackupRunView[]>(initialRuns);
  const [running, setRunning] = useState(false);

  async function runNow() {
    setRunning(true);
    try {
      const res = await fetch("/api/backups/code", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { error?: string; run?: CodeBackupRunView };
      if (!res.ok || !d.run) throw new Error(d.error ?? "Code backup failed");
      const run = d.run;
      setRuns((prev) => [run, ...prev]);
      toast.success(`Code backed up — ${run.filename} (${formatBytes(run.sizeBytes)})`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Code backup failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle className="text-base">Code backups</CardTitle>
          <CardDescription>
            A snapshot of the app&apos;s own source code, archived to your Google Drive as a standard{" "}
            <code>.tar.gz</code>. Secrets (<code>.env</code>), dependencies and build output are excluded.
          </CardDescription>
        </div>
        <Button size="sm" onClick={runNow} disabled={!configured || !available || running} className="shrink-0">
          {running ? <LoaderCircleIcon className="size-4 animate-spin" /> : <CloudDownloadIcon className="size-4" />}
          Back up code now
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!available ? (
          <p className="rounded-md border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
            Code backups run only from a local or self-hosted deployment — this serverless host doesn&apos;t ship the
            app&apos;s source tree. Existing archives can still be downloaded.
          </p>
        ) : null}
        {!configured ? (
          <p className="text-sm text-muted-foreground">Connect Google Drive (above) to enable code backups.</p>
        ) : runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No code backups yet — use “Back up code now”.</p>
        ) : (
          <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead className="text-right">Files</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">{formatDateTime(r.createdAt)}</TableCell>
                    <TableCell className="max-w-52 truncate font-mono text-xs text-muted-foreground" title={r.checksum ? `sha256 ${r.checksum}` : undefined}>
                      {r.filename}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.fileCount}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatBytes(r.sizeBytes)}</TableCell>
                    <TableCell>
                      <span
                        className={
                          r.status === "done"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }
                      >
                        {r.status}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {r.status === "done" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground"
                          render={<a href={`/api/backups/code/${r.id}/download`} title="Download the archive (checksum-verified)" />}
                        >
                          <DownloadIcon className="size-4" /> Download
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
        )}
      </CardContent>
    </Card>
  );
}
