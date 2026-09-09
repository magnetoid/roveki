"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const MIN_PASSWORD = 8;

export function ResetForm({
  token,
  brandName = null,
  brandLogo = null,
  brandLogoDark = null,
}: {
  token: string | null;
  brandName?: string | null;
  brandLogo?: string | null;
  brandLogoDark?: string | null;
}) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD) {
      setError(`Password must be at least ${MIN_PASSWORD} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("Passwords don't match.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; mfaRequired?: boolean };
      if (!res.ok) {
        setError(data.error ?? "Couldn't reset your password.");
        setLoading(false);
        return;
      }
      if (data.mfaRequired) {
        // Password is set + an MFA challenge cookie is issued — finish on the
        // login screen's two-factor step.
        router.replace("/login?mfa=1");
        return;
      }
      setDone(true);
      router.replace("/");
      router.refresh();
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
          <CardDescription>Choose a new password for your account.</CardDescription>
        </CardHeader>
        <CardContent>
          {!token ? (
            <div className="grid gap-4">
              <p className="text-sm text-destructive">This reset link is missing or invalid.</p>
              <a href="/login" className={buttonVariants({ variant: "outline", className: "w-full" })}>
                Back to sign in
              </a>
            </div>
          ) : done ? (
            <p className="text-sm text-muted-foreground">Password updated — taking you in…</p>
          ) : (
            <form onSubmit={onSubmit} className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="password">New password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="confirm">Confirm password</Label>
                <Input
                  id="confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </div>
              <p className="text-xs text-muted-foreground">At least {MIN_PASSWORD} characters.</p>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" disabled={loading} className="w-full">
                {loading ? "Saving…" : "Set new password"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
