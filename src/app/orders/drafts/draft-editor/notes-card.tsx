"use client";

import { useId } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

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
  const uid = useId();
  return (
<Card>
    <CardHeader>
      <CardTitle className="text-base">Notes</CardTitle>
    </CardHeader>
    <CardContent className="space-y-3 text-sm">
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-customer`} className="text-xs text-muted-foreground">Note to customer (goes on the order)</Label>
        <Textarea
          id={`${uid}-customer`}
          value={customerNote}
          onChange={(e) => setCustomerNote(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-internal`} className="text-xs text-muted-foreground">Internal note (private)</Label>
        <Textarea
          id={`${uid}-internal`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </CardContent>
</Card>
  );
}
