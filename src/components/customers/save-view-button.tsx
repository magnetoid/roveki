"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { BookmarkIcon, XIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { MAX_CONTACT_VIEWS, MAX_CONTACT_VIEW_NAME, type ContactView } from "@/lib/crm/preferences-constants";

/**
 * "+ Save current filters" — the trailing slot of the contacts chip row.
 *
 * The screen's whole argument is that a saved view beats re-deriving a filter
 * set from memory every morning, so the row has to be able to GROW: the five
 * built-in views are the ones the product knows about, and this is how a rep
 * adds the one their own week is organised around.
 *
 * Three states, because a save button that is always the same button lies about
 * two of them:
 *   · no filters applied  → disabled, and says why (there is nothing to save)
 *   · this exact query is already saved → offers to remove it instead
 *   · otherwise → names it and saves it
 *
 * Persistence is the existing per-key preferences PATCH; this component holds
 * the whole list because that endpoint replaces the key it is given.
 */

/** Params that describe the VIEW. `page` is a position inside a view, not part
 *  of it — saving "page 3 of overdue" would be saving a scroll offset. */
const IGNORED = new Set(["page"]);

function viewQuery(params: URLSearchParams): string {
  const next = new URLSearchParams();
  // Sorted so two identical filter sets typed in a different order are the same
  // saved view, rather than two chips that look alike and both stay un-matched.
  [...params.entries()]
    .filter(([k, v]) => !IGNORED.has(k) && v !== "")
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([k, v]) => next.append(k, v));
  return next.toString();
}

export function SaveViewButton({ views }: { views: ContactView[] }) {
  const params = useSearchParams();
  const router = useRouter();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [pending, start] = useTransition();

  const query = viewQuery(params);
  const existing = views.find((v) => v.query === query) ?? null;
  const full = views.length >= MAX_CONTACT_VIEWS;

  function persist(nextViews: ContactView[], message: string) {
    start(async () => {
      const res = await fetch("/api/settings/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactViews: nextViews }),
      });
      // Braced rather than `return toast.error(...)`: sonner returns the toast
      // id, and a transition callback must resolve to void.
      if (!res.ok) {
        toast.error("Couldn't save your views");
        return;
      }
      setNaming(false);
      setName("");
      toast.success(message);
      router.refresh();
    });
  }

  const chipClass =
    "inline-flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-[5px] text-sm font-medium text-muted-foreground outline-none transition-colors hover:border-solid focus-visible:ring-3 focus-visible:ring-ring/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-dashed disabled:hover:text-muted-foreground";

  if (existing) {
    return (
      <button
        type="button"
        disabled={pending}
        title={`Remove the saved view “${existing.name}”`}
        onClick={() => persist(views.filter((v) => v.id !== existing.id), `Removed “${existing.name}”`)}
        className={chipClass}
      >
        <XIcon className="size-3.5" /> Remove “{existing.name}”
      </button>
    );
  }

  if (!query) {
    return (
      <button type="button" disabled title="Apply a filter first — there is nothing to save yet." className={chipClass}>
        <BookmarkIcon className="size-3.5" /> Save current filters
      </button>
    );
  }

  if (naming) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const clean = name.trim().slice(0, MAX_CONTACT_VIEW_NAME);
          if (!clean) return;
          persist(
            [...views, { id: `v${Date.now().toString(36)}`, name: clean, query }],
            `Saved “${clean}”`,
          );
        }}
        className="flex items-center gap-1.5"
      >
        <Input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_CONTACT_VIEW_NAME}
          placeholder="Name this view…"
          className="h-7 w-44 text-sm"
        />
        <button type="submit" disabled={pending || !name.trim()} className={chipClass}>
          Save
        </button>
        <button type="button" onClick={() => setNaming(false)} className={chipClass}>
          Cancel
        </button>
      </form>
    );
  }

  return (
    <button
      type="button"
      disabled={full}
      title={full ? `You already have ${MAX_CONTACT_VIEWS} saved views — remove one first.` : "Save these filters as a view"}
      onClick={() => setNaming(true)}
      className={chipClass}
    >
      <BookmarkIcon className="size-3.5" /> Save current filters
    </button>
  );
}
