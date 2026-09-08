/**
 * Code backup — the app reads its OWN source tree at runtime, packs it into a
 * standard .tar.gz in memory, and uploads it straight to Google Drive (reusing
 * the same Drive uploader as the database backups). No GitHub, no extra token.
 *
 * Bundling the whole tree into a Vercel function dragged its transitive
 * node_modules in and blew the 250 MB function-size limit, so code backup runs
 * only where the source is on disk (local / self-hosted) — isCodeBackupAvailable()
 * gates it, graceful-off on serverless. The collector NEVER includes `.env*`
 * (secrets live only in env, per charter), node_modules, .git, .next, .vercel,
 * .pgdata or backups.
 *
 * Run history is a small capped list in the `settings` table (key
 * "code_backups") — code backups are infrequent and don't chain, so they don't
 * belong in the database `backup_runs` table (whose restore logic assumes every
 * row is a DB archive).
 */
import { readdirSync, readFileSync, statSync, type Dirent } from "node:fs";
import { brandFileSlug } from "@/lib/settings";
import { join, relative, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { getDriveConfig, uploadFile, downloadFile } from "./drive";
import { archiveChecksum, fileStamp, BackupError } from "./core";

const HISTORY_KEY = "code_backups";
const MAX_HISTORY = 40;

/** Top-level directories worth archiving (whitelist — safer than a blacklist). */
const TOP_DIRS = ["src", "drizzle", "scripts", "docs", "public", ".githooks"];
/** Directories never descended into, at any depth. */
const IGNORE_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  ".vercel",
  ".pgdata",
  "backups",
  "coverage",
  ".turbo",
]);
/** Root files to include by extension… */
const ROOT_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|scss|yaml|yml|toml|sql)$/i;
/** …plus these specific extensionless / dotfile configs. */
const ROOT_FILE_EXTRA = new Set([".gitignore", ".npmrc", ".nvmrc", ".prettierrc"]);

const MAX_FILE_BYTES = 8 * 1024 * 1024; // skip any single file over 8 MB (media/data)
const MAX_TOTAL_BYTES = 150 * 1024 * 1024; // hard cap on the whole archive (pre-gzip)

/** A secret file must never be archived. */
const isSecretFile = (name: string) => name.startsWith(".env");

export interface CollectedFile {
  path: string; // POSIX-relative to the project root
  content: Buffer;
  mtime: number; // seconds since epoch
}

/** Walk the source tree from `root`, honoring the whitelist + ignore rules. */
export function collectSourceFiles(root: string): {
  files: CollectedFile[];
  totalBytes: number;
  skipped: number;
  /** Which files were dropped and why — so a truncated backup can't look complete
   * (audit #20). "cap" = over the per-file/total size budget; "io" = stat/read failed. */
  skippedPaths: { path: string; reason: "cap" | "io" }[];
} {
  const files: CollectedFile[] = [];
  let totalBytes = 0;
  const skippedPaths: { path: string; reason: "cap" | "io" }[] = [];

  const addFile = (full: string, rel: string) => {
    let size = 0;
    let mtime = 0;
    try {
      const st = statSync(full);
      size = st.size;
      mtime = Math.floor(st.mtimeMs / 1000) || 0;
    } catch {
      skippedPaths.push({ path: rel, reason: "io" });
      return;
    }
    if (size > MAX_FILE_BYTES || totalBytes + size > MAX_TOTAL_BYTES) {
      skippedPaths.push({ path: rel, reason: "cap" });
      return;
    }
    try {
      files.push({ path: rel, content: readFileSync(full), mtime });
      totalBytes += size;
    } catch {
      skippedPaths.push({ path: rel, reason: "io" });
    }
  };

  const walk = (dir: string, relDir: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name)) continue;
        walk(join(dir, e.name), rel);
      } else if (e.isFile() && !isSecretFile(e.name)) {
        addFile(join(dir, e.name), rel);
      }
    }
  };

  let rootEntries: Dirent[];
  try {
    rootEntries = readdirSync(root, { withFileTypes: true });
  } catch {
    rootEntries = [];
  }
  for (const e of rootEntries) {
    if (e.isDirectory()) {
      if (TOP_DIRS.includes(e.name)) walk(join(root, e.name), e.name);
    } else if (e.isFile() && !isSecretFile(e.name) && (ROOT_FILE_RE.test(e.name) || ROOT_FILE_EXTRA.has(e.name))) {
      addFile(join(root, e.name), relative(root, join(root, e.name)).split(sep).join("/"));
    }
  }
  return { files, totalBytes, skipped: skippedPaths.length, skippedPaths };
}

/** True when the app's source tree is on disk (local / self-hosted). On Vercel
 * serverless only compiled output ships — we deliberately DON'T bundle the whole
 * tree into the function (it dragged transitive node_modules in and blew past the
 * 250 MB function-size limit), so code backup is graceful-off there. */
export function isCodeBackupAvailable(): boolean {
  try {
    const entries = readdirSync(join(process.cwd(), "src"), { withFileTypes: true });
    return entries.some((e) => e.isDirectory() || /\.(ts|tsx)$/i.test(e.name));
  } catch {
    return false;
  }
}

/** Split a path into ustar name/prefix fields (≤100 / ≤155 bytes). */
function splitTarName(name: string): { name: string; prefix: string } | null {
  if (Buffer.byteLength(name) <= 100) return { name, prefix: "" };
  let cut = name.length;
  while (cut > 0) {
    const slash = name.lastIndexOf("/", cut - 1);
    if (slash <= 0) return null;
    const namePart = name.slice(slash + 1);
    const prefixPart = name.slice(0, slash);
    if (Buffer.byteLength(namePart) <= 100 && Buffer.byteLength(prefixPart) <= 155) {
      return { name: namePart, prefix: prefixPart };
    }
    cut = slash;
  }
  return null;
}

/** Write an octal numeric field: (length-1) zero-padded digits + a NUL byte. */
function writeOctal(buf: Buffer, value: number, offset: number, length: number) {
  const digits = value.toString(8).padStart(length - 1, "0").slice(-(length - 1));
  buf.write(digits + "\0", offset, length, "ascii");
}

/** One 512-byte POSIX ustar header, or null if the path can't be represented. */
function tarHeader(path: string, size: number, mtime: number): Buffer | null {
  const split = splitTarName(path);
  if (!split) return null;
  const buf = Buffer.alloc(512, 0);
  buf.write(split.name, 0, 100, "utf8");
  writeOctal(buf, 0o644, 100, 8); // mode
  writeOctal(buf, 0, 108, 8); // uid
  writeOctal(buf, 0, 116, 8); // gid
  writeOctal(buf, size, 124, 12); // size
  writeOctal(buf, mtime, 136, 12); // mtime
  buf.write("0", 156, 1, "ascii"); // typeflag: regular file
  buf.write("ustar", 257, 5, "ascii"); // magic "ustar\0"
  buf.write("00", 263, 2, "ascii"); // version
  if (split.prefix) buf.write(split.prefix, 345, 155, "utf8");
  // Checksum: sum of all bytes with the checksum field taken as 8 spaces.
  buf.fill(0x20, 148, 156);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += buf[i];
  const chk = sum.toString(8).padStart(6, "0").slice(-6);
  buf.write(chk + "\0 ", 148, 8, "ascii"); // 6 digits + NUL + space
  return buf;
}

/** Pack the collected files into a gzipped tar (standard .tar.gz). */
export function buildTarGz(files: CollectedFile[]): Buffer {
  const blocks: Buffer[] = [];
  for (const f of files) {
    const header = tarHeader(f.path, f.content.length, f.mtime);
    if (!header) continue; // path too long for ustar — skip (extremely rare for source)
    blocks.push(header, f.content);
    const rem = f.content.length % 512;
    if (rem) blocks.push(Buffer.alloc(512 - rem));
  }
  blocks.push(Buffer.alloc(1024)); // two zero blocks = end of archive
  return gzipSync(Buffer.concat(blocks), { level: 6 });
}

export interface CodeBackupRun {
  id: string;
  status: "done" | "failed";
  filename: string;
  sizeBytes: number;
  fileCount: number;
  checksum: string;
  driveFileId: string | null;
  startedBy: number | null;
  createdAt: string; // ISO
  error?: string;
}

export async function getCodeBackupRuns(): Promise<CodeBackupRun[]> {
  const db = await getDb();
  const [row] = await db.select({ v: settings.value }).from(settings).where(eq(settings.key, HISTORY_KEY)).limit(1);
  const v = row?.v as { runs?: CodeBackupRun[] } | undefined;
  return Array.isArray(v?.runs) ? v.runs : [];
}

async function appendCodeBackupRun(run: CodeBackupRun): Promise<void> {
  const db = await getDb();
  const runs = [run, ...(await getCodeBackupRuns())].slice(0, MAX_HISTORY);
  await db
    .insert(settings)
    .values({ key: HISTORY_KEY, value: { runs } })
    .onConflictDoUpdate({ target: settings.key, set: { value: { runs }, updatedAt: new Date() } });
}

/** Archive the app's own source and upload it to Drive. Admin-triggered. */
export async function runCodeBackup(startedBy: number | null): Promise<CodeBackupRun> {
  const cfg = await getDriveConfig();
  if (!cfg) {
    throw new BackupError(
      "Google Drive isn't connected — add the service account under Settings → Connectors first.",
      400,
    );
  }
  if (!isCodeBackupAvailable()) {
    throw new BackupError(
      "Code backup runs only where the app's source is on disk (local or self-hosted) — this serverless deployment doesn't ship the source tree.",
      503,
    );
  }
  const { files, skippedPaths } = collectSourceFiles(process.cwd());
  if (!files.length) {
    throw new BackupError("No source files were found to back up (nothing to archive).", 500);
  }
  // A code backup that silently dropped files (over the size budget, or unreadable)
  // must NOT look complete — surface exactly what was left out (audit #20).
  if (skippedPaths.length) {
    const sample = skippedPaths.slice(0, 20).map((s) => `${s.path} (${s.reason})`).join(", ");
    console.warn(
      `[backups] code backup omitted ${skippedPaths.length} file(s) — archive is PARTIAL: ${sample}${skippedPaths.length > 20 ? ", …" : ""}`,
    );
  }
  const archive = buildTarGz(files);
  const checksum = archiveChecksum(archive);
  const filename = `${await brandFileSlug()}-code-${fileStamp(new Date().toISOString())}.tar.gz`;
  const file = await uploadFile(cfg, filename, archive, "application/gzip");
  const run: CodeBackupRun = {
    id: randomUUID(),
    status: "done",
    filename,
    sizeBytes: archive.length,
    fileCount: files.length,
    checksum,
    driveFileId: file.id,
    startedBy,
    createdAt: new Date().toISOString(),
  };
  await appendCodeBackupRun(run);
  return run;
}

/** Fetch a code backup's archive bytes (checksum-verified) for download. */
export async function downloadCodeBackup(id: string): Promise<{ filename: string; content: Buffer }> {
  const run = (await getCodeBackupRuns()).find((r) => r.id === id);
  if (!run?.driveFileId) throw new BackupError("That code backup has no archive on Drive.", 404);
  const cfg = await getDriveConfig();
  if (!cfg) throw new BackupError("Google Drive isn't connected.", 400);
  const content = await downloadFile(cfg, run.driveFileId);
  if (run.checksum && archiveChecksum(content) !== run.checksum) {
    throw new BackupError("Checksum mismatch — the archive on Drive is corrupted or was altered.", 500);
  }
  return { filename: run.filename, content };
}
