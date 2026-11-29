"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PlusIcon, TagIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SUGGESTED_TAGS } from "@/lib/crm/constants";

export function TagsPanel({
  customerKey,
  tags,
}: {
  customerKey: string;
  tags: string[];
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState("");
  const [pending, start] = useTransition();

  function add(tag: string) {
    const clean = tag.trim();
    if (!clean) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/tags`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: clean }),
      });
      if (res.ok) {
        setValue("");
        setAdding(false);
        router.refresh();
      } else {
        toast.error("Could not add tag");
      }
    });
  }

  function remove(tag: string) {
    start(async () => {
      const res = await fetch(
        `/api/customers/${encodeURIComponent(customerKey)}/tags?tag=${encodeURIComponent(tag)}`,
        { method: "DELETE" },
      );
      if (res.ok) router.refresh();
      else toast.error("Could not remove tag");
    });
  }

  const unused = SUGGESTED_TAGS.filter((t) => !tags.includes(t));

  return (
    <div className="flex flex-wrap items-center gap-2">
      <TagIcon className="size-4 text-muted-foreground" />
      {tags.length === 0 && !adding ? (
        <span className="text-sm text-muted-foreground">No tags</span>
      ) : null}
      {tags.map((t) => (
        <span
          key={t}
          className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium"
        >
          {t}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => remove(t)}
            disabled={pending}
            className="size-4 rounded-full text-muted-foreground hover:text-destructive"
            aria-label={`Remove ${t}`}
          >
            <XIcon className="size-3" />
          </Button>
        </span>
      ))}

      {adding ? (
        <span className="inline-flex items-center gap-1">
          <Input
            list="tag-suggestions"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add(value);
              if (e.key === "Escape") setAdding(false);
            }}
            placeholder="Add tag…"
            autoFocus
            className="h-7 w-40 px-2 text-xs"
          />
          <datalist id="tag-suggestions">
            {unused.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <Button type="button" size="xs" variant="ghost" onClick={() => add(value)} disabled={pending}>
            Add
          </Button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <PlusIcon className="size-3" /> Tag
        </button>
      )}
    </div>
  );
}
