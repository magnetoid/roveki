"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiExternalLinkLine, RiLoader4Line, RiPaletteLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import type { LandingStatus } from "@/lib/landing/types";

/**
 * The one client leaf in the landing-page header — publish/unpublish need a
 * fetch and a router.refresh(), which a server <Link> cannot do.
 *
 * Order follows what the page is FOR at each status. Published: the design is
 * done, so editing and viewing come first and Unpublish sits last as the
 * destructive tail. Draft: the page is unfinished, so "Open builder" is the
 * primary action — it is the only entry point to the Content → Lead form → SEO
 * → Publish checklist at /landing-pages/[id]/build, which nothing else links to.
 */
export function LandingDetailActions({
  id,
  status,
  publicUrl,
  hasDesign,
  canManage,
}: {
  id: number;
  status: LandingStatus;
  publicUrl: string;
  hasDesign: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const published = status === "published";

  async function publish(action: "publish" | "unpublish") {
    setBusy(true);
    try {
      const res = await fetch(`/api/landing-pages/${id}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? "Action failed");
        return;
      }
      toast.success(action === "publish" ? "Published" : "Unpublished");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {published ? null : (
        <Button size="sm" render={<Link href={`/landing-pages/${id}/build`} />}>
          <RiPaletteLine className="size-4" /> Open builder
        </Button>
      )}
      <Button variant="outline" size="sm" render={<Link href={`/landing-pages/${id}/design`} />}>
        <RiPaletteLine className="size-4" /> Open designer
      </Button>
      {published ? (
        <Button variant="outline" size="sm" render={<a href={publicUrl} target="_blank" rel="noreferrer" />}>
          <RiExternalLinkLine className="size-4" /> View live
        </Button>
      ) : null}
      {canManage && !published ? (
        <Button
          size="sm"
          onClick={() => publish("publish")}
          disabled={busy || !hasDesign}
          title={hasDesign ? undefined : "Design the page first"}
        >
          {busy ? <RiLoader4Line className="size-4 animate-spin" /> : null} Publish
        </Button>
      ) : null}
      {canManage && published ? (
        <Button variant="outline" size="sm" className="text-delta-down" onClick={() => publish("unpublish")} disabled={busy}>
          {busy ? <RiLoader4Line className="size-4 animate-spin" /> : null} Unpublish
        </Button>
      ) : null}
    </div>
  );
}
