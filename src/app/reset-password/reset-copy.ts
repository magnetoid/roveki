/**
 * The reset-password screen's wording and its one piece of client-side
 * validation, kept together and unit-tested for the same reason /login's copy
 * is (ADR 0016): the sentences are conditional, and the conditions are what
 * actually go wrong.
 *
 * `passwordProblem` is here rather than inline in the form because it is the
 * only rule the user meets before the server sees the password, and an
 * off-by-one in it either blocks a valid password or lets a too-short one make
 * a pointless round trip. The server remains the authority — this is a courtesy
 * check, not a gate.
 *
 * Pure module: no imports, no I/O, no React.
 */

/** Minimum password length, mirrored from the reset endpoint's own rule. */
export const MIN_PASSWORD = 8;

export type ResetStage = "no-token" | "form" | "done";

export interface ResetCopy {
  title: string;
  description: string;
}

export function resetStageCopy(stage: ResetStage): ResetCopy {
  if (stage === "no-token") {
    return {
      title: "This link won't work",
      description: "Reset links expire after 1 hour and can only be used once. Ask for a fresh one from the sign-in screen.",
    };
  }
  if (stage === "done") {
    return { title: "Password updated", description: "Taking you in…" };
  }
  return {
    title: "Choose a new password",
    description: `At least ${MIN_PASSWORD} characters. Setting it signs you in on this device.`,
  };
}

/** What is wrong with the pair the user typed, or null when nothing is. */
export function passwordProblem(password: string, confirm: string, minLength = MIN_PASSWORD): string | null {
  if (password.length < minLength) return `Password must be at least ${minLength} characters.`;
  if (password !== confirm) return "Passwords don't match.";
  return null;
}
