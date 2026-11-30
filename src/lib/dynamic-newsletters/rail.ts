import type { SlotReason } from "./slots";

/** Pure helpers for the books block's settings rail. Client-safe. */

/** A copy of `list` with item `index` moved one place up (-1) or down (1);
 * unchanged when that would move it off either end. */
export function movePick<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** Why "Check a reader" says each book was chosen. */
export const REASON_LABEL: Record<SlotReason, string> = {
  pick: "Your pick",
  "best-seller": "Best-seller",
  "owned-pick": "Already owns it, nothing else left",
  "owned-best-seller": "Best-seller they own, nothing else left",
};
