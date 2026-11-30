"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SignInWithGoogle } from "@/components/sign-in-with-google";
import { Input } from "@/components/ui/input";
import {
  AUTH_CTA,
  AUTH_FIELD,
  AUTH_LINK,
  AuthCard,
  AuthDivider,
  AuthError,
  AuthField,
} from "@/components/auth/auth-card";
import { CodeInput } from "@/components/auth/code-input";
import { cn } from "@/lib/utils";
import { TurnstileWidget } from "./turnstile-widget";
import {
  canSubmitCode,
  forgotStageCopy,
  mfaFooterCopy,
  mfaStageCopy,
  passwordStageCopy,
  type CodeMode,
  type MfaReason,
} from "./login-copy";

/**
 * The sign-in card — one card at a time, three stages deep.
 *
 * The artboard draws two cards side by side; they are two STATES of this one
 * screen (password, then two-factor), not two panes. The third stage, forgot
 * password, is drawn only as a link but is kept in place: it is the sole caller
 * of POST /api/auth/forgot and the only way into /reset-password.
 *
 * Every sentence on the card comes from ./login-copy, which is unit-tested —
 * the reset acknowledgement in particular must stay non-enumerating, and the
 * "this workspace requires…" clause must only be said when the server told us
 * the policy (not the account's own enrolment) forced the step.
 */
export function LoginForm({
  turnstileSiteKey,
  googleEnabled = false,
  displayName,
  brandLogo = null,
  brandLogoDark = null,
  initialStage = "password",
  initialError = null,
}: {
  turnstileSiteKey: string | null;
  /** The workspace Google OAuth app is verified working — show "Sign in with Google". */
  googleEnabled?: boolean;
  /** White-label brand name, already resolved against APP_NAME on the server.
   *  Resolved there because `@/lib/brand` reaches the database driver, which
   *  must never be pulled into this client bundle. */
  displayName: string;
  brandLogo?: string | null;
  brandLogoDark?: string | null;
  /** Start on the MFA step (Google sign-in and a completed password reset both
   *  redirect here with ?mfa=1 for enrolled users). */
  initialStage?: "password" | "mfa";
  initialError?: string | null;
}) {
  const router = useRouter();
  const [stage, setStage] = useState<"password" | "mfa" | "forgot">(initialStage);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  // Which credential the two-factor step is collecting. Recovery codes are
  // redeemed by the SAME endpoint, so this changes the field's shape, not the
  // destination.
  const [codeMode, setCodeMode] = useState<CodeMode>("otp");
  // Why the two-factor step appeared, as reported by POST /api/auth/login.
  // Stays null when we arrived by redirect, and the copy then omits the clause.
  const [mfaReason, setMfaReason] = useState<MfaReason>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  // Turnstile: the solved token, plus a counter used as the widget's React key so
  // we can remount it for a fresh (single-use) token after a failed attempt.
  const needsTurnstile = Boolean(turnstileSiteKey);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [widgetNonce, setWidgetNonce] = useState(0);

  const onToken = useCallback((token: string) => setTurnstileToken(token), []);
  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    setWidgetNonce((n) => n + 1);
  }, []);

  const brand = { name: displayName, logo: brandLogo, logoDark: brandLogoDark };

  // Read the post-login target from the URL written by the proxy. Only allow
  // same-origin absolute paths — reject protocol-relative ("//evil.com") and
  // backslash forms that would otherwise navigate off-site after sign-in.
  function completeLogin() {
    const next = new URLSearchParams(window.location.search).get("next");
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
    router.replace(safeNext);
    router.refresh();
  }

  function backToSignIn() {
    setStage("password");
    setError(null);
    setCode("");
    setCodeMode("otp");
    setForgotSent(false);
  }

  async function onPassword(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, turnstileToken }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        mfaRequired?: boolean;
        mfaReason?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Sign in failed.");
        setLoading(false);
        // The Turnstile token is single-use — get a fresh one for the retry.
        if (needsTurnstile) resetTurnstile();
        return;
      }
      if (data.mfaRequired) {
        setStage("mfa");
        setCode("");
        setCodeMode("otp");
        setMfaReason(data.mfaReason === "policy" || data.mfaReason === "account" ? data.mfaReason : null);
        setLoading(false);
        return;
      }
      completeLogin();
    } catch {
      setError("Network error — please try again.");
      setLoading(false);
      if (needsTurnstile) resetTurnstile();
    }
  }

  async function onForgot(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Couldn't send the reset link.");
        setLoading(false);
        return;
      }
      // Generic acknowledgement — never reveals whether the email is registered.
      setForgotSent(true);
      setLoading(false);
    } catch {
      setError("Network error — please try again.");
      setLoading(false);
    }
  }

  /** Shared by the Verify button and by the sixth box filling itself. */
  async function submitMfa(value: string) {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: value.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Verification failed.");
        setLoading(false);
        return;
      }
      completeLogin();
    } catch {
      setError("Network error — please try again.");
      setLoading(false);
    }
  }

  if (stage === "mfa") {
    const copy = mfaStageCopy({ reason: mfaReason, mode: codeMode });
    const footer = mfaFooterCopy(codeMode);
    return (
      <AuthCard
        brand={brand}
        title={copy.title}
        description={copy.description}
        footer={
          <>
            <p>
              {footer.prompt}{" "}
              <Button
                type="button"
                variant="link"
                size="xs"
                onClick={() => {
                  // Same endpoint, different credential — nothing navigates.
                  setCodeMode((m) => (m === "otp" ? "recovery" : "otp"));
                  setCode("");
                  setError(null);
                }}
                className="h-auto p-0 text-foreground underline underline-offset-2 hover:no-underline"
              >
                {footer.action}
              </Button>
            </p>
            {/* The artboard drops this. Without it, anyone who mistyped their
                email is stranded on a card that cannot help them. */}
            <Button type="button" variant="link" size="xs" onClick={backToSignIn} className={cn(AUTH_LINK, "mt-2 h-auto p-0")}>
              Back to sign in
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitMfa(code);
          }}
          className="flex flex-col gap-4"
        >
          <CodeInput
            id="code"
            mode={codeMode}
            value={code}
            onChange={setCode}
            onComplete={(v) => void submitMfa(v)}
            disabled={loading}
            autoFocus
            aria-label={codeMode === "recovery" ? "Recovery code" : "Six-digit verification code"}
          />
          <AuthError>{error}</AuthError>
          <Button type="submit" disabled={loading || !canSubmitCode(code, codeMode)} className={AUTH_CTA}>
            {loading ? "Verifying…" : "Verify"}
          </Button>
        </form>
      </AuthCard>
    );
  }

  if (stage === "forgot") {
    const copy = forgotStageCopy(forgotSent);
    return (
      <AuthCard
        brand={brand}
        title={copy.title}
        description={copy.description}
        footer={
          <Button type="button" variant="link" size="xs" onClick={backToSignIn} className={cn(AUTH_LINK, "h-auto p-0")}>
            Back to sign in
          </Button>
        }
      >
        {forgotSent ? null : (
          <form onSubmit={onForgot} className="flex flex-col gap-2.5">
            <AuthField id="forgot-email" label="Email">
              <Input
                id="forgot-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoFocus
                required
                className={AUTH_FIELD}
              />
            </AuthField>
            <AuthError>{error}</AuthError>
            <Button type="submit" disabled={loading || !email} className={AUTH_CTA}>
              {loading ? "Sending…" : "Email me a reset link"}
            </Button>
          </form>
        )}
      </AuthCard>
    );
  }

  const copy = passwordStageCopy();
  return (
    <AuthCard
      brand={brand}
      title={copy.title}
      description={copy.description}
      footer={
        <Button
          type="button"
          variant="link"
          size="xs"
          onClick={() => {
            setStage("forgot");
            setError(null);
            setForgotSent(false);
          }}
          className={cn(AUTH_LINK, "h-auto p-0")}
        >
          Forgot password?
        </Button>
      }
    >
      <form onSubmit={onPassword} className="flex flex-col gap-2.5">
        <AuthField id="email" label="Email">
          <Input
            id="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
            required
            className={AUTH_FIELD}
          />
        </AuthField>
        <AuthField id="password" label="Password">
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className={AUTH_FIELD}
          />
        </AuthField>
        {/* Only rendered when Turnstile is actually configured. The artboard's
            dashed "appears when configured" box is an annotation, not UI — and
            `configured` also needs a production target, so it is legitimately
            absent in dev and preview. The nonce key forces a fresh, single-use
            token after a failed attempt. */}
        {turnstileSiteKey ? (
          <TurnstileWidget key={widgetNonce} siteKey={turnstileSiteKey} onToken={onToken} onError={resetTurnstile} />
        ) : null}
        <AuthError>{error}</AuthError>
        <Button type="submit" disabled={loading || (needsTurnstile && !turnstileToken)} className={AUTH_CTA}>
          {loading ? "Signing in…" : "Continue"}
        </Button>
      </form>
      {googleEnabled ? (
        <div className="mt-2.5 flex flex-col gap-2.5">
          <AuthDivider />
          <SignInWithGoogle href="/api/auth/google/start" className="w-full rounded-lg" />
        </div>
      ) : null}
    </AuthCard>
  );
}
