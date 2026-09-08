import { RiGitMergeLine } from "@/lib/icons/remix-shim";
import { formatDate } from "@/lib/format";
import type { listMergedIdentities } from "@/lib/crm/merge";

type MergedIdentity = Awaited<ReturnType<typeof listMergedIdentities>>[number];

export function MergedIdentitiesBanner({ mergedIdentities }: { mergedIdentities: MergedIdentity[] }) {
  return mergedIdentities.length > 0 ? (
    <div className="mt-4 flex items-start gap-3 rounded-xl border border-sky-300 bg-sky-50 p-4 text-sm dark:border-sky-500/30 dark:bg-sky-500/10">
      <RiGitMergeLine className="mt-0.5 size-4 shrink-0 text-sky-600" />
      <div className="min-w-0">
        <span className="font-medium">Merged contact.</span> This record also includes everything from{" "}
        {mergedIdentities.length === 1 ? "a merged duplicate" : `${mergedIdentities.length} merged duplicates`} —
        orders and messages arriving under {mergedIdentities.length === 1 ? "that address" : "those addresses"} keep
        folding in here automatically:
        <ul className="mt-1.5 space-y-0.5">
          {mergedIdentities.map((m) => (
            <li key={m.oldKey} className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium">{m.oldKey}</span>
              <span className="text-xs text-muted-foreground">
                · merged {m.mergedAt ? formatDate(m.mergedAt) : ""}
                {m.mergedByName ? ` by ${m.mergedByName}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  ) : null;
}
