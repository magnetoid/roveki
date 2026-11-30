"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CopyIcon, EllipsisIcon, ExternalLinkIcon, HeadsetIcon, PhoneIcon, ShoppingBagIcon, StarIcon, TagIcon, TriangleAlertIcon } from "lucide-react";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { MESSAGE_TEMPLATES, renderTemplate } from "@/lib/messaging/templates";
import { apiFetch } from "@/lib/net/api-fetch";
import { QuickEditContact } from "./quick-edit-contact";
import { RegenerateSummaryButton } from "./regenerate-summary-button";

/**
 * Everything you can do to a contact that is not Call, Message or New order.
 *
 * Those three earn a button in the identity header because they are what the
 * page is FOR; the other nine were a twelve-button wall above the first fact
 * about the account, which is how a "quick action" bar stops being quick. They
 * live behind one "···" instead.
 *
 * A native <details> rather than a popover: the menu holds plain links and
 * buttons, so the browser's own disclosure gives keyboard support, escape and
 * outside-click for free, and nothing here needs to float above a scroll
 * container.
 *
 * Read-only charter: every item is either a link out to the source system, a
 * CRM-side write (tag, task, note) or a clipboard copy. Nothing here writes
 * WooCommerce or Omnisend.
 */
export function QuickActions({
  customerKey,
  email,
  wooCustomerId,
  storeUrl,
  name,
  clinic,
  canEdit,
  aiConfigured = false,
}: {
  customerKey: string;
  email: string | null;
  wooCustomerId: number | null;
  storeUrl: string | null;
  name: string;
  clinic: string | null;
  canEdit: boolean;
  /** Shows the "Regenerate AI summary" item. Off = no provider configured. */
  aiConfigured?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const wooHref = storeUrl
    ? wooCustomerId
      ? `${storeUrl}/wp-admin/user-edit.php?user_id=${wooCustomerId}`
      : `${storeUrl}/wp-admin/admin.php?page=wc-orders&s=${encodeURIComponent(email ?? "")}`
    : null;
  const omnisendHref = email
    ? `https://app.omnisend.com/audience/contacts/?query=${encodeURIComponent(email)}`
    : null;

  function addTag(tag: string) {
    start(async () => {
      const ok = await apiFetch(`/api/customers/${encodeURIComponent(customerKey)}/tags`, {
        json: { tag },
        success: `Tagged “${tag}”`,
        errorMessage: "Could not tag",
      });
      if (ok) router.refresh();
    });
  }

  function bookCallback() {
    start(async () => {
      const due = new Date();
      due.setDate(due.getDate() + 1);
      due.setHours(10, 0, 0, 0);
      const ok = await apiFetch(`/api/customers/${encodeURIComponent(customerKey)}/tasks`, {
        json: { title: `Call ${name}`, type: "callback", priority: "normal", dueAt: due.toISOString() },
        success: "Callback booked for tomorrow",
        errorMessage: "Could not book callback",
      });
      if (ok) router.refresh();
    });
  }

  function copyTemplate(key: string) {
    const t = MESSAGE_TEMPLATES.find((x) => x.key === key);
    if (!t) return;
    const text = renderTemplate(t.body, { name: name.split(" ")[0] || name, clinic: clinic ?? "your clinic" });
    navigator.clipboard.writeText(text).then(
      () => toast.success("Template copied"),
      () => toast.error("Copy failed"),
    );
  }

  const item =
    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

  return (
    <details className="relative print:hidden">
        <summary
          aria-label="More actions"
          title="More actions"
          className="inline-flex h-8.5 cursor-pointer list-none items-center rounded-lg border border-input bg-card px-2.5 text-sm font-medium transition-colors hover:bg-muted [&::-webkit-details-marker]:hidden"
        >
          <EllipsisIcon className="size-4" />
        </summary>
        <div className="absolute right-0 z-30 mt-1.5 flex w-60 flex-col gap-0.5 rounded-xl border bg-popover p-1.5 shadow-lg">
          {wooHref ? (
            <a className={item} href={wooHref} target="_blank" rel="noreferrer">
              <ExternalLinkIcon className="size-3.5 text-muted-foreground" /> Open in WooCommerce
            </a>
          ) : null}
          {omnisendHref ? (
            <a className={item} href={omnisendHref} target="_blank" rel="noreferrer">
              <ExternalLinkIcon className="size-3.5 text-muted-foreground" /> Open in Omnisend
            </a>
          ) : null}
          <a className={item} href="?tab=orders">
            <ShoppingBagIcon className="size-3.5 text-muted-foreground" /> View all orders
          </a>
          <a className={item} href={`/chat?customer=${encodeURIComponent(customerKey)}`}>
            <HeadsetIcon className="size-3.5 text-muted-foreground" /> Help desk
          </a>

          {canEdit ? (
            <>
              <div className="my-1 border-t" />
              <button type="button" className={item} disabled={pending} onClick={bookCallback}>
                <PhoneIcon className="size-3.5 text-muted-foreground" /> Book callback tomorrow
              </button>
              <a className={item} href="?tab=deals#deals">
                <TagIcon className="size-3.5 text-muted-foreground" /> New quote
              </a>
              <button type="button" className={item} disabled={pending} onClick={() => addTag("VIP")}>
                <StarIcon className="size-3.5 text-muted-foreground" /> Tag as VIP
              </button>
              <button type="button" className={item} disabled={pending} onClick={() => addTag("At risk")}>
                <TriangleAlertIcon className="size-3.5 text-muted-foreground" /> Tag as at-risk
              </button>
            </>
          ) : null}

          <div className="my-1 border-t" />
          <Label className="px-2 py-1.5 font-normal text-muted-foreground">
            <CopyIcon className="size-3.5 shrink-0" />
            <NativeSelect
              size="sm"
              className="w-full"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) copyTemplate(e.target.value);
                e.target.value = "";
              }}
              title="Copy a message template"
            >
              <NativeSelectOption value="">Copy template…</NativeSelectOption>
              {MESSAGE_TEMPLATES.map((t) => (
                <NativeSelectOption key={t.key} value={t.key}>
                  {t.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Label>

          {canEdit || aiConfigured ? (
            <div className="flex flex-wrap gap-1.5 px-1 pt-1.5">
              {canEdit ? <QuickEditContact customerKey={customerKey} name={name} /> : null}
              <RegenerateSummaryButton customerKey={customerKey} configured={aiConfigured} />
            </div>
          ) : null}
      </div>
    </details>
  );
}
