"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiDownloadCloud2Line, RiDownloadLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { formatBytes, formatDateTime, formatNumber } from "@/lib/format";

export interface BackupRunView {
  id: number;
  type: "full" | "incremental";
  status: "running" | "done" | "failed";
  filename: string | null;
  sizeBytes: number | null;
  manifest: Record<string, number>;
  error: string | null;
  checksum: string | null;
  tableErrors: Record<string, string> | null;
  hasArchive: boolean;
  startedAt: string | null;
  finishedAt: string | null;
}

const STATUS_BADGE: Record<BackupRunView["status"], string> = {
  done: "border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  running: "border border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400",
  failed: "border border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400",
};

export interface SelfTestView {
  ok: boolean;
  at: string;
  runsChecked: number;
  tables: number;
  rows: number;
  problems: { run: number; table: string; problem: string }[];
  error?: string;
}

export function BackupsPanel({
  configured,
  initialRuns,
  selfTest,
}: {
  configured: boolean;
  initialRuns: BackupRunView[];
  selfTest?: SelfTestView | null;
}) {
  const router = useRouter();
  const [running, setRunning] = useState<"full" | "incremental" | "selftest" | null>(null);

  async function runNow(type: "full" | "incremental") {
    setRunning(type);
    try {
      const res = await fetch("/api/backups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type }),
      });
      const d = (await res.json()) as { error?: string; filename?: string; sizeBytes?: number };
      if (!res.ok) throw new Error(d.error ?? "Backup failed.");
      toast.success(`Backup uploaded — ${d.filename} (${formatBytes(d.sizeBytes ?? null)})`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Backup failed.");
    } finally {
      setRunning(null);
    }
  }

  async function selfTestNow() {
    setRunning("selftest");
    try {
      const res = await fetch("/api/backups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "selftest" }),
      });
      const d = (await res.json()) as { error?: string; selfTest?: SelfTestView };
      if (!res.ok) throw new Error(d.error ?? "Self-test failed to run.");
      const st = d.selfTest;
      if (st?.ok) toast.success(`Restorable ✓ — ${st.runsChecked} archive(s), ${st.rows.toLocaleString()} rows verified.`);
      else toast.error(`Self-test FAILED: ${st?.error ?? `${st?.problems.length ?? 0} integrity problem(s)`}`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Self-test failed to run.");
    } finally {
      setRunning(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => runNow("full")} disabled={!configured || running !== null}>
          {running === "full" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiDownloadCloud2Line className="size-4" />}
          Back up now (full)
        </Button>
        <Button size="sm" variant="outline" onClick={() => runNow("incremental")} disabled={!configured || running !== null}>
          {running === "incremental" ? <RiLoader4Line className="size-4 animate-spin" /> : null}
          Incremental now
        </Button>
        <Button size="sm" variant="outline" onClick={selfTestNow} disabled={!configured || running !== null}>
          {running === "selftest" ? <RiLoader4Line className="size-4 animate-spin" /> : null}
          Verify restorability
        </Button>
        <span className="text-xs text-muted-foreground">
          Automatic: weekly full · hourly incremental (only when something changed). Retention: the last 4 fulls (plus
          their incrementals) are kept; older archives are pruned from Drive.
        </span>
      </div>

      {/* Restorability: proven weekly (and on demand), never assumed. */}
      {selfTest ? (
        <div
          className={
            "rounded-md border px-3 py-2 text-xs " +
            (selfTest.ok
              ? "border-emerald-500/25 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400"
              : "border-red-500/30 bg-red-500/5 text-red-700 dark:text-red-400")
          }
        >
          {selfTest.ok ? (
            <>
              Restore self-test passed <span suppressHydrationWarning>{new Date(selfTest.at).toLocaleString("en-GB")}</span> —{" "}
              {selfTest.runsChecked} archive(s) downloaded, decrypted and matched against their manifests (
              {selfTest.rows.toLocaleString()} rows across {selfTest.tables} tables).
            </>
          ) : (
            <>
              Restore self-test FAILED <span suppressHydrationWarning>{new Date(selfTest.at).toLocaleString("en-GB")}</span>
              {selfTest.error ? ` — ${selfTest.error}` : ""}
              {selfTest.problems.length ? (
                <ul className="mt-1 list-inside list-disc">
                  {selfTest.problems.slice(0, 5).map((p, i) => (
                    <li key={i}>
                      run #{p.run} · {p.table}: {p.problem}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          No restore self-test yet — it runs weekly with the cron, or press “Verify restorability”.
        </p>
      )}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <th className="p-2.5 font-medium">When</th>
              <th className="p-2.5 font-medium">Type</th>
              <th className="p-2.5 font-medium">Status</th>
              <th className="p-2.5 font-medium">Size</th>
              <th className="p-2.5 font-medium">Rows</th>
              <th className="p-2.5 font-medium">Archive</th>
              <th className="p-2.5" />
            </tr>
          </thead>
          <tbody>
            {initialRuns.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-6 text-center text-sm text-muted-foreground">
                  No backups yet — run one above.
                </td>
              </tr>
            ) : (
              initialRuns.map((r) => {
                const rows = Object.values(r.manifest).reduce((a, b) => a + b, 0);
                const failedTables = r.tableErrors ? Object.keys(r.tableErrors) : [];
                return (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap p-2.5">{formatDateTime(r.startedAt)}</td>
                    <td className="p-2.5 capitalize">{r.type}</td>
                    <td className="p-2.5">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[r.status]}`}>
                        {r.status}
                      </span>
                      {failedTables.length > 0 ? (
                        <span
                          className="ml-2 inline-flex rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400"
                          title={failedTables.map((t) => `${t}: ${r.tableErrors?.[t]}`).join("\n")}
                        >
                          partial — {failedTables.length} table{failedTables.length === 1 ? "" : "s"} missing
                        </span>
                      ) : null}
                      {r.error && failedTables.length === 0 ? (
                        <span className="ml-2 text-xs text-rose-600">{r.error.slice(0, 80)}</span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap p-2.5 tabular-nums">{formatBytes(r.sizeBytes)}</td>
                    <td className="whitespace-nowrap p-2.5 tabular-nums">{rows > 0 ? formatNumber(rows) : "—"}</td>
                    <td
                      className="max-w-52 truncate p-2.5 font-mono text-xs text-muted-foreground"
                      title={r.checksum ? `sha256 ${r.checksum}` : undefined}
                    >
                      {r.filename ?? "—"}
                    </td>
                    <td className="whitespace-nowrap p-2.5 text-right">
                      {r.hasArchive ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground"
                          render={<a href={`/api/backups/${r.id}/download`} title="Download the archive (checksum-verified)" />}
                        >
                          <RiDownloadLine className="size-4" /> Download
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
