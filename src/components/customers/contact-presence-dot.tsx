"use client";

import { useEffect, useState } from "react";

interface State {
  online: boolean;
  title?: string | null;
  page?: string | null;
}

/** Live "on the site now" pill for the contact 360 — polls presence for this
 * contact's email and shows only while they're actually browsing the store. */
export function ContactPresenceDot({ email }: { email: string }) {
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    if (!email) return;
    let alive = true;
    async function load() {
      try {
        const res = await fetch(`/api/presence/contact?email=${encodeURIComponent(email)}`, { cache: "no-store" });
        const d = (await res.json()) as State;
        if (alive) setState(d && typeof d.online === "boolean" ? d : { online: false });
      } catch {
        /* ignore — the dot just stays hidden */
      }
    }
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [email]);

  if (!state?.online) return null;
  const where = state.title || state.page;
  return (
    <span
      title={where ? `On the site now — ${where}` : "On the site now"}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
    >
      <span className="relative flex size-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      Online now
    </span>
  );
}
