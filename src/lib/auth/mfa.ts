/**
 * Two-factor auth orchestration on top of lib/totp (codes) + lib/crypto (secret
 * at rest). The TOTP secret is AES-GCM encrypted; recovery codes are stored as
 * sha256 hashes and consumed single-use. Server-only.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { generateTotpSecret, verifyTotp } from "@/lib/auth/totp";
import { getUserById } from "@/lib/auth/users";

const RECOVERY_COUNT = 10;

function hashCode(code: string): string {
  return createHash("sha256").update(code.replace(/[\s-]/g, "").toLowerCase()).digest("hex");
}

/** Human-friendly one-time code like "a1b2-c3d4-e5f6". */
function newRecoveryCode(): string {
  const hex = randomBytes(6).toString("hex");
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

/** Begin enrollment: store a fresh encrypted secret but keep MFA DISABLED until
 * the first code is confirmed. Returns the plaintext secret for the QR/URI. */
export async function startMfaSetup(userId: number): Promise<string> {
  const secret = generateTotpSecret();
  const db = await getDb();
  await db
    .update(users)
    .set({ mfaSecret: encryptSecret(secret), mfaEnabled: false, mfaRecoveryCodes: null, updatedAt: new Date() })
    .where(eq(users.id, userId));
  return secret;
}

async function getMfaSecret(userId: number): Promise<string | null> {
  const u = await getUserById(userId);
  if (!u?.mfaSecret) return null;
  try {
    return decryptSecret(u.mfaSecret);
  } catch {
    return null;
  }
}

/** Confirm the setup code and switch MFA on. Returns recovery codes (shown once).
 * Bumps sessionVersion so every OTHER session for this user is invalidated — a
 * device still holding a pre-enrollment cookie (mfaEnrolled=false) is forced to
 * re-login rather than being trusted at the edge (avoids a stale-claim redirect
 * loop under a "required" policy). The caller re-mints THIS session's cookie. */
export async function enableMfa(userId: number, code: string): Promise<string[] | null> {
  const secret = await getMfaSecret(userId);
  if (!secret || !verifyTotp(secret, code)) return null;
  const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
  const db = await getDb();
  await db
    .update(users)
    .set({
      mfaEnabled: true,
      mfaRecoveryCodes: codes.map(hashCode),
      sessionVersion: sql`${users.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
  return codes;
}

/** Login-time check: true if `code` is a valid current TOTP for this user. */
export async function verifyMfaCode(userId: number, code: string): Promise<boolean> {
  const secret = await getMfaSecret(userId);
  return secret ? verifyTotp(secret, code) : false;
}

/**
 * Consume a single-use recovery code (removed on match).
 *
 * ATOMIC single-statement claim, mirroring consumeResetToken in lib/password-reset:
 * remove the hash ONLY if the stored array still contains it, and let the row count
 * decide the winner. The previous SELECT-then-write-the-whole-array version broke the
 * single-use contract two ways: with the SAME code, two concurrent requests both
 * passed the membership test and both returned true (one code authenticating twice);
 * with DIFFERENT codes, the second write — built from a snapshot taken before the
 * first landed — RESURRECTED the code the first had just consumed, permanently.
 * Under READ COMMITTED the loser re-evaluates this WHERE against the updated row,
 * no longer finds the hash, and updates zero rows.
 */
export async function consumeRecoveryCode(userId: number, code: string): Promise<boolean> {
  if (!code.trim()) return false;
  const h = hashCode(code);
  const db = await getDb();
  const rows = await db
    .update(users)
    // `jsonb - text` removes a matching string element from the array.
    .set({ mfaRecoveryCodes: sql`${users.mfaRecoveryCodes} - ${h}::text`, updatedAt: new Date() })
    .where(and(eq(users.id, userId), sql`${users.mfaRecoveryCodes} @> ${JSON.stringify([h])}::jsonb`))
    .returning({ id: users.id });
  return rows.length > 0;
}

/** Turn MFA off and wipe its secret + recovery codes. */
export async function disableMfa(userId: number): Promise<void> {
  const db = await getDb();
  await db
    .update(users)
    .set({ mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: null, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

/** Fresh recovery codes for an already-enabled account (invalidates the old set). */
export async function regenerateRecoveryCodes(userId: number): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
  const db = await getDb();
  await db
    .update(users)
    .set({ mfaRecoveryCodes: codes.map(hashCode), updatedAt: new Date() })
    .where(eq(users.id, userId));
  return codes;
}
