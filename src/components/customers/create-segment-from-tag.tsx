"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiStackLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

export function CreateSegmentFromTag({ tag }: { tag: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  function create() {
    start(async () => {
      const res = await fetch("/api/segments/from-tag", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (res.ok && data.id) {
        toast.success("Segment created — enable push to send it to Omnisend");
        router.push(`/segments/${data.id}`);
      } else {
        toast.error(data.error ?? "Could not create segment");
      }
    });
  }

  return (
    <Button size="sm" variant="outline" onClick={create} disabled={pending} className="gap-1">
      <RiStackLine className="size-4" /> Create segment from “{tag}”
    </Button>
  );
}
