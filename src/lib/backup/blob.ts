/**
 * Blob (document/asset file) backup. The DB backup captures the `documents`
 * ROWS but not the FILES — those live in a PRIVATE Vercel Blob store, so a DB
 * restore would leave dangling references. This module copies the actual file
 * bytes to the same Google Drive backup folder as a standalone `.tar.gz` (a
 * separate artifact from the DB archive, mirroring the code-backup subsystem, so
 * it never touches the DB restore chain), and can re-upload them to Blob on
 * restore.
 *
 * Cadence: run on the WEEKLY full DB backup only (see cron). Document files are
 * immutable (create/delete, never mutated) and low-churn, so a weekly full copy
 * is complete, and re-fetching every blob only weekly keeps egress bounded —
 * unlike the 6-hourly DB incrementals. Retention keeps the last few weeklies, so
 * a file deleted between fulls is still recoverable from an earlier archive.
 */
import { get, put } from "@vercel/blob";
import { gunzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { documents, settings } from "@/db/schema";
import { blobConfigured } from "@/lib/compliance/documents";
import { brandFileSlug } from "@/lib/settings";
import {
  getDriveConfig,
  uploadFile,
  downloadFile,
  deleteFile,
  listFiles,
  type DriveConfig,
} from "./drive";
import { buildTarGz, type CollectedFile } from "./code";
import { fileStamp, archiveChecksum, BackupError } from "./core";
import { backupEncryptionAvailable, encryptBytes, decryptBytes, isEncryptedArchive } from "@/lib/crypto";

const HISTORY_KEY = "blob_backups";
const MAX_HISTORY = 20;
const KEEP_ARCHIVES = 4; // weekly fulls retained on Drive
const MANIFEST_ENTRY = "manifest.json";

export interface BlobManifestEntry {
  documentId: number;
  /** The Blob pathname to re-`put` to on restore (deterministic → same URL). */
  pathname: string;
  filename: string;
  contentType: string | null;
  size: number;
}

export interface BlobBackupRun {
  id: string;
  status: "done" | "failed" | "skipped";
  filename: string;
  sizeBytes: number;
  fileCount: number;
  checksum: string;
  driveFileId: string | null;
  startedBy: number | null;
  createdAt: string; // ISO
  error?: string;
}

interface DocMeta {
  id: number;
  url: string;
  pathname: string;
  filename: string;
  contentType: string | null;
}

/** The Blob pathname for a document: the stored one, else derived from the URL
 * (older rows saved only the URL). Used both as the restore target and the key. */
function docPathname(row: { url: string; pathname: string | null }): string {
  if (row.pathname && row.pathname.trim()) return row.pathname.trim();
  try {
    return new URL(row.url).pathname.replace(/^\/+/, "");
  } catch {
    return row.url.replace(/^\/+/, "");
  }
}

/** Every document that has a file to back up. */
export async function listBackupDocuments(): Promise<DocMeta[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: documents.id,
      url: documents.url,
      pathname: documents.pathname,
      filename: documents.filename,
      contentType: documents.contentType,
    })
    .from(documents)
    .where(isNotNull(documents.url));
  return rows.map((r) => ({
    id: r.id,
    url: r.url,
    pathname: docPathname(r),
    filename: r.filename,
    contentType: r.contentType,
  }));
}

/* ------------------------- pure pack / unpack ---------------------------- */
// Kept free of network/Drive so the container format is unit-testable.

/** Pack document files into a gzipped tar: a `manifest.json` + one `files/<id>`
 * entry per document. The tar path is the (short, ustar-safe) document id; the
 * real Blob pathname lives in the manifest. */
export function packBlobArchive(entries: { doc: DocMeta; bytes: Buffer }[]): {
  archive: Buffer;
  manifest: BlobManifestEntry[];
} {
  const manifest: BlobManifestEntry[] = entries.map(({ doc, bytes }) => ({
    documentId: doc.id,
    pathname: doc.pathname,
    filename: doc.filename,
    contentType: doc.contentType,
    size: bytes.length,
  }));
  const mtime = 0; // deterministic archive (Date.now() is unavailable in some contexts)
  const files: CollectedFile[] = [
    { path: MANIFEST_ENTRY, content: Buffer.from(JSON.stringify(manifest), "utf8"), mtime },
    ...entries.map(({ doc, bytes }) => ({ path: `files/${doc.id}`, content: bytes, mtime })),
  ];
  return { archive: buildTarGz(files), manifest };
}

/** Minimal POSIX ustar reader for archives produced by `buildTarGz` (name/prefix
 * + octal size fields; content padded to 512-byte blocks; two zero blocks end). */
function parseTarGz(gz: Buffer): { path: string; content: Buffer }[] {
  const buf = gunzipSync(gz);
  const out: { path: string; content: Buffer }[] = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    const name = header.subarray(0, 100).toString("utf8").replace(/\0[\s\S]*$/, "");
    if (!name) break; // zero block → end of archive
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0[\s\S]*$/, "");
    const path = prefix ? `${prefix}/${name}` : name;
    const size = parseInt(header.subarray(124, 136).toString("ascii").replace(/[\0 ]+$/g, "").trim() || "0", 8) || 0;
    off += 512;
    out.push({ path, content: Buffer.from(buf.subarray(off, off + size)) });
    off += Math.ceil(size / 512) * 512;
  }
  return out;
}

export function unpackBlobArchive(archive: Buffer): { manifest: BlobManifestEntry[]; files: Map<number, Buffer> } {
  const entries = parseTarGz(archive);
  const manRaw = entries.find((e) => e.path === MANIFEST_ENTRY);
  const manifest: BlobManifestEntry[] = manRaw ? (JSON.parse(manRaw.content.toString("utf8")) as BlobManifestEntry[]) : [];
  const files = new Map<number, Buffer>();
  for (const e of entries) {
    const m = /^files\/(\d+)$/.exec(e.path);
    if (m) files.set(Number(m[1]), e.content);
  }
  return { manifest, files };
}

/* ------------------------------ history ---------------------------------- */

export async function getBlobBackupRuns(): Promise<BlobBackupRun[]> {
  const db = await getDb();
  const [row] = await db.select({ v: settings.value }).from(settings).where(eq(settings.key, HISTORY_KEY)).limit(1);
  const v = row?.v as { runs?: BlobBackupRun[] } | undefined;
  return Array.isArray(v?.runs) ? v.runs : [];
}

async function appendBlobBackupRun(run: BlobBackupRun): Promise<void> {
  const db = await getDb();
  const runs = [run, ...(await getBlobBackupRuns())].slice(0, MAX_HISTORY);
  await db
    .insert(settings)
    .values({ key: HISTORY_KEY, value: { runs } })
    .onConflictDoUpdate({ target: settings.key, set: { value: { runs }, updatedAt: new Date() } });
}

/* ------------------------- fetch / run / restore ------------------------- */

/** Read a private Blob's bytes server-side (same `get` path the download route uses). */
async function fetchBlobBytes(url: string): Promise<Buffer | null> {
  const res = await get(url, { access: "private", token: process.env.BLOB_READ_WRITE_TOKEN });
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  return Buffer.from(await new Response(res.stream).arrayBuffer());
}

/**
 * Copy every document file to Drive as one `.tar.gz`. Best-effort per file — a
 * blob that 404s (already deleted) is skipped, not fatal — so one missing file
 * never blocks the rest. Skips cleanly when Blob or Drive isn't configured, or
 * when there are no documents.
 */
export async function runBlobBackup(startedBy: number | null): Promise<BlobBackupRun> {
  const now = () => new Date().toISOString();
  if (!blobConfigured()) return skip("Blob storage isn't configured", startedBy);
  const cfg = await getDriveConfig();
  if (!cfg) return skip("Google Drive isn't connected", startedBy);

  const docs = await listBackupDocuments();
  if (!docs.length) return skip("No document files to back up", startedBy);

  const entries: { doc: DocMeta; bytes: Buffer }[] = [];
  let missing = 0;
  for (const doc of docs) {
    const bytes = await fetchBlobBytes(doc.url).catch(() => null);
    if (!bytes) {
      missing++;
      continue;
    }
    entries.push({ doc, bytes });
  }
  if (!entries.length) return skip("No document files could be read", startedBy);
  if (missing) console.warn(`[backups] blob backup skipped ${missing} unreadable/deleted file(s)`);

  const { archive } = packBlobArchive(entries);
  // Encrypt-at-rest before upload (same key + magic-header auto-detect as the DB archive).
  const encrypted = backupEncryptionAvailable();
  const content = encrypted ? encryptBytes(archive) : archive;
  const checksum = archiveChecksum(content);
  const filename = `${await brandFileSlug()}-blobs-${fileStamp(now())}.tar.gz`;
  const file = await uploadFile(cfg, filename, content, encrypted ? "application/octet-stream" : "application/gzip");

  const run: BlobBackupRun = {
    id: randomUUID(),
    status: "done",
    filename,
    sizeBytes: content.length,
    fileCount: entries.length,
    checksum,
    driveFileId: file.id,
    startedBy,
    createdAt: now(),
  };
  await appendBlobBackupRun(run);
  await pruneBlobBackups(cfg).catch((e) => console.error("[backups] blob prune failed:", e));
  return run;
}

const WEEKLY_MS = 6.5 * 86_400_000; // weekly, with slack (the backup cron fires 6-hourly)

/** Run a blob backup only if the last successful one is over a week old. Called
 * from the backup cron every tick; self-gates so document files are copied
 * ~weekly (they're immutable + low-churn) without re-fetching every blob 6-hourly.
 * Returns null when not due or not configured. */
export async function runBlobBackupIfDue(): Promise<BlobBackupRun | null> {
  if (!blobConfigured() || !(await getDriveConfig())) return null;
  const lastDone = (await getBlobBackupRuns()).find((r) => r.status === "done");
  if (lastDone && Date.now() - new Date(lastDone.createdAt).getTime() < WEEKLY_MS) return null;
  return runBlobBackup(null);
}

function skip(reason: string, startedBy: number | null): BlobBackupRun {
  return {
    id: randomUUID(),
    status: "skipped",
    filename: "",
    sizeBytes: 0,
    fileCount: 0,
    checksum: "",
    driveFileId: null,
    startedBy,
    createdAt: new Date().toISOString(),
    error: reason,
  };
}

/** Restore a blob backup: re-upload each file to Blob at its recorded pathname
 * (deterministic, so URLs are stable) and refresh the `documents` row's url /
 * pathname. Returns how many files were restored. Checksum-verified first. */
export async function restoreBlobBackup(id: string): Promise<{ restored: number; missing: number }> {
  const run = (await getBlobBackupRuns()).find((r) => r.id === id);
  if (!run?.driveFileId) throw new BackupError("That blob backup has no archive on Drive.", 404);
  if (!blobConfigured()) throw new BackupError("Blob storage isn't configured.", 400);
  const cfg = await getDriveConfig();
  if (!cfg) throw new BackupError("Google Drive isn't connected.", 400);

  const raw = await downloadFile(cfg, run.driveFileId);
  if (run.checksum && archiveChecksum(raw) !== run.checksum) {
    throw new BackupError("Checksum mismatch — the blob archive on Drive is corrupted or was altered.", 500);
  }
  const content = isEncryptedArchive(raw) ? decryptBytes(raw) : raw;

  const { manifest, files } = unpackBlobArchive(content);
  const db = await getDb();
  let restored = 0;
  let missing = 0;
  for (const m of manifest) {
    const bytes = files.get(m.documentId);
    if (!bytes) {
      missing++;
      continue;
    }
    const uploaded = await put(m.pathname, bytes, {
      access: "private",
      addRandomSuffix: false, // same pathname → same URL, idempotent replays
      contentType: m.contentType ?? undefined,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    await db.update(documents).set({ url: uploaded.url, pathname: uploaded.pathname }).where(eq(documents.id, m.documentId));
    restored++;
  }
  return { restored, missing };
}

/** Keep the last KEEP_ARCHIVES blob archives on Drive; delete older ones. */
export async function pruneBlobBackups(cfg: DriveConfig): Promise<number> {
  const files = (await listFiles(cfg)).filter((f) => /-blobs-.*\.tar\.gz$/.test(f.name));
  const old = files.slice(KEEP_ARCHIVES); // listFiles is newest-first
  let deleted = 0;
  for (const f of old) {
    await deleteFile(cfg, f.id).then(() => deleted++).catch((e) => console.error("[backups] blob delete failed:", e));
  }
  return deleted;
}
