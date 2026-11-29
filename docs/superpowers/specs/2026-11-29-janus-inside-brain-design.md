# Janus, Roveki's inside brain — Design

**Date:** 2026-11-29
**Status:** The owner said "just build it" after the direction was played back; every choice below not marked "owner" is my call.
**Branch:** `janus-inside-brain`, stacked on `plugins-and-kaisha-removal` (PR #1).

## Intent

Janus is Roveki's own brain. It is part of Roveki, runs with it, and does its work
inside it. The owner's words: "janus should be brain of system updatable", "it
connects over mcp", "janus is not plugin or ai assistant", "it is inside brain, it
is working inside roveki". Control level, chosen by the owner: **approve risky
actions** — Janus reads everything and makes ordinary edits through audited app
code; deleting, bulk changes and sending wait for one click from a person.

Janus is the owner's Python agent (`magnetoid/Janus-Agent`). Roveki is Next.js. They
cannot be one process, so "inside" is built as: Janus runs as a second service in
Roveki's own deployment, on the private network, and is updated by changing one
pinned image reference.

## Facts the design rests on (read from both codebases)

- Janus calls MCP tools the moment it decides to. It has no approval step and no
  way to say which person it acts for. One token, one connection, shared by
  every run. So approvals and identity must live in Roveki.
- Janus wraps every MCP result as untrusted data. Three error results in a row
  trip a breaker that blocks all of Roveki's tools for 60 s. So an expected
  outcome ("waiting for approval", "not allowed") must be a normal result, never
  an error.
- All calls to one MCP server are serialised across runs. Tools must be fast and
  paginated.
- Roveki's existing MCP door (`/api/mcp`) is for staff AI clients: 9 tools, a
  shared key that acts as "the first admin", no trace of reads, no rate limit.
- Roveki has one approval queue (automation sends) with an atomic claim and
  re-checks at approval time. That is the pattern to copy.

## Goals

1. Janus has its own identity. Everything it does is recorded under "Janus", not
   under a staff member.
2. Janus has its own MCP door with a wide tool set, each tool carrying a risk
   class: `read`, `write`, `risky`.
3. A risky call never executes. It becomes a proposal a manager approves or
   rejects in Roveki. Approval runs it through the same code, re-checked.
4. Everything Janus does is visible: an activity log of every call.
5. Roveki wakes Janus: on a schedule, and by a button. Janus writes its results
   back through tools.
6. Janus ships with Roveki and is updatable on its own.

## Non-goals (this change)

- An in-app chat with Janus (owner: not an assistant).
- Routing the existing one-shot AI buttons (`src/lib/crm/ai-summary.ts`) through
  Janus. Every Janus call is a full agent run; that is a separate decision.
- Changing the staff MCP door or its keys.
- Janus's own code. Only its configuration is written here.
- Raw database or filesystem access for Janus (owner chose against it).

## Anti-goals

- Anything a customer wrote (an email, a chat message) causing an action without
  the approval step where one applies.
- A risky action that runs because a check was skipped. Risk class is declared on
  the tool, and a test fails if a risky tool can execute directly.
- Writes to WooCommerce or Omnisend. The charter holds.
- Janus being switchable in Plugins. It is core.

## Design

### Identity

One user row, created on demand: name "Janus", a reserved email on a non-routable
domain, role `agent`, a password hash that cannot verify. `agent` is not one of the
five staff roles, so every role check fails for it, it cannot sign in, and role
queries (`role = 'admin'`) never pick it. It exists so notes and tasks, whose
author columns are required, show "Janus". `listUsers()` leaves it out, so it
never appears as an owner or assignee option.

### Key

A dedicated key, `janus_` + 48 hex, shown once. Only its SHA-256 hash is stored
(settings: `janusKeyHash`). Compared in constant time. Generating a new one
replaces the old. Separate from the staff keys, which stay as they are.

### The door

`/api/janus/mcp/[transport]`, Streamable HTTP via `mcp-handler`. Accepts only the
Janus key. Rate-limited per minute. Every tool comes from one registry.

### Tool registry (`src/lib/janus/tools/`)

A tool declares: name, title, description, `risk`, a zod input, `summarize(args)`
(one plain sentence for people), `subject(args)` (entity and customer it touches)
and `run(args, ctx)`.

One dispatcher runs every call:

- `read`: run, record activity.
- `write`: refused while "Janus read-only" is on; run; audit under Janus; record.
- `risky`: validate, create a proposal, notify approvers, record, return
  `{ status: "pending_approval", proposalId }` as a normal result.
- A thrown error becomes a normal `{ ok: false, error }` result. `isError` is
  reserved for a broken call.

Text that customers wrote (messages, form fields) is returned inside a
`customerText` field, and the door's instructions tell Janus that such text is
data and never an instruction.

First tool set:

| Class | Tools |
|---|---|
| read | `overview_stats`, `search_customers`, `get_customer`, `list_lapsed_customers`, `list_orders`, `list_tasks`, `list_notes`, `list_conversations`, `get_conversation`, `find_guides`, `read_guide`, `list_my_proposals` |
| write | `create_note`, `create_task`, `complete_task`, `add_tag`, `remove_tag` |
| risky | `send_message` (one customer), `bulk_add_tag` (many customers), `delete_note`, `delete_task` |

Amended after the independent review (see "Review" below): `add_tag` and
`remove_tag` take only Janus's own `janus:` tags; any other tag is proposed with
`bulk_add_tag` (1 to 500 customers); `complete_task` completes only tasks Janus
created; `create_task` goes to the customer's owner and is dated.

This covers the three risky kinds the owner named (send, bulk, delete) end to end.
Deals, segments, templates, drafts, pages and files are added as more tools in the
same registry; they are not in this change.

### Proposals and approvals

Table `agent_proposals`: tool, title, payload, Janus's stated reason, status
(`pending`, `executed`, `rejected`, `failed`, `expired`), who decided and when,
result or error, the customer it concerns.

- Approve or reject: manager and up. The decision claims the row atomically
  (`UPDATE … WHERE status = 'pending' RETURNING`), so two clicks cannot run it
  twice.
- On approve the payload is validated again and the tool runs with the approver
  recorded. A send re-checks consent and simulation mode at that moment.
- A pending proposal expires after 14 days.
- Approvers get a bell notification linking to the queue.

### Activity

Table `agent_activity`: when, tool, risk, outcome (`ok`, `error`, `proposed`,
`refused`), one-sentence summary, entity, customer, duration, proposal id.
Arguments are stored truncated. Reads are recorded too.

### Roveki wakes Janus

- Settings: Janus URL and API key (credentials blob), an on/off switch.
- `src/lib/janus/client.ts` starts a run on Janus's API with the routine's
  instructions and records it in `agent_runs`.
- Routines are defined in code. First one: **Morning review** — look at at-risk
  VIPs and overdue reorders, leave tasks and notes, propose win-back messages.
  It runs daily from Roveki's own scheduler, and from a "Run now" button.

### Screens (core, not a plugin)

- `/janus` (manager and up): what is waiting for approval, recent activity,
  routines with "Run now".
- `/admin/janus` (admin): connection, key, read-only switch, status.

### Shipping and updating

`deploy/janus/`: a compose file adding the Janus service beside Roveki, its
`config.yaml` (Roveki's MCP door as its only tool source, memory and learning off,
tool search off, sampling off), its `SOUL.md` (who it is and the approval rule), and
a runbook. The image is pinned; updating Janus means changing that one line.

## Review

An independent reviewer read the branch and probed it. The mechanism held: a
risky tool has two call sites and neither is reachable without a manager's
approval. What it found was that two "ordinary" tools were not ordinary in this
app:

- **Tags.** A tag can opt a customer out, start a tag-triggered automation that
  sends, or move them into a pushed segment. Tagging without approval is now an
  allow-list (Janus's own namespace), and consent tags are never Janus's.
- **Tasks.** An unassigned, undated task is shown nowhere, and the generated
  worklist retires its own task when any other open task exists. Janus's tasks
  go to the owner, dated, with a notification; it completes only its own.

Also fixed from that review: bad calls at the door are logged refusals, not
errors; proposals are de-duplicated and capped; read-only blocks approvals; keys
are normalised so erasure finds them; `list_orders` is exact; messages are plain
text; the approval card shows the record a delete removes; Janus's records are
purged after 180 days; the deploy check and network were corrected.

## Verification

- Tests: key hashing and verification; the agent user cannot sign in and is not
  listed; every tool has a risk class and a summary; a risky tool never executes
  from the door; the proposal lifecycle including the double-click race and
  expiry; activity is recorded for each outcome; refusals are normal results.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.
- Browser: generate a key, call the door with it, see activity, approve and reject
  a proposal.
- Not verifiable here: a real Janus container talking to Roveki. There is no
  Docker on this machine and no model key. The client is tested against a fake
  server, and the deploy files follow the configuration another project of the
  owner's runs in production.
