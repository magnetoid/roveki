"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { RiRepeatLine, RiShoppingBag3Line } from "@/lib/icons/remix-shim";

/**
 * The two ways to start an order from somewhere other than the /orders page:
 * empty for a customer, or seeded from one of their past orders.
 *
 * Both do the same thing — POST, then navigate to the new draft — so they share
 * one implementation. The shared part that matters is the failure behaviour: a
 * button that flashes and does nothing reads as broken and invites repeat
 * clicks, and each of those clicks would create another real draft. So the
 * button stays disabled through the navigation (never re-enabled on success)
 * and any failure is spoken aloud.
 */
function useStartDraft(endpoint: string, body: Record<string, unknown>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function go() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (!res.ok || !data.id) throw new Error(data.error ?? `Couldn't create the draft (HTTP ${res.status})`);
      router.push(`/orders/drafts/${data.id}`);
      return; // stay disabled — the page is on its way out
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create the draft");
    }
    setBusy(false);
  }
  return { busy, go };
}

/** Start an empty order for this customer, with their address pre-filled. */
export function NewOrderButton({
  customerKey,
  size = "sm",
  variant = "outline",
}: {
  customerKey: string;
  size?: "sm" | "default";
  variant?: "outline" | "default";
}) {
  const { busy, go } = useStartDraft("/api/orders/drafts/for-customer", { customerKey });
  return (
    <Button type="button" variant={variant} size={size} onClick={go} disabled={busy}>
      <RiShoppingBag3Line className="size-4" /> {busy ? "Starting…" : "New order"}
    </Button>
  );
}

/** Start an order seeded with the lines of a past order. */
export function ReorderButton({ orderId }: { orderId: number }) {
  const { busy, go } = useStartDraft("/api/orders/drafts/reorder", { orderId });
  return (
    <Button type="button" variant="outline" size="sm" onClick={go} disabled={busy}>
      <RiRepeatLine className="size-4" /> {busy ? "Creating…" : "Reorder"}
    </Button>
  );
}
