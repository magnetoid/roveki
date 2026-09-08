"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiContractLeftRightLine,
  RiLoader4Line,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { contactDisplayName, formatCurrency, formatDate, formatNumber } from "@/lib/format";
import type { DuplicatePair, DuplicateContact, DuplicateReason } from "@/lib/crm/merge";

const REASON_LABELS: Record<DuplicateReason, string> = {
  phone: "Same phone",
  company: "Same company + last name",
  name: "Same first + last name",
};

const displayName = (c: DuplicateContact): string => contactDisplayName(c, c.key);

function ContactCard({
  contact,
  currency,
  matchedField,
  action,
}: {
  contact: DuplicateContact;
  currency: string;
  matchedField: DuplicateReason;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-md border bg-background p-3">
      <div className="flex items-center gap-1.5">
        <Link
          href={`/contacts/${encodeURIComponent(contact.key)}`}
          className="truncate font-medium hover:underline"
        >
          {displayName(contact)}
        </Link>
        <Badge
          variant="outline"
          className="px-1 py-0 text-[10px] font-normal text-muted-foreground"
        >
          {contact.source === "manual" ? "manual" : "store"}
        </Badge>
      </div>
      <div className="truncate text-xs text-muted-foreground">{contact.email ?? contact.key}</div>
      <div className="mt-1 text-xs text-muted-foreground">
        {formatNumber(contact.ordersCount)} orders · {formatCurrency(contact.totalSpent, currency)}
      </div>
      {/* Which record is older, and which is still being used — the two things
          that decide which one to keep. Labelled honestly: most customers check
          out as guests and have no store account, so "Known since" is the first
          order rather than an account that does not exist. There is no
          last-login: customers do not sign in here, and WooCommerce's customer
          record has no such field. */}
      <div className="text-xs text-muted-foreground">
        {contact.accountCreatedAt
          ? `Account created ${formatDate(contact.accountCreatedAt)}`
          : contact.firstOrderAt
            ? `Known since ${formatDate(contact.firstOrderAt)} (first order — no store account)`
            : "No account or order date on file"}
      </div>
      <div className="text-xs text-muted-foreground">
        {contact.lastOrderAt ? `Last order ${formatDate(contact.lastOrderAt)}` : "Never ordered"}
      </div>
      {matchedField === "phone" && contact.phone ? (
        <div className="text-xs text-muted-foreground">Phone: {contact.phone}</div>
      ) : null}
      {matchedField === "company" && contact.company ? (
        <div className="text-xs text-muted-foreground">Company: {contact.company}</div>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function MergePairCard({ pair, currency }: { pair: DuplicatePair; currency: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // The contact that will be kept; the other one is merged away.
  const [winner, setWinner] = useState<DuplicateContact | null>(null);
  const [done, setDone] = useState(false);

  const { a, b } = pair;
  const loserOf = (w: DuplicateContact) => (w.key === a.key ? b : a);

  function confirmMerge() {
    if (!winner) return;
    const loser = loserOf(winner);
    start(async () => {
      try {
        const res = await fetch("/api/customers/merge", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ loserKey: loser.key, winnerKey: winner.key }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(d.error ?? "The merge failed");
        toast.success("Contacts merged", {
          description: `${displayName(loser)} was merged into ${displayName(winner)}.`,
        });
        setWinner(null);
        setDone(true);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "The merge failed");
      }
    });
  }

  if (done) return null;

  const keepButton = (contact: DuplicateContact) => (
    <Button variant="outline" size="sm" onClick={() => setWinner(contact)}>
      <RiContractLeftRightLine className="size-3.5" /> Merge → keep this one
    </Button>
  );

  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-normal">
          {REASON_LABELS[pair.reason]}
        </Badge>
        <span className="truncate">{pair.matched}</span>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <ContactCard contact={a} currency={currency} matchedField={pair.reason} action={keepButton(a)} />
        <ContactCard contact={b} currency={currency} matchedField={pair.reason} action={keepButton(b)} />
      </div>
      {winner ? (
        <Modal
          open
          onClose={() => !pending && setWinner(null)}
          size="md"
          closeOnBackdrop={!pending}
        >
          <ModalHeader title="Merge contacts" onClose={() => !pending && setWinner(null)} />
          <ModalBody className="space-y-3 text-sm">
            <p>
              <strong>{displayName(loserOf(winner))}</strong>{" "}
              <span className="text-muted-foreground">({loserOf(winner).key})</span> will be merged
              into <strong>{displayName(winner)}</strong>{" "}
              <span className="text-muted-foreground">({winner.key})</span>.
            </p>
            <p className="text-muted-foreground">
              This moves all messages, notes, tasks, deals, complaints, documents, samples,
              training, invoices and history to the surviving contact. The merge persists across
              store syncs — future orders under the merged email keep counting toward the
              surviving contact, and the merged record stays visible on the Deduplication page.
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" onClick={() => setWinner(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={confirmMerge} disabled={pending}>
              {pending ? (
                <RiLoader4Line className="size-4 animate-spin" />
              ) : (
                <RiContractLeftRightLine className="size-4" />
              )}
              Merge contacts
            </Button>
          </ModalFooter>
        </Modal>
      ) : null}
    </div>
  );
}
