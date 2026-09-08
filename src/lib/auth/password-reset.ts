/**
 * Password-reset tokens (server-only). A raw token is a 256-bit random string
 * that travels ONLY in the emailed link; the DB stores its SHA-256, so a database
 * read can't reconstruct a working link. Tokens are single-use (consumed
 * atomically) and expire after RESET_TOKEN_TTL_MS.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { passwordResetTokens } from "@/db/schema";

export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/**
 * Mint a reset token for a user. Invalidates the user's earlier unused tokens
 * (only the latest link should work), stores the hash, and returns the RAW token
 * for the emailed link. Caller must not persist the raw value.
 */
export async function createResetToken(userId: number, requestedIp: string | null): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  const db = await getDb();
  // Burn any still-valid links for this user so only the newest is usable.
  await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
  await db.insert(passwordResetTokens).values({
    userId,
    tokenHash: hashToken(raw),
    expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
    requestedIp,
  });
  return raw;
}

/**
 * Atomically consume a raw token: marks it used ONLY if it exists, is unused and
 * unexpired — so a link works exactly once and a concurrent double-submit can't
 * both win. Returns the userId on success, else null. Constant-time hash compare
 * is inherent (lookup is by the full sha256, indexed uniquely).
 */
export async function consumeResetToken(raw: string): Promise<number | null> {
  if (!raw) return null;
  const db = await getDb();
  const rows = await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(passwordResetTokens.tokenHash, hashToken(raw)),
        isNull(passwordResetTokens.usedAt),
        sql`${passwordResetTokens.expiresAt} > now()`,
      ),
    )
    .returning({ userId: passwordResetTokens.userId });
  return rows[0]?.userId ?? null;
}
