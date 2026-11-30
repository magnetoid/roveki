"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, MailIcon, MegaphoneIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import { CAMPAIGN_STARTERS, type CampaignStarter } from "@/lib/campaigns/starters";

type Mode = "blank" | "template";

/** Single entry point for creating a campaign — blank or from a ready-made
 * template — that always lands in the full-screen builder. */
export function NewCampaignDialog({ open, onClose, starters = CAMPAIGN_STARTERS }: { open: boolean; onClose: () => void; starters?: CampaignStarter[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("template");
  const [busy, setBusy] = useState<string | null>(null);

  async function create(body: Record<string, unknown>, key: string) {
    setBusy(key);
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (res.ok && d.id) router.push(`/campaigns/${d.id}/build`);
      else toast.error(d.error ?? "Couldn't create campaign");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open={open} onClose={() => !busy && onClose()} size="lg">
      <ModalHeader title="New campaign" onClose={() => !busy && onClose()} />
      <ModalBody className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { key: "template", label: "From template", Icon: MegaphoneIcon },
              { key: "blank", label: "Blank", Icon: PlusIcon },
            ] as { key: Mode; label: string; Icon: typeof PlusIcon }[]
          ).map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setMode(m.key)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-xl border p-3 text-center text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                mode === m.key ? "border-primary bg-primary/5" : "hover:bg-muted/50",
              )}
            >
              <m.Icon className={cn("size-5", mode === m.key ? "text-primary" : "text-muted-foreground")} />
              {m.label}
            </button>
          ))}
        </div>

        {mode === "blank" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Start from scratch — an empty email draft you&rsquo;ll shape in the builder.
            </p>
            <Button
              onClick={() => create({ name: "Untitled campaign", channel: "email", body: "" }, "blank")}
              disabled={busy !== null}
              className="gap-1.5"
            >
              {busy === "blank" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <PlusIcon className="size-4" />}
              Open blank builder
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              A ready-made starting point — subject and content are filled in, editable in the builder.
            </p>
            <div className="grid max-h-[46vh] gap-3 overflow-y-auto sm:grid-cols-2">
              {starters.map((t) => (
                <div key={t.id} className="flex flex-col rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2">
                    <MailIcon className="size-4 text-muted-foreground" />
                    <span className="font-medium">{t.name}</span>
                  </div>
                  <p className="mt-1 flex-1 text-xs text-muted-foreground">{t.description}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2 self-start"
                    disabled={busy !== null}
                    onClick={() =>
                      create({ name: t.name, channel: t.channel, subject: t.subject, body: t.body }, t.id)
                    }
                  >
                    {busy === t.id ? <LoaderCircleIcon className="size-4 animate-spin" /> : null} Use
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </ModalBody>
    </Modal>
  );
}
