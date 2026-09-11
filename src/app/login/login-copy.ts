/**
 * The sign-in screen's wording — computed, not typed into JSX.
 *
 * ADR 0016 says narrated prose is derived from what the app actually knows, and
 * every sentence on this card is conditional on something: whether the
 * two-factor step was forced by the workspace policy or by the account's own
 * enrolment, whether the user is entering a TOTP or a recovery code, and
 * whether the reset email has been requested yet. Keeping all of it here means
 * the conditions are unit-tested instead of being re-derived inline on a screen
 * nobody exercises until they are locked out of it.
 *
 * Two rules the wording encodes, both load-bearing:
 *  - The reset acknowledgement is deliberately non-committal. It must never
 *    confirm that an address is registered — that is an account-enumeration
 *    oracle for anyone who can reach /login.
 *  - The "this workspace requires…" clause is only said when the server told us
 *    the POLICY forced the step. An unauthenticated visitor is never told the
 *    workspace's 2FA posture, and a guess dressed as a fact is worse than the
 *    always-true sentence on its own.
 *
 * Pure module: no imports, no I/O, no React.
 */

/** Why the two-factor step appeared, as reported by POST /api/auth/login.
 *  `null` when we arrived by redirect (?mfa=1) and were told nothing. */
export type MfaReason = "policy" | "account" | null;

/** Which credential the code field is collecting. */
export type CodeMode = "otp" | "recovery";

export interface StageCopy {
  /** The card's H1. */
  title: string;
  /** The sub-copy under it. Never empty — a heading with no explanation is the
   *  failure mode on a screen that has no numbers to explain itself with. */
  description: string;
}

/** Digits in a TOTP code (RFC 6238 default, and what `lib/auth/totp` issues). */
export const MFA_CODE_LENGTH = 6;

/**
 * The password card. The invite-only line is not marketing: there is no
 * self-signup route in the app — accounts exist only because an admin created
 * one — so a stranger who reaches this screen is told what to actually do.
 */
export function passwordStageCopy(): StageCopy {
  return {
    title: "Sign in",
    description: "Accounts are invite-only — ask an admin if you need one.",
  };
}

/** The two-factor card, in whichever of its four shapes applies. */
export function mfaStageCopy({ reason, mode }: { reason: MfaReason; mode: CodeMode }): StageCopy {
  const why =
    reason === "policy"
      ? "This workspace requires two-factor authentication. "
      : reason === "account"
        ? "Two-factor is switched on for your account. "
        : "";
  if (mode === "recovery") {
    return {
      title: "Recovery code",
      description: `${why}Enter one of the codes you saved when you set two-factor up. Each one works once.`,
    };
  }
  return {
    title: "Two-factor code",
    description: `${why}Enter the ${MFA_CODE_LENGTH}-digit code from your authenticator app.`,
  };
}

/** The escape hatch under the Verify button, in both directions. */
export function mfaFooterCopy(mode: CodeMode): { prompt: string; action: string } {
  return mode === "recovery"
    ? { prompt: "Got your authenticator back?", action: `Use a ${MFA_CODE_LENGTH}-digit code` }
    : { prompt: "Lost your device?", action: "Use a recovery code" };
}

/**
 * The forgot-password card. `sent` swaps it to the acknowledgement, which says
 * "if an account exists" on purpose and must stay that way.
 */
export function forgotStageCopy(sent: boolean): StageCopy {
  return sent
    ? {
        title: "Check your email",
        description:
          "If an account exists for that email, we've sent a link to reset your password. It expires in 1 hour.",
      }
    : {
        title: "Reset your password",
        description: "We'll email you a link to choose a new one. The link expires in 1 hour.",
      };
}

/** Whether the entered credential is long enough to be worth POSTing. Recovery
 *  codes have no fixed length once dashes and spacing are allowed for, so all
 *  we can honestly require there is "not blank". */
export function canSubmitCode(code: string, mode: CodeMode): boolean {
  return mode === "recovery" ? code.trim().length > 0 : code.length === MFA_CODE_LENGTH;
}
