"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { XIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useContactsSelection } from "@/components/customers/contacts-selection";
import type { AssignableUser } from "@/components/customers/owner-assign";
import { TONE_TINT } from "@/components/briefing/tone";
import { cn } from "@/lib/utils";

/** A manual segment the selection can be dropped into. Rule-based segments are
 *  deliberately absent: their membership comes from their rules and anything
 *  added by hand is erased on the next recompute (the API refuses them too). */
export interface ManualSegmentOption {
  id: number;
  name: string;
}

type Mode = "tag" | "segment" | "owner" | "push" | null;

/**
 * The bulk-action bar — visible only while rows are selected.
 *
 * It renders NOTHING at zero selection, with no reserved space: a permanently
 * present bar reading "0 selected" is a control that spends layout on a state in
 * which it does nothing.
 *
 * Actions are gated individually rather than the bar as a whole. Tagging is open
 * to any seat (removing a consent tag is manager+, but this only ever adds);
 * owner assignment and segment membership are sales+, and a support seat simply
 * does not see them rather than seeing them 403.
 *
 * "Push to Omnisend" appears only when an admin has turned Omnisend writes on —
 * off is the normal state, and a graceful-off feature hides rather than breaks.
 * Even then it does not push contacts: there is no per-contact push path, and
 * inventing one risks writing subscription state. It drops the selection into a
 * manual segment and hands you that segment, which is what the existing
 * (rate-limited, audited, tag-only) segment push consumes.
 */
export function BulkActionBar({
  segments,
  users,
  canAssign,
  omnisendWriteEnabled,
}: {
  segments: ManualSegmentOption[];
  users: AssignableUser[];
  canAssign: boolean;
  omnisendWriteEnabled: boolean;
}) {
  const sel = useContactsSelection();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [tag, setTag] = useState("");
  const [pending, start] = useTransition();

  if (!sel || sel.count === 0) return null;
  const keys = [...sel.selected];

  function done(message: string) {
    toast.success(message);
    setMode(null);
    setTag("");
    sel?.clear();
    router.refresh();
  }

  async function fail(res: Response, fallback: string) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    toast.error(body?.error || fallback);
  }

  function applyTag() {
    const clean = tag.trim();
    if (!clean) return;
    start(async () => {
      const res = await fetch("/api/customers/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "tag", keys, tag: clean }),
      });
      if (res.ok) done(`Tagged ${keys.length} ${keys.length === 1 ? "contact" : "contacts"} “${clean}”`);
      else await fail(res, "Couldn't apply the tag");
    });
  }

  function applyOwner(value: string) {
    start(async () => {
      const res = await fetch("/api/customers/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "owner", keys, assignedUserId: value ? Number(value) : null }),
      });
      if (res.ok) done(value ? `Owner set on ${keys.length} contacts` : `Owner cleared on ${keys.length} contacts`);
      else await fail(res, "Couldn't assign the owner");
    });
  }

  function addToSegment(value: string, thenPush: boolean) {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) return;
    start(async () => {
      const res = await fetch(`/api/segments/${id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys }),
      });
      if (!res.ok) return fail(res, "Couldn't add to the segment");
      const body = (await res.json().catch(() => null)) as { added?: number } | null;
      const added = body?.added ?? keys.length;
      done(
        thenPush
          ? `${added} added. Open the segment to push it to Omnisend.`
          : `${added} added to the segment`,
      );
      if (thenPush) router.push(`/segments/${id}`);
    });
  }

  const segmentPicker = (thenPush: boolean) => (
    <Label>
      <span className="font-normal text-muted-foreground">
        {thenPush
          ? `Add these ${sel.count} to a manual segment, then push that segment:`
          : "Manual segment:"}
      </span>
      <NativeSelect
        size="sm"
        autoFocus
        defaultValue=""
        disabled={pending || segments.length === 0}
        onChange={(e) => addToSegment(e.target.value, thenPush)}
      >
        <NativeSelectOption value="">{segments.length ? "Choose…" : "No manual segments yet"}</NativeSelectOption>
        {segments.map((s) => (
          <NativeSelectOption key={s.id} value={s.id}>
            {s.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Label>
  );

  return (
    <div
      className={cn(
        "mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3.5 py-2.5 print:hidden",
        TONE_TINT.info,
      )}
    >
      <span className="text-sm font-semibold text-foreground">
        {sel.count} selected on this page
      </span>
      <span className="h-3.5 w-px bg-border" aria-hidden />

      {mode === null ? (
        <>
          <Button type="button" variant="ghost" size="sm" onClick={() => setMode("tag")}>
            Add tag
          </Button>
          {canAssign ? (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={() => setMode("segment")}>
                Add to segment
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setMode("owner")}>
                Assign owner
              </Button>
              {omnisendWriteEnabled ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setMode("push")}>
                  Push to Omnisend
                </Button>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}

      {mode === "tag" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyTag();
          }}
          className="flex items-center gap-2"
        >
          <Input
            autoFocus
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            maxLength={60}
            placeholder="Tag to add…"
            className="h-7 w-48 text-sm"
          />
          <Button type="submit" variant="ghost" size="sm" disabled={pending || !tag.trim()}>
            Apply
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setMode(null)}>
            Cancel
          </Button>
        </form>
      ) : null}

      {mode === "segment" ? segmentPicker(false) : null}
      {mode === "push" ? segmentPicker(true) : null}

      {mode === "owner" ? (
        <Label>
          <span className="font-normal text-muted-foreground">Owner:</span>
          <NativeSelect
            size="sm"
            autoFocus
            defaultValue=""
            disabled={pending}
            onChange={(e) => applyOwner(e.target.value)}
          >
            <NativeSelectOption value="">Unassigned</NativeSelectOption>
            {users.map((u) => (
              <NativeSelectOption key={u.id} value={u.id}>
                {u.name || u.email}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Label>
      ) : null}

      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          setMode(null);
          sel.clear();
        }}
        className="ml-auto text-muted-foreground"
      >
        <XIcon className="size-3.5" /> Clear
      </Button>
    </div>
  );
}
