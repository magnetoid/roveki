"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiLoader4Line, RiUserAddLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Chat-visitor → lead: saves the visitor's email/name as a manual contact and
 * links the chat session to the new customer. */
export function SaveAsContact({
  sessionId,
  email,
  name,
}: {
  sessionId: number;
  email: string;
  name?: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  function save() {
    start(async () => {
      try {
        const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
        const firstName = parts[0] ?? "";
        const lastName = parts.slice(1).join(" ");
        const res = await fetch("/api/customers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, firstName, lastName, chatSessionId: sessionId }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string; key?: string };
        if (res.status === 409 && d.key) {
          const key = d.key;
          toast.error("This visitor is already a customer", {
            action: {
              label: "Open profile",
              onClick: () => router.push(`/contacts/${encodeURIComponent(key)}`),
            },
          });
          return;
        }
        if (!res.ok) throw new Error(d.error ?? "Could not save the contact");
        toast.success("Visitor saved as a contact");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not save the contact");
      }
    });
  }

  return (
    <Button variant="outline" size="sm" onClick={save} disabled={pending}>
      {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiUserAddLine className="size-4" />}
      Save as contact
    </Button>
  );
}
