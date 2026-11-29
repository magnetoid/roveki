"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { companyHref } from "@/lib/crm/company-links";
import { Building2Icon, LoaderCircleIcon, PencilLineIcon, SaveIcon, SearchIcon, UserIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEAL_STAGES } from "@/lib/crm/constants";
import { InvoicesCard, PaymentLinksCard } from "@/components/deals/deal-detail-finance";
import type { BoardDeal } from "@/lib/crm/deals";
import type { Invoice, PaymentLink } from "@/db/schema";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

interface OwnerOption {
  id: number;
  name: string | null;
  email: string;
}


export function DealDetail({
  deal,
  invoices,
  paymentLinks,
  currency,
  users,
  companyNames,
  stripeEnabled,
  stripeConfigured,
  superEnabled,
  companiesEnabled,
}: {
  deal: BoardDeal;
  invoices: Invoice[];
  paymentLinks: PaymentLink[];
  currency: string;
  users: OwnerOption[];
  companyNames: string[];
  /** Stripe PLUGIN toggle — off hides the invoice UI entirely (charter: gated
   * features hide rather than render disabled). */
  stripeEnabled: boolean;
  /** Stripe API key present — off keeps invoices in local-draft mode. */
  stripeConfigured: boolean;
  superEnabled: boolean;
  /** Companies PLUGIN toggle — off, the attached company is plain text. */
  companiesEnabled: boolean;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <DetailsCard deal={deal} users={users} />
        {stripeEnabled ? (
          <InvoicesCard deal={deal} invoices={invoices} currency={currency} stripeConfigured={stripeConfigured} />
        ) : null}
        <PaymentLinksCard deal={deal} paymentLinks={paymentLinks} currency={currency} superEnabled={superEnabled} />
      </div>
      <div className="space-y-4">
        <AttachCard deal={deal} companyNames={companyNames} companiesEnabled={companiesEnabled} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Editable details / edit card                                        */
/* ------------------------------------------------------------------ */

function DetailsCard({ deal, users }: { deal: BoardDeal; users: OwnerOption[] }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [stage, setStage] = useState(deal.stage);
  const [value, setValue] = useState(deal.value ?? "");
  const [expectedCloseAt, setExpectedCloseAt] = useState(
    deal.expectedCloseAt ? new Date(deal.expectedCloseAt).toISOString().slice(0, 10) : "",
  );
  const [productsInterest, setProductsInterest] = useState(deal.productsInterest ?? "");
  const [competitor, setCompetitor] = useState(deal.competitor ?? "");
  const [reasonLost, setReasonLost] = useState(deal.reasonLost ?? "");
  const [ownerId, setOwnerId] = useState(deal.ownerId != null ? String(deal.ownerId) : "");

  const isLost = stage === "lost";

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/deals/${deal.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          stage,
          value: value.trim() === "" ? null : value.trim(),
          expectedCloseAt: expectedCloseAt || null,
          productsInterest: productsInterest.trim() || null,
          competitor: competitor.trim() || null,
          reasonLost: isLost ? reasonLost.trim() || null : null,
          ownerId: ownerId ? Number(ownerId) : null,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Could not save deal");
      toast.success("Deal updated");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save deal");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-medium">Details</h2>
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SaveIcon className="size-4" />}
          Save
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label className="text-xs font-medium text-muted-foreground">Stage</Label>
          <NativeSelect value={stage} onChange={(e) => setStage(e.target.value)} className="mt-1 w-full">
            {DEAL_STAGES.map((s) => (
              <NativeSelectOption key={s.value} value={s.value}>
                {s.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label className="text-xs font-medium text-muted-foreground">Value (ex-VAT)</Label>
          <Input
            type="number"
            min={0}
            step="0.01"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="0.00"
            className="mt-1"
          />
        </div>
        <div>
          <Label className="text-xs font-medium text-muted-foreground">Expected close</Label>
          <Input
            type="date"
            value={expectedCloseAt}
            onChange={(e) => setExpectedCloseAt(e.target.value)}
            className="mt-1"
          />
        </div>
        <div>
          <Label className="text-xs font-medium text-muted-foreground">Owner</Label>
          <NativeSelect value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="mt-1 w-full">
            <NativeSelectOption value="">Unassigned</NativeSelectOption>
            {users.map((u) => (
              <NativeSelectOption key={u.id} value={String(u.id)}>
                {u.name?.trim() || u.email}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="sm:col-span-2">
          <Label className="text-xs font-medium text-muted-foreground">Products of interest</Label>
          <Input
            value={productsInterest}
            onChange={(e) => setProductsInterest(e.target.value)}
            placeholder="e.g. Roveki, Lumi Eyes"
            className="mt-1"
          />
        </div>
        <div className="sm:col-span-2">
          <Label className="text-xs font-medium text-muted-foreground">Competitor</Label>
          <Input
            value={competitor}
            onChange={(e) => setCompetitor(e.target.value)}
            placeholder="Optional"
            className="mt-1"
          />
        </div>
        {isLost ? (
          <div className="sm:col-span-2">
            <Label className="text-xs font-medium text-muted-foreground">Reason lost</Label>
            <Input
              value={reasonLost}
              onChange={(e) => setReasonLost(e.target.value)}
              placeholder="Why was this deal lost?"
              className="mt-1"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Attach card — customer + company                                    */
/* ------------------------------------------------------------------ */

interface Recipient {
  customerKey?: string | null;
  name: string;
  email?: string;
}

function AttachCard({
  deal,
  companyNames,
  companiesEnabled,
}: {
  deal: BoardDeal;
  companyNames: string[];
  companiesEnabled: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function patch(body: Record<string, unknown>, ok: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/deals/${deal.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Update failed");
      toast.success(ok);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <h2 className="mb-3 text-sm font-medium">Attached to</h2>
      <CustomerAttach deal={deal} busy={busy} onPatch={patch} />
      <div className="my-4 h-px bg-border" />
      <CompanyAttach
        deal={deal}
        companyNames={companyNames}
        companiesEnabled={companiesEnabled}
        busy={busy}
        onPatch={patch}
      />
    </div>
  );
}

function CustomerAttach({
  deal,
  busy,
  onPatch,
}: {
  deal: BoardDeal;
  busy: boolean;
  onPatch: (body: Record<string, unknown>, ok: string) => Promise<void>;
}) {
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Recipient[]>([]);

  async function search(q: string) {
    setQuery(q);
    if (q.trim().length < 2) return setResults([]);
    try {
      const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`);
      setResults(((await res.json()).results ?? []) as Recipient[]);
    } catch {
      setResults([]);
    }
  }

  async function pick(r: Recipient) {
    if (!r.customerKey) return toast.error("That contact has no customer key");
    setPicking(false);
    setQuery("");
    setResults([]);
    await onPatch({ customerKey: r.customerKey }, "Customer attached");
  }

  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <UserIcon className="size-3.5" /> Customer
      </div>
      {deal.customerKey ? (
        <div className="flex items-center justify-between gap-2">
          <Link
            href={`/contacts/${encodeURIComponent(deal.customerKey)}`}
            className="min-w-0 truncate text-sm font-medium text-primary hover:underline"
          >
            {deal.customerName ?? deal.customerKey}
          </Link>
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPicking((v) => !v)}>
              Change
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              className="text-red-600"
              onClick={() => onPatch({ customerKey: null }, "Customer detached")}
            >
              Detach
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">No customer attached</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setPicking((v) => !v)}>
            Attach
          </Button>
        </div>
      )}

      {picking ? (
        <div className="relative mt-2">
          <SearchIcon className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Search a customer…"
            className="pl-8"
          />
          {results.length ? (
            <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-md border bg-popover shadow-lg">
              {results.map((r) => (
                <button
                  type="button"
                  key={r.customerKey ?? r.email ?? r.name}
                  onClick={() => pick(r)}
                  className="block w-full px-3 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-muted-foreground">{r.email}</div>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CompanyAttach({
  deal,
  companyNames,
  companiesEnabled,
  busy,
  onPatch,
}: {
  deal: BoardDeal;
  companyNames: string[];
  companiesEnabled: boolean;
  busy: boolean;
  onPatch: (body: Record<string, unknown>, ok: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(deal.companyName ?? "");
  const companyLink = companyHref(deal.companyName, companiesEnabled);

  async function save() {
    setEditing(false);
    const next = value.trim();
    if ((deal.companyName ?? "") === next) return;
    await onPatch({ companyName: next || null }, next ? "Company set" : "Company cleared");
  }

  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Building2Icon className="size-3.5" /> Company
      </div>
      {editing ? (
        <div className="flex items-center gap-2">
          <Input
            autoFocus
            list="deal-company-names"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Company / clinic name"
          />
          <datalist id="deal-company-names">
            {companyNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <Button size="sm" disabled={busy} onClick={save}>
            <SaveIcon className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setValue(deal.companyName ?? "");
              setEditing(false);
            }}
          >
            <XIcon className="size-4" />
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          {deal.companyName ? (
            companyLink ? (
              <Link href={companyLink} className="min-w-0 truncate text-sm font-medium text-primary hover:underline">
                {deal.companyName}
              </Link>
            ) : (
              <span className="min-w-0 truncate text-sm font-medium">{deal.companyName}</span>
            )
          ) : (
            <span className="text-sm text-muted-foreground">No company set</span>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
            <PencilLineIcon className="size-4" /> {deal.companyName ? "Edit" : "Set"}
          </Button>
        </div>
      )}
    </div>
  );
}

