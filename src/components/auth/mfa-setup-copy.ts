/**
 * Wording for the forced two-factor enrolment gate.
 *
 * Three steps, three different things to say, and the order matters: the gate
 * exists because the workspace policy blocks everything until enrolment
 * completes, so each step has to state what it wants and what happens next
 * (ADR 0011). Kept pure and tested for the same reason /login's copy is —
 * this screen is only ever seen by someone who is already locked out, which is
 * the worst moment to discover a sentence is wrong.
 *
 * Pure module: no imports, no I/O, no React.
 */

/** Which step of enrolment the gate is showing. */
export type MfaSetupStep = "start" | "key" | "recovery";

export interface MfaSetupCopy {
  title: string;
  description: string;
}

/** Digits in the confirmation code — same TOTP length the login step uses. */
export const MFA_SETUP_CODE_LENGTH = 6;

export function mfaSetupCopy(step: MfaSetupStep): MfaSetupCopy {
  if (step === "recovery") {
    return {
      title: "Save your recovery codes",
      description:
        "Each code signs you in once if you lose your authenticator. This is the only time they are shown.",
    };
  }
  if (step === "key") {
    return {
      title: "Add the key to your app",
      description: `Put this key into an authenticator app, then enter the ${MFA_SETUP_CODE_LENGTH}-digit code it shows.`,
    };
  }
  return {
    title: "Set up two-factor",
    description: "This workspace requires two-factor authentication. Nothing else opens until it is switched on.",
  };
}

/** The step the gate is on, from what it has fetched so far. */
export function mfaSetupStep(input: { hasKey: boolean; hasRecoveryCodes: boolean }): MfaSetupStep {
  if (input.hasRecoveryCodes) return "recovery";
  return input.hasKey ? "key" : "start";
}
