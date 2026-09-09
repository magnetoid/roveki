"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SignInWithGoogle } from "@/components/sign-in-with-google";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { TurnstileWidget } from "./turnstile-widget";

export function LoginForm({
  turnstileSiteKey,
  googleEnabled = false,
  brandName = null,
  brandLogo = null,
  brandLogoDark = null,
  initialStage = "password",
  initialError = null,
}: {
  turnstileSiteKey: string | null;
  /** The workspace Google OAuth app is verified working — show "Sign in with Google". */
  googleEnabled?: boolean;
  /** White-label name + logo for the login screen. */
  brandName?: string | null;
  brandLogo?: string | null;
  brandLogoDark?: string | null;
  /** Start on the MFA step (Google sign-in redirects here with ?mfa=1 for enrolled users). */
  initialStage?: "password" | "mfa";
  initialError?: string | null;
}) {
  const router = useRouter();
  const [stage, setStage] = useState<"password" | "mfa" | "forgot">(initialStage);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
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

  // Read the post-login target from the URL written by the proxy. Only allow
  // same-origin absolute paths — reject protocol-relative ("//evil.com") and
  // backslash forms that would otherwise navigate off-site after sign-in.
  function completeLogin() {
    const next = new URLSearchParams(window.location.search).get("next");
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
    router.replace(safeNext);
    router.refresh();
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
      const data = (await res.json().catch(() => ({}))) as { error?: string; mfaRequired?: boolean };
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

  async function onMfa(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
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

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          {brandLogo ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo */}
              <img src={brandLogo} alt="" className="mb-1 h-8 w-auto dark:hidden" />
              {/* eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo */}
              <img src={brandLogoDark ?? brandLogo} alt="" className="mb-1 hidden h-8 w-auto dark:block" />
            </>
          ) : null}
          <CardTitle className="text-xl">{brandName || "Roveki CRM"}</CardTitle>
          <CardDescription>
            {stage === "password"
              ? "Sign in to your workspace."
              : stage === "forgot"
                ? "Reset your password by email."
                : "Enter the code from your authenticator app."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {stage === "password" ? (
            <>
              <form onSubmit={onPassword} className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              {turnstileSiteKey ? (
                <TurnstileWidget key={widgetNonce} siteKey={turnstileSiteKey} onToken={onToken} onError={resetTurnstile} />
              ) : null}
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" disabled={loading || (needsTurnstile && !turnstileToken)} className="w-full">
                {loading ? "Signing in…" : "Sign in"}
              </Button>
              </form>
              <button
                type="button"
                onClick={() => {
                  setStage("forgot");
                  setError(null);
                  setForgotSent(false);
                }}
                className="mt-3 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                Forgot your password?
              </button>
              {googleEnabled ? (
                <>
                  <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
                  </div>
                  <SignInWithGoogle href="/api/auth/google/start" className="w-full" />
                </>
              ) : null}
            </>
          ) : stage === "forgot" ? (
            forgotSent ? (
              <div className="grid gap-4">
                <p className="text-sm text-muted-foreground">
                  If an account exists for that email, we&apos;ve sent a link to reset your password. It expires in 1 hour.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setStage("password");
                    setError(null);
                  }}
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  Back to sign in
                </button>
              </div>
            ) : (
              <form onSubmit={onForgot} className="grid gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="forgot-email">Email</Label>
                  <Input
                    id="forgot-email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoFocus
                    required
                  />
                </div>
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                <Button type="submit" disabled={loading || !email} className="w-full">
                  {loading ? "Sending…" : "Email me a reset link"}
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setStage("password");
                    setError(null);
                  }}
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  Back to sign in
                </button>
              </form>
            )
          ) : (
            <form onSubmit={onMfa} className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="code">Verification code</Label>
                <Input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoFocus
                  required
                />
                <p className="text-xs text-muted-foreground">Lost your device? Enter one of your recovery codes.</p>
              </div>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" disabled={loading || code.length < 6} className="w-full">
                {loading ? "Verifying…" : "Verify"}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setStage("password");
                  setError(null);
                  setCode("");
                }}
                className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                Back to sign in
              </button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
