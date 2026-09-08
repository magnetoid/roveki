"use client";

/** Step-stage heading block shared by every wizard step. */
export function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div>
        <h2 className="font-heading text-lg font-semibold tracking-tight">{title}</h2>
        {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** Inline amber issue list under a field — the "why isn't this step green". */
export function IssueList({ issues }: { issues?: string[] }) {
  if (!issues?.length) return null;
  return (
    <ul className="space-y-1">
      {issues.map((msg) => (
        <li key={msg} className="text-xs text-amber-600 dark:text-amber-400">
          {msg}
        </li>
      ))}
    </ul>
  );
}
