"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export interface AssignableUser {
  id: number;
  name: string | null;
  email: string;
}

/** Assign / reassign the account owner (salesperson). Read-only label for users
 * without the admin/sales role. */
export function OwnerAssign({
  customerKey,
  currentOwnerId,
  users,
  canAssign,
}: {
  customerKey: string;
  currentOwnerId: number | null;
  users: AssignableUser[];
  canAssign: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = useState(currentOwnerId ? String(currentOwnerId) : "");
  const [pending, start] = useTransition();

  if (!canAssign) {
    const owner = users.find((u) => u.id === currentOwnerId);
    return (
      <span className="text-sm text-muted-foreground">
        Owner: <span className="text-foreground">{owner ? owner.name || owner.email : "Unassigned"}</span>
      </span>
    );
  }

  function onChange(next: string) {
    setValue(next);
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/owner`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignedUserId: next ? Number(next) : null }),
      });
      if (res.ok) {
        toast.success("Account owner updated");
        router.refresh();
      } else {
        toast.error("Could not update owner");
      }
    });
  }

  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Owner</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={pending}
        className="h-9 rounded-lg border bg-background px-2.5 text-sm shadow-sm disabled:opacity-60"
      >
        <option value="">Unassigned</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name || u.email}
          </option>
        ))}
      </select>
    </label>
  );
}
