# Deferred-backlog verification — 2026-07-23

Five parallel read-only verification agents re-checked the full 2026-07-17 register
(docs/audits/2026-07-17-sync-computation-audit.md) plus the deferred lists from the
July debug-sweep memory against **today's code** (v0.5.114, ~60 releases and one
structural refactor later). Every verdict carries file:line evidence in the agent
transcripts; this file is the consolidated result and the new fix plan.

## Headline

**20 findings are FIXED** by intervening releases — including every Phase-1 item
(S1 diff materialize, S2 recompute shield, S3/S4 fail-closed criteria, G3 cancel
race), the whole refunds/VAT money cluster (W3, A3, A4, A5), the pipeline error
gate (W1), trash reconciliation (W2), sync↔recompute mutual exclusion (W6),
digest watermark (G7), db-lock fencing (G8), A/B wedge (G5), automation budget
(G1), backup keyset/no-PK upserts (C10), paid-status consistency (P2), and the
gcal-disconnect-kills-Gmail bug. The crm-role lockout is resolved down to **one**
residual (Kaisha nav vs /api/agent).

**~30 findings remain open**, clustered almost entirely in two neglected areas:
**external syncs/webhooks (13/13 still open)** and **cross-cutting polish**
(timezones, cache coherence, merge edges).

## Still-open register (ranked)

### P0 — money / compliance / data loss
| ID | Finding | Where |
|----|---------|-------|
| E4 | Stripe + Super Payments webhooks answer **200 on transient DB errors** — provider never retries, invoice/payment stays unpaid forever | api/stripe/webhook:42-48, api/superpayments/webhook:61-72 |
| E13 | Voice status/recording webhooks: same 200-on-transient swallow | api/webhooks/voice/status:25-27, recording:30-32 |
| G9 | Approval-path automation sends ship **undecorated** — no tracking, **no List-Unsubscribe header** (auto-send path has both) | automation/store.ts:567 |
| C1 | Contact merge orphans `conversation_states`/`conversation_reads` (loser-key rows stranded → merged thread reopens unassigned/unread). Also absent from gdpr CRM_TABLES (refKey ≠ customer_key so the schema-driven sweep missed them) | crm/merge.ts:197-223; compliance/gdpr.ts |
| E2 | gtasks crash between remote insert and id-save → duplicate tasks **compounding** both directions | gtasks/sync.ts:86-87 |

### P1 — reliability / user-visible sync death
| ID | Finding | Where |
|----|---------|-------|
| E1 | gtasks poison insert aborts the user's whole sync (no per-item isolation) | gtasks/sync.ts:85-88 |
| E3 | Failed gtasks delete still clears googleTaskId → cancelled task resurrects | gtasks/sync.ts:80-81 |
| E5 | gcal poison push = head-of-line `break`, blocks all later pushes forever | gcal/sync.ts:167-174 |
| E6 | gcal/gtasks patch failures swallowed by backgroundOp AND watermark advances — CRM edits silently never reach Google | gcal/sync.ts:164,181; gtasks/sync.ts:90,144 |
| E9 | gcal >25-page initial sync never converges (guard<25 discards nextSyncToken) | gcal/sync.ts:61,133,179 |
| W4 | Missing sync_state checkpoint → full **2015→now** pull ignoring historyWindowStart (egress livelock; compounds W5) | woo/sync.ts:568-580,698 |
| W5 | No budgetMs / per-page checkpoint in runSync — oversized delta re-pulls forever, no error row | woo/sync.ts:702 |
| G2 | Action reaper judges staleness by created_at — approving a days-old draft can be failed mid-approve | automation/engine.ts:767-768 |
| E8 | Outbound SMS/WA: provider call **before** message insert — crash loses the record; status callback can race | api/customers/[key]/message:100-119; api/inbox/send:141-171 |
| E7 | IMAP mailboxes polled sequentially, no per-mailbox budget/rotation — later mailboxes starve every tick | messaging/imap.ts:252-271 |

### P2 — correctness / coherence
| ID | Finding |
|----|---------|
| A2r | "One clock" residual: deep-dive winArgs, orders list, companies filter, deals page, contacts filter still UTC/server-local midnights (v0.5.113 fixed only Overview+narrative) |
| A1 | cohort_month bucketed UTC in recompute (:148,:330) vs London everywhere else |
| A7 | Contacts date filter: server-TZ parse + 23:59:59 sub-second hole |
| A11/A12 | companies 12-mo cutoff TZ mismatch; monthlyRevenue partial first month |
| A6 | Analytics funnel includes converted/lost; Deals page excludes — two pages disagree |
| C2 | touch_updated_at trigger only on `messages`; merge/dedup raw SQL doesn't bump updated_at → incremental backups miss re-keyed rows on ~6 tables (root fix: roll trigger onto every updatedAt table) |
| C4 | Auto-tasks assign to deactivated owners (no users.active guard) |
| C6/C7/C8 | company:insights never busted by CRM writes; cache hit/miss Date-vs-string shape divergence; sync busts cache only on success path |
| S6 | Omnisend un-tag gaps ×3 (NULL-contactId leavers, deleteSegment strands tags, tag rename strands old tag) |
| E10/E11/E12 | Telegram media/captions dropped; logout leaves staff push subscribed; IMAP UID dedup ignores UIDVALIDITY |
| R1 | ONE crm-role residual: Kaisha nav-visible to crm but /api/agent 403s (canSeeCommerce) |
| P1 | /api/track spoof: rate-limited + size-capped since, but attribution still unsigned |
| C3 | GDPR erasure doesn't survive a backup restore (no erasure journal; no admin warning) |

### P3 — lows (fix opportunistically)
W8 boundary-midnight exclusion · W9 offset-pagination skip · W10 two email
normalizers · W11 missing x-wp-totalpages truncates sync to 1 page · W12
totalSynced double-counts · A8 quintile epsilon/N=1 · A9 win-back pool ordering ·
S5 live-vs-snapshot labels · S7 countMatchingMany cost · G4 engagement counters
under-count on crash · G6 consent TOCTOU

## Fix plan (one gated release per theme)
1. **Webhook durability** — E4+E13: transient→5xx (provider retries), poison→200. (+ provider-event-id dedup if cheap)
2. **Approval-send parity** — G9 decorate+unsub headers; G2 claimed_at-based reaper.
3. **Merge/GDPR conversation state** — C1 move conversation_states/reads on merge; add to gdpr sweep; C4 active-owner guard.
4. **Google sync resilience** — E1/E2/E3/E5/E6/E9 (per-item isolation, insert-pending marker, delete-verify, poison-skip, watermark hold-back, page-token persistence).
5. **One clock** — A2r/A1/A7/A11/A12 (+A6 filter) via londonDayStart/londonDayAfter adoption.
6. **Woo sync guards** — W4 historyWindowStart bound + W11 header fallback (+W5 budget if tractable).
7. **Backup watermark triggers** — C2: touch trigger on every updatedAt table (bug-class fix).
8. **Polish batches** — E7/E8/S6/E10-E12/C6-C8 + P3 lows as capacity allows.
