import test from "node:test";
import assert from "node:assert/strict";
import { MFA_SETUP_CODE_LENGTH, mfaSetupCopy, mfaSetupStep } from "./mfa-setup-copy";

test("the first step says why the gate is there at all", () => {
  const c = mfaSetupCopy("start");
  assert.equal(c.title, "Set up two-factor");
  assert.match(c.description, /workspace requires two-factor/);
  assert.match(c.description, /Nothing else opens/);
});

test("the key step names the code length it is about to ask for", () => {
  assert.equal(MFA_SETUP_CODE_LENGTH, 6);
  assert.equal(
    mfaSetupCopy("key").description,
    "Put this key into an authenticator app, then enter the 6-digit code it shows.",
  );
});

test("the recovery step warns that this is the only showing", () => {
  const c = mfaSetupCopy("recovery");
  assert.equal(c.title, "Save your recovery codes");
  assert.match(c.description, /only time they are shown/);
});

test("recovery codes outrank the key — once they exist, enrolment is done", () => {
  assert.equal(mfaSetupStep({ hasKey: false, hasRecoveryCodes: false }), "start");
  assert.equal(mfaSetupStep({ hasKey: true, hasRecoveryCodes: false }), "key");
  assert.equal(mfaSetupStep({ hasKey: true, hasRecoveryCodes: true }), "recovery");
});
