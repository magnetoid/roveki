"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { ArrowUpRightIcon, BookOpenIcon, BoxIcon, Building2Icon, CalendarIcon, CircleCheckIcon, HandshakeIcon, LoaderCircleIcon, MegaphoneIcon, MessagesSquareIcon, SearchIcon, StickyNoteIcon, UserIcon, UsersIcon, WorkflowIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SearchGroup, SearchItem } from "@/app/api/search/route";

// Static pages users can jump to (client-side filtered, instant). Kept small.
// An entry that belongs to a plugin carries its id and is dropped while that
// plugin is off — this list is a second menu, and a menu must not offer a page
// that would only say it has been switched off. plugin-gate-manifest.test.ts
// fails if an entry under a plugin's pages is missing its marker.
const PAGES: { label: string; href: string; plugin?: string }[] = [
  { label: "Overview", href: "/", plugin: "store" },
  { label: "My Day", href: "/dashboard" },
  { label: "Calendar", href: "/calendar" },
  { label: "Conversations", href: "/inbox" },
  { label: "Contacts", href: "/contacts" },
  { label: "Companies", href: "/companies", plugin: "companies" },
  { label: "Lead Finder", href: "/leads", plugin: "leadfinder" },
  { label: "Deals", href: "/deals", plugin: "deals" },
  { label: "Pipeline", href: "/pipeline", plugin: "deals" },
  { label: "Analytics", href: "/analytics", plugin: "store" },
  { label: "Sales analytics", href: "/analytics/sales", plugin: "deals" },
  { label: "Segments", href: "/segments" },
  { label: "Products", href: "/products", plugin: "commerce" },
  { label: "Cohorts", href: "/cohorts", plugin: "commerce" },
  { label: "Automation", href: "/automation", plugin: "automation" },
  { label: "Win-back", href: "/winback", plugin: "winback" },
  { label: "Settings", href: "/settings" },
  { label: "Help & guides", href: "/help" },
];

type IconType = typeof UserIcon;
interface KindMeta {
  Icon: IconType;
  fg: string; // icon colour
  chip: string; // chip background
  noun: string; // singular type name (shown as a subtle right-side tag)
}

/** Per-type icon + colour so result rows are scannable by type at a glance. */
const KIND_META: Record<string, KindMeta> = {
  contact: { Icon: UserIcon, fg: "text-sky-600 dark:text-sky-400", chip: "bg-sky-500/10", noun: "Contact" },
  company: { Icon: Building2Icon, fg: "text-violet-600 dark:text-violet-400", chip: "bg-violet-500/10", noun: "Company" },
  deal: { Icon: HandshakeIcon, fg: "text-emerald-600 dark:text-emerald-400", chip: "bg-emerald-500/10", noun: "Deal" },
  product: { Icon: BoxIcon, fg: "text-amber-600 dark:text-amber-400", chip: "bg-amber-500/10", noun: "Product" },
  note: { Icon: StickyNoteIcon, fg: "text-yellow-600 dark:text-yellow-400", chip: "bg-yellow-500/10", noun: "Note" },
  task: { Icon: CircleCheckIcon, fg: "text-blue-600 dark:text-blue-400", chip: "bg-blue-500/10", noun: "Task" },
  conversation: { Icon: MessagesSquareIcon, fg: "text-teal-600 dark:text-teal-400", chip: "bg-teal-500/10", noun: "Message" },
  segment: { Icon: UsersIcon, fg: "text-fuchsia-600 dark:text-fuchsia-400", chip: "bg-fuchsia-500/10", noun: "Segment" },
  campaign: { Icon: MegaphoneIcon, fg: "text-rose-600 dark:text-rose-400", chip: "bg-rose-500/10", noun: "Campaign" },
  automation: { Icon: WorkflowIcon, fg: "text-indigo-600 dark:text-indigo-400", chip: "bg-indigo-500/10", noun: "Automation" },
  event: { Icon: CalendarIcon, fg: "text-orange-600 dark:text-orange-400", chip: "bg-orange-500/10", noun: "Event" },
  user: { Icon: UsersIcon, fg: "text-cyan-600 dark:text-cyan-400", chip: "bg-cyan-500/10", noun: "Team" },
  doc: { Icon: BookOpenIcon, fg: "text-slate-600 dark:text-slate-400", chip: "bg-slate-500/10", noun: "Guide" },
};
const PAGE_META: KindMeta = { Icon: ArrowUpRightIcon, fg: "text-muted-foreground", chip: "bg-muted", noun: "Page" };

/** Wrap the first case-insensitive match of `q` in `text` so users see WHY a row
 * matched. First occurrence only — enough to orient, cheap to compute. */
function highlight(text: string, q: string): ReactNode {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-primary/15 px-0.5 text-inherit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

type Row = SearchItem & { group: string };

/** The entity group that matches the page you're searching from — that type is
 * fetched deeper and shown first, so searching from /contacts leads with contacts. */
function scopeForPath(pathname: string): { type: string; scope: string } | null {
  if (pathname.startsWith("/companies")) return { type: "Companies", scope: "companies" };
  if (pathname.startsWith("/deals") || pathname.startsWith("/pipeline")) return { type: "Deals", scope: "deals" };
  if (pathname.startsWith("/products") || pathname.startsWith("/cohorts"))
    return { type: "Products", scope: "products" };
  if (
    pathname.startsWith("/contacts") ||
    pathname.startsWith("/inbox") ||
    pathname.startsWith("/winback") ||
    pathname.startsWith("/segments") ||
    pathname.startsWith("/orders") ||
    pathname.startsWith("/leads")
  )
    return { type: "Contacts", scope: "contacts" };
  return null;
}

export function GlobalSearch({ enabledPlugins = [] }: { enabledPlugins?: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  // Memoized so it's referentially stable for the search effect's deps.
  const pageScope = useMemo(() => scopeForPath(pathname), [pathname]);
  // Client-only flag for the portal (false on server, true once mounted).
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Global ⌘K / Ctrl-K to open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Debounced entity search.
  useEffect(() => {
    if (!open) return;
    const query = q.trim();
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      if (query.length < 2) {
        setGroups([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const scopeQs = pageScope ? `&scope=${pageScope.scope}` : "";
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}${scopeQs}`, { signal: ctrl.signal });
        const d = (await res.json().catch(() => ({}))) as { groups?: SearchGroup[] };
        setGroups(d.groups ?? []);
      } catch {
        /* aborted / failed */
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [q, open, pageScope]);

  // Pages group (client-side, instant).
  const ql = q.trim().toLowerCase();
  const pageMatches =
    ql.length >= 1
      ? PAGES.filter((p) => (!p.plugin || enabledPlugins.includes(p.plugin)) && p.label.toLowerCase().includes(ql)).slice(0, 5)
      : [];

  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    setGroups([]);
    setActive(0);
  }, []);

  const go = useCallback(
    (href: string) => {
      close();
      router.push(href);
    },
    [close, router],
  );

  // Focus the input when the palette opens (DOM call, not state).
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, Math.max(0, rows.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = rows[active];
      if (r) go(r.href);
    } else if (e.key === "Escape") {
      close();
    }
  }

  // Build each group's rows, then order them: the current page's entity type
  // leads, then quick-nav Pages, then the remaining entity groups. `rows` is
  // derived FROM this final order so keyboard selection (a single running
  // index) always matches what's on screen.
  const pageRows: Row[] = pageMatches.map((p) => ({ kind: "product" as const, label: p.label, sub: "Page", href: p.href, group: "Pages" }));
  const entityGroups = groups.map((g) => ({ type: g.type, items: g.items.map((it) => ({ ...it, group: g.type })) as Row[] }));
  const priorityGroups = pageScope ? entityGroups.filter((g) => g.type === pageScope.type) : [];
  const otherGroups = entityGroups.filter((g) => !pageScope || g.type !== pageScope.type);
  const groupsToRender = [...priorityGroups, { type: "Pages", items: pageRows }, ...otherGroups].filter((g) => g.items.length);
  const rows: Row[] = groupsToRender.flatMap((g) => g.items);
  const starts = groupsToRender.map((_, i) =>
    groupsToRender.slice(0, i).reduce((a, g) => a + g.items.length, 0),
  );

  const renderGroup = (label: string, items: Row[], start: number) =>
    items.length ? (
      <div key={label} className="px-2 py-1">
        <div className="flex items-center justify-between px-2 pb-0.5 pt-1.5">
          <span className="text-xs font-semibold text-muted-foreground">{label}</span>
          <span className="text-xs tabular-nums text-muted-foreground/50">{items.length}</span>
        </div>
        {items.map((r, i) => {
          const idx = start + i;
          const meta = r.group === "Pages" ? PAGE_META : KIND_META[r.kind] ?? PAGE_META;
          const { Icon } = meta;
          const on = idx === active;
          return (
            <button
              key={`${r.href}-${idx}`}
              type="button"
              onMouseEnter={() => setActive(idx)}
              onClick={() => go(r.href)}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                on ? "bg-accent" : "hover:bg-accent/50",
              )}
            >
              <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", meta.chip)}>
                <Icon className={cn("size-4", meta.fg)} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{highlight(r.label, ql)}</span>
                {r.sub ? <span className="block truncate text-xs text-muted-foreground">{highlight(r.sub, ql)}</span> : null}
              </span>
              <kbd
                className={cn(
                  "shrink-0 rounded border bg-background px-1.5 py-0.5 text-2xs text-muted-foreground transition-opacity",
                  on ? "opacity-100" : "opacity-0",
                )}
                aria-hidden
              >
                ↵
              </kbd>
            </button>
          );
        })}
      </div>
    ) : null;

  const palette = (
    <div className={cn("fixed inset-0 z-[70]", open ? "" : "pointer-events-none")} aria-hidden={!open}>
      <div
        className={cn("absolute inset-0 bg-black/50 transition-opacity", open ? "animate-fade opacity-100" : "opacity-0")}
        onClick={close}
      />
      <div
        className={cn(
          "absolute left-1/2 top-[12vh] w-[92vw] max-w-2xl -translate-x-1/2 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl transition-all",
          open ? "scale-100 opacity-100" : "scale-95 opacity-0",
        )}
        role="dialog"
        aria-label="Search"
      >
        <div className="flex items-center gap-2 border-b px-3">
          <SearchIcon className="size-4 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search everything — contacts, companies, deals, notes, tasks, messages…"
            className="h-11 flex-1 rounded-none border-0 bg-transparent px-0 text-sm focus-visible:ring-0 dark:bg-transparent"
          />
          {loading ? <LoaderCircleIcon className="size-4 animate-spin text-muted-foreground" /> : null}
        </div>

        <div className="max-h-[55vh] overflow-y-auto py-1">
          {q.trim().length < 2 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
              <span className="flex size-11 items-center justify-center rounded-full bg-muted">
                <SearchIcon className="size-5 text-muted-foreground" />
              </span>
              <p className="max-w-sm text-sm text-muted-foreground">
                Search across contacts, companies, deals, products, notes, tasks, conversations, segments, campaigns,
                automations, calendar and team.
              </p>
            </div>
          ) : rows.length === 0 && !loading ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
              <span className="flex size-11 items-center justify-center rounded-full bg-muted">
                <SearchIcon className="size-5 text-muted-foreground" />
              </span>
              <p className="text-sm text-muted-foreground">
                No matches for <span className="font-medium text-foreground">“{q.trim()}”</span>.
              </p>
            </div>
          ) : (
            <>{groupsToRender.map((g, gi) => renderGroup(g.type, g.items, starts[gi]))}</>
          )}
        </div>

        <div className="flex items-center justify-between border-t bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <kbd className="rounded border bg-background px-1 py-0.5 font-sans">↑</kbd>
              <kbd className="rounded border bg-background px-1 py-0.5 font-sans">↓</kbd>
              navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd className="rounded border bg-background px-1 py-0.5 font-sans">↵</kbd>
              open
            </span>
            <span className="hidden items-center gap-1 sm:flex">
              <kbd className="rounded border bg-background px-1 py-0.5 font-sans">esc</kbd>
              close
            </span>
          </div>
          {q.trim().length >= 2 && !loading ? (
            <span className="tabular-nums">
              {rows.length} result{rows.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="bg-background/60 font-normal text-muted-foreground sm:w-64"
        aria-label="Search"
      >
        <SearchIcon className="size-4" />
        <span className="hidden flex-1 text-left sm:inline">Search…</span>
        <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 text-2xs sm:inline">⌘K</kbd>
      </Button>
      {mounted && open
        ? createPortal(palette, document.body)
        : null}
    </>
  );
}
