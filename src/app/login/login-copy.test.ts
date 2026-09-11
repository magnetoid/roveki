import test from "node:test";
import assert from "node:assert/strict";
import {
  MFA_CODE_LENGTH,
  canSubmitCode,
  forgotStageCopy,
  mfaFooterCopy,
  mfaStageCopy,
  passwordStageCopy,
} from "./login-copy";

test("the password card tells a stranger how to get an account", () => {
  const c = passwordStageCopy();
  assert.equal(c.title, "Sign in");
  assert.equal(c.description, "Accounts are invite-only — ask an admin if you need one.");
});

test("the workspace policy is only named when the server said the policy forced it", () => {
  const policy = mfaStageCopy({ reason: "policy", mode: "otp" });
  assert.equal(
    policy.description,
    "This workspace requires two-factor authentication. Enter the 6-digit code from your authenticator app.",
  );

  const account = mfaStageCopy({ reason: "account", mode: "otp" });
  assert.equal(
    account.description,
    "Two-factor is switched on for your account. Enter the 6-digit code from your authenticator app.",
  );
  assert.doesNotMatch(account.description, /workspace/);
});

test("arriving by redirect with no reason ships only the always-true sentence", () => {
  const c = mfaStageCopy({ reason: null, mode: "otp" });
  assert.equal(c.title, "Two-factor code");
  assert.equal(c.description, "Enter the 6-digit code from your authenticator app.");
  assert.doesNotMatch(c.description, /workspace|account/);
});

test("recovery mode renames the card and says each code is single-use", () => {
  const c = mfaStageCopy({ reason: null, mode: "recovery" });
  assert.equal(c.title, "Recovery code");
  assert.equal(c.description, "Enter one of the codes you saved when you set two-factor up. Each one works once.");
});

test("the footer offers the other credential, whichever one you are on", () => {
  assert.deepEqual(mfaFooterCopy("otp"), { prompt: "Lost your device?", action: "Use a recovery code" });
  assert.deepEqual(mfaFooterCopy("recovery"), {
    prompt: "Got your authenticator back?",
    action: "Use a 6-digit code",
  });
});

test("the reset acknowledgement never confirms that the address is registered", () => {
  const sent = forgotStageCopy(true);
  assert.equal(sent.title, "Check your email");
  assert.match(sent.description, /^If an account exists for that email/);
  assert.equal(
    sent.description,
    "If an account exists for that email, we've sent a link to reset your password. It expires in 1 hour.",
  );

  const asking = forgotStageCopy(false);
  assert.equal(asking.title, "Reset your password");
  assert.match(asking.description, /expires in 1 hour/);
});

test("a TOTP must be complete; a recovery code only has to be non-blank", () => {
  assert.equal(MFA_CODE_LENGTH, 6);
  assert.equal(canSubmitCode("", "otp"), false);
  assert.equal(canSubmitCode("47281", "otp"), false);
  assert.equal(canSubmitCode("472819", "otp"), true);

  assert.equal(canSubmitCode("", "recovery"), false);
  assert.equal(canSubmitCode("   ", "recovery"), false);
  assert.equal(canSubmitCode("a1b2-c3d4-e5f6", "recovery"), true);
});
