import Link from "next/link";
import { HandshakeIcon } from "lucide-react";
import { londonDayStart, londonDayAfter, londonQuarterStart } from "@/lib/crm/time-sql";
import { ChipRow } from "@/components/briefing/chips";
import { DealsViewToggle } from "@/components/deals/deals-view-toggle";
import { StatCard } from "@/components/tremor/stat";
import { PageHeader } from "@/components/page-header";
import { DateRangePicker } from "@/components/date-range-picker";
import { EmptyState } from "@/components/ui/empty-state";
import { AccessDenied } from "@/components/access-denied";
import { PluginDisabled } from "@/components/plugin-disabled";
import { NewDealDialog } from "@/components/deals/new-deal-dialog";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { listBoardDeals, type BoardDeal } from "@/lib/crm/deals";
import { listUsers } from "@/lib/auth/users";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency, formatDate } from "@/lib/format";
import { DEAL_STAGES, dealStageLabel, isDealTerminal, STAGE_PROBABILITY } from "@/lib/crm/constants";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const dynamic = "force-dynamic";

const STAGE_DOT: Record<string, string> = {
  lead: "bg-slate-400",
  contacted: "bg-sky-400",
  sample_sent: "bg-cyan-400",
  interested: "bg-teal-400",
  quote_sent: "bg-amber-400",
  awaiting: "bg-orange-400",
  first_order: "bg-lime-500",
  converted: "bg-emerald-500",
  lost: "bg-rose-400",
};

const num = (v: unknown) => Number(v) || 0;

function dealsHref(stage: string, mine: boolean): string {
  const q = new URLSearchParams();
  if (stage !== "all") q.set("stage", stage);
  if (mine) q.set("owner", "me");
  const s = q.toString();
  return s ? `/deals?${s}` : "/deals";
}

export default async function DealsPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; owner?: string; from?: string; to?: string }>;
}) {
  if (!(await isPluginEnabled("deals"))) return <PluginDisabled title="Deals" name="Deals & pipeline" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Deals" min="sales" />;

  const sp = await searchParams;
  const stageFilter = ["open", "converted", "lost"].includes(sp.stage ?? "") ? (sp.stage as string) : "all";
  const mineOnly = sp.owner === "me";
  // Created-date window (the summary KPIs stay over all deals; this narrows the
  // list). London midnights, not server-local (audit A2); exclusive end via
  // londonDayAfter so the DST-transition days stay exact.
  const fromMs = londonDayStart(sp.from)?.getTime() ?? null;
  const toMs = londonDayAfter(sp.to)?.getTime() ?? null;

  const [allDeals, currency, users] = await Promise.all([listBoardDeals(), storeCurrency(), listUsers()]);
  const owners = users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name, email: u.email }));

  // Summary stats over every deal (filters only narrow the table below).
  const openDeals = allDeals.filter((d) => !isDealTerminal(d.stage));
  const openValue = openDeals.reduce((a, d) => a + num(d.value), 0);
  const forecast = openDeals.reduce((a, d) => a + num(d.value) * (STAGE_PROBABILITY[d.stage] ?? 0), 0);
  const qStart = londonQuarterStart().getTime();
  const wonThisQuarter = allDeals.filter((d) => {
    if (d.stage !== "converted") return false;
    const when = d.closedAt ?? d.createdAt;
    return when != null && new Date(when).getTime() >= qStart;
  });
  const wonValue = wonThisQuarter.reduce((a, d) => a + num(d.value), 0);

  const inWindow = (d: BoardDeal) => {
    if (fromMs == null && toMs == null) return true;
    const created = d.createdAt ? new Date(d.createdAt).getTime() : null;
    if (created == null) return false;
    if (fromMs != null && created < fromMs) return false;
    if (toMs != null && created >= toMs) return false;
    return true;
  };
  const matchesStage = (d: BoardDeal, stage: string) => {
    if (stage === "open") return !isDealTerminal(d.stage);
    if (stage === "converted" || stage === "lost") return d.stage === stage;
    return true;
  };

  const filtered = allDeals.filter(
    (d) => matchesStage(d, stageFilter) && (!mineOnly || d.ownerId === me.id) && inWindow(d),
  );

  // Chip counts describe what CLICKING that chip would give you, which is why
  // they are counted inside the owner + date scope rather than over all deals:
  // the stage chips keep those two filters, so a count taken over everything
  // would promise rows the click cannot produce. "My deals" is the mirror —
  // counted inside the current stage and window, the only things it preserves.
  const ownerScoped = allDeals.filter((d) => (!mineOnly || d.ownerId === me.id) && inWindow(d));
  const stageCount = (s: string) => ownerScoped.filter((d) => matchesStage(d, s)).length;
  const mineCount = allDeals.filter((d) => d.ownerId === me.id && matchesStage(d, stageFilter) && inWindow(d)).length;

  return (
    <div>
      <PageHeader
        title="Deals"
        description="Every sales opportunity in one list — filter by stage or owner, or switch to the kanban pipeline to work deals stage by stage."
      >
        <DateRangePicker label="Created" />
        <DealsViewToggle />
        <NewDealDialog users={owners} defaultOwnerId={me.id} />
      </PageHeader>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Open deals" value={String(openDeals.length)} accentClass="before:bg-sky-500" />
        <StatCard label="Open value" value={formatCurrency(openValue, currency)} sub="ex-VAT, all open stages" accentClass="before:bg-violet-500" />
        <StatCard label="Weighted forecast" value={formatCurrency(forecast, currency)} sub="value × stage probability" accentClass="before:bg-amber-500" />
        <StatCard label="Won this quarter" value={String(wonThisQuarter.length)} sub={formatCurrency(wonValue, currency)} accentClass="before:bg-emerald-500" />
      </div>

      <ChipRow
        className="mb-4"
        groups={[
          {
            chips: (
              [
                ["all", "All", undefined],
                ["open", "Open", "info"],
                ["converted", "Converted", "ok"],
                ["lost", "Lost", "risk"],
              ] as const
            ).map(([s, label, tone]) => ({
              key: s,
              label,
              href: dealsHref(s, mineOnly),
              count: stageCount(s),
              tone,
              active: stageFilter === s,
            })),
          },
          {
            chips: [
              {
                key: "mine",
                label: "My deals",
                href: dealsHref(stageFilter, !mineOnly),
                count: mineCount,
                active: mineOnly,
              },
            ],
          },
        ]}
      />

      {filtered.length === 0 ? (
        <EmptyState
          icon={HandshakeIcon}
          title={allDeals.length === 0 ? "No deals yet" : "No deals match these filters"}
          description={
            allDeals.length === 0
              ? "Create your first deal with the button above, or add one from a customer profile — it will appear here and on the pipeline board."
              : "Try a different stage filter, or clear the owner filter to see the whole team's deals."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Deal</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead className="hidden sm:table-cell">Owner</TableHead>
                <TableHead className="hidden md:table-cell">Expected close</TableHead>
                <TableHead className="hidden lg:table-cell">Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((d: BoardDeal) => (
                <TableRow key={d.id}>
                  <TableCell className="max-w-[22rem] whitespace-normal">
                    <Link href={`/deals/${d.id}`} className="block min-w-0 hover:underline">
                      <span className="block truncate font-medium">{d.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {d.customerKey ? (d.customerName ?? d.customerKey) : "Standalone deal"}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium">
                      <span className={cn("size-1.5 rounded-full", STAGE_DOT[d.stage] ?? "bg-muted-foreground")} />
                      {dealStageLabel(d.stage)}
                    </span>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums whitespace-normal">
                    {d.value ? formatCurrency(d.value, currency) : "—"}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell whitespace-normal">
                    {d.ownerName ?? "Unassigned"}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell whitespace-normal">
                    {formatDate(d.expectedCloseAt)}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell whitespace-normal">{formatDate(d.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {filtered.length} of {allDeals.length} deal{allDeals.length === 1 ? "" : "s"} shown ·{" "}
        {DEAL_STAGES.length} stages — work them on the{" "}
        <Link href="/pipeline" className="text-primary hover:underline">
          pipeline board
        </Link>
        .
      </p>
    </div>
  );
}
