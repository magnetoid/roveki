"use client";

import { useState } from "react";
import { RiDownloadLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Pick a segment and download its members as CSV (centralised in Settings → Export). */
export function SegmentExport({ segments }: { segments: { id: number; name: string }[] }) {
  const [id, setId] = useState("");
  if (!segments.length) return <p className="text-sm text-muted-foreground">No segments yet.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={id}
        onChange={(e) => setId(e.target.value)}
        className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <option value="">Choose a segment…</option>
        {segments.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {id ? (
        <Button variant="outline" size="sm" render={<a href={`/api/segments/${id}/export`} />}>
          <RiDownloadLine /> Export CSV
        </Button>
      ) : (
        <Button variant="outline" size="sm" disabled>
          <RiDownloadLine /> Export CSV
        </Button>
      )}
    </div>
  );
}
