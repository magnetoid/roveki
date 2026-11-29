import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/access-denied";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RiCheckLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { ProposalDecision } from "@/components/janus/proposal-decision";
import { ProposalPreview, type ProposalRecord } from "@/components/janus/proposal-preview";
import { getClient } from "@/db";
import { RunRoutineButton } from "@/components/janus/run-routine-button";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { formatRelative } from "@/lib/format";
import { listActivity } from "@/lib/janus/activity";
import { listProposals } from "@/lib/janus/proposals";
import { listRuns } from "@/lib/janus/client";
import { getJanusSettings } from "@/lib/janus/settings";
import { janusKeyStatus } from "@/lib/janus/key";
import { ROUTINES } from "@/lib/janus/routines";

export const dynamic = "force-dynamic";

const OUTCOME: Record<string, { label: string; className: string }> = {
  ok: { label: "Done", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  proposed: { label: "Asked", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  refused: { label: "Not allowed", className: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300" },
  error: { label: "Failed", className: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300" },
};
const DECIDED: Record<string, { label: string; className: string }> = {
  executed: { label: "Approved and done", className: OUTCOME.ok.className },
  rejected: { label: "Declined", className: OUTCOME.refused.className },
  failed: { label: "Approved, not done", className: OUTCOME.error.className },
  expired: { label: "Expired", className: OUTCOME.refused.className },
  running: { label: "Started, did not finish", className: OUTCOME.error.className },
};
const KIND: Record<string, string> = { read: "Looked", write: "Changed", risky: "Needs approval" };

/** For each delete proposal, the note or task it would remove — so the person
 * deciding reads the record itself, not only Janus's account of it. */
async function recordsFor(pending: { id: number; tool: string; payload: unknown }[]): Promise<Map<number, ProposalRecord>> {
  const idOf = (payload: unknown, field: string) => {
    const v = (payload as Record<string, unknown> | null)?.[field];
    return typeof v === "number" && Number.isInteger(v) ? v : null;
  };
  const noteIds = pending.filter((p) => p.tool === "delete_note").map((p) => idOf(p.payload, "noteId")).filter((n): n is number => n != null);
  const taskIds = pending.filter((p) => p.tool === "delete_task").map((p) => idOf(p.payload, "taskId")).filter((n): n is number => n != null);
  const c = getClient();
  const [notes, tasks] = await Promise.all([
    noteIds.length
      ? c.query<{ id: number; body: string; author: string | null; customer_key: string | null }>(
          `select n.id, left(n.body, 1200) as body, u.name as author, n.customer_key
             from notes n left join users u on u.id = n.author_id
            where n.id = any($1::int[]) and n.is_private = false`,
          [noteIds],
        )
      : Promise.resolve({ rows: [] }),
    taskIds.length
      ? c.query<{ id: number; title: string; status: string; assignee: string | null; customer_key: string | null }>(
          `select t.id, t.title, t.status, u.name as assignee, t.customer_key
             from tasks t left join users u on u.id = t.assigned_user_id
            where t.id = any($1::int[])`,
          [taskIds],
        )
      : Promise.resolve({ rows: [] }),
  ]);
  const out = new Map<number, ProposalRecord>();
  for (const p of pending) {
    if (p.tool === "delete_note") {
      const n = notes.rows.find((r) => r.id === idOf(p.payload, "noteId"));
      if (n) out.set(p.id, { kind: "note", text: n.body, detail: `Written by ${n.author ?? "someone"}${n.customer_key ? ` · about ${n.customer_key}` : ""}` });
    } else if (p.tool === "delete_task") {
      const t = tasks.rows.find((r) => r.id === idOf(p.payload, "taskId"));
      if (t) out.set(p.id, { kind: "task", text: t.title, detail: `${t.status}${t.assignee ? ` · assigned to ${t.assignee}` : " · unassigned"}${t.customer_key ? ` · about ${t.customer_key}` : ""}` });
    }
  }
  return out;
}

/**
 * Janus — Roveki's inside brain. This is where a manager decides what it asks
 * for and sees what it has been doing. Core, not a plugin.
 */
export default async function JanusPage() {
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "manager")) return <AccessDenied title="Janus" min="manager" />;

  const [pending, decided, activity, runs, settings, key] = await Promise.all([
    listProposals({ status: ["pending"], limit: 50 }),
    listProposals({ status: ["executed", "rejected", "failed", "expired", "running"], limit: 10 }),
    listActivity(40),
    listRuns(20),
    getJanusSettings(),
    janusKeyStatus(),
  ]);
  const records = await recordsFor(pending);
  const connected = Boolean(settings.url && settings.apiKeySet);
  const cannotRun = !connected ? "Janus is not connected yet — an admin sets this up in Super Admin → Janus." : null;
  const lastRun = (id: string) => runs.find((r) => r.routine === id);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Janus"
        description="Roveki's brain. It reads the business, leaves the team notes and tasks, and asks here before it deletes anything, changes many records at once, or sends anything to a customer."
      >
        {me.role === "admin" ? (
          <Link href="/admin/janus" className="text-sm font-medium text-primary hover:underline">
            Set up
          </Link>
        ) : null}
      </PageHeader>

      {settings.readOnly ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
          Janus is in read-only mode. It can look, but an admin has paused changes and proposals.
        </div>
      ) : null}
      {!key.configured ? (
        <div className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          Janus has no key yet, so it cannot open its door into Roveki. An admin generates one in Super Admin → Janus.
        </div>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-base font-medium">
          Waiting for your decision {pending.length > 0 ? <Badge variant="secondary">{pending.length === 50 ? "50+" : pending.length}</Badge> : null}
        </h2>
        {pending.length === 0 ? (
          <EmptyState icon={RiCheckLine} title="Nothing is waiting." description="When Janus wants to send, delete or change many records at once, it asks here first." />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {pending.map((p) => (
              <Card key={p.id}>
                <CardHeader>
                  <CardTitle className="text-sm">{p.title}</CardTitle>
                  <CardDescription suppressHydrationWarning>
                    Asked {formatRelative(p.createdAt)} · expires {formatRelative(p.expiresAt)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <ProposalPreview tool={p.tool} payload={p.payload} record={records.get(p.id) ?? null} />
                  {p.reason ? (
                    <div className="text-sm">
                      <span className="text-xs font-medium text-muted-foreground">Janus&apos;s reason</span>
                      <p className="mt-0.5 whitespace-pre-wrap break-words">{p.reason}</p>
                    </div>
                  ) : null}
                  {p.customerKey ? (
                    <Link href={`/contacts/${encodeURIComponent(p.customerKey)}`} className="inline-block text-xs font-medium text-primary hover:underline">
                      Open this customer
                    </Link>
                  ) : null}
                  <ProposalDecision id={p.id} />
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-medium">Routines</h2>
        <div className="grid gap-3 lg:grid-cols-2">
          {ROUTINES.map((r) => {
            const last = lastRun(r.id);
            return (
              <Card key={r.id}>
                <CardHeader>
                  <CardTitle className="text-sm">{r.title}</CardTitle>
                  <CardDescription>{r.description}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="text-muted-foreground">
                    {settings.routinesEnabled ? r.schedule : "Scheduled runs are switched off."}
                    {last ? (
                      <span suppressHydrationWarning>
                        {" · "}
                        last {last.status === "started" ? "started" : "failed"} {formatRelative(last.startedAt)}
                        {last.status === "failed" && last.error ? ` — ${last.error}` : ""}
                      </span>
                    ) : (
                      " · never run"
                    )}
                  </div>
                  <RunRoutineButton routine={r.id} disabledReason={cannotRun} />
                  {cannotRun ? <p className="text-xs text-muted-foreground">{cannotRun}</p> : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-medium">What Janus has been doing lately</h2>
        {activity.length === 0 ? (
          <EmptyState icon={RiSparkling2Line} title="Nothing yet." description="Each time Janus looks at or changes something it is recorded. The most recent are listed here." />
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activity.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground" suppressHydrationWarning>
                      {formatRelative(a.at)}
                    </TableCell>
                    <TableCell className="max-w-[36rem]">
                      <span className="break-words">{a.summary}</span>
                      {a.customerKey ? (
                        <Link href={`/contacts/${encodeURIComponent(a.customerKey)}`} className="ml-2 text-xs font-medium text-primary hover:underline">
                          open
                        </Link>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{KIND[a.risk] ?? a.risk}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={OUTCOME[a.outcome]?.className}>
                        {OUTCOME[a.outcome]?.label ?? a.outcome}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      {decided.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-medium">Decided recently</h2>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>What Janus asked</TableHead>
                  <TableHead>Decision</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {decided.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground" suppressHydrationWarning>
                      {formatRelative(p.decidedAt ?? p.createdAt)}
                    </TableCell>
                    <TableCell className="max-w-[36rem]">
                      <span className="break-words">{p.title}</span>
                      {p.decisionNote ? <p className="text-xs text-muted-foreground">Note: {p.decisionNote}</p> : null}
                      {p.status === "failed" && p.error ? <p className="text-xs text-muted-foreground">{p.error}</p> : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={DECIDED[p.status]?.className}>
                        {DECIDED[p.status]?.label ?? p.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
