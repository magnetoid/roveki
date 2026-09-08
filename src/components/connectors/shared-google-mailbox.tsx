"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { SignInWithGoogle } from "@/components/sign-in-with-google";

/**
 * Shared-inbox Google connection — lives inside the "Email inbox (IMAP)" connector
 * modal. Lets an admin connect the shared company mailbox (e.g. info@) in one
 * click instead of an app password; the same grant powers both receiving (IMAP
 * poll) and sending (SMTP). Fetches its own status so it needs no registry wiring.
 */
export function SharedGoogleMailbox({ onChanged }: { onChanged: () => Promise<void> }) {
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const res = await fetch("/api/connectors/gmail-shared", { cache: "no-store" });
      if (!res.ok) return;
      const d = (await res.json()) as { connected: boolean; email: string | null };
      setConnected(d.connected);
      setEmail(d.email);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function disconnect() {
    setBusy(true);
    try {
      const res = await fetch("/api/connectors/gmail-shared", { method: "DELETE" });
      if (!res.ok) throw new Error("Disconnect failed");
      toast.success("Google disconnected from the shared inbox");
      setConnected(false);
      setEmail(null);
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Disconnect failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-md border bg-muted/30 px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">Connect with Google (one-click)</div>
          <div className="text-xs text-muted-foreground">
            {loading
              ? "Checking…"
              : connected
                ? `Connected as ${email ?? "Google account"} — receives into the Shared inbox and sends from it. No app password needed.`
                : "Connect the shared company inbox (e.g. info@) via Google — no app password. Covers both receiving and sending."}
          </div>
        </div>
        {loading ? (
          <RiLoader4Line className="size-4 shrink-0 animate-spin text-muted-foreground" />
        ) : connected ? (
          <Button type="button" variant="outline" size="sm" onClick={disconnect} disabled={busy}>
            {busy ? <RiLoader4Line className="size-4 animate-spin" /> : null} Disconnect
          </Button>
        ) : (
          <SignInWithGoogle href="/api/connectors/gmail-shared/oauth/start" label="Sign in with Google" size="sm" />
        )}
      </div>
    </section>
  );
}
