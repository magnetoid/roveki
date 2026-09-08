/**
 * UID-watermark planning for the IMAP poller — pure logic, unit-tested apart
 * from the IO.
 *
 * WHY: the poller used to ingest only UNSEEN mail. Anyone who reads their inbox
 * in Gmail (or on their phone) before the next 10-minute tick marks it seen —
 * and the CRM silently never ingests it. A per-mailbox UID watermark ingests
 * everything that ARRIVES after the last poll, read or not.
 */

export interface PollWatermark {
  /** Highest UID that has been fully processed. */
  lastUid: number;
  /** IMAP UIDVALIDITY the watermark belongs to — if the server re-indexes the
   * mailbox this changes and every stored UID becomes meaningless. */
  uidValidity: string;
}

export type PollPlan =
  | { mode: "watermark"; fromUid: number }
  | { mode: "catchup" }; // no usable watermark — bounded recent-history import

/** Decide how to search: from the watermark when it's valid for this mailbox
 * generation, otherwise a bounded catch-up (first run / UIDVALIDITY change). */
export function planPoll(prev: PollWatermark | null, boxValidity: string): PollPlan {
  if (!prev || !prev.uidValidity || prev.uidValidity !== boxValidity || !Number.isFinite(prev.lastUid)) {
    return { mode: "catchup" };
  }
  return { mode: "watermark", fromUid: prev.lastUid };
}

/** Ascending UIDs strictly above the watermark. Also guards the IMAP `n:*`
 * quirk: a range whose start exceeds the highest UID still returns the LAST
 * message in the mailbox — without this filter the newest mail would be
 * re-fetched (and re-deduped) on every quiet poll. */
export function newUids(uids: number[], fromUid: number): number[] {
  return uids.filter((u) => u > fromUid).sort((a, b) => a - b);
}

/**
 * Advance the watermark through the CONSECUTIVE prefix of successes (ascending
 * UID order). Stopping at the first failure keeps that message — and everything
 * after it — eligible for retry on the next poll; skipping past it would lose
 * the message forever, since watermark polls never look back.
 */
export function advanceThroughSuccesses(base: number, results: { uid: number; ok: boolean }[]): number {
  let last = base;
  for (const r of [...results].sort((a, b) => a.uid - b.uid)) {
    if (!r.ok) break;
    last = Math.max(last, r.uid);
  }
  return last;
}
