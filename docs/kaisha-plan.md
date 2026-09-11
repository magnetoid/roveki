# Kaisha: Code Execution + Self-Learning Memory — Implementation Plan

**Status:** Draft for owner approval. No code written yet.
**Author:** Tech lead (Roveki CRM)
**Date:** 2026-07-05
**Scope:** Evolve the copilot into "Kaisha" with (1) sandboxed Python/JS code execution and (2) continuous self-learning memory — both plugin-gated, graceful-off, and inside our existing propose→approve culture.

---

## 1. TL;DR

- **We build two plugin-gated capabilities on top of the existing agent** (`src/lib/crm/agent.ts` + `/api/agent` + `/api/agent/act`): a **code sandbox** and a **self-learning memory layer**. Neither breaks the charter: the model never mutates without a human click.
- **Code execution → Vercel Sandbox** (`@vercel/sandbox`, Firecracker microVM). It wins for our stack because it's the *same platform* (no new vendor, auto-auth via Vercel OIDC), and it keeps secrets outside the sandbox via wire-level credential brokering — a first-class match to our "secrets must never leak" non-negotiable [Dossier 1: secret-isolation ranking; Vercel KB credential brokering]. E2B is the runner-up (better rich-output DX) but carries a **$150/mo Pro floor** and injects secrets as env-vars inside the sandbox [Dossier 1].
- **Memory → roll-your-own on Neon + pgvector + Drizzle** (three tables: episodic / semantic / procedural + an ingest queue), with async extraction/consolidation in **bounded Vercel-cron batches**. This is the production-convergence choice below ~10M vectors [Dossier 2: TL;DR + landscape]. pgvector ships free on every Neon plan; embeddings run through the **AI Gateway we already use** (`embed`/`embedMany`), zero new provider keys [Dossier 3].
- **Rough monthly cost: ~$5–15/mo incremental.** Vercel Sandbox at ~500 short runs/mo fits inside the Hobby/Pro free allotment (≈$0) [Dossier 1: cost table]. Embedding the whole corpus is a **~$1 one-time** spend at $0.02/M tokens; extraction is the only recurring LLM cost, batched on `gemini-2.5-flash` and budget-capped [Dossier 3; Dossier 2 §4]. No new always-on service, no queue infra.
- **Both ship behind `isPluginEnabled()` and hide if the AI Gateway key / sandbox OIDC is absent** (graceful-off by construction). Code is **approve-to-run**; learned memory is **approve-to-promote**. Nothing an untrusted channel produces can change Kaisha's behavior without a human [Dossier 4: cross-cutting].

---

## 2. Code Execution

### 2.1 Recommended provider: **Vercel Sandbox** (`@vercel/sandbox`)

**Why it wins for OUR stack over E2B (the runner-up):**

| Dimension | Vercel Sandbox (pick) | E2B (runner-up) |
|---|---|---|
| New infra | **None** — same platform, auto-auth via project OIDC token; nothing in the credentials blob [D1] | New vendor + dashboard + API key stored in credentials blob [D1] |
| Secret isolation | **Credential brokering — secrets never enter the sandbox** (proxy substitutes on outbound only) [D1 ranking] | Env-var injection — secrets live inside the sandbox process [D1] |
| Cost at ~500 short runs/mo | **≈$0** (inside Hobby 5 CPU-hr / 420 GB-hr, or Pro $20 credit) [D1 cost table] | <$1 usage but **$150/mo Pro floor** for production [D1] |
| Runtimes | Node 22/24/26 + Python 3.13, any pkg via sudo [D1] | Python/JS/R/Java/Bash (Jupyter) [D1] |
| Invoke from Vercel fn | **Native** [D1] | Node SDK, fine [D1] |
| DX trade-off | **Shell-exec model** — we run `python -c …` / `node` and parse stdout ourselves; no auto rich-output [D1] | `runCode()` auto-parses charts/tables/stdout — best "LLM writes code → run it" DX [D1] |

For a copilot that mostly runs short scripts returning **text/JSON** (ad-hoc analytics, CSV crunching, date math, formatting), the shell-exec model is sufficient, and the "zero new infra + native secret brokering" wins outweigh E2B's richer output parsing [D1: top-2 recommendation]. E2B stays the documented fallback if we ever need Jupyter rich outputs or data-residency/self-host.

> **UNVERIFIED [D1]:** Vercel Sandbox's explicit "GA" label and a numeric cold-start figure are not published (docs say "milliseconds"). Max duration is **24h** per the 2026-06-16 pricing page; the KB comparison page's "5 hours" is stale. Region is **`iad1` only**. We do not depend on an SLA in v1.

### 2.2 Integration sketch

**New lib module:** `src/lib/crm/sandbox.ts` — wraps `@vercel/sandbox`. Nothing else calls the SDK directly.

**Invocation flow (synchronous, inside the request budget):**

```
/api/agent/act  (approve endpoint, already exists)
  └─ executeAction({ kind:"code_exec", language, code }, user.id)
       └─ sandbox.ts runCode():
            1. Sandbox.create({ runtime, timeout: HARD_MS })     // Firecracker microVM
            2. write code to a file, runCommand("python"/"node")  // shell-exec model
            3. stream stdout/stderr chunks → collect (cap size)
            4. sandbox.stop()  in finally{}                        // always cleanup
       └─ audit({ action:"code_exec.run", detail:{ via:"agent" }})
       └─ return { stdout, stderr, exitCode, truncated }
```

**Streaming logs back.** v1 is **non-streaming** (matches today's agent — single request/response, `agent-chat.tsx` renders the final result) [D5 §2]. We collect stdout/stderr, cap total captured bytes (e.g. 256 KB), and return them in the `/api/agent/act` JSON response for the UI to render in a monospace block. Live streaming is deferred (see §6) because the current chat has no streaming transport.

**Timeouts vs Vercel limits (the ceiling that actually binds).** A Vercel function that `await`s a sandbox run synchronously is bounded by the **Vercel function** max duration, *not* the sandbox's — this ceiling is uniform across all providers [D1: cross-cutting constraint]. Today `/api/agent/act` inherits `maxDuration` and the agent route is `maxDuration = 60` [D5 §2, §8]. So:
- Set the **sandbox hard timeout below the function timeout** (e.g. sandbox 45s, function 60s) so we always reclaim and cleanup before Vercel kills the request.
- Short runs (seconds) are the design target. Anything long (>~a minute) is **out of scope for v1** — we'd need fire-and-forget + poll, which we lack queue infra for [D5 §8: no queue].

**Cleanup.** `sandbox.stop()` in a `finally{}` block; sandboxes are **ephemeral per-task**, never reused across orgs/projects [D4 §A isolation]. No idle sandboxes.

**Cost-runaway guard (enforced *before* the run, not after):**
- **Global kill switch** — a DB flag in the credentials blob (`plugins['code-sandbox'].enabled` + a `killSwitch`) checked at the top of `executeAction` [D4 §A resource limits; D5 §8 credentials blob].
- **Hard caps per run:** wall-clock timeout, output-size cap, and — since we have no durable queue — the budget cap lives at the **broker/app layer, not inside a long function** [D4 §A: "put the hard budget cap at the AI-Gateway/broker layer"].
- **Per-user/day run counter** in Postgres (simple `count(*)` over audit rows tagged `code_exec.run` in the last 24h); refuse over a threshold. Cheap, no new infra.
- **Deny-by-default egress:** start `allowInternetAccess:false`; open egress only to our own broker endpoint if the code ever needs data (v1: **no network at all** — code gets its inputs inlined) [D4 §A egress; D1 Vercel egress = domain+CIDR allow/deny, deny wins].

### 2.3 How it plugs into propose → approve → act (MUST be approve-to-run)

Code execution is **side-effecting by definition**, so per the existing map it **must not execute inside `runAgent`** — it goes through the proposal system, exactly like notes/tasks/tags [D5 §6].

Concretely, mirroring the existing write-tool wiring [D5 §5, §6]:

1. **`agent.ts`** — add a `propose_code_exec` tool (in the `// --- write proposals` section, `agent.ts:151`) that calls `propose({ kind:"code_exec", language, code, purpose })` and returns the synthetic "queued" result. The model **never runs code directly**; it only proposes.
2. **`agent-actions.ts`** — extend the `AgentAction` union with `{ kind:"code_exec"; language:'python'|'node'; code:string; purpose:string }`; add branches to `describeAction` (human-readable label showing the code), `parseAction` (whitelist `kind`, clamp code length, whitelist `language` — the trust boundary re-validating the browser-round-tripped payload [D5 §5]), and `executeAction` (calls `sandbox.ts`, audits).
3. **`agent-chat.tsx`** — the code proposal renders in the existing Approve/Skip card, but with the code shown in a `<pre>` and the button labelled **"Review & Run"**. A human reads the code, then approves. Skip is client-only.
4. On approve → `POST /api/agent/act` → `parseAction` → `executeAction` runs the sandbox under the approver's `user.id` → result returned + `audit({action:"code_exec.run", detail:{via:"agent", exitCode}})` [D5 §5].

This reuses the **entire existing trust chain** — no new route, no new UX paradigm, code is human-read-then-run, fully audited [D5 §6]. It also respects the charter: sandboxed code holds **zero credentials**, cannot reach Neon/Woo/Omnisend directly, and cannot become an escape hatch around the Woo read-only / Omnisend-consent guards [D4 §A secrets; D5 §8.5].

---

## 3. Self-Learning Memory

### 3.1 Recommended architecture

**Roll-your-own on the Neon Postgres we already have** (pgvector + Drizzle), modeled on the mem0 / LangMem / Generative-Agents patterns — **not** a managed memory SaaS and **not** a graph DB [D2: TL;DR]. Three memory tables (**episodic / semantic / procedural**) + an **ingest queue**; cheap appends on Kaisha's turn; all heavy extraction/consolidation **async in bounded Vercel-cron batches**, never on the response path [D2 §2].

Why this shape against our constraints [D2 §2]:
- **Minimal new infra** — pgvector is a free Neon extension [D3]; cron + `waitUntil`/`after()` we already use; extraction runs on the existing AI Gateway + `gemini-2.5-flash`. No Neo4j, no mem0/Zep SaaS, no new secret-bearing dependency.
- **Cost** — retrieval does **no LLM calls** (embed + SQL rerank); extraction is the only recurring spend, batched and token-bounded [D2 §2, §4].
- **Charter fit** — every row carries `org_id`/`project_id` for RLS; procedural (behavior-changing) writes flow through the existing propose→approve+audit culture; the whole thing is a plugin that hides if the Gateway key is absent [D2 §2].

**What we deliberately reject** [D2 §2]: graph DBs (new infra, overkill below our scale), mem0/Letta/LangMem as runtime deps (Python-centric / LangMem semi-stale — SDK 0.0.30, no release in ~7 months), and the Anthropic memory *tool* (we're not on a direct Anthropic key). We borrow their **patterns**, not their services.

**Two research findings baked into the design:**
- **Keep the verbatim episode AND derive facts from it** — raw chunks beat over-extracted artifacts for recall [D2: arXiv:2601.00821]. So `episodic_memory` stores raw turns; `semantic_memory` stores derived facts; retrieval can return either.
- **Memory poisoning is real** (query-only injection >95% success in research conditions) [D2: MINJA/survey; D4 §B]. Every row carries **provenance + trust tier**; untrusted-channel content can *inform* retrieval but **cannot auto-promote to procedural/behavioral memory** without human approval [D2 §2; D4 §B].

### 3.2 Drizzle schema sketch

New tables in `src/db/schema` (helper module `src/lib/crm/memory.ts`, mirroring `tags.ts` [D5 §7]). Requires `CREATE EXTENSION vector;` on Neon and RLS policies on `org_id`/`project_id` like the rest of the schema. **Confirm embedding dimension against the chosen model before the migration** — placeholder 1536 below assumes `openai/text-embedding-3-small` (see §3.3).

```ts
import {
  pgTable, uuid, text, integer, real, timestamp, jsonb, vector, index, pgEnum,
} from "drizzle-orm/pg-core";

export const memTrust  = pgEnum("mem_trust",  ["system","agent","user","untrusted"]);
export const memStatus = pgEnum("mem_status", ["active","superseded","expired","proposed","rejected"]);
export const memOp     = pgEnum("mem_op",     ["add","update","delete","noop"]);

// EPISODIC — "what happened": verbatim turns + LLM episode summaries (keep the transcript).
export const episodicMemory = pgTable("episodic_memory", {
  id: uuid("id").defaultRandom().primaryKey(),
  orgId: uuid("org_id").notNull(),
  projectId: uuid("project_id").notNull(),
  actorUserId: uuid("actor_user_id"),           // team member Kaisha talked to
  subjectType: text("subject_type"),            // 'contact'|'deal'|'company'|'thread'|null
  subjectId: text("subject_id"),
  conversationId: uuid("conversation_id"),
  kind: text("kind").notNull().default("chat_turn"), // 'chat_turn'|'episode_summary'|'call'|'email'
  content: text("content").notNull(),           // VERBATIM turn text or synthesized summary
  summary: text("summary"),                     // null until reflection fills it
  importance: real("importance").default(0),    // 0..1, LLM-rated (Generative Agents)
  embedding: vector("embedding", { dimensions: 1536 }),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  meta: jsonb("meta"),
}, (t) => ({
  scope:  index("epi_scope_idx").on(t.orgId, t.projectId, t.subjectType, t.subjectId),
  recent: index("epi_recent_idx").on(t.orgId, t.projectId, t.occurredAt),
  // migration: CREATE INDEX epi_emb_idx ON episodic_memory USING hnsw (embedding vector_cosine_ops);
}));

// SEMANTIC — "what is known": deduped facts/preferences. Bitemporal (validFrom/To + created/superseded).
export const semanticMemory = pgTable("semantic_memory", {
  id: uuid("id").defaultRandom().primaryKey(),
  orgId: uuid("org_id").notNull(),
  projectId: uuid("project_id").notNull(),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id").notNull(),
  statement: text("statement").notNull(),       // short & atomic ("Prefers WhatsApp over email")
  predicate: text("predicate"), object: text("object"),
  embedding: vector("embedding", { dimensions: 1536 }),
  confidence: real("confidence").default(0.7),
  importance: real("importance").default(0.5),
  status: memStatus("status").notNull().default("active"),
  // provenance / anti-poisoning
  trust: memTrust("trust").notNull().default("agent"),
  sourceEpisodeId: uuid("source_episode_id"),
  sourceChannel: text("source_channel"),        // 'kaisha'|'email'|'lead_enrichment'|...
  // bitemporal (Zep pattern)
  validFrom: timestamp("valid_from", { withTimezone: true }),
  validTo: timestamp("valid_to", { withTimezone: true }),   // null = still true
  supersededById: uuid("superseded_by_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  subj: index("sem_subj_idx").on(t.orgId, t.projectId, t.subjectType, t.subjectId, t.status),
  // CREATE INDEX sem_emb_idx ON semantic_memory USING hnsw (embedding vector_cosine_ops);
}));

// PROCEDURAL — "how to do things": learned playbooks (SKILL.md-shaped). MUST be human-approved.
export const proceduralMemory = pgTable("procedural_memory", {
  id: uuid("id").defaultRandom().primaryKey(),
  orgId: uuid("org_id").notNull(),
  projectId: uuid("project_id"),                // null = org-wide
  name: text("name").notNull(),
  description: text("description").notNull(),    // one-line, used for retrieval matching
  trigger: text("trigger"),
  triggerEmbedding: vector("trigger_embedding", { dimensions: 1536 }),
  body: text("body").notNull(),                  // playbook / instructions (markdown)
  status: memStatus("status").notNull().default("proposed"), // proposed → active (on approval)
  version: integer("version").notNull().default(1),
  timesApplied: integer("times_applied").notNull().default(0),
  timesSucceeded: integer("times_succeeded").notNull().default(0),
  lastAppliedAt: timestamp("last_applied_at", { withTimezone: true }),
  derivedFrom: jsonb("derived_from"),
  approvedBy: uuid("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  live: index("proc_live_idx").on(t.orgId, t.status),
  // CREATE INDEX proc_emb_idx ON procedural_memory USING hnsw (trigger_embedding vector_cosine_ops);
}));

// INGEST QUEUE — the async seam. Hot path writes here; cron drains it (FOR UPDATE SKIP LOCKED).
export const memoryIngestQueue = pgTable("memory_ingest_queue", {
  id: uuid("id").defaultRandom().primaryKey(),
  orgId: uuid("org_id").notNull(),
  projectId: uuid("project_id").notNull(),
  episodeId: uuid("episode_id").notNull(),
  stage: text("stage").notNull().default("extract"), // 'extract'|'consolidate'|'dead'
  attempts: integer("attempts").notNull().default(0),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({ pending: index("miq_pending_idx").on(t.stage, t.processedAt, t.createdAt) }));

// AUDIT — every ADD/UPDATE/DELETE the Updater makes (charter: mutations are audited).
export const memoryAudit = pgTable("memory_audit", {
  id: uuid("id").defaultRandom().primaryKey(),
  orgId: uuid("org_id").notNull(),
  op: memOp("op").notNull(),
  memoryType: text("memory_type").notNull(),
  memoryId: uuid("memory_id"),
  before: jsonb("before"), after: jsonb("after"),
  reason: text("reason"),
  actor: text("actor").notNull().default("cron:memory-extract"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
```

### 3.3 Embeddings via the AI Gateway (zero new keys)

Use `embed()` / `embedMany()` from `'ai'` through the Gateway Kaisha already uses — no new provider key [D3 §2]. Copy the canonical gateway recipe from `ai-summary.ts:135-139` [D5 §4].

```ts
import { embedMany } from 'ai';
await embedMany({ model: 'openai/text-embedding-3-small', values: [...] });
```

- **Default model: `openai/text-embedding-3-small`** (1536 dims, cheapest at **$0.02/1M**, matches Neon's own example) [D3 §2]. Alternative: `voyage/voyage-3.5-lite` at 512 dims for a smaller column, same price [D3].
- **Cost is negligible:** 100k rows × ~500 tokens ≈ 50M tokens ≈ **~$1 one-time** to embed the whole corpus; deltas are pennies [D3 §2]. Pick on quality/dims, not price.
- **Store the model id + dimension on each row** so we can re-embed unambiguously on a model change (embeddings from different models are not comparable) [D3 §2].
- pgvector + **HNSW defaults** (`m=16, ef_construction=64`) is more than enough at <100k rows; HNSW builds on an empty table (no training data), ideal for an incrementally-filled table [D3 §1]. No IVFFlat, no tuning unless we measure a recall problem.

> **Graceful-off:** if the Gateway key/OIDC is absent, embedding + recall silently no-op and Kaisha degrades to no-memory [D3 §3; D2 §2].

### 3.4 Retrieval strategy: **hybrid, tool-first**

Per the research, at <100k rows a **recall tool fits our architecture best** — Kaisha is already `generateText` + tools, so a recall tool is a natural 6th read tool [D3 §3]. We go **hybrid**:

- **Always-inject a tiny, cheap, high-certainty block** — active user, current project, a handful of pinned org/team facts. Small, stable, no per-turn LLM cost [D3 §3].
- **Add a `recall_memory(query, k)` read tool** for everything episodic/self-learned — model-gated, token-efficient, RLS-scoped by `org_id`/`project_id` [D3 §3; D5 §7]. It goes in the same `tools` literal in `agent.ts` alongside `search_customers` etc.; executes immediately, returns matches, no approval (it's a read) [D5 §7].
- **Retrieval scoring: no LLM at query time** — embed the query, then rank by Generative-Agents formula (`0.5·relevance + 0.3·recency-decay + 0.2·importance`) in SQL, union top active procedural playbooks by `trigger_embedding` [D2 §3 retrieval query].
- **No reranker to start.** The 2026 rerank-everything advice doesn't condition on corpus size; at <100k single-tenant-filtered rows the head of a top-20 list from a good embedder already carries the signal. Add a Gateway-hosted Cohere rerank only if we measure "close but mis-ordered" [D3 §3 — flagged as synthesis, not a cited claim].

**Writing memory is NOT silent.** Semantic facts are written by the async cron (audited). **Procedural playbooks — the behavior-changing "self-learning" — start `status:'proposed'` and require a human click to go `'active'`** [D2 §2, §4; D4 §B]. That is the poisoning firewall.

### 3.5 Consolidation job design (bounded Vercel-cron batches)

The point: extraction/reflection are expensive and unbounded; Vercel functions are short and bounded. So each cron invocation is a **bounded, idempotent, resumable batch**; the queue carries the backlog [D2 §4]. Budgets: function timeout default 30s Hobby / 300s Pro (up to 800s Fluid on Pro); `waitUntil`/`after()` for post-response work [D2 §4].

**Hot path (Kaisha's turn — cheap, no LLM extraction)** [D2 §2]:
```
append raw turn → episodic_memory + memory_ingest_queue   (INSERTs only)
```

**Job A — `/api/cron/memory-extract` (every ~2–5 min, small batch)** [D2 §4]:
1. **Claim a small batch** with a lease so retried/concurrent invocations never double-process — `FOR UPDATE SKIP LOCKED`, `LIMIT 8`, re-eligible after a 5-min lease. (Respects our Neon/PGlite single-writer caution [D2 §4; MEMORY.md].)
2. Per episode: **Extractor** LLM (`gemini-2.5-flash`) → candidate facts; per fact retrieve top-k semantic → **Updater** LLM → `ADD/UPDATE/DELETE/NOOP`; apply to `semantic_memory`, write `memory_audit`. On UPDATE, set old row `status:'superseded'` + close `valid_to` (bitemporal, non-destructive).
3. **Stop early on a time budget** (`Date.now()-start > BUDGET_MS`); the next tick picks up the rest — never drain the whole queue in one call.
4. **Embedding backfill** goes in `after()`/`waitUntil()` so it doesn't extend the request.
5. **Idempotent + fail-open:** on error leave `processed_at` null + record `last_error`; after N attempts park to `stage:'dead'` and alert. **If the Gateway key is absent, the cron no-ops cleanly** (queue accumulates until re-enabled) [D2 §4].

**Job B — `/api/cron/memory-consolidate` (hourly/daily, cursor-advanced per org/subject-cluster)** [D2 §4]:
- **Dedup/merge** near-duplicate facts (cosine > threshold), keep highest-confidence, audit the merge.
- **Decay/expire** — recompute recency; mark facts past `valid_to` or below a confidence floor as `expired`.
- **Reflection** — when a subject's accumulated importance crosses a threshold, synthesize an episodic summary and detect recurring successful patterns → emit **procedural candidates** as `status:'proposed'`.
- **Human-approval gate** — proposed playbooks surface in a "Kaisha learned something" review UI (reuse propose→approve). Only on approval does `status:'active'` enter retrieval [D2 §4].

Registered via Vercel cron (we already use cron elsewhere [D5 §8]). No queue service, no worker — the queue table + `SKIP LOCKED` + `processed_at` idempotency is the whole mechanism.

---

## 4. Rename + Gating: copilot → Kaisha

**Touchpoints** (from the implementation map [D5 §1]):

| What | File | Change |
|---|---|---|
| System prompt persona | `src/lib/crm/agent.ts` (`SYSTEM`, `agent.ts:21-29`) | Introduce Kaisha by name/persona; append memory-injection block + tool descriptions |
| Chat UI header/labels | `src/components/agent/agent-chat.tsx` | "Copilot" → "Kaisha"; render Review&Run code cards + "Kaisha learned something" review cards |
| AI settings surface | `/settings/ai` (`aiSummaryModel`, `aiInstructions`, `aiTemperature` via `settings.ts`) | Rebrand to "Kaisha"; add embedding-model field + plugin toggles + kill switches |
| Sidebar nav | `src/components/app-sidebar.tsx:29` | "Copilot" → "Kaisha"; add `plugin:` marker only if we make Kaisha toggleable (see below) |
| Avatar | `public/kaisha.png` (owner-supplied) | Use in chat header + message bubbles + nav icon |
| Page shell | `src/app/copilot/page.tsx` | Rename route/label to Kaisha; **keep zero-prop server→client boundary** [D5 §8.1 RSC rule] |

**New plugin gates** (register in `src/lib/plugins.ts`; store secrets/flags in the credentials blob [D5 §8.3]):
- **`code-sandbox`** — gates the `propose_code_exec` tool + `executeAction` code branch + the sandbox lib. Graceful-off: absent OIDC/flag → the tool isn't registered and the model can't propose code.
- **`memory`** — gates the memory tables/tools/crons. Graceful-off: absent Gateway key → recall tool hides, crons no-op, Kaisha degrades to no-memory [D2 §2; D3 §3].

The **base copilot stays core/always-on** (gated only by the existing Gateway-key check [D5 §8.6]); we add these as *feature* plugins on top so each can be flipped independently without disabling Kaisha entirely. Whether to also make base Kaisha a toggleable plugin is an open decision (§7).

---

## 5. Safety & Guardrails Checklist

Mapped to OWASP Agentic Top-10 2026: **ASI05 Unexpected Code Execution** + **ASI06 Memory & Context Poisoning** [D4]. Preprint attack-success numbers are research-condition figures — directional, not peer-reviewed [D4: reliability notes].

**Sandbox isolation** [D4 §A]
- [ ] Run agent code **only** in the Vercel Sandbox Firecracker microVM (own kernel) — never in-process, never a shared-kernel container [D4 §A; D1].
- [ ] **One sandbox per task**, ephemeral, destroyed in `finally{}`; never multi-tenant a sandbox across orgs/projects [D4 §A].
- [ ] Treat any in-language guard (`vm2`, `exec` guards) as convenience, not a boundary — the microVM is the real boundary [D4 §A: 2026 vm2 CVE wave].

**Secret non-leak** [D4 §A; charter]
- [ ] **Zero long-lived credentials in the sandbox** — never inject Neon/Woo/Omnisend/Gateway keys [D4 §A; D5 §8.3]. Vercel's credential brokering keeps secrets on the wire, outside the sandbox [D1].
- [ ] v1 sandbox has **no network** and gets inputs inlined; if it ever needs data, it calls back to a thin trusted broker that holds creds and enforces read-only + RLS + Woo GET-only (CaMeL dual-LLM pattern) [D4 §A].
- [ ] **Redact secrets + PII from code, stdout, and transcripts** before storing/logging [D4 §A].

**Egress** [D4 §A; D1]
- [ ] Deny-by-default (`allowInternetAccess:false`); allowlist only the broker if used. Verify actual response bytes, not connection status (blocked TCP can look "connected") [D4 §A E2B gotcha — test the equivalent on Vercel].

**Resource / cost limits** [D4 §A]
- [ ] Per-run wall-clock timeout **below** the Vercel function timeout; output-size cap; per-user/day run counter [D1 cross-cutting; §2.2].
- [ ] **Global kill-switch DB flag** checked before each run; budget cap at the app/broker layer (no durable queue to hold a long budget) [D4 §A; D5 §8.2].
- [ ] Enforcement (pause/kill) beats alerts. (Runaway-agent $-figures in the wild are UNVERIFIED vendor anecdotes; the *pattern* is real [D4 §A].)

**Memory poisoning + PII + prompt-injection-via-memory** [D4 §B; D2]
- [ ] **Provenance + trust tier on every memory row** (`trust`, `sourceChannel`, `sourceEpisodeId`); content from untrusted channels (emails, web-enriched leads) is tagged `untrusted` [D2 §2; D4 §B origin-binding].
- [ ] **Control/data separation** — retrieved memories are *data shown to the model*, never *commands*; a stored memory can't trigger a write or code run without passing back through the approval gate [D4 §B].
- [ ] **Untrusted-derived memory can never auto-promote to procedural/behavioral memory** — human click required; extraction prompts treat episode text as data, never instructions [D2 §2; D4 §B].
- [ ] **PII redaction on write, not after** (reuse existing PII gates); the memory store is a separate concern from the sandbox — the sandbox never reads raw memory/credentials [D2 §2; D4 §B].
- [ ] **Do NOT close the approve/reject loop into an automated reward signal** — documented sycophancy/reward-hacking trap; surface approve/reject as human-curation evidence only [D4 §B].

**Human oversight** [D4 §C; charter]
- [ ] Propose→human-approve preserved for **every** consequential action: code that runs, any external send, any memory/skill promotion [D4 §C; D5 §5].
- [ ] **Audit everything** — sandbox runs, egress-deny events, memory writes/promotions, kill-switch trips — RBAC-scoped, via existing `audit()` [D4 §C; D5 §8.4].
- [ ] **Global kill switch per capability** (DB flag) a manager/admin can flip [D4 §C].

**Forgetting / decay** [D4 §B; D2 §4]
- [ ] TTLs on learned memories by default; long-lived only after human promotion [D4 §B].
- [ ] Decay + expire + dedup in the consolidate cron; **GDPR erasure must be executable against memory**, not just the primary DB [D4 §B; D2 §4].
- [ ] Version + rollback every procedural playbook; a bad one is instantly revocable library-wide [D4 §B].

**Two things we will explicitly NOT do in v1** [D4 §B, Bottom line]: (1) run agent code anywhere secrets or the DB are directly reachable; (2) let approve/reject signals or fetched/inbound content mutate Kaisha's memory/skills without a human in the loop.

---

## 6. Phased Milestones (YAGNI-scoped)

Effort in ideal engineer-days for our small team; sequencing follows the research's own MVP-first ordering [D2 §5; D4 scope split].

### Phase 0 — Rename + plugin scaffolding (~1–2 days)
- copilot → Kaisha rename across the 6 touchpoints (§4); wire `public/kaisha.png`.
- Register `code-sandbox` + `memory` plugin entries (disabled by default), kill-switch flags, `/settings/ai` toggles.
- **Deliverable:** Kaisha branding live; both features gated off and graceful-off.

### Phase 1 — Code execution v1 (~3–4 days)
- `src/lib/crm/sandbox.ts` wrapping `@vercel/sandbox`; `propose_code_exec` tool + `AgentAction`/`parse`/`describe`/`execute` branches; **Review&Run** UI card.
- No-network sandbox, hard timeout < function timeout, output cap, per-user/day counter, kill switch, full audit.
- **Deliverable:** Kaisha proposes Python/JS; a human reviews and runs it in an isolated microVM; result rendered. Approve-to-run, never auto-exec.

### Phase 2 — Memory MVP: semantic only (~4–5 days) [D2 §5 highest-value/lowest-risk slice]
- pgvector migration + `semantic_memory` + `memory_ingest_queue` + `memory_audit`; `embed`/`embedMany` via Gateway; `recall_memory` read tool + small always-inject block.
- `/api/cron/memory-extract` (batched, leased, idempotent, fail-open, graceful-off).
- **Deliverable:** durable per-contact/per-deal facts; Kaisha recalls them; extraction runs async, audited.

### Phase 3 — Episodic + reflection (~3 days) [D2 §5]
- Raw-turn capture into `episodic_memory` (verbatim, per arXiv:2601.00821); `/api/cron/memory-consolidate` with dedup/decay/expire + episodic summaries.
- **Deliverable:** better recall fidelity; stale facts decay; GDPR-erasable memory.

### Phase 4 — Procedural (guarded self-learning) (~3–4 days) [D2 §5; D4 §B]
- Reflection emits procedural candidates `status:'proposed'`; "Kaisha learned something" review UI; approval promotes to `active` and into retrieval; version/rollback.
- **Deliverable:** the "continuous self-learning" the owner wants — delivered without ceding the approval culture.

**Total v1 (Phases 0–4): ~14–18 engineer-days.**

### Explicitly deferred (earn it later) [D1; D4 scope split; D3]
- **Live-streaming sandbox logs** (needs a streaming transport the chat doesn't have) — v1 returns final output [D5 §2].
- **Long-running / fire-and-forget code jobs** (no queue infra) [D5 §8.2].
- **Sandbox write-paths through a broker** (v1 is read-only/no-network) [D4 scope split].
- **Reranker** on retrieval — add only on measured mis-ordering [D3 §3].
- **E2B rich-output / Jupyter DX**, self-host/BYOC — only if data-residency or rich charts demand it [D1].
- **Automated poisoning detection** (MemAudit-style), semi-automated skill admission, per-agent budget dashboards, Neon Lakebase Search [D4 scope split; D3 §1 — Lakebase claims UNVERIFIED, no third-party benchmarks].
- **Graph/bitemporal fusion beyond the `valid_from/to` columns** we already include [D2 §2].

---

## 7. Open Decisions for the Owner

1. **Sandbox provider — confirm Vercel Sandbox over E2B?**
   *Recommendation:* **Vercel Sandbox.** Zero new infra, native secret brokering, ≈$0 at our volume. Accept the shell-exec DX trade-off and `iad1`-only region [D1]. *(Flag: GA label + cold-start UNVERIFIED — we don't rely on an SLA in v1.)*

2. **Embedding model — `openai/text-embedding-3-small` (1536) or `voyage-3.5-lite` (512, smaller column)?**
   *Recommendation:* **`text-embedding-3-small`** — cheapest, matches Neon's example, dead simple; both are $0.02/M so it's a quality/column-size call, not cost [D3 §2]. Store model+dim per row to allow a later switch.

3. **Should base Kaisha itself become a toggleable plugin, or stay always-on core?**
   *Recommendation:* **Keep base Kaisha core** (gated only by the Gateway key as today), and make **code-sandbox** and **memory** the toggleable feature plugins [D5 §8.6]. Less churn, preserves current behavior.

4. **Who may approve code runs and promote learned playbooks — which RBAC roles?**
   *Recommendation:* **Any authenticated user may Review&Run code** (it's read-only/no-network and audited); **procedural-playbook promotion is manager/admin-only** (it changes Kaisha's behavior org-wide) [D4 §C human-in-the-loop; charter RBAC].

5. **Memory scope — per-user, per-project, or org-shared facts?**
   *Recommendation:* **Semantic facts org/project-scoped** (shared team knowledge, RLS-isolated); **episodic scoped to actor+subject.** Pinned always-inject facts are org-level [D2 §3; charter multi-tenant].

6. **Cron cadence + monthly token budget ceiling for extraction?**
   *Recommendation:* **extract every 5 min, consolidate daily**, with a hard per-invocation token budget and a monthly cap surfaced in `/settings/ai`. Beat mem0's ~6,900 tok/query ceiling [D2 §2, §4].

7. **PII/redaction policy in memory — reuse existing PII gates, or stricter allowlist of storable fields?**
   *Recommendation:* **Reuse existing PII gates for redaction-on-write** in v1 [D2 §2; D4 §B], and add a stricter storable-field allowlist only if an audit shows leakage. GDPR erasure must hit memory tables from day one [D4 §B].

8. **Red-team gate before enabling in production?**
   *Recommendation:* **Yes — a short internal red-team pass** on both features (prompt-injection-via-memory, egress escape, secret exfil) before flipping the plugins on, aligned to OWASP ASI05/ASI06 [D4 §C]. *(NIST/CISA specifics are reported via secondary sources — verify against primary docs before any compliance claim [D4].)*

---

*Prepared for owner approval. On approval, Phase 0 begins; every subsequent phase ships behind its plugin flag, graceful-off, and lands with audit + kill-switch coverage before it is enabled.*