/**
 * FNV-1a 32-bit hash — a tiny, deterministic, dependency-free hash for
 * stable pseudo-random assignment (campaign A/B sampling, automation split
 * branches). Determinism matters more than distribution niceties here: the
 * same input must land on the same side across retries and re-runs, so an
 * idempotent engine can re-execute a step without re-rolling the dice.
 */
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0; // unsigned 32-bit
}
