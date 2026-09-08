"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { RiRefreshLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/net/api-fetch";

/** Contact-page header action: regenerate the AI summary + next-best-action (the
 * AiSummaryCard below). Persists a fresh summary then refreshes the page so the
 * card — keyed on the summary's timestamp — remounts with the new content. Only
 * rewrites the AI suggestion, never the contact's own fields, so the
 * approve-to-write review step doesn't apply. Hidden when AI is off. */
export function RegenerateSummaryButton({
  customerKey,
  configured,
}: {
  customerKey: string;
  configured: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!configured) return null;

  function regenerate() {
    start(async () => {
      const d = await apiFetch(`/api/customers/${encodeURIComponent(customerKey)}/ai-summary`, {
        method: "POST",
        success: "AI summary regenerated",
      });
      if (d) router.refresh();
    });
  }

  return (
    <Button variant="outline" size="sm" onClick={regenerate} disabled={pending}>
      {pending ? (
        <RiRefreshLine className="size-4 animate-spin" />
      ) : (
        <RiSparkling2Line className="size-4 text-violet-500" />
      )}{" "}
      Regenerate AI summary
    </Button>
  );
}
