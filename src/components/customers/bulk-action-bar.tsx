"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCloseLine } from "@/lib/icons/remix-shim";
import { Input } from "@/components/ui/input";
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

  const actionClass =
    "rounded-[6px] px-2 py-1 text-[12.5px] font-bold text-label transition-colors hover:bg-background/70 hover:text-foreground disabled:opacity-50";

  const segmentPicker = (thenPush: boolean) => (
    <label className="flex items-center gap-2 text-[12.5px]">
      <span className="text-muted-foreground">
        {thenPush
          ? `Add these ${sel.count} to a manual segment, then push that segment:`
          : "Manual segment:"}
      </span>
      <select
        autoFocus
        defaultValue=""
        disabled={pending || segments.length === 0}
        onChange={(e) => addToSegment(e.target.value, thenPush)}
        className="h-7 rounded-[6px] border bg-background px-2 text-[12.5px]"
      >
        <option value="">{segments.length ? "Choose…" : "No manual segments yet"}</option>
        {segments.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div
      className={cn(
        "mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[8px] border px-3.5 py-2.5 print:hidden",
        TONE_TINT.info,
      )}
    >
      <span className="text-[12.5px] font-black text-foreground">
        {sel.count} selected on this page
      </span>
      <span className="h-3.5 w-px bg-border" aria-hidden />

      {mode === null ? (
        <>
          <button type="button" className={actionClass} onClick={() => setMode("tag")}>
            Add tag
          </button>
          {canAssign ? (
            <>
              <button type="button" className={actionClass} onClick={() => setMode("segment")}>
                Add to segment
              </button>
              <button type="button" className={actionClass} onClick={() => setMode("owner")}>
                Assign owner
              </button>
              {omnisendWriteEnabled ? (
                <button type="button" className={actionClass} onClick={() => setMode("push")}>
                  Push to Omnisend
                </button>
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
            className="h-7 w-48 text-[12.5px]"
          />
          <button type="submit" disabled={pending || !tag.trim()} className={actionClass}>
            Apply
          </button>
          <button type="button" className={actionClass} onClick={() => setMode(null)}>
            Cancel
          </button>
        </form>
      ) : null}

      {mode === "segment" ? segmentPicker(false) : null}
      {mode === "push" ? segmentPicker(true) : null}

      {mode === "owner" ? (
        <label className="flex items-center gap-2 text-[12.5px]">
          <span className="text-muted-foreground">Owner:</span>
          <select
            autoFocus
            defaultValue=""
            disabled={pending}
            onChange={(e) => applyOwner(e.target.value)}
            className="h-7 rounded-[6px] border bg-background px-2 text-[12.5px]"
          >
            <option value="">Unassigned</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name || u.email}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <button
        type="button"
        onClick={() => {
          setMode(null);
          sel.clear();
        }}
        className="ml-auto inline-flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground"
      >
        <RiCloseLine className="size-3.5" /> Clear
      </button>
    </div>
  );
}
