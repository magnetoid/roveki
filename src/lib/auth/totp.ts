/**
 * TOTP (RFC 6238, SHA-1, 6 digits, 30s) implemented on node:crypto — no external
 * dependency, matching the rest of the auth stack. Secrets are base32 (RFC 4648)
 * so any authenticator app (Google Authenticator, 1Password, Authy…) can hold
 * them. Server-only.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;

/** RFC 4648 base32 (no padding). */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/=+$/, "")) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue; // skip spaces/hyphens users may paste
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** New random base32 TOTP secret (160 bits, per RFC 6238 §5.1 recommendation). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

function hotp(secret: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const mac = createHmac("sha1", secret).update(buf).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[offset] & 0x7f) << 24) |
    ((mac[offset + 1] & 0xff) << 16) |
    ((mac[offset + 2] & 0xff) << 8) |
    (mac[offset + 3] & 0xff);
  return (bin % 10 ** DIGITS).toString().padStart(DIGITS, "0");
}

/** Verify a 6-digit code, allowing ±`window` 30s steps for clock drift. */
export function verifyTotp(secretBase32: string, code: string, atMs: number = Date.now(), window = 1): boolean {
  const normalized = String(code).replace(/\D/g, "");
  if (normalized.length !== DIGITS) return false;
  const secret = base32Decode(secretBase32);
  if (secret.length === 0) return false;
  const counter = Math.floor(atMs / 1000 / STEP_SECONDS);
  const wanted = Buffer.from(normalized);
  for (let w = -window; w <= window; w++) {
    const c = counter + w;
    if (c < 0) continue; // only reachable in tests near the epoch; real clocks never do
    if (timingSafeEqual(Buffer.from(hotp(secret, c)), wanted)) return true;
  }
  return false;
}

/** otpauth:// URI for QR scanning or manual key entry in an authenticator app. */
export function otpauthUri(secretBase32: string, account: string, issuer = "Roveki CRM"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret: secretBase32, issuer, algorithm: "SHA1", digits: String(DIGITS), period: String(STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}
