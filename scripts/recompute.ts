/**
 * Rebuild the derived model from whatever is in the mirror tables — customer
 * metrics, cohorts, product affinity, segment membership.
 *
 * `pnpm seed` fills the WooCommerce mirror; almost every screen reads the
 * DERIVED tables instead, so a freshly seeded database looks empty until this
 * runs. Same call the Super Admin "Recompute" button and the nightly cron make,
 * so a local database ends up in the state production is in rather than an
 * approximation of it.
 *
 * Run with: pnpm recompute
 */
import { recomputeAndMaterialize } from "@/lib/pipeline";
import { closeDb } from "@/db";

async function main() {
  const { recompute, segments } = await recomputeAndMaterialize("manual");
  if (recompute.status === "error") {
    console.error("✗ recompute failed:", recompute.error ?? "unknown error");
    process.exitCode = 1;
  } else {
    const summary = Object.entries(recompute.counts ?? {})
      .map(([k, v]) => `${k} ${v}`)
      .join(" · ");
    console.log(`✓ recompute ${recompute.status}${summary ? ` — ${summary}` : ""}`);
    console.log(`✓ segments materialised — ${segments.segments} segments, ${segments.members} members`);
  }
  await closeDb();
}

void main();
