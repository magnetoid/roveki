"use client";

/**
 * The Live board — who is on the store right now, with the CRM context that
 * makes a visitor worth interrupting your morning for.
 *
 * WHY THIS IS A CLIENT COMPONENT. The narrated headline IS the live number. A
 * server-rendered "7 people on the store right now" is wrong ten seconds later
 * and has no way to know it, so the sentence, the rows and the freshness rail
 * all have to re-read presence on the same interval. The server still renders
 * the FIRST snapshot (`initial`, fetched in the route) so the RSC payload
 * carries real rows and there is no loading flash — the poll only ever replaces
 * a board that was already true.
 *
 * The Briefing primitives it renders (Answer, DataHealth, Panel, PersonRow,
 * StatusDot) hold no state of their own, so they compile into this client graph
 * unchanged; nothing here re-implements them.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Answer, DataHealth, Panel, type HealthRow } from "@/components/briefing/primitives";
import { PersonRow } from "@/components/briefing/rows";
import { StatusDot } from "@/components/briefing/chips";
import {
  FETCH_ERROR_NOTE,
  ORDER_CAPTION,
  agoLabel,
  anonymousSentence,
  anonymousTitle,
  emptyBoard,
  liveCadence,
  liveHeadline,
  presenceStoreNote,
} from "@/lib/analytics/live-copy";
import type { LiveAction, LiveSnapshot, LiveVisitorView } from "@/lib/crm/live-context";

/** How often the board re-reads presence. The narrated cadence sentence is
 *  built from this constant, so the two cannot disagree. */
const POLL_MS = 10_000;
/** The on-site snippet's heartbeat (src/app/api/track/embed/route.ts). */
const HEARTBEAT_SECONDS = 20;

/** Freshness of the newest heartbeat on the board. Past the presence TTL the
 *  list is, by definition, no longer refreshing. */
function heartbeatState(ageMs: number, ttlSeconds: number): HealthRow["state"] {
  if (ageMs < ttlSeconds * 1000) return "ok";
  if (ageMs < ttlSeconds * 2000) return "warn";
  return "stale";
}

function actionClass(primary: boolean): string {
  return cn(
    "inline-flex items-center rounded-[7px] px-3 py-1.5 text-[12.5px] font-bold transition-colors",
    primary ? "bg-foreground text-background hover:bg-foreground/85" : "border text-foreground hover:bg-accent",
  );
}

function RowAction({ action, primary }: { action: LiveAction; primary: boolean }) {
  // `tel:` is not an app route, so it cannot go through next/link.
  return action.external ? (
    <a href={action.href} title={action.why} className={actionClass(primary)}>
      {action.label}
    </a>
  ) : (
    <Link href={action.href} title={action.why} className={actionClass(primary)}>
      {action.label}
    </Link>
  );
}

/** "on /products/hydra-peel-refill · 3rd visit this week · 6 min on site".
 *  Clauses with no data were never generated, so nothing is padded out. */
function VisitorDetail({ v, ageMs }: { v: LiveVisitorView; ageMs: number }) {
  return (
    <span title={`Last heartbeat ${agoLabel(ageMs)}`}>
      {v.page ? (
        <>
          on <code className="rounded bg-muted px-1 py-px font-mono text-[11px]">{v.page}</code>
        </>
      ) : (
        <>page not reported</>
      )}
      {v.clauses.map((c) => (
        <span key={c}> · {c}</span>
      ))}
    </span>
  );
}

export function LivePresence({ initial }: { initial: LiveSnapshot }) {
  const [snap, setSnap] = useState<LiveSnapshot>(initial);
  const [failed, setFailed] = useState(false);
  // Ages arrive server-measured; this is how long ago THIS browser received
  // them. Adding the two avoids reading server epochs against a client clock,
  // which is what made a skewed laptop show "−7s ago".
  const [elapsedMs, setElapsedMs] = useState(0);
  // Stamped on the first tick rather than at construction: reading the clock in
  // a render body is impure, and the value is only ever compared against a
  // later Date.now() inside the interval below, which runs after mount anyway.
  const receivedAt = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/presence", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as LiveSnapshot;
      if (!d || !Array.isArray(d.identified)) throw new Error("shape");
      setSnap(d);
      setFailed(false);
      receivedAt.current = Date.now();
      setElapsedMs(0);
    } catch {
      // Keep the last good board on screen and say so in the rail — a blank
      // page is a worse answer than a stale one that admits it is stale.
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const data = setInterval(() => void load(), POLL_MS);
    // The freshness stamp has to keep moving between polls, or it freezes at
    // "0s ago" for ten seconds and quietly lies about the board being live.
    // First tick also establishes the baseline, for the case where no poll has
    // completed yet — until then this browser received the SERVER's snapshot at
    // mount, so elapsed is measured from here.
    receivedAt.current ??= Date.now();
    const clock = setInterval(() => setElapsedMs(Date.now() - (receivedAt.current ?? Date.now())), 1_000);
    return () => {
      clearInterval(data);
      clearInterval(clock);
    };
  }, [load]);

  const head = liveHeadline({ identified: snap.counts.identified, anonymous: snap.counts.anonymous });
  const lastAge = snap.lastEventAgoMs == null ? null : snap.lastEventAgoMs + elapsedMs;

  const health: HealthRow[] = [
    {
      label: "Last heartbeat",
      age: lastAge == null ? (snap.health.snippetActive ? "nobody on site" : "never") : agoLabel(lastAge),
      state:
        lastAge == null
          ? snap.health.snippetActive
            ? "ok"
            : "stale"
          : heartbeatState(lastAge, snap.health.ttlSeconds),
    },
    {
      label: "Tracking snippet",
      age: snap.health.snippetActive ? "reporting" : "never reported",
      state: snap.health.snippetActive ? "ok" : "stale",
    },
    {
      label: "Presence store",
      age: snap.health.presenceShared ? "Redis" : "this server only",
      state: snap.health.presenceShared ? "ok" : "warn",
    },
  ];
  const note = failed ? FETCH_ERROR_NOTE : presenceStoreNote(snap.health.presenceShared) ?? undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
        <Answer
          eyebrow="Who's on the store · live"
          lead={
            <span className="inline-flex items-baseline gap-2.5">
              <StatusDot tone={head.present ? "ok" : "neutral"} className="translate-y-[-3px] size-2.5" />
              {head.lead}
            </span>
          }
          support={liveCadence({
            pollSeconds: POLL_MS / 1000,
            heartbeatSeconds: HEARTBEAT_SECONDS,
            ttlSeconds: snap.health.ttlSeconds,
          })}
        />
        <DataHealth rows={health} note={note} />
      </div>

      <Panel title="On the store now" caption={ORDER_CAPTION}>
        {snap.counts.total === 0 ? (
          <div className="text-[12.5px] leading-[1.6] text-muted-foreground">
            {emptyBoard(snap.health.snippetActive)}
            {snap.health.snippetActive ? null : (
              <>
                {" "}
                <Link href="/settings/tracking" className="font-bold text-foreground underline underline-offset-2">
                  Install the tracking snippet
                </Link>
                .
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {snap.identified.map((v) => (
              <PersonRow
                key={v.id}
                name={v.name}
                href={v.href ?? undefined}
                badges={v.badges.map((b) => ({ key: b.key, tone: b.tone, label: b.label, why: b.why }))}
                detail={<VisitorDetail v={v} ageMs={v.seenAgoMs + elapsedMs} />}
                action={v.action ? <RowAction action={v.action} primary={v.highlight} /> : undefined}
                highlight={v.highlight}
              />
            ))}

            {snap.anonymous.count > 0 ? (
              <PersonRow
                name={anonymousTitle(snap.anonymous.count)}
                detail={
                  <>
                    {anonymousSentence(snap.anonymous.buckets)}
                    {/* The rollup replaces one card per anonymous visitor, so
                        every page they are on stays reachable rather than being
                        summarised away. */}
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-[12px] text-muted-foreground hover:text-foreground">
                        Pages they&rsquo;re on
                      </summary>
                      <ul className="mt-1 flex flex-col gap-[3px]">
                        {snap.anonymous.pages.map((p) => (
                          <li key={p.path} className="text-[12px] text-muted-foreground">
                            <code className="rounded bg-muted px-1 py-px font-mono text-[11px]">{p.path}</code>
                            {p.count > 1 ? <span className="ml-1.5 tabular-nums">×{p.count}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                }
              />
            ) : null}
          </div>
        )}
      </Panel>
    </div>
  );
}
