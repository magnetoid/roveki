import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mintVoiceToken } from "./access-token";

const b64urlToJson = (seg: string) =>
  JSON.parse(Buffer.from(seg.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));

const INPUT = {
  accountSid: "AC00000000000000000000000000000000",
  apiKeySid: "SK11111111111111111111111111111111",
  apiKeySecret: "topsecret",
  twimlAppSid: "AP22222222222222222222222222222222",
  identity: "user-7",
  nowSeconds: 1_700_000_000,
  ttlSeconds: 3600,
};

test("mintVoiceToken emits a three-part JWT with the Twilio header", () => {
  const parts = mintVoiceToken(INPUT).split(".");
  assert.equal(parts.length, 3);
  const header = b64urlToJson(parts[0]);
  assert.equal(header.alg, "HS256");
  assert.equal(header.typ, "JWT");
  assert.equal(header.cty, "twilio-fpa;v=1");
});

test("mintVoiceToken carries the voice grant + timing claims", () => {
  const payload = b64urlToJson(mintVoiceToken(INPUT).split(".")[1]);
  assert.equal(payload.iss, INPUT.apiKeySid);
  assert.equal(payload.sub, INPUT.accountSid);
  assert.equal(payload.iat, INPUT.nowSeconds);
  assert.equal(payload.exp, INPUT.nowSeconds + INPUT.ttlSeconds);
  assert.equal(payload.grants.identity, "user-7");
  assert.equal(payload.grants.voice.outgoing.application_sid, INPUT.twimlAppSid);
  assert.equal(payload.grants.voice.incoming.allow, false);
});

test("mintVoiceToken signature verifies with the API key secret (HS256)", () => {
  const token = mintVoiceToken(INPUT);
  const [h, p, sig] = token.split(".");
  const expected = createHmac("sha256", INPUT.apiKeySecret)
    .update(`${h}.${p}`)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  assert.equal(sig, expected);
});

test("a wrong secret produces a different signature", () => {
  const good = mintVoiceToken(INPUT).split(".")[2];
  const bad = mintVoiceToken({ ...INPUT, apiKeySecret: "different" }).split(".")[2];
  assert.notEqual(good, bad);
});
