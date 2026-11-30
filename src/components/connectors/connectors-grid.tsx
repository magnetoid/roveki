"use client";

import { useCallback, useMemo, useState } from "react";
// Type-only import — erased at compile time, no server code reaches the client bundle.
import type { ConnectorView } from "@/lib/connectors/registry";
import { ConnectorModal, StatusDot } from "@/components/connectors/connector-modal";
import { appLocale } from "@/lib/format";

function formatChecked(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString(appLocale(), { day: "numeric", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit" });
  return `${date} ${time}`;
}

export function ConnectorsGrid({ initial }: { initial: ConnectorView[] }) {
  const [connectors, setConnectors] = useState(initial);
  const [openId, setOpenId] = useState<string | null>(null);

  /** Re-fetch after save/test so widget lights + stats are current when the modal closes. */
  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/connectors");
      if (!res.ok) return;
      const d = (await res.json()) as { connectors?: ConnectorView[] };
      if (Array.isArray(d.connectors)) setConnectors(d.connectors);
    } catch {
      // Keep the current list; the modal already surfaced any error.
    }
  }, []);

  const groups = useMemo(() => {
    const byCategory = new Map<string, ConnectorView[]>();
    for (const c of connectors) {
      const list = byCategory.get(c.category) ?? [];
      list.push(c);
      byCategory.set(c.category, list);
    }
    return [...byCategory.entries()];
  }, [connectors]);

  const selected = openId ? (connectors.find((c) => c.id === openId) ?? null) : null;

  return (
    <div className="space-y-6">
      {groups.map(([category, items]) => (
        <section key={category}>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">{category}</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((c) => (
              <ConnectorCard key={c.id} connector={c} onOpen={() => setOpenId(c.id)} />
            ))}
          </div>
        </section>
      ))}

      {selected ? (
        <ConnectorModal
          key={selected.id}
          connector={selected}
          onClose={() => setOpenId(null)}
          onUpdated={refresh}
        />
      ) : null}
    </div>
  );
}

function ConnectorCard({ connector: c, onOpen }: { connector: ConnectorView; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex flex-col gap-2 rounded-xl border bg-card p-4 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{c.name}</span>
        <StatusDot light={c.light} />
      </div>
      <p className="line-clamp-2 text-xs text-muted-foreground">{c.description}</p>
      {c.configured ? (
        c.stats.length ? (
          <div className="w-full space-y-0.5">
            {c.stats.map((s) => (
              <div key={s.label} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{s.label}</span>
                <span className="font-medium tabular-nums">{s.value}</span>
              </div>
            ))}
          </div>
        ) : null
      ) : (
        <p className="text-xs text-muted-foreground">Not connected</p>
      )}
      {c.lastTest?.checkedAt ? (
        <p className="mt-auto text-2xs text-muted-foreground" suppressHydrationWarning>
          Checked {formatChecked(c.lastTest.checkedAt)}
        </p>
      ) : null}
    </button>
  );
}
