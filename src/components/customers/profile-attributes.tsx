"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MessageSquareIcon, TagIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { InputDialog } from "@/components/ui/confirm-dialog";
import { CUSTOMER_TYPES, ACCOUNT_STATUSES } from "@/lib/crm/constants";

const ADD_TYPE = "__add_type__";

/** Editable customer type + WhatsApp + agreed pricing (§3/§23). Read-only for non-editors. */
export function ProfileAttributes({
  customerKey,
  customerType,
  whatsapp,
  agreedPricing,
  accountStatusOverride,
  computedStatus,
  canEdit,
  customTypes = [],
}: {
  customerKey: string;
  customerType: string | null;
  whatsapp: string | null;
  agreedPricing: string | null;
  accountStatusOverride: string | null;
  computedStatus: string | null;
  canEdit: boolean;
  /** Team-added practitioner types beyond the built-in CUSTOMER_TYPES. */
  customTypes?: string[];
}) {
  const router = useRouter();
  const [type, setType] = useState(customerType ?? "");
  const [status, setStatus] = useState(accountStatusOverride ?? "");
  const [editingWhatsapp, setEditingWhatsapp] = useState(false);
  const [editingPricing, setEditingPricing] = useState(false);
  const [addingType, setAddingType] = useState(false);
  const [pending, start] = useTransition();

  // Built-ins + team custom types + any current value not in either (a custom type
  // set before this device knew about it), de-duplicated in display order.
  const typeOptions = Array.from(
    new Set([...CUSTOMER_TYPES, ...customTypes, ...(type ? [type] : [])].filter(Boolean)),
  );

  function patch(body: Record<string, unknown>, ok = "Updated") {
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        toast.success(ok);
        router.refresh();
      } else {
        toast.error("Update failed");
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {/* Account status (§3): manual override badge, else computed lifecycle */}
      <span
        className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium"
        title={accountStatusOverride ? "Manual status override" : "Computed status"}
      >
        {accountStatusOverride || computedStatus || "Unknown"}
      </span>
      {canEdit ? (
        <NativeSelect
          size="sm"
          value={status}
          disabled={pending}
          onChange={(e) => {
            setStatus(e.target.value);
            patch({ accountStatusOverride: e.target.value || null }, "Status updated");
          }}
          title="Account status override (Auto = computed)"
        >
          <NativeSelectOption value="">Auto</NativeSelectOption>
          {ACCOUNT_STATUSES.map((st) => (
            <NativeSelectOption key={st} value={st}>{st}</NativeSelectOption>
          ))}
        </NativeSelect>
      ) : null}

      {canEdit ? (
        <NativeSelect
          size="sm"
          value={type}
          disabled={pending}
          onChange={(e) => {
            const v = e.target.value;
            if (v === ADD_TYPE) {
              setAddingType(true);
              return; // keep the current selection until the dialog resolves
            }
            setType(v);
            patch({ customerType: v || null }, "Type updated");
          }}
          className="capitalize"
          title="Customer type"
        >
          <NativeSelectOption value="">Type…</NativeSelectOption>
          {typeOptions.map((t) => (
            <NativeSelectOption key={t} value={t}>{t}</NativeSelectOption>
          ))}
          <NativeSelectOption value={ADD_TYPE}>+ Add another…</NativeSelectOption>
        </NativeSelect>
      ) : customerType ? (
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium capitalize">
          {customerType}
        </span>
      ) : null}

      <span className="flex items-center gap-2 text-muted-foreground">
        <MessageSquareIcon className="size-4" />
        {whatsapp ? (
          <a
            href={`https://wa.me/${whatsapp.replace(/[^0-9]/g, "")}`}
            target="_blank"
            rel="noreferrer"
            className="text-foreground hover:underline font-medium"
          >
            {whatsapp}
          </a>
        ) : (
          <span>No WhatsApp</span>
        )}
        {canEdit ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setEditingWhatsapp(true)}
            disabled={pending}
            className="text-muted-foreground"
          >
            edit
          </Button>
        ) : null}
      </span>

      {/* Agreed pricing / discount control (§23) */}
      {agreedPricing || canEdit ? (
        <span className="flex items-center gap-2 text-muted-foreground" title="Agreed pricing — keeps discounting consistent">
          <TagIcon className="size-4" />
          {agreedPricing ? (
            <span className="font-medium text-foreground">{agreedPricing}</span>
          ) : (
            <span>No agreed pricing</span>
          )}
          {canEdit ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setEditingPricing(true)}
              disabled={pending}
              className="text-muted-foreground"
            >
              edit
            </Button>
          ) : null}
        </span>
      ) : null}

      <InputDialog
        open={addingType}
        title="Add practitioner type"
        label="New type (e.g. pharmacy, medspa)"
        initialValue=""
        onSubmit={(v) => {
          const next = v.trim();
          if (!next) return;
          setType(next); // optimistic; the server normalises + persists it
          patch({ customerType: next }, "Type added");
        }}
        onClose={() => setAddingType(false)}
      />

      <InputDialog
        open={editingWhatsapp}
        title="Edit WhatsApp"
        label="WhatsApp number (with country code)"
        initialValue={whatsapp ?? ""}
        allowEmpty
        onSubmit={(v) => patch({ whatsapp: v || null }, "WhatsApp updated")}
        onClose={() => setEditingWhatsapp(false)}
      />

      <InputDialog
        open={editingPricing}
        title="Edit agreed pricing"
        label="Agreed pricing / discount terms"
        initialValue={agreedPricing ?? ""}
        allowEmpty
        onSubmit={(v) => patch({ agreedPricing: v || null }, "Agreed pricing updated")}
        onClose={() => setEditingPricing(false)}
      />
    </div>
  );
}
