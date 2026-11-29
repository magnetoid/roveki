"use client";

import { useState } from "react";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

/** Pick a segment and download its members as CSV (centralised in Settings → Export). */
export function SegmentExport({ segments }: { segments: { id: number; name: string }[] }) {
  const [id, setId] = useState("");
  if (!segments.length) return <p className="text-sm text-muted-foreground">No segments yet.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NativeSelect
        value={id}
        onChange={(e) => setId(e.target.value)}
        size="sm"
      >
        <NativeSelectOption value="">Choose a segment…</NativeSelectOption>
        {segments.map((s) => (
          <NativeSelectOption key={s.id} value={s.id}>
            {s.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {id ? (
        <Button variant="outline" size="sm" render={<a href={`/api/segments/${id}/export`} />}>
          <DownloadIcon /> Export CSV
        </Button>
      ) : (
        <Button variant="outline" size="sm" disabled>
          <DownloadIcon /> Export CSV
        </Button>
      )}
    </div>
  );
}
