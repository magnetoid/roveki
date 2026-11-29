/**
 * Janus's key to its own door (/api/janus/mcp).
 *
 * Separate from the staff MCP keys, and stricter than them: those are kept in
 * plain text so a person can reveal theirs again; this one opens every tool, so
 * only its SHA-256 hash is stored and the plain key is returned once, at
 * generation. Lose it and you generate another — which replaces it outright.
 *
 * SHA-256 without a salt is the right tool here, not a shortcut: the key is 192
 * random bits, so there is nothing to brute-force or look up in a table. A slow
 * password hash would only make every tool call slower.
 */
import { createHash, randomBytes } from "node:crypto";
import { mergeCredentials, readStored } from "@/lib/settings";
import { secretsMatch } from "@/lib/auth/auth";

const PREFIX = "janus_";
const SHAPE = /^janus_[0-9a-f]{48}$/;

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

interface StoredJanusKey {
  janusKeyHash?: string;
  janusKeyCreatedAt?: string;
  janusKeyLastUsedAt?: string;
}

/** Create a new key, replacing any existing one. The return value is the only
 * time the plain key exists outside Janus's own configuration. */
export async function generateJanusKey(): Promise<string> {
  const key = PREFIX + randomBytes(24).toString("hex");
  await mergeCredentials({ janusKeyHash: hash(key), janusKeyCreatedAt: new Date().toISOString() }, ["janusKeyLastUsedAt"]);
  return key;
}

export async function revokeJanusKey(): Promise<void> {
  await mergeCredentials({}, ["janusKeyHash", "janusKeyCreatedAt", "janusKeyLastUsedAt"]);
}

/** Constant-time check of a presented bearer token against the stored hash. */
export async function verifyJanusKey(presented: string | null | undefined): Promise<boolean> {
  // Shape first: a token that is not even a Janus key is refused without a
  // settings read, and never reaches the comparison.
  if (!presented || !SHAPE.test(presented)) return false;
  const stored = ((await readStored()) as StoredJanusKey).janusKeyHash;
  return secretsMatch(hash(presented), stored);
}

export async function janusKeyStatus(): Promise<{ configured: boolean; createdAt: string | null; lastUsedAt: string | null }> {
  const s = (await readStored()) as StoredJanusKey;
  return { configured: Boolean(s.janusKeyHash), createdAt: s.janusKeyCreatedAt ?? null, lastUsedAt: s.janusKeyLastUsedAt ?? null };
}

/** "Is Janus connected?" — stamped at most once a minute so a busy run does not
 * rewrite the settings row on every call. Best-effort. */
let lastStamp = 0;
export async function stampJanusKeyUsed(): Promise<void> {
  const now = Date.now();
  if (now - lastStamp < 60_000) return;
  lastStamp = now;
  try {
    await mergeCredentials({ janusKeyLastUsedAt: new Date(now).toISOString() });
  } catch {
    /* a missed stamp is not worth failing a tool call for */
  }
}
