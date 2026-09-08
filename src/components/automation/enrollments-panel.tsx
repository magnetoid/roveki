"use client";

import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import type { EnrollmentView } from "@/lib/automation/store";

const STATUS_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  enrolled: "default",
  waiting: "secondary",
  completed: "outline",
  exited: "destructive",
};

export function EnrollmentsPanel({ enrollments }: { enrollments: EnrollmentView[] }) {
  if (enrollments.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">No one is enrolled yet.</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Customer</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Step</TableHead>
          <TableHead>Next due</TableHead>
          <TableHead>Enrolled</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {enrollments.map((e) => (
          <TableRow key={e.id}>
            <TableCell className="font-medium">{e.name ?? e.customerKey}</TableCell>
            <TableCell>
              <Badge variant={STATUS_VARIANT[e.status] ?? "secondary"} className="capitalize">
                {e.status}
              </Badge>
            </TableCell>
            <TableCell className="text-right tabular-nums">{e.currentStepIndex + 1}</TableCell>
            <TableCell className="text-muted-foreground">{e.wakeAt ? formatDate(e.wakeAt) : "—"}</TableCell>
            <TableCell className="text-muted-foreground">{e.enrolledAt ? formatDate(e.enrolledAt) : "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
