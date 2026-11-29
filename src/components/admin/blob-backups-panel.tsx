"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiDownloadCloud2Line, RiRefreshLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatBytes, formatDateTime } from "@/lib/format";

export interface BlobBackupRunView {
  id: string;
  status: string;
  filename: string;
  sizeBytes: number;
  fileCount: number;
  checksum: string;
  createdAt: string;
  error?: string;
}

/** Super Admin → Backups: copy customer document FILES off the storage volume to
 * Google Drive. The DB archive holds their rows; this holds the actual files, so
 * a restore doesn't leave dangling references. Runs ~weekly automatically. */
export function BlobBackupsPanel({
  configured,
  filesConfigured,
  initialRuns,
}: {
  configured: boolean;
  filesConfigured: boolean;
  initialRuns: BlobBackupRunView[];
}) {
  const [runs, setRuns] = useState<BlobBackupRunView[]>(initialRuns);
  const [running, setRunning] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  async function runNow() {
    setRunning(true);
    try {
      const res = await fetch("/api/backups/blob", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "run" }) });
      const d = (await res.json().catch(() => ({}))) as { error?: string; run?: BlobBackupRunView };
      if (!res.ok || !d.run) throw new Error(d.error ?? "Backup failed");
      const run = d.run;
      if (run.status === "skipped") {
        toast.info(`Nothing to back up — ${run.error ?? "no document files"}`);
      } else {
        setRuns((prev) => [run, ...prev]);
        toast.success(`Backed up ${run.fileCount} file${run.fileCount === 1 ? "" : "s"} (${formatBytes(run.sizeBytes)})`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Backup failed");
    } finally {
      setRunning(false);
    }
  }

  async function restore(id: string) {
    setRestoring(id);
    try {
      const res = await fetch("/api/backups/blob", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "restore", id }) });
      const d = (await res.json().catch(() => ({}))) as { error?: string; restored?: number; missing?: number };
      if (!res.ok) throw new Error(d.error ?? "Restore failed");
      toast.success(`Restored ${d.restored ?? 0} file${d.restored === 1 ? "" : "s"} to Blob${d.missing ? ` · ${d.missing} missing` : ""}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Restore failed");
    } finally {
      setRestoring(null);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle className="text-base">Document files</CardTitle>
          <CardDescription>
            The actual customer document files, archived from the storage volume to your Google Drive as a{" "}
            <code>.tar.gz</code> — the DB backup only holds their rows. Runs weekly automatically; a restore writes
            them back to the volume.
          </CardDescription>
        </div>
        <Button size="sm" onClick={runNow} disabled={!configured || !filesConfigured || running} className="shrink-0">
          {running ? <RiLoader4Line className="size-4 animate-spin" /> : <RiDownloadCloud2Line className="size-4" />}
          Back up files now
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!filesConfigured ? (
          <p className="rounded-md border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
            File storage isn&apos;t set up, so there are no document files to back up.
          </p>
        ) : !configured ? (
          <p className="text-sm text-muted-foreground">Connect Google Drive (above) to enable document-file backups.</p>
        ) : runs.filter((r) => r.status !== "skipped").length === 0 ? (
          <p className="text-sm text-muted-foreground">No document-file backups yet — use “Back up files now”.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-13">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                  <th className="p-2.5">When</th>
                  <th className="p-2.5">File</th>
                  <th className="p-2.5 text-right">Files</th>
                  <th className="p-2.5 text-right">Size</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {runs.filter((r) => r.status !== "skipped").map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap p-2.5">{formatDateTime(r.createdAt)}</td>
                    <td className="max-w-52 truncate p-2.5 font-mono text-xs text-muted-foreground" title={r.checksum ? `sha256 ${r.checksum}` : undefined}>
                      {r.filename}
                    </td>
                    <td className="p-2.5 text-right tabular-nums">{r.fileCount}</td>
                    <td className="whitespace-nowrap p-2.5 text-right tabular-nums">{formatBytes(r.sizeBytes)}</td>
                    <td className="p-2.5">
                      <span className={r.status === "done" ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                        {r.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap p-2.5 text-right">
                      {r.status === "done" ? (
                        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirmId(r.id)} disabled={restoring === r.id}>
                          {restoring === r.id ? <RiLoader4Line className="size-4 animate-spin" /> : <RiRefreshLine className="size-4" />} Restore
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirmId != null}
        title="Restore document files?"
        description="Re-uploads every file in this archive to Blob storage at its original path and refreshes the document links. Existing files with the same path are overwritten. This cannot be undone."
        confirmLabel="Restore files"
        destructive
        onConfirm={() => {
          const id = confirmId;
          setConfirmId(null);
          if (id) void restore(id);
        }}
        onClose={() => setConfirmId(null)}
      />
    </Card>
  );
}
