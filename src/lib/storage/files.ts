/**
 * File storage — the bytes behind contact documents, brand assets, landing-page
 * images and feedback screenshots. Metadata stays in Postgres; this module owns
 * only the files.
 *
 * It replaces Vercel Blob, which the app used while it was hosted there. The
 * app deploys to Coolify now, the Blob token was never set on that host, and so
 * every file feature had been quietly off: an upload answered "storage isn't
 * configured" and the panels hid themselves. Nothing was migrated because there
 * was nothing to migrate — `documents` and `brand_assets` were both empty.
 *
 * ## Where the files go
 *
 * `FILE_STORAGE_DIR`, which in the container is a mounted volume. Set it
 * explicitly in production: an unset directory means the feature stays OFF
 * rather than writing into the container's own filesystem, where every file
 * would disappear on the next deploy. Silently losing a customer's signed
 * agreement is far worse than telling an admin to configure storage, and the
 * graceful-off rule in the charter says the same thing.
 *
 * Locally it defaults to `./.filestore` (gitignored), so uploads just work in
 * development without ceremony.
 *
 * ## What a "url" is now
 *
 * The DB columns are still called `url` and `pathname`; both now hold the same
 * thing — the storage KEY, a relative path like
 * `customers/a%40b.com/agreement-8f21.pdf`. Keys are relative on purpose: a
 * stored absolute URL is a hostname baked into a row, which is exactly how the
 * previous store leaked a vendor domain into published landing pages.
 *
 * Private files (documents, brand assets) are only ever read back through an
 * authenticated download route. Public ones (landing images, screenshots) are
 * served by `/api/public/asset/[...path]`, which allow-lists the `landing/`
 * prefix and nothing else — a customer's contract shares this directory and
 * must never become reachable.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";

/** Absolute root of the store, or null when storage is deliberately off. */
export function fileStorageRoot(): string | null {
  const configured = process.env.FILE_STORAGE_DIR?.trim();
  if (configured) return resolve(configured);
  // No directory named in production means "not set up" — see the note above on
  // why falling back to ephemeral container disk would be the wrong kindness.
  if (process.env.NODE_ENV === "production") return null;
  return resolve("./.filestore");
}

export function fileStorageConfigured(): boolean {
  return fileStorageRoot() !== null;
}

/**
 * Resolve a storage key to an absolute path inside the root, or throw.
 *
 * The guard is the point: a key reaches this from a filename a user chose, and
 * `customers/../../../etc/passwd` must not resolve. Normalising and then
 * asserting the result is still under the root catches traversal regardless of
 * how it was spelled.
 */
function resolveKey(root: string, key: string): string {
  const clean = normalize(key).replace(/^(\.\.(\/|\\|$))+/, "");
  const full = resolve(join(root, clean));
  if (full !== root && !full.startsWith(root + sep)) {
    throw new Error("file storage: key escapes the storage root");
  }
  return full;
}

/** `agreement.pdf` → `agreement-3f9a2c.pdf`; keeps the extension readable. */
function withSuffix(key: string): string {
  const suffix = randomBytes(3).toString("hex");
  const dot = key.lastIndexOf(".");
  const slash = key.lastIndexOf("/");
  if (dot > slash && dot !== -1) return `${key.slice(0, dot)}-${suffix}${key.slice(dot)}`;
  return `${key}-${suffix}`;
}

export interface StoredFile {
  /** The storage key — what to persist, and what to hand back to getFile. */
  key: string;
  size: number;
}

export type FileBody = Blob | Buffer | ArrayBuffer | Uint8Array;

async function toBuffer(body: FileBody): Promise<Buffer> {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (body instanceof Uint8Array) return Buffer.from(body);
  return Buffer.from(await body.arrayBuffer());
}

/**
 * Write a file and return its key. `addRandomSuffix` keeps two uploads of
 * "invoice.pdf" from colliding, which is what the previous store did by default
 * for the same reason.
 */
export async function putFile(
  key: string,
  body: FileBody,
  opts: { addRandomSuffix?: boolean } = {},
): Promise<StoredFile> {
  const root = fileStorageRoot();
  if (!root) throw new Error("file storage is not configured (set FILE_STORAGE_DIR)");
  const finalKey = opts.addRandomSuffix ? withSuffix(key) : key;
  const full = resolveKey(root, finalKey);
  await mkdir(dirname(full), { recursive: true });
  const buf = await toBuffer(body);
  await writeFile(full, buf);
  return { key: finalKey, size: buf.length };
}

/** Read a file back, or null when storage is off or the key is unknown. */
export async function getFile(key: string): Promise<Buffer | null> {
  const root = fileStorageRoot();
  if (!root) return null;
  try {
    return await readFile(resolveKey(root, key));
  } catch {
    return null;
  }
}

/** Byte length without reading the file, or null if it is not there. */
export async function fileSize(key: string): Promise<number | null> {
  const root = fileStorageRoot();
  if (!root) return null;
  try {
    return (await stat(resolveKey(root, key))).size;
  } catch {
    return null;
  }
}

/** Delete a file. Missing is success — deletion is meant to be idempotent, and
 *  GDPR erasure calls it for rows whose file may already be gone. */
export async function deleteFile(key: string): Promise<void> {
  const root = fileStorageRoot();
  if (!root) return;
  try {
    await rm(resolveKey(root, key), { force: true });
  } catch {
    /* already gone, or never existed */
  }
}

/** Stable ETag for a stored file, so the download routes can be cached. */
export function etagFor(buf: Buffer): string {
  return `"${createHash("sha1").update(buf).digest("hex").slice(0, 16)}"`;
}
