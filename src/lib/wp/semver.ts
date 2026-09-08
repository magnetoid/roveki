/**
 * Minimal semver comparison for plugin capability gating.
 *
 * The store's plugin reports a `x.y.z` version on every health check-in; a write
 * feature (e.g. create-order, introduced in a specific plugin build) must refuse
 * to run against an older plugin that doesn't implement the route. Existing
 * gating is prose/string-equality, which can't answer "is v1.10.0 ≥ v1.8.0"
 * (lexical compare gets that wrong). This does a numeric MAJOR.MINOR.PATCH
 * compare; pre-release/build suffixes are ignored — only the numeric core
 * decides whether a capability is present.
 */

/** Parse `"1.8.0"` → `[1, 8, 0]`. Missing or non-numeric parts read as 0, so a
 * garbage/absent version compares as the lowest possible (0.0.0). */
export function parseSemver(v: string | null | undefined): [number, number, number] {
  const parts = String(v ?? "").trim().split(".");
  const n = (s: string | undefined) => {
    const m = /^\d+/.exec((s ?? "").trim());
    return m ? Number(m[0]) : 0;
  };
  return [n(parts[0]), n(parts[1]), n(parts[2])];
}

/** True when version `a` is greater than or equal to version `b` (both `x.y.z`).
 * Numeric per-part compare (so `1.10.0 ≥ 1.9.0`), not lexical. A missing/garbage
 * version reads as `0.0.0`. */
export function semverGte(a: string | null | undefined, b: string | null | undefined): boolean {
  const av = parseSemver(a);
  const bv = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (av[i] > bv[i]) return true;
    if (av[i] < bv[i]) return false;
  }
  return true;
}
