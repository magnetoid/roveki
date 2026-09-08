"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { z } from "zod";
import { toast } from "sonner";
import { RiChat1Line, RiLoader4Line, RiMailLine, RiPhoneLine, RiSendPlaneLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MESSAGE_TEMPLATES, renderTemplate, templateMatchesChannel } from "@/lib/messaging/templates";
import { useLatestRequest } from "@/hooks/use-latest-request";
import { cn } from "@/lib/utils";
import { formatDate, formatRelative } from "@/lib/format";

type Channel = "sms" | "whatsapp" | "email";

interface BuyerOption {
  customerKey: string;
  name: string;
  dueStatus: string | null;
  lastPurchasedAt: string | Date | null;
}

interface ThreadMessage {
  id: number;
  channel: string;
  direction: string;
  toAddr: string | null;
  subject: string | null;
  body: string;
  status: string;
  createdAt: string | null;
  userId: number | null;
  userName: string | null;
}

interface ThreadCustomer {
  customerKey: string;
  name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  company: string | null;
}

const composerSchema = z.object({
  body: z
    .string()
    .transform((value) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ""))
    .transform((value) => value.trim())
    .pipe(z.string().min(1, "Message body is required.").max(5000, "Message is too long.")),
  subject: z
    .string()
    .transform((value) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ""))
    .transform((value) => value.trim())
    .pipe(z.string().max(200, "Subject is too long."))
    .optional(),
});

const STATUS_LABEL: Record<string, string> = {
  sent: "Sent",
  delivered: "Delivered",
  failed: "Failed",
  read: "Read",
};

function channelLabel(channel: Channel): string {
  return channel === "whatsapp" ? "WhatsApp" : channel === "email" ? "Email" : "SMS";
}

function dueLabel(value: string | null): string | null {
  if (!value || value === "unknown" || value === "not_yet") return null;
  return value.replace(/_/g, " ");
}

function formatThreadTimestamp(value: string | null): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return `${formatRelative(date)} · ${formatDate(date)}`;
}

export function ClientCommunicationTab({
  productId,
  productName,
  buyers,
  initialThread,
  twilioConfigured,
  emailConfigured,
  aiConfigured,
  canSend,
}: {
  productId: number;
  productName: string;
  buyers: BuyerOption[];
  initialThread: { customer: ThreadCustomer; messages: ThreadMessage[] } | null;
  twilioConfigured: boolean;
  emailConfigured: boolean;
  aiConfigured: boolean;
  canSend: boolean;
}) {
  const [selectedCustomerKey, setSelectedCustomerKey] = useState<string>(initialThread?.customer.customerKey ?? buyers[0]?.customerKey ?? "");
  const [thread, setThread] = useState(initialThread);
  const [channel, setChannel] = useState<Channel>("sms");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [loading, startLoading] = useTransition();
  const [sending, startSending] = useTransition();
  const [drafting, setDrafting] = useState(false);
  const { next: nextThreadReq, isStale: threadReqStale } = useLatestRequest();

  const activeCustomer = thread?.customer ?? null;
  const availableTarget =
    channel === "email"
      ? activeCustomer?.email ?? null
      : channel === "whatsapp"
        ? activeCustomer?.whatsapp ?? activeCustomer?.phone ?? null
        : activeCustomer?.phone ?? null;
  const channelConfigured = channel === "email" ? emailConfigured : twilioConfigured;

  const filteredTemplates = useMemo(
    () => MESSAGE_TEMPLATES.filter((template) => templateMatchesChannel(template.channel, channel)).slice(0, 5),
    [channel],
  );

  // Fetch + apply one thread, dropping the result if a newer load (a switch or a
  // poll) has since started — so rapid buyer switching can't leave thread.customer
  // diverged from the selection (the composer sends to thread.customer).
  async function applyThread(customerKey: string) {
    const token = nextThreadReq();
    try {
      const res = await fetch(
        `/api/products/${productId}/communication?customerKey=${encodeURIComponent(customerKey)}`,
        { cache: "no-store" },
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        customer?: ThreadCustomer;
        messages?: ThreadMessage[];
      };
      if (threadReqStale(token)) return;
      if (!res.ok || !data.customer || !Array.isArray(data.messages)) {
        throw new Error(data.error ?? "Failed to load communication history.");
      }
      setThread({ customer: data.customer, messages: data.messages });
    } catch (err) {
      if (threadReqStale(token)) return;
      toast.error(err instanceof Error ? err.message : "Failed to load communication history.");
    }
  }

  // Foreground load shows the spinner; the 15s poll refreshes silently in the
  // background so it doesn't flip `loading` and hide the whole conversation.
  function loadThread(customerKey: string) {
    startLoading(() => applyThread(customerKey));
  }

  useEffect(() => {
    if (!selectedCustomerKey) return;
    if (thread?.customer.customerKey === selectedCustomerKey) return;
    void loadThread(selectedCustomerKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCustomerKey]);

  useEffect(() => {
    if (!selectedCustomerKey) return;
    const timer = window.setInterval(() => {
      void applyThread(selectedCustomerKey);
    }, 15000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCustomerKey]);

  async function sendMessage() {
    if (!activeCustomer) return;
    const parsed = composerSchema.safeParse({ body, subject: channel === "email" ? subject : undefined });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Invalid message.");
      return;
    }

    startSending(async () => {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(activeCustomer.customerKey)}/message`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channel,
            body: parsed.data.body,
            subject: channel === "email" ? parsed.data.subject ?? "" : undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          throw new Error(data.error ?? "Failed to send message.");
        }
        setBody("");
        setSubject("");
        await loadThread(activeCustomer.customerKey);
        toast.success(`${channelLabel(channel)} sent`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to send message.");
      }
    });
  }

  async function draftMessage() {
    if (!activeCustomer) return;
    setDrafting(true);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(activeCustomer.customerKey)}/draft-message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; text?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to generate draft.");
      }
      setBody(data.text ?? "");
      toast.success("Draft ready — review before sending.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate draft.");
    } finally {
      setDrafting(false);
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="text-base">Associated customers</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {buyers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No associated customers found for this product yet.</p>
          ) : (
            buyers.map((buyer) => {
              const active = buyer.customerKey === selectedCustomerKey;
              return (
                <button
                  key={buyer.customerKey}
                  type="button"
                  onClick={() => setSelectedCustomerKey(buyer.customerKey)}
                  className={cn(
                    "w-full rounded-lg border px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "border-primary bg-primary/5" : "hover:bg-muted/40",
                  )}
                  aria-pressed={active}
                >
                  <div className="font-medium text-foreground">{buyer.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {buyer.lastPurchasedAt ? <span suppressHydrationWarning>Last order {formatRelative(buyer.lastPurchasedAt)}</span> : null}
                    {dueLabel(buyer.dueStatus) ? <Badge variant="outline">{dueLabel(buyer.dueStatus)}</Badge> : null}
                  </div>
                </button>
              );
            })
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <RiChat1Line className="size-4 text-primary" /> Customer communication
              </CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                View message history and contact the selected customer about {productName}.
              </p>
            </div>
            {activeCustomer ? (
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                {activeCustomer.email ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1">
                    <RiMailLine className="size-3.5" /> {activeCustomer.email}
                  </span>
                ) : null}
                {activeCustomer.phone ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1">
                    <RiPhoneLine className="size-3.5" /> {activeCustomer.whatsapp ?? activeCustomer.phone}
                  </span>
                ) : null}
                {activeCustomer.customerKey ? (
                  <Link
                    href={`/contacts/${encodeURIComponent(activeCustomer.customerKey)}`}
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-foreground hover:underline"
                  >
                    Open customer profile
                  </Link>
                ) : null}
              </div>
            ) : null}
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex min-h-52 items-center justify-center text-sm text-muted-foreground">
                <RiLoader4Line className="mr-2 size-4 animate-spin" /> Loading communication history…
              </div>
            ) : !thread ? (
              <p className="text-sm text-muted-foreground">Select an associated customer to view communication history.</p>
            ) : (
              <div
                className="max-h-[28rem] space-y-3 overflow-y-auto pr-1"
                aria-live="polite"
                aria-label="Customer communication history"
                role="log"
              >
                {thread.messages.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                    No messages yet for this customer. Start the conversation below.
                  </div>
                ) : (
                  thread.messages.map((message) => {
                    const outbound = message.direction === "out";
                    const status = outbound ? STATUS_LABEL[message.status] ?? message.status : "Received";
                    return (
                      <article
                        key={message.id}
                        className={cn(
                          "rounded-xl border p-4 shadow-sm",
                          outbound ? "border-sky-200 bg-sky-50/50 dark:border-sky-900/50 dark:bg-sky-950/20" : "bg-card",
                        )}
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant={outbound ? "default" : "secondary"}>
                                {outbound ? "Sent" : "Received"}
                              </Badge>
                              <Badge variant="outline">{message.channel === "whatsapp" ? "WhatsApp" : message.channel}</Badge>
                              <span className="text-sm font-medium text-foreground">
                                {outbound ? message.userName ?? "Team member" : thread.customer.name}
                              </span>
                            </div>
                            <div suppressHydrationWarning className="mt-1 text-xs text-muted-foreground">
                              {formatThreadTimestamp(message.createdAt)}
                            </div>
                          </div>
                          <Badge
                            variant="outline"
                            className={cn(
                              "w-fit",
                              status === "Failed" && "border-rose-500 text-rose-600",
                              status === "Delivered" && "border-emerald-500 text-emerald-600",
                            )}
                          >
                            {status}
                          </Badge>
                        </div>
                        {message.subject ? <p className="mt-3 text-sm font-medium">{message.subject}</p> : null}
                        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{message.body}</p>
                      </article>
                    );
                  })
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Compose message</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!canSend ? (
              <p className="text-sm text-muted-foreground">
                You do not have permission to send customer messages from this product page.
              </p>
            ) : !activeCustomer ? (
              <p className="text-sm text-muted-foreground">Select a customer to compose a message.</p>
            ) : (
              <>
                <Tabs defaultValue={channel} value={channel} onValueChange={(value) => setChannel(value as Channel)} aria-label="Message channel">
                  <TabsList className="max-w-full overflow-x-auto">
                    <TabsTrigger value="sms">SMS</TabsTrigger>
                    <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
                    <TabsTrigger value="email">Email</TabsTrigger>
                  </TabsList>
                  <TabsContent value={channel} className="mt-4 space-y-4">
                    <p className="text-xs text-muted-foreground">
                      {!channelConfigured
                        ? `${channelLabel(channel)} is not configured in Settings → Connectors.`
                        : availableTarget
                          ? `Sending to ${availableTarget}`
                          : `No ${channel === "email" ? "email" : "phone or WhatsApp"} is available for this customer.`}
                    </p>

                    {channel === "email" ? (
                      <label className="block">
                        <span className="mb-1.5 block text-sm font-medium">Subject</span>
                        <input
                          value={subject}
                          onChange={(event) => setSubject(event.target.value)}
                          className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          placeholder={`Regarding ${productName}`}
                          aria-label="Email subject"
                        />
                      </label>
                    ) : null}

                    <div className="flex flex-wrap gap-2">
                      {filteredTemplates.map((template) => (
                        <button
                          key={template.key}
                          type="button"
                          onClick={() =>
                            setBody(
                              renderTemplate(template.body, {
                                name: activeCustomer.name.split(" ")[0] || activeCustomer.name,
                                clinic: activeCustomer.company ?? "your clinic",
                                product: productName,
                              }),
                            )
                          }
                          className="rounded-md border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {template.label}
                        </button>
                      ))}
                    </div>

                    <label className="block">
                      <span className="mb-1.5 block text-sm font-medium">Message</span>
                      <textarea
                        value={body}
                        onChange={(event) => setBody(event.target.value)}
                        rows={5}
                        className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        placeholder={`Write a message to ${activeCustomer.name}…`}
                        aria-label="Message body"
                      />
                    </label>

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      {aiConfigured ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={draftMessage}
                          disabled={drafting || loading || sending}
                          className="gap-2"
                        >
                          {drafting ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSparkling2Line className="size-4" />}
                          Draft with AI
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">{body.trim().length} characters</span>
                      )}

                      <Button
                        type="button"
                        onClick={sendMessage}
                        disabled={!channelConfigured || !availableTarget || drafting || loading || sending}
                        className="gap-2"
                      >
                        {sending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
                        Send {channelLabel(channel)}
                      </Button>
                    </div>
                  </TabsContent>
                </Tabs>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
