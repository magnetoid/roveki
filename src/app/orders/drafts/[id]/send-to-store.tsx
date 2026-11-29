"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  RiShoppingBag3Line,
  RiExternalLinkLine,
  RiFileCopyLine,
  RiCheckLine,
  RiLoader4Line,
  RiErrorWarningLine,
  RiInformationLine,
  RiSendPlaneLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { appCurrency, appLocale, formatCurrency } from "@/lib/format";
import { payLinkBody, payLinkSubject, isPayableStatus, type PayLinkChannel } from "@/lib/orders/pay-link-message";

interface Transport {
  available: boolean;
  reason: string | null;
  detail: string | null;
}

/** What the pay-link composer needs to address and word the message. Which
 * channels are offered is resolved on the server: a channel with no provider
 * configured is hidden rather than failing at the moment of sending. */
export interface PayLinkTarget {
  customerName: string | null;
  email: string | null;
  phone: string | null;
  brandName: string | null;
  emailReady: boolean;
  smsReady: boolean;
}

// Mirrors CREATE_ORDER_STATUSES (server-side, in create-order.ts) — kept local so
// this client component doesn't pull the server-only action module into the bundle.
const STATUS_OPTIONS = [
  { value: "pending", label: "Pending payment — send a pay-link" },
  { value: "on-hold", label: "On hold" },
  { value: "processing", label: "Processing (already paid)" },
  { value: "completed", label: "Completed" },
] as const;

/**
 * Turn a draft into a native pending WooCommerce order and surface the customer
 * pay-link (ADR 0026). Graceful-off: when store writes aren't available (switch
 * off, plugin not paired/updated, offline) or the draft has no store products,
 * the action is replaced by a muted explanation rather than a broken button.
 */
export function SendToStore({
  draftId,
  draftStatus,
  delivery,
  currency,
  wooOrderId: initialOrderId,
  storeOrder,
  payUrl: initialPayUrl,
  hasCatalogueItems,
  hasCustomLines,
  transport,
  unsavedChanges,
  payLink,
}: {
  draftId: number;
  draftStatus: string;
  /** The SAVED delivery line, or null. Shown verbatim because this is what the
   * store will actually charge — an edit still sitting unsaved in the editor
   * above is not part of the draft yet. */
  delivery: { label: string; amount: number } | null;
  currency: string | null;
  wooOrderId: number | null;
  /** What the STORE currently says about this order, from the synced mirror.
   * Null until the order exists (or before the first sync brings it back). */
  storeOrder: { status: string | null; total: number | null; datePaid: string | null } | null;
  payUrl: string | null;
  hasCatalogueItems: boolean;
  hasCustomLines: boolean;
  transport: Transport;
  /** True while the editor above holds edits that aren't saved yet. The order is
   * built from the SAVED draft, so creating one now would charge the old amounts. */
  unsavedChanges?: boolean;
  payLink: PayLinkTarget;
}) {
  const [orderId, setOrderId] = useState<number | null>(initialOrderId);
  const [payUrl, setPayUrl] = useState<string | null>(initialPayUrl);
  const [status, setStatus] = useState<string>("pending");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stuck, setStuck] = useState(false);
  const [payUrlRejected, setPayUrlRejected] = useState(false);
  const [copied, setCopied] = useState(false);

  // Pay-link composer.
  const [composing, setComposing] = useState(false);
  const [channel, setChannel] = useState<PayLinkChannel>(payLink.emailReady ? "email" : "sms");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  /** Once the operator touches the wording we stop rewriting it under them —
   * switching channel would otherwise silently discard what they typed. */
  const [edited, setEdited] = useState(false);
  /** Same idea for the recipient: an address typed by hand must survive a
   * channel switch, or the operator silently mails the stale one on file. */
  const [toEdited, setToEdited] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ to: string; filed: boolean } | null>(null);
  /** The status the order was created as, when that happened in this session.
   * Null after a reload — the server re-checks against the synced order. */
  const [createdStatus, setCreatedStatus] = useState<string | null>(null);

  // What the STORE says, which outranks anything we remember locally: the mirror
  // is refreshed by the order push the moment the customer pays.
  const storeStatus = storeOrder?.status ?? null;
  const settled = storeStatus ? isPayableStatus(storeStatus) === false : false;
  const paidInStore = storeStatus ? ["completed", "processing"].includes(storeStatus) : false;

  // WooCommerce only takes payment while the order still needs it, so there's
  // nothing to send for one created as already-paid/on-hold/completed — or for
  // one the store has since settled or cancelled.
  const payable = (createdStatus === null || createdStatus === "pending") && !settled;
  const canSendPayLink = Boolean(payUrl) && payable && (payLink.emailReady || payLink.smsReady);

  function defaultsFor(ch: PayLinkChannel) {
    const ctx = { orderId: orderId ?? 0, payUrl: payUrl ?? "", customerName: payLink.customerName, brandName: payLink.brandName };
    return {
      to: (ch === "email" ? payLink.email : payLink.phone) ?? "",
      subject: payLinkSubject(ctx),
      body: payLinkBody(ctx, ch),
    };
  }

  function openCompose() {
    const ch: PayLinkChannel = payLink.emailReady ? "email" : "sms";
    const d = defaultsFor(ch);
    setChannel(ch);
    setTo(d.to);
    setSubject(d.subject);
    setMessage(d.body);
    setEdited(false);
    setToEdited(false);
    setSendError(null);
    setComposing(true);
  }

  function switchChannel(ch: PayLinkChannel) {
    if (ch === channel) return; // clicking the active channel must not reset anything
    setChannel(ch);
    // An email address is no use in the phone field and vice versa, so the
    // recipient does follow the channel — but never at the cost of something
    // typed by hand.
    if (!toEdited) setTo(defaultsFor(ch).to);
    if (!edited) setMessage(defaultsFor(ch).body);
  }

  function resetWording() {
    const d = defaultsFor(channel);
    setSubject(d.subject);
    setMessage(d.body);
    setEdited(false);
  }

  async function sendPayLink() {
    setSending(true);
    setSendError(null);
    try {
      const res = await fetch(`/api/orders/drafts/${draftId}/send-pay-link`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel, to, subject, body: message }),
      });
      const data = (await res.json().catch(() => ({}))) as { to?: string; filed?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? `Failed (HTTP ${res.status})`);
      setSent({ to: data.to ?? to, filed: data.filed === true });
      setComposing(false);
      toast.success(`Pay-link sent to ${data.to ?? to}`);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : "Couldn't send the pay-link");
    } finally {
      setSending(false);
    }
  }

  async function createOrder() {
    setBusy(true);
    setError(null);
    setStuck(false);
    try {
      const res = await fetch(`/api/orders/drafts/${draftId}/create-order`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        orderId?: number;
        payUrl?: string | null;
        payUrlRejected?: boolean;
        error?: string;
        stuck?: boolean;
      };
      if (!res.ok) {
        // The store may have created the order despite the error — say so plainly
        // instead of inviting a retry that would make a second real order.
        if (data.stuck) setStuck(true);
        throw new Error(data.error ?? `Failed (HTTP ${res.status})`);
      }
      setOrderId(data.orderId ?? null);
      setPayUrl(data.payUrl ?? null);
      setPayUrlRejected(data.payUrlRejected === true);
      setCreatedStatus(status);
      toast.success(`Order #${data.orderId} created in the store`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the order");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!payUrl) return;
    try {
      await navigator.clipboard.writeText(payUrl);
      setCopied(true);
      toast.success("Pay-link copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy — select and copy the link manually");
    }
  }

  // Already created — show the order + pay-link.
  if (orderId) {
    return (
      <section className="rounded-xl border bg-card p-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <RiCheckLine className="size-4 text-emerald-600 dark:text-emerald-400" />
          Order #{orderId} created in the store
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          A pending order is waiting for the customer to pay. Send them the pay-link — the order finalises in your store
          when they pay, and syncs back here automatically.
        </p>
        {payUrl ? (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {canSendPayLink ? (
                <Button type="button" size="sm" onClick={openCompose}>
                  <RiSendPlaneLine className="size-4" /> Send pay-link
                </Button>
              ) : null}
              {!settled ? (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={copyLink}>
                    {copied ? <RiCheckLine className="size-4" /> : <RiFileCopyLine className="size-4" />}
                    {copied ? "Copied" : "Copy pay-link"}
                  </Button>
                  <a href={payUrl} target="_blank" rel="noopener noreferrer" className="inline-flex">
                    <Button type="button" variant="ghost" size="sm">
                      <RiExternalLinkLine className="size-4" /> Open
                    </Button>
                  </a>
                  <code className="max-w-full truncate rounded bg-muted px-2 py-1 text-xs">{payUrl}</code>
                </>
              ) : null}
              <a href={`/orders/${orderId}`} className="inline-flex">
                <Button type="button" variant="ghost" size="sm">
                  <RiExternalLinkLine className="size-4" /> View order
                </Button>
              </a>
            </div>

            {settled ? (
              // The single most misleading state the page could show: a working
              // Copy pay-link button for an order the store has already settled.
              // The only guard used to live on the SEND route, so copying the
              // link bypassed it entirely and the customer got an error page.
              <p
                className={`mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                  paidInStore
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                }`}
              >
                {paidInStore ? <RiCheckLine className="mt-0.5 size-4 shrink-0" /> : <RiErrorWarningLine className="mt-0.5 size-4 shrink-0" />}
                <span>
                  {paidInStore ? (
                    <>
                      <strong>Paid</strong>
                      {storeOrder?.total != null ? <> — {formatCurrency(storeOrder.total, currency || appCurrency())}</> : null}
                      {storeOrder?.datePaid ? <> on {new Date(storeOrder.datePaid).toLocaleDateString(appLocale())}</> : null}. The
                      payment link is spent and no longer works.
                    </>
                  ) : (
                    <>
                      The store now marks this order <strong>{storeStatus}</strong>, so the payment link no longer works.
                      To take payment you&apos;ll need a new order — duplicate this one.
                    </>
                  )}
                </span>
              </p>
            ) : !payable ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Created as <strong>{createdStatus}</strong>, so it isn&apos;t awaiting payment — there&apos;s nothing for
                the customer to pay. The link above only works for an order that still needs payment.
              </p>
            ) : null}

            {sent ? (
              <p className="mt-2 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                <RiCheckLine className="size-4 shrink-0" /> Pay-link sent to {sent.to}.
                {/* Only claim a timeline entry when the send was actually filed
                    against a contact — an unmatched address isn't on anyone's. */}
                {sent.filed ? " It's on the customer's timeline." : " No contact matches that address, so it isn't on a timeline."}
              </p>
            ) : null}

            {composing ? (
              <div className="mt-3 space-y-3 rounded-md border bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Only channels with a configured provider — an SMS button that
                      can only ever fail is worse than no button. */}
                  {payLink.emailReady ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={channel === "email" ? "default" : "outline"}
                      onClick={() => switchChannel("email")}
                    >
                      Email
                    </Button>
                  ) : null}
                  {payLink.smsReady ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={channel === "sms" ? "default" : "outline"}
                      onClick={() => switchChannel("sms")}
                    >
                      SMS
                    </Button>
                  ) : null}
                  <Input
                    className="w-64"
                    value={to}
                    onChange={(e) => {
                      setTo(e.target.value);
                      setToEdited(true);
                    }}
                    placeholder={channel === "email" ? "customer@example.com" : "+44…"}
                    aria-label="Send to"
                  />
                </div>

                {channel === "email" ? (
                  <Input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" />
                ) : null}

                <textarea
                  className="min-h-[140px] w-full rounded-lg border bg-background p-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    setEdited(true);
                  }}
                  aria-label="Message"
                />
                <p className="text-xs text-muted-foreground">
                  This is exactly what the customer receives — no signature or footer is added. It has to keep the
                  payment link, and every link in it must be one of your store&apos;s. It quotes no amount on purpose:
                  your store works out the final total on the payment page.
                  {channel === "sms" ? (
                    <>
                      {" "}
                      <span className={message.length > 160 ? "text-amber-700 dark:text-amber-400" : undefined}>
                        {message.length} characters
                        {message.length > 160 ? ` — over one SMS segment (${Math.ceil(message.length / 153)} will be billed)` : ""}
                      </span>
                      .
                    </>
                  ) : null}
                </p>

                {sendError ? (
                  <div className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                    <RiErrorWarningLine className="mt-0.5 size-4 shrink-0" />
                    <span>{sendError}</span>
                  </div>
                ) : null}

                <div className="flex items-center justify-between">
                  <button type="button" onClick={resetWording} className="text-xs text-muted-foreground hover:underline">
                    Reset wording
                  </button>
                  <div className="flex gap-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setComposing(false)} disabled={sending}>
                      Cancel
                    </Button>
                    <Button type="button" size="sm" onClick={sendPayLink} disabled={sending || !to.trim() || !message.trim()}>
                      {sending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
                      {sending ? "Sending…" : channel === "email" ? "Send email" : "Send SMS"}
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </>
        ) : payUrlRejected ? (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
            <RiErrorWarningLine className="mt-0.5 size-4 shrink-0" />
            <span>
              The store returned a payment link on a different domain, so we didn&apos;t keep it. Open the order in your
              store admin to get the correct link.
            </span>
          </div>
        ) : null}
      </section>
    );
  }

  const blockedReason = unsavedChanges
    ? "You have unsaved changes above. Save the draft first — the order is created from the saved version, so anything unsaved (including delivery) wouldn't be charged."
    : !hasCatalogueItems
    ? "Add at least one store product to this draft — custom lines can't be sent to the store."
    : hasCustomLines
      ? "This draft has custom lines that can't be sent to the store. Remove them (or replace them with catalogue products) so the pay-link matches this draft."
      : !transport.available
        ? transport.detail ?? "Store order creation isn't available right now."
        : null;

  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <RiShoppingBag3Line className="size-4" />
        Create order in store
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Create a <strong>pending</strong> order in WooCommerce and get a pay-link to send the customer. Product prices and
        tax come from your store; delivery is whatever this draft carries, because your store can&apos;t rate shipping for
        an order created this way. Nothing is charged until they pay.
      </p>

      {draftStatus !== "sending" ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <RiInformationLine className="mt-0.5 size-4 shrink-0" />
          {delivery ? (
            <span>
              Delivery on this draft: <strong>{formatCurrency(delivery.amount, currency || appCurrency())}</strong> ({delivery.label}),
              before any tax your store adds. This is the <strong>saved</strong> draft — if you just changed the delivery
              above, save it first or the order will be created with the amount shown here.
            </span>
          ) : (
            <span>
              <strong>No delivery charge on this draft</strong> — the customer will be asked to pay for the goods only.
              Your store can&apos;t add one to an order created from here, so if this order ships, set it under{" "}
              <strong>Delivery</strong> above <em>and save</em> before creating the order.
            </span>
          )}
        </div>
      ) : null}

      {draftStatus === "sending" ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <RiInformationLine className="mt-0.5 size-4 shrink-0" />
          <span>
            A previous attempt didn&apos;t finish. <strong>Check your store first</strong> — the order may already exist.
            After a few minutes you can safely try again here: the retry reuses this same draft, so your store returns the
            existing order rather than creating another.
          </span>
        </div>
      ) : null}

      {blockedReason ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <RiInformationLine className="mt-0.5 size-4 shrink-0" />
          <span>{blockedReason}</span>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Create as
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              disabled={busy}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="button" onClick={createOrder} disabled={busy}>
            {busy ? <RiLoader4Line className="size-4 animate-spin" /> : <RiShoppingBag3Line className="size-4" />}
            {busy ? "Creating…" : "Create order in store"}
          </Button>
        </div>
      )}

      {error ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          <RiErrorWarningLine className="mt-0.5 size-4 shrink-0" />
          <span>
            {error}
            {stuck ? (
              <>
                {" "}
                <strong>Check your store before trying again</strong> — the order may have been created. This draft stays
                locked so a retry can&apos;t create a second one.
              </>
            ) : null}
          </span>
        </div>
      ) : null}
    </section>
  );
}
