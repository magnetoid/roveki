import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession, verifySession, secretsMatch } from "./auth";

test("session round-trips userId, role, sessionVersion and mfaEnrolled", async () => {
  const token = await createSession({ userId: 42, role: "manager", sessionVersion: 3, mfaEnrolled: true });
  assert.deepEqual(await verifySession(token), { userId: 42, role: "manager", sessionVersion: 3, mfaEnrolled: true });
});

test("mfaEnrolled defaults to false when not minted with it", async () => {
  const token = await createSession({ userId: 7, role: "sales", sessionVersion: 0 });
  assert.equal((await verifySession(token))?.mfaEnrolled, false);
});

test("sessionVersion 0 round-trips (the default)", async () => {
  const token = await createSession({ userId: 1, role: "admin", sessionVersion: 0 });
  assert.equal((await verifySession(token))?.sessionVersion, 0);
});

test("a tampered signature is rejected", async () => {
  const token = await createSession({ userId: 1, role: "sales", sessionVersion: 0 });
  const flipped = token.slice(0, -1) + (token.at(-1) === "A" ? "B" : "A");
  assert.equal(await verifySession(flipped), null);
});

test("a forged body (role escalation) fails the signature check", async () => {
  const token = await createSession({ userId: 1, role: "sales", sessionVersion: 0 });
  const sig = token.slice(token.lastIndexOf(".") + 1);
  // Keep the valid signature but swap the body to claim admin — must not verify.
  const forgedBody = Buffer.from("1|admin|9999999999|0").toString("base64url");
  assert.equal(await verifySession(`${forgedBody}.${sig}`), null);
});

test("expired tokens are rejected", async () => {
  // A correctly-signed but already-expired token still fails on the exp check.
  const sig = (await createSession({ userId: 1, role: "sales", sessionVersion: 0 })).split(".")[1];
  const expiredBody = Buffer.from("1|sales|1|0").toString("base64url");
  assert.equal(await verifySession(`${expiredBody}.${sig}`), null);
});

test("null / malformed tokens return null", async () => {
  assert.equal(await verifySession(undefined), null);
  assert.equal(await verifySession("garbage"), null);
  assert.equal(await verifySession("a.b"), null);
});

test("secretsMatch is false when either side is missing", () => {
  assert.equal(secretsMatch(undefined, "x"), false);
  assert.equal(secretsMatch("x", undefined), false);
  assert.equal(secretsMatch("abc", "abc"), true);
  assert.equal(secretsMatch("abc", "abd"), false);
});
