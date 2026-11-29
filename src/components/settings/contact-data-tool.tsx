"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  RiSearchLine,
  RiDownloadLine,
  RiDeleteBinLine,
  RiLoader4Line,
  RiCloseLine,
  RiShieldCheckLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { apiFetch } from "@/lib/net/api-fetch";

interface Contact {
  customerKey: string;
  name: string;
  email: string | null;
  phone: string | null;
}

/** Admin GDPR tool — search a contact, then export or permanently delete all of
 * their CRM data (for a data-subject access / erasure request). Moved here off
 * the contact 360 so these irreversible actions live in one admin place. */
export function ContactDataTool() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Contact[]>([]);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Debounced search. Too-short queries are cleared in onChange, so the effect
  // only ever schedules a fetch (no synchronous setState in the effect body).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`);
        const d = (await res.json().catch(() => ({}))) as { results?: Contact[] };
        setResults(d.results ?? []);
      } catch {
        setResults([]);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  function clear() {
    setSelected(null);
    setQuery("");
    setResults([]);
  }

  async function del() {
    if (!selected) return;
    setDeleting(true);
    const ok = await apiFetch(`/api/customers/${encodeURIComponent(selected.customerKey)}/gdpr`, {
      method: "DELETE",
      success: "CRM data deleted",
      errorMessage: "Delete failed",
    });
    setDeleting(false);
    if (ok) {
      clear();
      router.refresh();
    }
  }

  const inputCls = "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-1 text-sm font-medium">Contact data (GDPR)</div>
      <p className="mb-3 text-xs text-muted-foreground">
        Export or permanently delete all CRM data (contact, notes, tasks, deals, tags, messages…) for one contact — for a
        data-subject access or erasure request. WooCommerce order history is never modified.
      </p>
      <p className="mb-3 text-xs text-muted-foreground">
        <strong className="text-foreground">Consent record</strong> answers a different question — why we were allowed to
        contact this person: what evidences it, every opt-in and opt-out since, and, stated plainly, what this system
        cannot show.
      </p>

      {selected ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-lg border bg-background px-3 py-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{selected.name}</div>
              <div className="truncate text-xs text-muted-foreground">{selected.email ?? selected.customerKey}</div>
            </div>
            <Button variant="ghost" size="xs" onClick={clear} aria-label="Choose a different contact">
              <RiCloseLine className="size-4" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1"
              render={<a href={`/api/customers/${encodeURIComponent(selected.customerKey)}/gdpr`} />}
            >
              <RiDownloadLine className="size-3.5" /> Export (GDPR)
            </Button>
            {/* A different question from the SAR above, and deliberately its own
                artefact: "why were we allowed to contact this person?" — the
                evidence, the history, and what we cannot show. */}
            <Button
              variant="outline"
              size="sm"
              className="gap-1"
              render={<a href={`/api/customers/${encodeURIComponent(selected.customerKey)}/consent`} />}
            >
              <RiShieldCheckLine className="size-3.5" /> Consent record
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-1 text-destructive hover:text-destructive"
              disabled={deleting}
              onClick={() => setConfirming(true)}
            >
              {deleting ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiDeleteBinLine className="size-3.5" />}
              Delete CRM data
            </Button>
          </div>
          <ConfirmDialog
            open={confirming}
            title="Delete CRM data?"
            description={`Delete ALL CRM data (notes, tasks, deals, tags, contact, etc.) for ${selected.name}? This cannot be undone. WooCommerce orders are not affected.`}
            confirmLabel="Delete"
            destructive
            onConfirm={del}
            onClose={() => setConfirming(false)}
          />
        </div>
      ) : (
        <div>
          <div className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2">
            <RiSearchLine className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => {
                const v = e.target.value;
                setQuery(v);
                if (v.trim().length < 2) setResults([]);
              }}
              placeholder="Search a contact by name or email…"
              className={inputCls + " border-0 px-0 py-0 focus-visible:ring-0"}
            />
          </div>
          {results.length > 0 ? (
            <ul className="mt-1 divide-y divide-border/60 overflow-hidden rounded-lg border bg-background">
              {results.map((r) => (
                <li key={r.customerKey}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(r);
                      setResults([]);
                    }}
                    className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted/50"
                  >
                    <span className="text-sm font-medium">{r.name}</span>
                    <span className="text-xs text-muted-foreground">{r.email ?? r.customerKey}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}
