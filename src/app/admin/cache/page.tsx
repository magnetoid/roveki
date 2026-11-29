import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cacheInventory, cacheCounters, CACHE_NAMESPACES, CACHE_NAMESPACE_INFO, type CacheNamespace } from "@/lib/cache";
import { CacheControls } from "@/components/admin/cache-controls";

export const dynamic = "force-dynamic";

function pct(hits: number, misses: number): string {
  const total = hits + misses;
  return total === 0 ? "—" : `${Math.round((hits / total) * 100)}%`;
}

function since(ms: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min`;
  const hrs = Math.round(mins / 60);
  return hrs < 24 ? `${hrs} hr` : `${Math.round(hrs / 24)} days`;
}

/**
 * Super Admin → Cache: is the cache working, what is in it, and clear it.
 *
 * The question this page exists to answer is the first one. Every page in this
 * app is force-dynamic, so Next's own data cache never engages and this layer is
 * the ONLY thing standing between a page view and re-running its heavy SQL.
 * Whether it is shared (Redis) or per-instance (a Map inside one serverless
 * function) changes its value enormously, and until now nothing reported which.
 */
export default async function AdminCachePage() {
  const me = await requirePageUser();
  if (me.role !== "admin") redirect("/");

  const [inventory, counters] = await Promise.all([cacheInventory(), Promise.resolve(cacheCounters())]);
  const byName = new Map(inventory.namespaces.map((n) => [n.name, n]));
  const shared = inventory.backend === "redis";

  return (
    <div className="space-y-6">
      <PageHeader title="Cache" description="What the app keeps in memory so it doesn't recompute the same figures on every page view." />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Where the cache lives</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {inventory.redis.configured && !inventory.redis.healthy ? (
            <p className="rounded-md border border-rose-500/40 bg-rose-500/10 p-3">
              <strong>A shared cache is configured but is not responding.</strong> The app has stopped calling it
              for the next {Math.ceil(inventory.redis.pausedForMs / 1000)}s and is using per-copy memory instead,
              so pages still work — they are just slower than they should be. Common causes: an expired or
              rotated access token, or the cache provider rate-limiting or suspending the database (usually a
              free-tier limit). Worth checking now: until it is fixed you are paying for a shared cache and not
              getting one.
            </p>
          ) : shared ? (
            <p className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3">
              <strong>Shared cache is on.</strong> Every copy of the app reads the same cache, and clearing it
              here clears it everywhere. This is the arrangement you want.
              <br />
              <span className="mt-1 block text-muted-foreground">
                {inventory.redis.transport === "tcp"
                  ? "Connected over the standard Redis protocol"
                  : "Connected over the REST API"}
                {inventory.redis.endpoint ? ` — ${inventory.redis.endpoint}` : ""}
              </span>
            </p>
          ) : (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
              <strong>No shared cache configured — running on per-copy memory.</strong> The app runs as many
              short-lived copies at once, and each keeps its own small cache (500 entries, lost when that copy
              shuts down). In practice most page views land on a copy that has never seen the query before and
              recompute it from scratch, so the cache is doing very little. Clearing here only affects the copy
              that served this page.
              <br />
              <span className="mt-2 block">
                Configuring Redis is the single largest speed change available to this app, and it needs no
                code — set either a REST endpoint (<code>KV_REST_API_URL</code> + <code>KV_REST_API_TOKEN</code>)
                or a standard connection URL (<code>REDIS_URL</code>, starting <code>redis://</code> or{" "}
                <code>rediss://</code>) and the app switches over on its own.
              </span>
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Entries held</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-26 leading-none font-semibold tracking-[-0.02em] tabular-nums">{inventory.total}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {inventory.perInstance ? "on the copy that served this page" : "across the whole app"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Served from cache</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-26 leading-none font-semibold tracking-[-0.02em] tabular-nums">{pct(counters.hits, counters.misses)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {counters.hits + counters.misses} reads in the last {since(counters.since)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Recomputed</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-26 leading-none font-semibold tracking-[-0.02em] tabular-nums">{counters.misses}</p>
            <p className="mt-1 text-xs text-muted-foreground">queries that had to run in full</p>
          </CardContent>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">
        The two rates above are counted inside a single copy of the app since it started, not across all of
        them — treat them as a sample, not a total. The entry count is exact
        {inventory.perInstance ? " for that one copy" : " for the whole app"}.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What&rsquo;s cached</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {CACHE_NAMESPACES.map((ns) => {
            const info = CACHE_NAMESPACE_INFO[ns as CacheNamespace];
            const live = byName.get(ns);
            return (
              <div key={ns} className="flex flex-wrap items-start justify-between gap-3 border-b pb-3 last:border-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{info.label}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{info.detail}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {live ? `${live.keys} held` : "empty"}
                  </span>
                  <CacheControls namespace={ns} label={info.label} />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Clear everything</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-sm text-muted-foreground">
            Safe to do at any time. Everything here is worked out from your database and is rebuilt the next
            time someone opens the page — the only cost is that a few page loads will be slower than usual.
            Nothing is deleted.
          </p>
          <CacheControls namespace="all" label="everything" />
        </CardContent>
      </Card>
    </div>
  );
}
