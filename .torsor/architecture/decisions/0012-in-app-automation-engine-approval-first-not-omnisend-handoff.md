---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-07-01T00:59:51'
updated: '2026-07-01T00:59:51'
rules: []
---

# ADR 0012: In-app automation engine (approval-first), not Omnisend handoff

## Context
The CRM needed campaign automation (replenishment drips, onboarding, win-back, sample follow-ups). Two options: hand execution to Omnisend's own automations, or build an engine in-app. Omnisend can't target on the computed analytics (predicted reorder, RFM, health) without first pushing tags, gives no per-customer execution control, and offers no human approval gate before a clinic is messaged.

## Decision
Build a linear in-app sequence engine in src/lib/automation/ (types.ts + engine.ts). An automation = one trigger (segment | event[reorder_due|lifecycle_change|tag_added] | manual) + an ordered list of steps (send_message | wait | condition | add_tag | create_task). The CRM sends via existing messaging (Resend/Twilio) on the cron tick and tracks per-customer progress in automation_enrollments (a cursor) + automation_actions (per-step log). Approval-first by default: draft sends land in an Approvals queue for a human to approve/edit/skip; a per-automation autoSend toggle flips to automatic. Consent (canContact) is re-checked at send time, never at enrolment; message bodies are snapshotted into the step at save so template edits can't break in-flight runs; a uniqueIndex(enrollmentId, stepIndex) gives per-step idempotency and runs advance with FOR UPDATE SKIP LOCKED.

## Consequences
Full execution control and analytics-aware targeting with a human approval gate; the CRM owns deliverability and consent. Omnisend stays available for its own broadcasts and still receives pushed segment tags/properties. Telegram is internal-alerts only (no per-recipient consent on a broadcast channel). The engine runs inside the cron tick bounded by maxDuration, with a per-run cap as the safety valve.
