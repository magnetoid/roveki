"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, MessageCircleIcon, SendIcon, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { MESSAGE_TEMPLATES, renderTemplate } from "@/lib/messaging/templates";
import { productUrl, reorderUrl } from "@/lib/crm/store-links";

type Channel = "sms" | "whatsapp" | "email";

export function SendMessagePanel({
  customerKey,
  phone,
  whatsapp,
  email,
  name,
  clinic,
  twilioConfigured,
  emailConfigured,
  aiConfigured,
  canEdit,
  storeBaseUrl,
  topProduct,
}: {
  customerKey: string;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  name: string;
  clinic: string | null;
  twilioConfigured: boolean;
  emailConfigured: boolean;
  aiConfigured: boolean;
  canEdit: boolean;
  storeBaseUrl: string | null;
  topProduct: { id: number | null; slug: string | null; name: string | null } | null;
}) {
  const router = useRouter();
  const [channel, setChannel] = useState<Channel>("sms");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);

  if (!canEdit) return null;

  const channelReady = channel === "email" ? emailConfigured : twilioConfigured;
  const target = channel === "email" ? email : channel === "whatsapp" ? (whatsapp ?? phone) : phone;
  const firstName = name.split(" ")[0] || name;
  const anyConfigured = twilioConfigured || emailConfigured;
  const prodLink = topProduct ? productUrl(storeBaseUrl, { slug: topProduct.slug, id: topProduct.id }) : null;
  const cartLink = topProduct ? reorderUrl(storeBaseUrl, { slug: topProduct.slug, id: topProduct.id }) : null;

  async function send() {
    if (!body.trim()) return;
    setSending(true);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel, body, subject }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Send failed");
      toast.success(`${labelOf(channel)} sent`);
      setBody("");
      setSubject("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  }

  async function draft() {
    setDrafting(true);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/draft-message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Draft failed");
      setBody(d.text ?? "");
      toast.success("Draft ready — review before sending");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Draft failed");
    } finally {
      setDrafting(false);
    }
  }

  const channels: Channel[] = ["sms", "whatsapp", "email"];

  return (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <MessageCircleIcon className="size-4 text-primary" />
        <h3 className="text-base font-medium">Send message</h3>
      </div>
      <div className="space-y-3 p-4">
        {!anyConfigured ? (
          <p className="text-sm text-muted-foreground">
            No channels configured. Add Twilio (SMS/WhatsApp) in{" "}
            <span className="font-medium text-foreground">Settings → Connectors</span>, or set Resend env for email.
          </p>
        ) : (
          <>
            <div className="flex gap-1.5">
              {channels.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                    channel === ch
                      ? "border-primary bg-primary/5 font-medium"
                      : "border-border text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {labelOf(ch)}
                </button>
              ))}
            </div>

            <p className="text-xs text-muted-foreground">
              {!channelReady
                ? `${labelOf(channel)} isn't configured.`
                : target
                  ? `To ${target}`
                  : "No address on file for this channel"}
            </p>

            {channel === "email" ? (
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="text-sm"
              />
            ) : null}

            <div className="flex flex-wrap gap-1">
              {MESSAGE_TEMPLATES.slice(0, 5).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() =>
                    setBody(renderTemplate(t.body, { name: firstName, clinic: clinic ?? "your clinic" }))
                  }
                  className="rounded border px-2 py-0.5 text-xs text-muted-foreground outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {t.label}
                </button>
              ))}
            </div>

            {prodLink || cartLink ? (
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span>Insert:</span>
                {prodLink ? (
                  <button
                    type="button"
                    onClick={() => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}${prodLink}`)}
                    className="rounded border px-2 py-0.5 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    Product link
                  </button>
                ) : null}
                {cartLink ? (
                  <button
                    type="button"
                    onClick={() => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}${cartLink}`)}
                    className="rounded border px-2 py-0.5 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    Reorder link
                  </button>
                ) : null}
              </div>
            ) : null}

            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              placeholder="Type a message…"
              className="min-h-20"
            />

            <div className="flex items-center justify-between gap-2">
              {aiConfigured ? (
                <Button size="sm" variant="outline" className="gap-1" onClick={draft} disabled={drafting || sending}>
                  {drafting ? <LoaderCircleIcon className="animate-spin" /> : <SparklesIcon className="size-4" />} Draft with AI
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">{body.length} chars</span>
              )}
              <Button size="sm" onClick={send} disabled={sending || drafting || !body.trim() || !channelReady || !target}>
                {sending ? <LoaderCircleIcon className="animate-spin" /> : <SendIcon />} Send {labelOf(channel)}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function labelOf(ch: Channel): string {
  return ch === "whatsapp" ? "WhatsApp" : ch === "email" ? "Email" : "SMS";
}
