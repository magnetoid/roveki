import { RiSparkling2Line } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { CHANGELOG, buildVersion } from "@/lib/changelog";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { appLocale } from "@/lib/format";

export const dynamic = "force-dynamic";

function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(appLocale(), { day: "numeric", month: "long", year: "numeric" });
}

export default async function VersionPage() {
  await requirePageUser();
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="What's new" description="Everything that's changed recently — new features, improvements and fixes, newest first.">
        <span
          className="inline-flex items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground"
          title="Running build — package version · deployed commit"
        >
          <RiSparkling2Line className="size-3.5" /> {buildVersion()}
        </span>
      </PageHeader>

      <ol className="relative space-y-4 border-l pl-6">
        {CHANGELOG.map((entry, i) => (
          <li key={entry.version} className="relative">
            {/* timeline dot */}
            <span
              className={`absolute -left-[27px] top-1.5 size-3 rounded-full ring-4 ring-background ${
                i === 0 ? "bg-primary" : "bg-muted-foreground/40"
              }`}
            />
            <Card>
              <CardContent className="space-y-2 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h2 className="font-heading text-base font-medium">{entry.title}</h2>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {entry.version} · {formatDate(entry.date)}
                  </span>
                </div>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {entry.changes.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
    </div>
  );
}
