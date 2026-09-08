"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiGitMergeLine, RiLoader4Line, RiArrowGoBackLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/modal";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";

export interface MergeRecordView {
  oldKey: string;
  newKey: string;
  winnerName: string | null;
  mergedAt: string | null;
  mergedByName: string | null;
}

/** The persistent register of merged customers, with per-row unmerge. */
export function MergedCustomersPanel({ merges }: { merges: MergeRecordView[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [target, setTarget] = useState<MergeRecordView | null>(null);

  function confirmUnmerge() {
    if (!target) return;
    start(async () => {
      try {
        const res = await fetch("/api/customers/unmerge", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ oldKey: target.oldKey }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(d.error ?? "Unmerge failed");
        toast.success("Unmerged", {
          description: `${target.oldKey} is its own contact again — store data separates on the rebuild that just started.`,
        });
        setTarget(null);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Unmerge failed");
      }
    });
  }

  if (merges.length === 0) {
    return (
      <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        No merged customers yet. When you merge a duplicate pair above, the merge is recorded here permanently — future
        store syncs keep folding the merged identity into the surviving contact.
      </p>
    );
  }

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Merged identity</TableHead>
            <TableHead>Lives on as</TableHead>
            <TableHead>Merged</TableHead>
            <TableHead className="w-28" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {merges.map((m) => (
            <TableRow key={m.oldKey}>
              <TableCell>
                <span className="flex items-center gap-1.5 font-medium">
                  <RiGitMergeLine className="size-3.5 text-sky-600" /> {m.oldKey}
                </span>
              </TableCell>
              <TableCell>
                <Link href={`/contacts/${encodeURIComponent(m.newKey)}`} className="group block">
                  <span className="font-medium group-hover:underline">{m.winnerName ?? m.newKey}</span>
                  {m.winnerName ? <span className="block text-xs text-muted-foreground">{m.newKey}</span> : null}
                </Link>
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {m.mergedAt ? formatDate(m.mergedAt) : "—"}
                {m.mergedByName ? ` · ${m.mergedByName}` : ""}
              </TableCell>
              <TableCell className="text-right">
                <Button variant="ghost" size="xs" className="gap-1 text-muted-foreground" onClick={() => setTarget(m)}>
                  <RiArrowGoBackLine className="size-3.5" /> Unmerge
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {target ? (
        <Modal open onClose={() => !pending && setTarget(null)} size="md" closeOnBackdrop={!pending}>
          <ModalHeader title="Unmerge contact" onClose={() => !pending && setTarget(null)} />
          <ModalBody className="space-y-3 text-sm">
            <p>
              <strong>{target.oldKey}</strong> will become its own contact again, separate from{" "}
              <strong>{target.winnerName ?? target.newKey}</strong>.
            </p>
            <p className="text-muted-foreground">
              Orders and store data split apart on the rebuild this triggers, and future syncs keep them separate. One
              thing does NOT undo: messages, notes, tasks, deals and other records that the merge moved stay on the
              surviving contact.
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={confirmUnmerge} disabled={pending}>
              {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiArrowGoBackLine className="size-4" />}
              Unmerge
            </Button>
          </ModalFooter>
        </Modal>
      ) : null}
    </div>
  );
}
