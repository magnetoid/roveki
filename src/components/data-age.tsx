import { derivedDataAgeMs, MAX_RECOMPUTE_GAP_MS } from "@/lib/analytics/recompute-queue";

/**
 * "As of when" for a page whose numbers all come from the nightly rebuild.
 *
 * Every figure on Analytics, Insights, Store Pulse and the dashboard is derived
 * from `customer_metrics`, and until now the rebuild timestamp on those rows was
 * displayed nowhere in the app. For seven days in August 2026 those pages showed
 * week-old spend, RFM, lifecycle and reorder status with no indication that
 * anything was wrong; a customer emailed about an order, a rep saw them still
 * marked overdue, and that was the entire detection mechanism.
 *
 * A timestamp on the page is the cheapest possible fix and the only one that
 * reaches the people actually reading the numbers. The staleness alert goes to
 * admins; this goes to whoever is about to make a decision.
 *
 * Quiet when fresh — a warning that is always on screen is furniture. Past the
 * point where a rebuild should have happened it becomes a visible amber line
 * saying so in plain words.
 */

const HOUR_MS = 3_600_000;

/** Freshness in the two words a reader needs. Exported for the tests, which is
 * the point: the thresholds are the claim being made, so they are checkable. */
export function describeDataAge(ageMs: number): { text: string; stale: boolean } {
  if (!Number.isFinite(ageMs)) {
    // The metrics table is empty or has never been stamped. This is the most
    // broken state there is, and the signal it replaced scored it as perfect.
    return { text: "Figures have never been built", stale: true };
  }
  const stale = ageMs > MAX_RECOMPUTE_GAP_MS;
  const hours = Math.floor(ageMs / HOUR_MS);
  if (hours < 1) return { text: "Figures updated within the hour", stale };
  if (hours < 24) return { text: `Figures updated ${hours} hour${hours === 1 ? "" : "s"} ago`, stale };
  const days = Math.floor(hours / 24);
  return { text: `Figures last updated ${days} day${days === 1 ? "" : "s"} ago`, stale };
}

/**
 * Async server component — reads the age itself so a page only has to mount it.
 *
 * Failure renders nothing rather than breaking the page: an unavailable
 * freshness line is a smaller harm than an analytics page that won't load. The
 * admin alert and the health screen both still cover the same ground, so this
 * is not the only thing standing between a stale rebuild and someone noticing.
 */
export async function DataAge({ className }: { className?: string }) {
  let ageMs: number;
  try {
    ageMs = await derivedDataAgeMs();
  } catch {
    return null;
  }
  const { text, stale } = describeDataAge(ageMs);
  return (
    <p
      className={[
        "text-xs",
        stale ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted-foreground",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {text}
      {stale ? " — the nightly rebuild has not run. Treat these numbers as out of date." : null}
    </p>
  );
}
