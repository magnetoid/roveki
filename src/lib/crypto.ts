/**
 * Symmetric encryption for secrets we must store in the DB (per-user mailbox
 * passwords, §email). Unlike the org `credentials` blob — which is admin-only and
 * excluded from backups — per-user mailbox creds are owned by individual users
 * and travel through more surfaces, so they are encrypted at rest with
 * AES-256-GCM keyed off AUTH_SECRET. Server-only (uses node:crypto).
 *
 * Format: `v2.<ivB64>.<tagB64>.<cipherB64>` (base64url parts). GCM gives us
 * authenticated encryption, so a tampered blob fails to decrypt rather than
 * yielding garbage.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const PREFIX = "v2";
/** The pre-rename format. Recognised only so it can be refused by name. */
const LEGACY_PREFIX = "v1";
const ALGO = "aes-256-gcm";
// Fixed application salt — the secret (AUTH_SECRET) is the real key material; the
// salt only needs to be stable so the derived key is reproducible across boots.
//
// v2 because v1's salt carried the pre-rename brand. Changing a salt changes the
// derived key, so every v1 ciphertext becomes unreadable — which was safe to do
// here only because there were none. Production and the local database both held
// zero mailbox passwords, MFA secrets, calendar tokens and backup archives when
// this changed, verified by counting them rather than assuming.
//
// A v1 token is therefore refused by prefix with an instruction, not left to
// fail as a GCM auth error: the only way one can now exist is a database that
// count did not cover, and "re-enter the password" is a far more useful thing
// to read than "unable to authenticate data".
const SALT = "roveki:secret:v2";

let cachedKey: Buffer | null = null;
let cachedFor: string | null = null;

function cryptoSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (s) return s;
  // Mirror lib/auth: the dev fallback is publicly known, so never accept it in
  // production — encrypting mailbox passwords under a known key is no protection.
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    throw new Error("AUTH_SECRET is not set — refusing to encrypt/decrypt secrets in production.");
  }
  return "roveki-dev-secret-change-me";
}

function key(): Buffer {
  const secret = cryptoSecret();
  if (cachedKey && cachedFor === secret) return cachedKey;
  cachedKey = scryptSync(secret, SALT, 32);
  cachedFor = secret;
  return cachedKey;
}

/** Encrypt a UTF-8 string into a self-describing `v1.iv.tag.cipher` token. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

/** Decrypt a token from `encryptSecret`. Throws on tamper/format/key mismatch. */
export function decryptSecret(token: string): string {
  const parts = token.split(".");
  if (parts.length === 4 && parts[0] === LEGACY_PREFIX) {
    throw new Error(
      "This secret was encrypted under the previous key salt and can no longer be read — re-enter it in Settings.",
    );
  }
  if (parts.length !== 4 || parts[0] !== PREFIX) throw new Error("bad ciphertext format");
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(ALGO, key(), Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
}

/* ------------------- binary archive encryption (backups) ------------------ */
// Backup archives are large binary buffers, so they use a raw framed format
// rather than the base64 string token above. A 6-byte magic header lets readers
// auto-detect an encrypted archive vs a plaintext gzip (magic 0x1f 0x8b), so
// archives written BEFORE encryption existed stay restorable forever.
//
// Keyed off AUTH_SECRET like the token helpers — the SAME caveat applies, and it
// matters more here: rotating AUTH_SECRET makes previously-encrypted archives
// undecryptable, so preserve it (Neon PITR remains the primary rollback either way).
const ARCHIVE_MAGIC = Buffer.from("RVKI1\0"); // 6 bytes; never a valid gzip prefix
/** The magic written before the rename. Detected so such an archive is reported
 *  as encrypted-but-unreadable rather than handed to gunzip as if it were plain. */
const LEGACY_ARCHIVE_MAGIC = Buffer.from("DENC1\0");

function hasMagic(buf: Buffer, magic: Buffer): boolean {
  return buf.length >= magic.length && buf.subarray(0, magic.length).equals(magic);
}

/** Whether a real key is configured, so backup archives can be encrypted. */
export function backupEncryptionAvailable(): boolean {
  if (process.env.AUTH_SECRET) return true;
  // The dev fallback key is fine locally but is public — never "available" in prod.
  return process.env.NODE_ENV !== "production" && !process.env.VERCEL;
}

/** True if `buf` was produced by `encryptBytes` (vs a plaintext gzip archive).
 *  Pre-rename archives count: they are encrypted, just not with this key. */
export function isEncryptedArchive(buf: Buffer): boolean {
  return hasMagic(buf, ARCHIVE_MAGIC) || hasMagic(buf, LEGACY_ARCHIVE_MAGIC);
}

/** Encrypt archive bytes → `MAGIC(6) || iv(12) || tag(16) || ciphertext` (AES-256-GCM). */
export function encryptBytes(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([ARCHIVE_MAGIC, iv, tag, enc]);
}

/** Decrypt bytes from `encryptBytes`. Throws on tamper/format/key mismatch (GCM auth). */
export function decryptBytes(buf: Buffer): Buffer {
  if (hasMagic(buf, LEGACY_ARCHIVE_MAGIC)) {
    throw new Error(
      "This archive was encrypted under the previous key salt and can no longer be read — restore from Neon PITR instead.",
    );
  }
  if (!isEncryptedArchive(buf)) throw new Error("not an encrypted archive");
  const iv = buf.subarray(6, 18);
  const tag = buf.subarray(18, 34);
  const data = buf.subarray(34);
  const decipher = createDecipheriv(ALGO, key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}
