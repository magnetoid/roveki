"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAlertLine, RiCustomerService2Line, RiExternalLinkLine, RiFileCopyLine, RiPhoneLine, RiPriceTag3Line, RiShoppingBag3Line, RiStarLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { LogCallButton } from "./log-call-button";
import { NewOrderButton } from "@/components/orders/start-order";
import { MESSAGE_TEMPLATES, renderTemplate } from "@/lib/messaging/templates";
import { apiFetch } from "@/lib/net/api-fetch";

export function QuickActions({
  customerKey,
  email,
  wooCustomerId,
  storeUrl,
  name,
  clinic,
  phone,
  canEdit,
  canOrder,
}: {
  customerKey: string;
  email: string | null;
  wooCustomerId: number | null;
  storeUrl: string | null;
  name: string;
  clinic: string | null;
  phone: string | null;
  canEdit: boolean;
  /** Whether this seat may create store orders. A DIFFERENT set from canEdit:
   * order routes use commerceSalesUp (admin/manager/sales), which includes
   * manager and excludes the commerce-blind crm role — showing the button to
   * anyone else would offer an action the API refuses. */
  canOrder: boolean;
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

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <LogCallButton customerKey={customerKey} contactName={name} contactPhone={phone} />
      {wooHref ? (
        <Button variant="outline" size="sm" className="gap-1" render={<a href={wooHref} target="_blank" rel="noreferrer" />}>
          <RiExternalLinkLine className="size-3.5" /> WooCommerce
        </Button>
      ) : null}
      {omnisendHref ? (
        <Button variant="outline" size="sm" className="gap-1" render={<a href={omnisendHref} target="_blank" rel="noreferrer" />}>
          <RiExternalLinkLine className="size-3.5" /> Omnisend
        </Button>
      ) : null}
      {canOrder ? <NewOrderButton customerKey={customerKey} /> : null}
      <Button variant="outline" size="sm" className="gap-1" render={<a href="#order-history" />}>
        <RiShoppingBag3Line className="size-3.5" /> View orders
      </Button>
      <Button variant="outline" size="sm" className="gap-1" render={<a href={`/chat?customer=${encodeURIComponent(customerKey)}`} />}>
        <RiCustomerService2Line className="size-3.5" /> Help desk
      </Button>
      {canEdit ? (
        <>
          <Button variant="outline" size="sm" className="gap-1" disabled={pending} onClick={bookCallback}>
            <RiPhoneLine className="size-3.5" /> Book callback
          </Button>
          <Button variant="outline" size="sm" className="gap-1" render={<a href="#deals" />}>
            <RiPriceTag3Line className="size-3.5" /> New quote
          </Button>
          <Button variant="outline" size="sm" className="gap-1" disabled={pending} onClick={() => addTag("VIP")}>
            <RiStarLine className="size-3.5" /> Mark VIP
          </Button>
          <Button variant="outline" size="sm" className="gap-1" disabled={pending} onClick={() => addTag("At risk")}>
            <RiAlertLine className="size-3.5" /> Mark at-risk
          </Button>
        </>
      ) : null}
      <div className="inline-flex items-center gap-1">
        <RiFileCopyLine className="size-3.5 text-muted-foreground" />
        <select
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) copyTemplate(e.target.value);
            e.target.value = "";
          }}
          className="h-8 rounded-md border bg-background px-2 text-xs"
          title="Copy a message template"
        >
          <option value="">Copy template…</option>
          {MESSAGE_TEMPLATES.map((t) => (
            <option key={t.key} value={t.key}>{t.label}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
