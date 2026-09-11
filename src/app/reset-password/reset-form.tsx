"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AUTH_CTA,
  AUTH_FIELD,
  AUTH_LINK,
  AuthCard,
  AuthError,
  AuthField,
} from "@/components/auth/auth-card";
import { MIN_PASSWORD, passwordProblem, resetStageCopy } from "./reset-copy";

/**
 * The password-reset card. Shares /login's shell so the two screens a locked-out
 * user bounces between look like one product rather than two.
 *
 * The `mfaRequired` branch is the reason this cannot simply redirect home: a
 * user with two-factor on has, at this point, a valid password and an MFA
 * challenge cookie but no session, so the journey finishes on /login's
 * two-factor step.
 */
export function ResetForm({
  token,
  displayName,
  brandLogo = null,
  brandLogoDark = null,
}: {
  token: string | null;
  /** White-label name, resolved against APP_NAME on the server. */
  displayName: string;
  brandLogo?: string | null;
  brandLogoDark?: string | null;
}) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const brand = { name: displayName, logo: brandLogo, logoDark: brandLogoDark };
  const stage = !token ? "no-token" : done ? "done" : "form";
  const copy = resetStageCopy(stage);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(password, confirm, MIN_PASSWORD);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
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
    <AuthCard
      brand={brand}
      title={copy.title}
      description={copy.description}
      footer={
        stage === "done" ? null : (
          <a href="/login" className={AUTH_LINK}>
            Back to sign in
          </a>
        )
      }
    >
      {stage !== "form" ? null : (
        <form onSubmit={onSubmit} className="flex flex-col gap-2.5">
          <AuthField id="password" label="New password">
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              required
              className={AUTH_FIELD}
            />
          </AuthField>
          <AuthField id="confirm" label="Confirm password">
            <Input
              id="confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              className={AUTH_FIELD}
            />
          </AuthField>
          <AuthError>{error}</AuthError>
          <Button type="submit" disabled={loading} className={AUTH_CTA}>
            {loading ? "Saving…" : "Set new password"}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}
