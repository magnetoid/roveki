import Link from "next/link";
import { ArrowRightIcon, DownloadIcon, ListChecksIcon, SparklesIcon, UsersIcon } from "lucide-react";
import { listSegments } from "@/lib/segments/service";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { listProducts } from "@/lib/analytics/queries";
import { aiConfigured } from "@/lib/crm/ai-summary";
import { PageHeader } from "@/components/page-header";
import { isStoreOn } from "@/lib/plugins";
import { AiSegmentGenerator } from "@/components/segments/ai-segment-generator";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentToolbar } from "@/components/segments/segment-toolbar";
import { PrintButton } from "@/components/print-button";
import { describeCriteria } from "@/lib/segments/describe";
import { CATEGORY_LABELS } from "@/lib/ui/labels";
import { segmentColor } from "@/lib/ui/segment-colors";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { formatNumber, formatRelative } from "@/lib/format";
import type { Segment } from "@/db/schema";

export const dynamic = "force-dynamic";

const CATEGORY_ORDER = ["rfm", "lifecycle", "frequency", "replenishment", "value", "product", "crosssell", "custom"];

function SegmentCard({ s, canExport }: { s: Segment; canExport: boolean }) {
  const c = segmentColor(s.color, s.category);
  const isList = s.mode === "manual";
  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:bg-accent/40">
      {/* colour accent bar */}
      <span className={cn("absolute inset-y-0 left-0 w-1", c.dot)} aria-hidden />

      <Link href={`/segments/${s.id}`} className="flex flex-1 flex-col p-4 pl-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={cn("size-2.5 shrink-0 rounded-full", c.dot)} />
            <span className="font-medium leading-tight group-hover:underline">{s.name}</span>
          </div>
          <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums", c.chip)}>
            {formatNumber(s.memberCount)}
          </span>
        </div>

        {s.description ? (
          <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{s.description}</p>
        ) : null}

        {isList ? (
          <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground/70">Hand-picked list</span> — members only change when you add
            or remove them.
          </p>
        ) : (
          <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground/70">Defined as:</span> {describeCriteria(s.criteria)}
          </p>
        )}

        <div className="mt-3 flex items-center gap-2">
          {isList ? (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-2xs text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300">
              list
            </Badge>
          ) : (
            <Badge variant="outline" className="text-2xs text-muted-foreground">auto-updates</Badge>
          )}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{s.omnisendTag}</code>
          {s.pushEnabled ? <Badge className="bg-emerald-600 text-2xs">push on</Badge> : null}
        </div>
      </Link>

      <div className="flex items-center justify-between border-t px-4 py-2 pl-5">
        {canExport ? (
          <Button size="xs" variant="ghost" className="gap-1 text-muted-foreground" render={<a href={`/api/segments/${s.id}/export`} />}>
            <DownloadIcon className="size-3.5" /> CSV
          </Button>
        ) : <span />}
        <span className="flex items-center gap-3">
          {!isList && s.lastEvaluatedAt ? (
            <span className="text-xs text-muted-foreground/70">checked {formatRelative(s.lastEvaluatedAt)}</span>
          ) : null}
          <Link href={`/segments/${s.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
            Open <ArrowRightIcon className="size-3.5" />
          </Link>
        </span>
      </div>
    </div>
  );
}

export default async function SegmentsPage() {
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Segments & lists" min="sales" />;
  // Exporting segment members is bulk PII — admin/manager only (API-enforced too).
  const canExport = atLeastRole(me.role, "manager");
  const [segments, products, aiOn, storeOn] = await Promise.all([listSegments(), listProducts(), aiConfigured(), isStoreOn()]);

  const lists = segments.filter((s) => s.mode === "manual");
  const smart = segments.filter((s) => s.mode !== "manual");

  const groups = new Map<string, Segment[]>();
  for (const s of smart) {
    const key = s.category ?? "custom";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  const orderedKeys = [...groups.keys()].sort(
    (a, b) => (CATEGORY_ORDER.indexOf(a) + 1 || 99) - (CATEGORY_ORDER.indexOf(b) + 1 || 99),
  );

  return (
    <div>
      <PageHeader
        title="Segments & lists"
        description="Smart segments re-evaluate their rules on every sync; lists are hand-picked and only change when you edit them. Both can target campaigns, automations and pushes."
      >
        {/* The generator writes rules over store fields (orders, spend, products), so it goes with the store. */}
        {storeOn ? <AiSegmentGenerator aiOn={aiOn} /> : null}
        <SegmentToolbar
          products={products.map((p) => ({ id: p.productId, name: p.name ?? `#${p.productId}` }))}
          hasSegments={segments.length > 0}
        />
        <PrintButton title="Segments & lists" />
      </PageHeader>

      {segments.length === 0 ? (
        <EmptyState
          icon={UsersIcon}
          title="No segments yet"
          description="Install the prebuilt RFM, lifecycle, frequency, replenishment and per-product segments, generate one with AI, or build a custom segment or hand-picked list."
        />
      ) : (
        <div className="space-y-8">
          {/* Hand-picked lists */}
          <section>
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <ListChecksIcon className="size-3.5" /> Lists
              <span className="font-normal normal-case text-muted-foreground/70">{lists.length}</span>
              <span className="ml-2 font-normal normal-case tracking-normal text-muted-foreground/70">
                hand-picked contacts for precise targeting
              </span>
            </h2>
            {lists.length === 0 ? (
              <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
                No lists yet. Use <span className="font-medium text-foreground">New list</span> above to hand-pick
                contacts — perfect for VIPs, event invites or a do-not-target set. Lists never change on their own.
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {lists.map((s) => (
                  <SegmentCard key={s.id} s={s} canExport={canExport} />
                ))}
              </div>
            )}
          </section>

          {/* Smart (rule-based) segments, grouped by category */}
          <section>
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <SparklesIcon className="size-3.5" /> Smart segments
              <span className="font-normal normal-case text-muted-foreground/70">{smart.length}</span>
              <span className="ml-2 font-normal normal-case tracking-normal text-muted-foreground/70">
                rule-based, membership updates automatically
              </span>
            </h2>
            <div className="space-y-8">
              {orderedKeys.map((cat) => (
                <section key={cat}>
                  <h3 className="mb-3 text-xs font-semibold text-muted-foreground/80">
                    {CATEGORY_LABELS[cat] ?? cat}
                    <span className="ml-2 font-normal normal-case text-muted-foreground/70">{groups.get(cat)!.length}</span>
                  </h3>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {groups.get(cat)!.map((s) => (
                      <SegmentCard key={s.id} s={s} canExport={canExport} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
