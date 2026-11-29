import Link from "next/link";
import { desc } from "drizzle-orm";
import { requirePageUser } from "@/lib/session";
import { getDb } from "@/db";
import { backupRuns } from "@/db/schema";
import { driveConfigured } from "@/lib/backup/drive";
import { getCodeBackupRuns, isCodeBackupAvailable } from "@/lib/backup/code";
import { getBlobBackupRuns } from "@/lib/backup/blob";
import { fileStorageConfigured } from "@/lib/compliance/documents";
import { PageHeader } from "@/components/page-header";
import { BackupsPanel } from "@/components/admin/backups-panel";
import { CodeBackupsPanel } from "@/components/admin/code-backups-panel";
import { BlobBackupsPanel } from "@/components/admin/blob-backups-panel";
import { readStored } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function BackupsPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Backups are restricted to admin users.
      </div>
    );
  }

  const db = await getDb();
  const [configured, runs, codeRuns, blobRuns, stored] = await Promise.all([
    driveConfigured(),
    db.select().from(backupRuns).orderBy(desc(backupRuns.id)).limit(100),
    getCodeBackupRuns(),
    getBlobBackupRuns(),
    readStored(),
  ]);
  const selfTest = stored.backupSelfTest ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Backups"
        description="Full + incremental snapshots of the CRM's system-of-record, stored in your Google Drive. Archives are encrypted at rest (AES-256-GCM). The WooCommerce mirror and computed analytics are rebuilt by sync instead, and API keys are never written to an archive."
      />
      {/* These archives are the off-platform copy, not the rollback button. The
          in-app Restore action was removed deliberately in v0.4.40 and stays
          removed; the page description claimed "restorable in one click" for a
          month afterwards, which is why this now says plainly what to do
          instead. Point-in-time restore is also the better tool: it is
          transactionally consistent, whereas replaying an archive is an
          untransacted upsert that can leave a half-restored database. */}
      <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Restoring is deliberate, not a button here.</span> To roll back a
        bad deploy or an unwanted change, use your database provider&apos;s point-in-time restore — it rewinds the whole
        database to a chosen moment, consistently and without moving data off the platform. These archives are your
        independent copy for everything else: download one and restore it on purpose.
      </div>
      {!configured ? (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-400">
          Google Drive isn&apos;t connected yet. Add the service account under{" "}
          <Link href="/settings/connectors" className="underline">
            Settings → Connectors → Google Drive (Backups)
          </Link>{" "}
          — the modal walks you through it. Once connected, a weekly full and daily incremental run automatically.
        </div>
      ) : null}
      <BackupsPanel
        configured={configured}
        selfTest={selfTest}
        initialRuns={runs.map((r) => ({
          id: r.id,
          type: r.type,
          status: r.status,
          filename: r.filename,
          sizeBytes: r.sizeBytes,
          manifest: r.manifest ?? {},
          error: r.error,
          checksum: r.checksum,
          tableErrors: r.tableErrors ?? null,
          hasArchive: r.driveFileId != null,
          startedAt: r.startedAt?.toISOString() ?? null,
          finishedAt: r.finishedAt?.toISOString() ?? null,
        }))}
      />
      <BlobBackupsPanel configured={configured} filesConfigured={fileStorageConfigured()} initialRuns={blobRuns} />
      <CodeBackupsPanel configured={configured} available={isCodeBackupAvailable()} initialRuns={codeRuns} />
    </div>
  );
}
