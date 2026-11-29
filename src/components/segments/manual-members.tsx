"use client";

import { Input } from "@/components/ui/input";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, PlusIcon, SearchIcon, UserPlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";

interface Found {
  customerKey: string;
  name: string | null;
  email: string | null;
}

/** "Add contacts" button + search modal for a MANUAL segment. */
export function AddContactsButton({ segmentId }: { segmentId: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Found[]>([]);
  const [searching, setSearching] = useState(false);
  const [staged, setStaged] = useState<Found[]>([]);
  const [saving, setSaving] = useState(false);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    const query = q.trim();
    // All state changes happen inside the debounced callback — the repo bans
    // calling setState synchronously in an effect body (cascading renders).
    const handle = setTimeout(async () => {
      if (query.length < 2) {
        setResults([]);
        setSearching(false);
        return;
      }
      setSearching(true);
      ctrl.current?.abort();
      ctrl.current = new AbortController();
      try {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(query)}`, { signal: ctrl.current.signal });
        const data = await res.json();
        setResults(Array.isArray(data.results) ? data.results : []);
      } catch {
        /* aborted or failed — leave prior results */
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(handle);
  }, [q, open]);

  function stage(c: Found) {
    setStaged((s) => (s.some((x) => x.customerKey === c.customerKey) ? s : [...s, c]));
    setQ("");
    setResults([]);
  }

  function reset() {
    setQ("");
    setResults([]);
    setStaged([]);
  }

  async function commit() {
    if (!staged.length) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/segments/${segmentId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys: staged.map((s) => s.customerKey) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Couldn't add contacts");
      toast.success(`Added ${data.added} contact${data.added === 1 ? "" : "s"}`);
      setOpen(false);
      reset();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add contacts");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <UserPlusIcon /> Add contacts
      </Button>
      <Modal open={open} onClose={() => { if (!saving) { setOpen(false); reset(); } }} size="lg">
        <ModalHeader title="Add contacts" description="Search by name or email, then add them to this segment." onClose={() => { setOpen(false); reset(); }} />
        <ModalBody className="space-y-3">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search contacts…"
              className="pl-8"
            />
            {searching ? <LoaderCircleIcon className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" /> : null}
          </div>

          {results.length > 0 ? (
            <div className="max-h-56 overflow-y-auto rounded-md border">
              {results.map((c) => {
                const already = staged.some((x) => x.customerKey === c.customerKey);
                return (
                  <button
                    key={c.customerKey}
                    type="button"
                    disabled={already}
                    onClick={() => stage(c)}
                    className="flex w-full items-center justify-between gap-2 border-b px-3 py-2 text-left text-sm outline-none last:border-0 hover:bg-muted focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 disabled:opacity-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{c.name || c.email || c.customerKey}</span>
                      {c.email ? <span className="block truncate text-xs text-muted-foreground">{c.email}</span> : null}
                    </span>
                    {already ? <span className="text-xs text-muted-foreground">added</span> : <PlusIcon className="size-4 shrink-0 text-muted-foreground" />}
                  </button>
                );
              })}
            </div>
          ) : q.trim().length >= 2 && !searching ? (
            <p className="px-1 text-sm text-muted-foreground">No matches.</p>
          ) : null}

          {staged.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">To add ({staged.length})</div>
              <div className="flex flex-wrap gap-1.5">
                {staged.map((c) => (
                  <span key={c.customerKey} className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pl-2.5 pr-1 text-xs">
                    {c.name || c.email || c.customerKey}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setStaged((s) => s.filter((x) => x.customerKey !== c.customerKey))}
                      className="size-4 rounded-full"
                      aria-label="Remove"
                    >
                      <XIcon className="size-3" />
                    </Button>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={() => { setOpen(false); reset(); }} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={commit} disabled={saving || !staged.length}>
            {saving ? <LoaderCircleIcon className="animate-spin" /> : null}
            Add {staged.length || ""} {staged.length === 1 ? "contact" : "contacts"}
          </Button>
        </ModalFooter>
      </Modal>
    </>
  );
}

/** Remove one hand-added contact from a manual segment. */
export function RemoveMemberButton({ segmentId, customerKey }: { segmentId: number; customerKey: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    try {
      const res = await fetch(`/api/segments/${segmentId}/members?key=${encodeURIComponent(customerKey)}`, { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Couldn't remove");
      }
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't remove");
      setBusy(false);
    }
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      onClick={remove}
      disabled={busy}
      aria-label="Remove from segment"
      className="text-muted-foreground hover:text-foreground"
    >
      {busy ? <LoaderCircleIcon className="size-4 animate-spin" /> : <XIcon className="size-4" />}
    </Button>
  );
}
