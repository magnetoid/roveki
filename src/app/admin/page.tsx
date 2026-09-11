/**
 * Super Admin — the start page of the admin panel.
 *
 * The question this screen exists to answer is "is the team actually using it?",
 * so it opens with a computed sentence about usage rather than with a grid of
 * links. Everything below supports that sentence: the census strip says how big
 * the installation is and how busy the week was, the chart says what the shape
 * of the last 30 days is, the roster says who is (and is not) in it, and the
 * top-actions panel says what they do when they are. The fifteen admin areas
 * come last, as a directory — the sidebar is already the way in.
 *
 * Read-only throughout: four local counts, the audit-log aggregation, the job
 * heartbeat table and one credentials flag. Nothing here touches WooCommerce or
 * Omnisend.
 */
import { getClient } from "@/db";
import { requirePageUser } from "@/lib/session";
import { isSimulationMode } from "@/lib/settings";
import { getUsageOverview } from "@/lib/admin/usage";
import { usageCopy, isIdle, daysSince, IDLE_DAYS } from "@/lib/admin/usage-copy";
import { ADMIN_AREAS } from "@/lib/admin/areas";
import { overdueJobs } from "@/lib/observability/heartbeat";
import { formatNumber, formatRelative } from "@/lib/format";
import { RiAlertLine } from "@/lib/icons/remix-shim";
import { PageHeader } from "@/components/page-header";
import { SimulationToggle, SIMULATION_EXPLAINER } from "@/components/admin/simulation-toggle";
import { DirectoryCard } from "@/components/admin/directory-card";
import { AreaChart } from "@/components/tremor/area-chart";
import { CountStrip, Eyebrow, Panel, BarRows, type BarRow } from "@/components/briefing/primitives";
import { Chip } from "@/components/briefing/chips";
import { MiniTable } from "@/components/briefing/rows";
import { Notice } from "@/components/briefing/notices";

export const dynamic = "force-dynamic";

/**
 * A scalar count that returns `null` rather than 0 when the query fails. The
 * distinction is the whole point: "no orders" and "the orders table could not be
 * read" look identical as a zero and mean opposite things to whoever is reading
 * this page to decide whether the install is healthy.
 */
async function count(sql: string): Promise<number | null> {
  try {
    const { rows } = await getClient().query(sql, []);
    return Number(rows[0]?.n ?? 0);
  } catch {
    return null;
  }
}

/** An em dash for a count that could not be read; never a confident zero. */
const census = (v: number | null) => (v == null ? "—" : formatNumber(v));

export default async function AdminPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <Notice tone="risk" lead="Restricted:">
        Super Admin is limited to admin accounts. Ask an admin to change your role if you need it.
      </Notice>
    );
  }

  const [users, customers, orders, enriched, simulation, usage, overdue] = await Promise.all([
    // Active accounts only, so this headline and the roster below count the same
    // people. Counting deactivated staff here left "Users 6" sitting above a
    // four-row table with nothing on the page to explain the gap.
    count("select count(*)::int n from users where active = true"),
    count("select count(*)::int n from customer_metrics"),
    count("select count(*)::int n from woo_orders"),
    count("select count(*)::int n from omnisend_contacts"),
    isSimulationMode(),
    getUsageOverview(),
    // Best-effort: the directory's one live badge must never be the reason the
    // admin start page fails to render.
    overdueJobs().catch(() => []),
  ]);

  // `new Date()` rather than `Date.now()`: the React compiler's purity rule
  // rejects the latter in a render, and this route is re-rendered per request
  // (force-dynamic) so the clock is the request's, not a cached one.
  const now = new Date().getTime();
  const accounts = usage.perUser.map((u) => ({
    label: u.name || u.email || "Unnamed account",
    lastActive: u.lastActive,
  }));
  const copy = usageCopy({
    activeToday: usage.activeToday,
    active7d: usage.active7d,
    totalEvents7d: usage.totalEvents7d,
    totalEvents30d: usage.totalEvents30d,
    logins7d: usage.logins7d,
    daily: usage.daily,
    accounts,
    now,
  });

  const censusUnreadable = [users, customers, orders, enriched].some((v) => v == null);

  /* ---- top actions ------------------------------------------------------ */

  const topCount = usage.topActions[0]?.count ?? 0;
  const actionRows: BarRow[] = usage.topActions.map((a) => ({
    label: a.action,
    value: `${formatNumber(a.count)} · ${topCount ? Math.round((a.count / topCount) * 100) : 0}%`,
    pct: topCount ? (a.count / topCount) * 100 : 0,
    colorVar: "var(--chart-1)",
  }));

  /* ---- render ----------------------------------------------------------- */

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            Super Admin
            {/* The role gate made visible — a non-admin never reaches this render. */}
            <span className="rounded-full bg-foreground px-2.5 py-0.5 text-[11.5px] font-black text-background">
              Admin only
            </span>
          </span>
        }
        description={
          <>
            <span className="font-bold text-foreground">{copy.lead}</span>
            {copy.support ? ` ${copy.support}` : null}
          </>
        }
      >
        <SimulationToggle enabled={simulation} />
      </PageHeader>

      {/* The warning belongs beside the numbers it qualifies, and only while it
          is true — an always-on banner is wallpaper. */}
      {simulation ? (
        <Notice tone="warn" lead="Simulation mode is on:" items={[SIMULATION_EXPLAINER]}>
          Every outbound send is being swallowed. The figures on this page are unaffected and still real.
        </Notice>
      ) : null}

      <section className="space-y-2.5">
        <Eyebrow>Installation &amp; usage</Eyebrow>
        <CountStrip
          cols={4}
          cells={[
            { key: "users", label: "Staff accounts", value: census(users), hint: "active logins; deactivated excluded" },
            { key: "customers", label: "Customers", value: census(customers), hint: "contacts with computed metrics" },
            { key: "orders", label: "Orders", value: census(orders), hint: "synced from WooCommerce" },
            {
              key: "enriched",
              label: "Omnisend-enriched",
              value: census(enriched),
              hint: "contacts matched in Omnisend",
            },
            {
              key: "active-today",
              label: "Active today",
              value: formatNumber(usage.activeToday),
              hint: "staff who acted since London midnight",
            },
            {
              key: "active-7d",
              label: "Active · 7 days",
              value: formatNumber(usage.active7d),
              hint: "distinct staff, last 7 days",
            },
            {
              key: "events-7d",
              label: "Actions · 7 days",
              value: formatNumber(usage.totalEvents7d),
              hint: "audit-log rows, incl. system jobs",
            },
            {
              key: "logins-7d",
              label: "Sign-ins · 7 days",
              value: formatNumber(usage.logins7d),
              hint: "successful logins, last 7 days",
            },
          ]}
        />
        <p className="text-[11.5px] leading-[1.5] text-muted-foreground">
          The first four count what the store holds; the last four what the team did, from the audit log.
          {censusUnreadable ? " A dash means that count could not be read — not that it is zero." : null}
        </p>
      </section>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="Daily activity" caption={copy.activityCaption}>
          {usage.daily.length === 0 ? (
            <p className="text-[12.5px] leading-[1.5] text-muted-foreground">
              Nothing to plot yet — a point appears for each London day on which anyone acts.
            </p>
          ) : (
            // Kept as the Recharts area rather than a static SVG: the tooltip is
            // the only way to read a single day's count, and a shape with no
            // readable values is decoration.
            <AreaChart data={usage.daily} height={140} />
          )}
        </Panel>

        <Panel
          title="By user · 30 days"
          caption="Per-user counts exclude system jobs, so they will not add up to the headline above."
        >
          <MiniTable
            columns={[
              { key: "user", label: "User" },
              { key: "events", label: "Actions", align: "right", width: "68px" },
              { key: "last", label: "Last active", align: "right", width: "104px" },
            ]}
            empty="No active staff accounts on file."
            rows={usage.perUser.map((u, i) => {
              const label = accounts[i].label;
              const idle = isIdle(u.lastActive, now);
              const days = daysSince(u.lastActive, now);
              return {
                key: String(u.userId ?? u.email ?? label),
                tone: idle ? ("warn" as const) : undefined,
                cells: [
                  <span key="u" className="inline-flex flex-wrap items-center gap-1.5">
                    {label}
                    {u.role ? <Chip why={`Role: ${u.role}`}>{u.role}</Chip> : null}
                  </span>,
                  formatNumber(u.events30d),
                  <span
                    key="l"
                    className="inline-flex items-center justify-end gap-1"
                    // An active account nobody uses is the thing this block is
                    // here to surface, so the glyph says why it is flagged.
                    title={
                      idle
                        ? days == null
                          ? "No recorded activity at all"
                          : `No activity for ${formatNumber(days)} days (flagged past ${IDLE_DAYS})`
                        : undefined
                    }
                  >
                    {formatRelative(u.lastActive)}
                    {idle ? <RiAlertLine className="size-3 shrink-0" aria-label="idle account" /> : null}
                  </span>,
                ],
              };
            })}
            footer={
              copy.idleLabels.length > 0
                ? `Flagged: no activity in ${IDLE_DAYS} days or more.`
                : undefined
            }
          />
        </Panel>
      </div>

      <Panel
        title="Top actions · 30 days"
        caption="What the team actually does here — audit-log actions, system rows excluded."
      >
        {actionRows.length === 0 ? (
          <p className="text-[12.5px] leading-[1.5] text-muted-foreground">
            No recorded actions yet. Rows appear here as staff create, edit and send.
          </p>
        ) : (
          <BarRows rows={actionRows} />
        )}
      </Panel>

      <section className="space-y-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 className="text-[15px] font-black tracking-[-0.01em] text-foreground">Admin areas</h2>
          <span className="text-[12.5px] text-muted-foreground">
            all {ADMIN_AREAS.length} destinations in this panel, same list the sidebar uses
          </span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {ADMIN_AREAS.map((a) => {
            // Exactly one card carries live state. Every card wearing a badge
            // would be every card wearing none.
            const late = a.key === "health" && overdue.length > 0;
            return (
              <DirectoryCard
                key={a.key}
                href={a.href}
                icon={a.icon}
                title={a.title}
                desc={a.desc}
                status={late ? `${formatNumber(overdue.length)} overdue` : undefined}
                tone={late ? "warn" : "neutral"}
              />
            );
          })}
        </div>
      </section>
    </div>
  );
}
