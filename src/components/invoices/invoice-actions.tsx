"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleXIcon, ExternalLinkIcon, FileDownIcon, LoaderCircleIcon, RefreshCwIcon, SendIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function InvoiceActions({
  id,
  status,
  stripeInvoiceId,
  hostedUrl,
  pdfUrl,
}: {
  id: number;
  status: string;
  stripeInvoiceId: string | null;
  hostedUrl: string | null;
  pdfUrl: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function call(path: string, ok: string, key: string) {
    setBusy(key);
    try {
      const res = await fetch(`/api/invoices/${id}/${path}`, { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Action failed");
      toast.success(ok);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  const spin = (k: string) => busy === k;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "draft" ? (
        <Button size="sm" disabled={!!busy} onClick={() => call("send", "Invoice finalized & emailed", "send")}>
          {spin("send") ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
          Finalize &amp; send
        </Button>
      ) : null}

      {hostedUrl ? (
        <Button size="sm" variant="outline" render={<a href={hostedUrl} target="_blank" rel="noreferrer" />}>
          <ExternalLinkIcon className="size-4" /> Payment page
        </Button>
      ) : null}
      {pdfUrl ? (
        <Button size="sm" variant="outline" render={<a href={pdfUrl} target="_blank" rel="noreferrer" />}>
          <FileDownIcon className="size-4" /> PDF
        </Button>
      ) : null}

      {stripeInvoiceId ? (
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => call("refresh", "Synced from Stripe", "refresh")}>
          {spin("refresh") ? <LoaderCircleIcon className="size-4 animate-spin" /> : <RefreshCwIcon className="size-4" />}
          Refresh
        </Button>
      ) : null}

      {status !== "paid" && status !== "void" ? (
        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => call("void", "Invoice voided", "void")} className="text-red-600">
          {spin("void") ? <LoaderCircleIcon className="size-4 animate-spin" /> : <CircleXIcon className="size-4" />}
          Void
        </Button>
      ) : null}
    </div>
  );
}
