"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** Notes last: written once the order itself is settled. */
export function NotesCard({
  note,
  setNote,
  customerNote,
  setCustomerNote,
}: {
  /** Private to the team. */
  note: string;
  setNote: (v: string) => void;
  /** Goes onto the order the customer sees. */
  customerNote: string;
  setCustomerNote: (v: string) => void;
}) {
  return (
<Card>
    <CardHeader>
      <CardTitle className="text-base">Notes</CardTitle>
    </CardHeader>
    <CardContent className="space-y-3 text-sm">
      <div>
        <label className="mb-1 block text-xs text-muted-foreground">Note to customer (goes on the order)</label>
        <textarea
          className="min-h-[60px] w-full rounded-md border bg-transparent p-2 text-sm outline-none focus:ring-1 focus:ring-ring"
          value={customerNote}
          onChange={(e) => setCustomerNote(e.target.value)}
        />
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted-foreground">Internal note (private)</label>
        <textarea
          className="min-h-[40px] w-full rounded-md border bg-transparent p-2 text-sm outline-none focus:ring-1 focus:ring-ring"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </CardContent>
</Card>
  );
}
