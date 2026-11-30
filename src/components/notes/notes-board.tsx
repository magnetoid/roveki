"use client";

/**
 * Unified Notes board (/notes): every note across the app in one filterable list,
 * plus a composer to create a note attached to any entity (contact / deal / company)
 * or standalone. Personal notes are visible only to their author; shared notes to the
 * whole team.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { BotIcon, Building2Icon, ClockIcon, LoaderCircleIcon, LockIcon, PinIcon, PlusIcon, SearchIcon, StickyNoteIcon, TargetIcon, Trash2Icon, UserIcon, UsersIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RichText } from "@/components/ui/rich-text";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { cn } from "@/lib/utils";
import { formatRelative, formatDate } from "@/lib/format";
import { NOTE_TYPES, noteTypeLabel } from "@/lib/crm/constants";
import type { NoteItem } from "@/lib/crm/notes";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

type EntityKind = "none" | "contact" | "deal" | "company";

interface ContactHit {
  customerKey: string;
  name: string | null;
  email: string | null;
}
interface DealHit {
  id: number;
  title: string;
}

const ENTITY_ICON = { contact: UserIcon, deal: TargetIcon, company: Building2Icon, automation: BotIcon } as const;

export function NotesBoard({
  initial,
  currentUserId,
  isAdmin,
}: {
  initial: NoteItem[];
  currentUserId: number;
  isAdmin: boolean;
}) {
  const [notes, setNotes] = useState<NoteItem[]>(initial);
  const [scope, setScope] = useState<"all" | "mine">("all");
  const [entityFilter, setEntityFilter] = useState<string>("");
  const [q, setQ] = useState("");
  const [composing, setComposing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState<NoteItem | null>(null);

  const load = useCallback(async (opts: { scope: string; entityType: string; q: string }) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (opts.scope === "mine") params.set("scope", "mine");
      if (opts.entityType) params.set("entityType", opts.entityType);
      if (opts.q.trim()) params.set("q", opts.q.trim());
      const res = await fetch(`/api/notes?${params.toString()}`, { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as { notes?: NoteItem[] };
      setNotes(d.notes ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  // Refetch on filter change (debounced for the search box).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = setTimeout(() => void load({ scope, entityType: entityFilter, q }), 250);
    return () => clearTimeout(id);
  }, [scope, entityFilter, q, load]);

  async function togglePin(n: NoteItem) {
    setNotes((list) => list.map((x) => (x.id === n.id ? { ...x, pinned: !x.pinned } : x)));
    try {
      await fetch(`/api/notes/${n.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pinned: !n.pinned }),
      });
    } catch {
      setNotes((list) => list.map((x) => (x.id === n.id ? { ...x, pinned: n.pinned } : x)));
    }
  }

  async function remove(n: NoteItem) {
    const prev = notes;
    setNotes((list) => list.filter((x) => x.id !== n.id));
    const res = await fetch(`/api/notes/${n.id}`, { method: "DELETE" });
    if (!res.ok) {
      setNotes(prev);
      toast.error("Could not delete the note");
    }
  }

  const counts = useMemo(() => notes.length, [notes]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <StickyNoteIcon className="size-4" /> Notes
          <span className="text-xs font-normal text-muted-foreground">{loading ? "…" : counts}</span>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <SearchIcon className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search notes…"
              className="w-44 pl-8"
            />
          </div>
          <NativeSelect
            value={scope}
            onChange={(e) => setScope(e.target.value as "all" | "mine")}
          >
            <NativeSelectOption value="all">All notes</NativeSelectOption>
            <NativeSelectOption value="mine">Mine</NativeSelectOption>
          </NativeSelect>
          <NativeSelect
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
          >
            <NativeSelectOption value="">Any type</NativeSelectOption>
            <NativeSelectOption value="contact">Contacts</NativeSelectOption>
            <NativeSelectOption value="deal">Deals</NativeSelectOption>
            <NativeSelectOption value="company">Companies</NativeSelectOption>
            <NativeSelectOption value="standalone">Standalone</NativeSelectOption>
          </NativeSelect>
          <Button size="sm" onClick={() => setComposing(true)}>
            <PlusIcon className="size-4" /> New note
          </Button>
        </div>
      </div>

      {composing ? (
        <NoteComposer
          onClose={() => setComposing(false)}
          onCreated={() => {
            setComposing(false);
            void load({ scope, entityType: entityFilter, q });
          }}
        />
      ) : null}

      {/* List */}
      {notes.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {loading ? "Loading…" : "No notes yet. Create one and attach it to a contact, deal, company — or nothing."}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {notes.map((n) => {
            const canEdit = n.authorId === currentUserId || isAdmin;
            const EIcon = n.entity.type ? ENTITY_ICON[n.entity.type] : null;
            return (
              <div key={n.id} className="flex flex-col rounded-xl border bg-card p-3 shadow-sm">
                <div className="mb-1.5 flex items-center gap-1.5 text-xs">
                  {n.entity.type && EIcon ? (
                    n.entity.href ? (
                      <Link href={n.entity.href} className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 font-medium hover:bg-muted/70">
                        <EIcon className="size-3" /> <span className="max-w-[10rem] truncate">{n.entity.label}</span>
                      </Link>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 font-medium">
                        <EIcon className="size-3" /> {n.entity.label}
                      </span>
                    )
                  ) : (
                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-muted-foreground">Standalone</span>
                  )}
                  <span className="text-muted-foreground">{noteTypeLabel(n.type)}</span>
                  {n.isPrivate ? (
                    <LockIcon className="size-3 text-amber-600 dark:text-amber-400" role="img" aria-label="Personal — only you"><title>Personal — only you</title></LockIcon>
                  ) : (
                    <UsersIcon className="size-3 text-muted-foreground" role="img" aria-label="Shared with the team"><title>Shared with the team</title></UsersIcon>
                  )}
                  <span className="ml-auto flex items-center gap-1">
                    {canEdit ? (
                      <>
                        <Button type="button" variant="ghost" size="icon-xs" onClick={() => togglePin(n)} title={n.pinned ? "Unpin" : "Pin"}>
                          <PinIcon className={cn("size-3.5", n.pinned ? "text-primary" : "text-muted-foreground")} />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-xs" onClick={() => setDeleting(n)} className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Delete">
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </>
                    ) : n.pinned ? (
                      <PinIcon className="size-3.5 text-primary" />
                    ) : null}
                  </span>
                </div>

                <RichText html={n.body} className="text-sm" />

                <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{n.authorName ?? "Someone"}</span>
                  <span>·</span>
                  <span suppressHydrationWarning>{formatRelative(n.createdAt)}</span>
                  {n.followUpAt ? (
                    <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-400">
                      <ClockIcon className="size-3" /> {formatDate(n.followUpAt)}
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this note?"
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleting) await remove(deleting);
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function NoteComposer({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [body, setBody] = useState("");
  const [type, setType] = useState("note");
  const [kind, setKind] = useState<EntityKind>("none");
  const [entityId, setEntityId] = useState<string | null>(null);
  const [entityLabel, setEntityLabel] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [followUpAt, setFollowUpAt] = useState("");
  const [saving, setSaving] = useState(false);

  // Entity pickers
  const [contactQ, setContactQ] = useState("");
  const [contactHits, setContactHits] = useState<ContactHit[]>([]);
  const [deals, setDeals] = useState<DealHit[]>([]);
  const [dealQ, setDealQ] = useState("");

  // Contact search (all state updates deferred inside the timeout so none run
  // synchronously in the effect body).
  useEffect(() => {
    if (kind !== "contact") return;
    const query = contactQ.trim();
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      if (query.length < 2) {
        setContactHits([]);
        return;
      }
      try {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
        const d = (await res.json().catch(() => ({}))) as { results?: ContactHit[] };
        setContactHits(d.results ?? []);
      } catch {
        /* aborted */
      }
    }, 200);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [contactQ, kind]);

  // Deals list (fetched once when the deal picker opens)
  useEffect(() => {
    if (kind !== "deal" || deals.length) return;
    (async () => {
      try {
        const res = await fetch("/api/deals", { cache: "no-store" });
        const d = (await res.json().catch(() => ({}))) as { deals?: DealHit[]; results?: DealHit[] };
        const list = (d.deals ?? d.results ?? []).map((x) => ({ id: x.id, title: x.title }));
        setDeals(list);
      } catch {
        /* leave empty */
      }
    })();
  }, [kind, deals.length]);

  function pickKind(k: EntityKind) {
    setKind(k);
    setEntityId(null);
    setEntityLabel("");
  }

  async function save() {
    const b = body.trim();
    if (!b || b === "<p></p>") return toast.error("Write the note first");
    if (kind !== "none" && !entityId) return toast.error("Pick what to attach the note to");
    setSaving(true);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entityType: kind === "none" ? null : kind,
          entityId: kind === "none" ? null : entityId,
          type,
          body,
          pinned,
          isPrivate,
          followUpAt: followUpAt || null,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Could not save the note");
      toast.success("Note created");
      onCreated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the note");
    } finally {
      setSaving(false);
    }
  }

  const dealMatches = deals.filter((d) => d.title.toLowerCase().includes(dealQ.trim().toLowerCase())).slice(0, 8);

  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-medium">New note</span>
        <Button type="button" variant="ghost" size="icon-xs" onClick={onClose} aria-label="Close">
          <XIcon className="size-4" />
        </Button>
      </div>

      <div className="space-y-3">
        <RichTextEditor value={body} onChange={setBody} placeholder="Write a note…" minHeight="5rem" />

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">Type</Label>
            <NativeSelect value={type} onChange={(e) => setType(e.target.value)} className="w-full">
              {NOTE_TYPES.map((t) => (
                <NativeSelectOption key={t.value} value={t.value}>
                  {t.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">Attach to</Label>
            <NativeSelect value={kind} onChange={(e) => pickKind(e.target.value as EntityKind)} className="w-full">
              <NativeSelectOption value="none">Nothing (standalone)</NativeSelectOption>
              <NativeSelectOption value="contact">Contact</NativeSelectOption>
              <NativeSelectOption value="deal">Deal</NativeSelectOption>
              <NativeSelectOption value="company">Company</NativeSelectOption>
            </NativeSelect>
          </div>
        </div>

        {/* Entity picker */}
        {kind === "contact" ? (
          <div className="grid gap-1.5">
            {entityId ? (
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <UserIcon className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{entityLabel}</span>
                <Button type="button" variant="ghost" size="xs" onClick={() => { setEntityId(null); setEntityLabel(""); }} className="text-muted-foreground">
                  Change
                </Button>
              </div>
            ) : (
              <div className="relative">
                <Input value={contactQ} onChange={(e) => setContactQ(e.target.value)} placeholder="Search a contact…"  />
                {contactHits.length ? (
                  <div className="absolute z-10 mt-1 max-h-52 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-lg">
                    {contactHits.map((h) => (
                      <button
                        key={h.customerKey}
                        type="button"
                        onClick={() => {
                          setEntityId(h.customerKey);
                          setEntityLabel(h.name ?? h.email ?? h.customerKey);
                          setContactHits([]);
                          setContactQ("");
                        }}
                        className="flex w-full flex-col rounded px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="truncate font-medium">{h.name ?? h.email ?? h.customerKey}</span>
                        {h.email ? <span className="truncate text-xs text-muted-foreground">{h.email}</span> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : kind === "deal" ? (
          <div className="grid gap-1.5">
            {entityId ? (
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <TargetIcon className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{entityLabel}</span>
                <Button type="button" variant="ghost" size="xs" onClick={() => { setEntityId(null); setEntityLabel(""); }} className="text-muted-foreground">
                  Change
                </Button>
              </div>
            ) : (
              <div className="relative">
                <Input value={dealQ} onChange={(e) => setDealQ(e.target.value)} placeholder="Search a deal…"  />
                {dealMatches.length ? (
                  <div className="absolute z-10 mt-1 max-h-52 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-lg">
                    {dealMatches.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setEntityId(String(d.id));
                          setEntityLabel(d.title);
                          setDealQ("");
                        }}
                        className="flex w-full rounded px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="truncate">{d.title}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">{deals.length ? "No matches." : "Loading deals…"}</p>
                )}
              </div>
            )}
          </div>
        ) : kind === "company" ? (
          <div className="grid gap-1.5">
            <Input
              value={entityLabel}
              onChange={(e) => {
                setEntityLabel(e.target.value);
                setEntityId(e.target.value.trim() || null);
              }}
              placeholder="Company name"
            />
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">Follow-up date (optional)</Label>
            <Input type="date" value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)}  />
          </div>
          <div className="flex items-end gap-4 text-sm">
            <Label className="font-normal">
              <Checkbox checked={isPrivate} onCheckedChange={(c) => setIsPrivate(c)} />
              Personal (only me)
            </Label>
            <Label className="font-normal">
              <Checkbox checked={pinned} onCheckedChange={(c) => setPinned(c)} />
              Pin
            </Label>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : <PlusIcon className="size-4" />} Create note
          </Button>
        </div>
      </div>
    </div>
  );
}
