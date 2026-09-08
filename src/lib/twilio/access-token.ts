/**
 * Twilio Voice access token (JWT) for the browser Voice SDK. Minted server-side
 * from an API Key + secret (NOT the account auth token), scoped to a TwiML App
 * whose Voice URL points at /api/webhooks/voice/softphone. Pure + dependency-free
 * so it's unit-testable; the route reads credentials and calls this.
 *
 * Format follows Twilio's spec: HS256 JWT with `cty: "twilio-fpa;v=1"` and a
 * `grants.voice.outgoing.application_sid` claim.
 */
import { createHmac } from "node:crypto";

const b64url = (input: string | Buffer): string =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export interface VoiceTokenInput {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
  twimlAppSid: string;
  identity: string;
  ttlSeconds?: number;
  /** Injectable clock (seconds) for deterministic tests. */
  nowSeconds?: number;
}

/** Mint a Twilio Voice access token (JWT, HS256). */
export function mintVoiceToken(input: VoiceTokenInput): string {
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = input.ttlSeconds ?? 3600;
  const header = { typ: "JWT", alg: "HS256", cty: "twilio-fpa;v=1" };
  const payload = {
    jti: `${input.apiKeySid}-${now}`,
    iss: input.apiKeySid,
    sub: input.accountSid,
    iat: now,
    nbf: now,
    exp: now + ttl,
    grants: {
      identity: input.identity,
      voice: {
        outgoing: { application_sid: input.twimlAppSid },
        incoming: { allow: false },
      },
    },
  };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = createHmac("sha256", input.apiKeySecret).update(signingInput).digest();
  return `${signingInput}.${b64url(sig)}`;
}
