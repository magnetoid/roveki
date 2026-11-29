"use client";

import { useState } from "react";
import {
  RiCheckboxCircleLine,
  RiErrorWarningLine,
  RiLoader4Line,
  RiShieldCheckLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

interface AuditCheck {
  name: string;
  ok: boolean;
  detail: unknown;
}

interface AuditResult {
  summary: { passed: number; failed: number; total: number };
  checks: AuditCheck[];
}

function detailText(detail: unknown): string {
  if (detail == null) return "";
  if (typeof detail === "string") return detail;
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

/** Admin "Data integrity" runner — fetches GET /api/audit (read-only
 * reconciliation checks of derived metrics vs raw order data) on demand and
 * renders each check with a pass/fail indicator. */
export function IntegrityCheck() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AuditResult | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/audit");
      const d = (await res.json().catch(() => ({}))) as Partial<AuditResult> & { error?: string };
      if (!res.ok || !Array.isArray(d.checks) || !d.summary) throw new Error(d.error ?? "Audit failed");
      setResult(d as AuditResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Audit failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={run} disabled={loading}>
          {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiShieldCheckLine className="size-4" />}
          {loading ? "Running checks…" : "Run checks"}
        </Button>
        {result ? (
          <span
            className={
              result.summary.failed === 0
                ? "text-xs font-medium text-emerald-600 dark:text-emerald-400"
                : "text-xs font-medium text-rose-600 dark:text-rose-400"
            }
          >
            {result.summary.passed}/{result.summary.total} passed
            {result.summary.failed > 0 ? ` · ${result.summary.failed} failed` : ""}
          </span>
        ) : null}
      </div>

      {error ? <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}

      {result ? (
        <ul className="divide-y divide-border/60 rounded-md border">
          {result.checks.map((c) => (
            <li key={c.name} className="flex items-start gap-2.5 px-3 py-2 text-sm">
              {c.ok ? (
                <RiCheckboxCircleLine className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <RiErrorWarningLine className="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{c.name}</span>
                {detailText(c.detail) ? (
                  <span className="mt-0.5 block break-all font-mono text-11 text-muted-foreground">
                    {detailText(c.detail)}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : !loading && !error ? (
        <p className="text-xs text-muted-foreground">
          Read-only reconciliation of derived metrics (customers, spend, RFM, cohorts, segments) against raw order
          data — safe to run any time.
        </p>
      ) : null}
    </div>
  );
}
