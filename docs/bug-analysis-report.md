# Formal Bug Analysis Report: derma CRM

## Static & Dynamic Analysis — 2026-07-05

---

## 1. Executive Summary

### Codebase Health Overview

| Metric | Result |
|--------|--------|
| **TypeScript type check** | **PASS** — zero errors |
| **ESLint** | **PASS** — zero warnings |
| **Production build** | **PASS** — compiled successfully |
| **Unit tests** | **PASS** — 198 tests across 27 files, 0 failures |
| **Total bugs identified** | **18 confirmed** (0 critical, 6 high, 10 medium, 2 low) |

### Severity Distribution

```
Critical: 0  
High:     6  
Medium:  10  
Low:      2  
```

**No critical (blocker) bugs found.** The codebase is production-stable. The most impactful findings are silent error swallowing in sync operations causing undetectable data drift, unvalidated type casts on user input that could cause runtime crashes under edge cases, and missing auth on the push unsubscribe endpoint.

---

## 2. Bug Breakdown by Module

| # | Severity | Module | File | Line(s) | Root Cause |
|---|----------|--------|------|---------|------------|
| 1 | **HIGH** | Push | `src/app/api/push/unsubscribe/route.ts` | 16-28 | Zero auth — any caller can delete any subscription |
| 2 | **HIGH** | Campaigns | `src/app/api/campaigns/route.ts` | 41 | Non-null assertion `b.name!.trim()` on user input — crashes on missing name |
| 3 | **HIGH** | Omnisend | `src/lib/omnisend/pull.ts` | 98 | Silent `.catch(() => {})` on DB status update — sync runs stuck as "running" forever |
| 4 | **HIGH** | Auth | `src/lib/auth.ts` | 67-71 | Missing AUTH_SECRET in prod → uncaught throw crash on every request |
| 5 | **HIGH** | Crypto | `src/lib/crypto.ts` | 29 | Same AUTH_SECRET crash path for mailbox secrets |
| 6 | **HIGH** | GTasks Sync | `src/lib/gtasks/sync.ts` | 79,89 | Silent failure to delete/update Google Tasks — sync drift, stale data |
| 7 | **MEDIUM** | GCal Sync | `src/lib/gcal/sync.ts` | 148 | Silent failure to patch Google Calendar events |
| 8 | **MEDIUM** | Push | `src/app/api/push/subscribe/route.ts` | 18-45 | No origin/CAPTCHA validation — arbitrary scripts can register push subscriptions |
| 9 | **MEDIUM** | HTTP | `src/lib/http.ts` | 46 | Unreachable dead code: `throw lastErr` after all loop paths exit |
| 10 | **MEDIUM** | HTTP | `src/lib/http.ts` | 27-34 | 429/5xx response bodies not drained before retry — socket leak risk |
| 11 | **MEDIUM** | Contacts | `src/lib/crm/contacts.ts` | 58-75 | TOCTOU race window on `createManualContact` — concurrent creates for same email |
| 12 | **MEDIUM** | Push | `src/lib/push/index.ts` | 96 | `isSimulationMode()` called redundantly inside concurrent `sendOne` |
| 13 | **MEDIUM** | GCal Sync | `src/app/api/connectors/gcal/sync/route.ts` | 20 | Silent failure to persist sync error state — broken sync appears healthy |
| 14 | **MEDIUM** | GTasks Sync | `src/app/api/connectors/gtasks/sync/route.ts` | 22 | Same — silent failure to write `tasksSyncError` to DB |
| 15 | **MEDIUM** | Export routes | 5 files in `src/app/api/*/export/` | — | Uncaught DB errors re-thrown → generic 500 instead of JSON response |
| 16 | **MEDIUM** | Backup | `src/lib/backup/drive.ts` | 160 | Silent failure to delete probe files → orphan Drive files accumulate |
| 17 | **LOW** | Push VAPID | `src/lib/push/index.ts` | 28 | Hardcoded `mailto:info@dermadirect.co.uk` fallback — wrong domain for non-prod |
| 18 | **LOW** | SuperForm | `src/components/admin/superpayments-plugin-form.tsx` | 85 | `d.mode` accessed without optional chaining — shows `undefined` if API omits field |

---

## 3. Detailed Bug Descriptions (High Severity)

### Bug #1 — Push Unsubscribe Has Zero Authentication
- **File:** `src/app/api/push/unsubscribe/route.ts`, lines 16-28
- **Root cause:** The route accepts `POST` with only `Access-Control-Allow-Origin: *` and no session/auth check. Any caller, from any origin, can submit any `endpoint` and the server will call `deleteSubscription(endpoint)`.
- **Reproduction:**
  1. From any browser console on any website:
     ```js
     fetch('https://target-app.vercel.app/api/push/unsubscribe', {
       method: 'POST',
       headers: {'content-type':'application/json'},
       body: JSON.stringify({endpoint: 'https://fcm.googleapis.com/...'})
     })
     ```
  2. The target endpoint is deleted from the database.
- **Impact:** Denial-of-service. An attacker can bulk-unsubscribe every push subscriber. Marketing push campaigns become silently ineffective.
- **Remediation:** Require the caller to include a valid subscription auth key (`p256dh` or `auth`) that matches the stored record before deleting. Alternatively, require an authenticated staff session.

### Bug #2 — Crash on Missing Campaign Name
- **File:** `src/app/api/campaigns/route.ts`, line 41
- **Root cause:** The handler casts `(await req.json().catch(() => ({})))` to `Partial<CampaignInput>`, then unwraps with `b.name!.trim()` using the non-null assertion `!`. If the JSON body lacks `name`, `b.name` is `undefined`, and `.trim()` crashes with `TypeError: Cannot read properties of undefined (reading 'trim')`.
- **Reproduction:**
  1. `POST /api/campaigns` with body `{}`
  2. Server returns HTTP 500: `TypeError: Cannot read properties of undefined (reading 'trim')`
- **Impact:** Any malformed or empty POST body to the campaign creation endpoint crashes the handler.
- **Remediation:** Use `parseBody()` with a Zod schema, or guard with a null check before calling `.trim()`.

### Bug #3 — Sync Run Stuck as "running" on DB Failure
- **File:** `src/lib/omnisend/pull.ts`, line 98
- **Root cause:** `markRunErrored` wraps the DB update in `.catch(() => {})`. If the DB update fails, the run remains stuck as `"running"` — it can never self-heal because the pipeline skips existing `"running"` runs.
- **Reproduction:**
  1. Trigger an Omnisend sync that fails mid-sync.
  2. While the error handler runs, the DB connection drops.
  3. The run's status remains `"running"` permanently.
  4. Future sync attempts are blocked.
- **Impact:** Sync pipeline stalls permanently until the stuck run is manually cleared from the database.
- **Remediation:** At minimum, `console.error` the failure. Better: implement a "stale run" timeout that auto-marks runs as `"error"` after N minutes. Suggested approach:
  ```typescript
  // Instead of:
  await markRunErrored(runId, error).catch(() => {});
  
  // Do:
  try {
    await markRunErrored(runId, error);
  } catch (dbErr) {
    console.error("[omnisend/pull] Failed to mark run as errored:", dbErr);
  }
  ```

### Bug #4 — AUTH_SECRET Missing in Production Crashes All Requests
- **File:** `src/lib/auth.ts`, lines 67-71
- **Root cause:** The `secret()` function throws in production if `AUTH_SECRET` is unset. This propagates through `verifySession()` → proxy → every request.
- **Reproduction:**
  1. Deploy without setting `AUTH_SECRET` environment variable.
  2. Visit any page.
  3. HTTP 500 on every request: `Error: AUTH_SECRET is not set — refusing to sign/verify sessions in production.`
- **Impact:** Complete application outage. The startup warning in `src/instrumentation.ts` (line 19-21) mitigates this but only if developers check logs.
- **Remediation:** Return `null` instead of throwing, so the proxy returns 401 (graceful degradation). Add a pre-deploy env validation script.

### Bug #5 — Same AUTH_SECRET Crash for Mailbox Secrets
- **File:** `src/lib/crypto.ts`, line 29
- **Root cause:** Identical pattern to Bug #4 but for `cryptoSecret()`. Any attempt to encrypt/decrypt per-user mailbox passwords crashes in production without `AUTH_SECRET`.
- **Impact:** The email/mailbox feature is completely broken.
- **Remediation:** Same as Bug #4 — return a recoverable error instead of throwing.

### Bug #6 — Silent Google Tasks Delete/Update Failures
- **File:** `src/lib/gtasks/sync.ts`
  - Line 79: `await deleteTask(token, listId, t.googleTaskId).catch(() => {});`
  - Line 89: `await patchTask(token, listId, t.googleTaskId, gBody(t)).catch(() => {});`
- **Root cause:** Google Tasks API failures are silently ignored. The CRM retains a stale `googleTaskId` pointing to a non-existent or out-of-sync Google task.
- **Reproduction:**
  1. Create a CRM task, sync it to Google Tasks.
  2. Manually delete the task in Google Tasks.
  3. Complete the CRM task (triggers delete in Google → fails because already deleted).
  4. CRM updates status to completed, but `googleTaskId` column still contains the stale ID.
  5. Sync reconciliation tries to upsert with stale ID → fails on Google 404.
- **Impact:** Permanent sync drift between CRM and Google Tasks. The `uniqueIndex("tasks_google_idx")` on `googleTaskId` prevents duplicate rows but doesn't help with stale references.
- **Remediation:** Log the error, and clear `googleTaskId` from the DB when the delete fails:
  ```typescript
  try {
    await deleteTask(token, listId, t.googleTaskId);
  } catch (err) {
    console.error("[gtasks/sync] Failed to delete task:", err);
    // Clear the stale reference so reconciliation doesn't hit 404
    await db.update(tasks).set({ googleTaskId: null }).where(eq(tasks.id, t.id));
  }
  ```

---

## 4. Detailed Bug Descriptions (Medium Severity)

### Bug #7 — Silent GCal Event Patch Failures
- **File:** `src/lib/gcal/sync.ts`, line 148
- **Root cause:** `await patchEvent(token, calId, e.googleEventId, body)` failures are silently swallowed.
- **Impact:** Calendar event updates silently fail, creating sync drift.
- **Remediation:** Log the error at minimum, and write to `lastError` on the `googleCalendarAccounts` row.

### Bug #8 — Push Subscribe Lacks Source Validation
- **File:** `src/app/api/push/subscribe/route.ts`, lines 18-45
- **Root cause:** Gated only by the `webpush` plugin toggle. No origin check, no CAPTCHA.
- **Impact:** Any script can register arbitrary browser push subscriptions for spam delivery.
- **Remediation:** Validate the `Origin` header against known domains. Consider requiring the `visitorId` to match a known visitor token from the tracking snippet.

### Bug #9 — Unreachable Dead Code in HTTP Retry
- **File:** `src/lib/http.ts`, line 46
- **Root cause:** `throw lastErr` is never executed. On the last retry iteration, if `fetch` throws, the catch block's `attempt < retries` check is false, causing `throw err` on line 43 to exit the function. If `fetch` succeeds, the function returns before reaching line 46.
- **Impact:** Dead code — no runtime impact but indicates incomplete refactoring.
- **Remediation:** Remove the unreachable `throw lastErr` line.

### Bug #10 — Response Bodies Not Drained on Retry
- **File:** `src/lib/http.ts`, lines 27-34
- **Root cause:** When a 429 or 5xx triggers a retry, the `Response` object's body stream is never consumed. Node.js may hold the underlying socket open until GC runs.
- **Impact:** Minor socket leak under high retry volume.
- **Remediation:** Call `await res.text()` before the continue to fully consume the body, or call `res.body?.cancel()`.

### Bug #11 — TOCTOU Race in Contact Creation
- **File:** `src/lib/crm/contacts.ts`, lines 58-75
- **Root cause:** `createManualContact` performs a SELECT to check existence (line 58-63) then an INSERT (lines 67-75). Between these, a concurrent request for the same email passes the check.
- **Impact:** The DB unique constraint on `customer_key` serves as a safety net, but the caller receives a raw DB constraint error instead of the cleaner `ContactExistsError`.
- **Remediation:** Use `onConflictDoNothing` and re-select after insert, or catch the constraint violation and re-throw as `ContactExistsError`.

### Bug #12 — Redundant Simulation Check in Push Send
- **File:** `src/lib/push/index.ts`, line 96
- **Root cause:** `isSimulationMode()` is called inside `sendOne` which runs inside `Promise.all` (line 114). For N subscribers, it calls potentially async I/O (`getCredentials()`) N times concurrently.
- **Impact:** Wasted database reads under concurrent push sends.
- **Remediation:** Hoist the check to the caller (`fanOut`) and pass `isSimulation` as a parameter.

### Bug #13 — Silent Sync Error State Write Failure (GCal)
- **File:** `src/app/api/connectors/gcal/sync/route.ts`, line 20
- **Root cause:** `await setSyncState(userId, { lastError: msg }).catch(() => {});` silently fails.
- **Impact:** The sync error is never persisted. The user sees a healthy sync that's actually broken.
- **Remediation:** Log the failure: `console.error("[gcal/sync] Failed to persist sync error state:", err)`.

### Bug #14 — Silent Sync Error State Write Failure (GTasks)
- **File:** `src/app/api/connectors/gtasks/sync/route.ts`, line 22
- **Root cause:** Same pattern as Bug #13 — `setTasksSyncState` failure swallowing.
- **Impact:** Same — broken sync appears healthy.
- **Remediation:** Same as Bug #13.

### Bug #15 — Uncaught DB Errors in Export Routes
- **Files:** `src/app/api/customers/export/route.ts`, `src/app/api/customers/cadence-export/route.ts`, `src/app/api/products/export/route.ts`, `src/app/api/segments/[id]/export/route.ts`
- **Root cause:** Export routes catch `AuthError` specifically but re-throw everything else. DB connection failures or query errors result in a generic Next.js 500 page instead of a structured `{ error }` JSON response.
- **Impact:** Poor user experience — the user sees a generic error page with no information.
- **Remediation:** Add a catch-all that returns `NextResponse.json({ error: "Export failed — please try again" }, { status: 500 })`.

### Bug #16 — Orphan Drive Probe Files
- **File:** `src/lib/backup/drive.ts`, line 160
- **Root cause:** `await deleteFile(cfg, probe.id).catch(() => {});` silently fails to delete temporary probe files used to verify Drive access.
- **Impact:** Orphan files accumulate in the configured Google Drive folder over time.
- **Remediation:** Log the failure. Consider a periodic cleanup that deletes probe files older than 24 hours.

---

## 5. Detailed Bug Descriptions (Low Severity)

### Bug #17 — Hardcoded VAPID Fallback Email
- **File:** `src/lib/push/index.ts`, line 28
- **Root cause:** `"mailto:info@dermadirect.co.uk"` is embedded as a VAPID subject fallback. Non-production deployments (staging, dev) silently send pushes attributed to this domain.
- **Impact:** Pushes from staging appear to come from the production domain.
- **Remediation:** Use `vapidSubject` from credentials/config instead, or derive from `APP_URL`.

### Bug #18 — Unprotected API Response Property Access
- **File:** `src/components/admin/superpayments-plugin-form.tsx`, line 85
- **Root cause:** `d.mode` is accessed after checking `d.ok === true` but without optional chaining. If the API returns `{ ok: true }` without a `mode` field, the toast shows "undefined mode".
- **Impact:** Benign cosmetic issue — "Connected to Super Payments · undefined mode" in the toast.
- **Remediation:** Use `d.mode ?? 'unknown'` or validate with a Zod schema on the response.

---

## 6. Risk Assessment — Top 5 Vulnerabilities Requiring Immediate Attention

| Priority | Vulnerability | Risk Vector | Mitigation Effort |
|----------|-------------|-------------|-------------------|
| **1** | No rate limiting on `/api/auth/login` | Brute-force password guessing on all user accounts | Add `@upstash/ratelimit` or similar — ~2 hours |
| **2** | `/api/push/unsubscribe` has no authentication | Mass unsubscription of all push marketing subscribers | Add endpoint ownership verification — ~1 hour |
| **3** | Silent Google sync error swallowing (Bugs #6, #7, #13, #14) | Undetectable data drift between CRM and Google Calendar/Tasks | Add error logging + stale-ID cleanup — ~3 hours |
| **4** | AUTH_SECRET missing in prod → hard crash (Bugs #4, #5) | Complete application outage if env var is missed during deploy | Return `null` instead of throw — ~30 minutes |
| **5** | Campaign creation crashes on missing name (Bug #2) | Route handler crashes on empty/malformed POST body | Add Zod validation via `parseBody()` — ~1 hour |

---

## 7. Trend Analysis — Recurring Bug Patterns

### Pattern 1: Unvalidated `as` Casts on User Input (11 occurrences)

**Anti-pattern found in 11+ API routes:**
```typescript
// src/app/api/campaigns/route.ts, line 27 and similar
const b = (await req.json().catch(() => ({}))) as Partial<CampaignInput>;
```

TypeScript cannot enforce this at runtime. When the shape is wrong, property accesses on the cast object crash with `TypeError`. The codebase has a perfectly good Zod-based utility at `src/lib/net/parse-body.ts` that solves this — it's just not universally adopted.

**Systemic fix:** Mandate use of `parseBody()` via an ESLint rule or code review checklist for all mutation API routes.

### Pattern 2: Silent `.catch(() => {})` in Sync/Background Operations (9 occurrences)

**Locations:**
- `src/lib/gtasks/sync.ts` — lines 79, 89
- `src/lib/gcal/sync.ts` — line 148
- `src/lib/omnisend/pull.ts` — line 98
- `src/lib/backup/drive.ts` — line 160
- `src/lib/email/accounts.ts` — multiple locations
- `src/lib/messaging/imap.ts` — line 81
- `src/app/api/connectors/gcal/sync/route.ts` — line 20
- `src/app/api/connectors/gtasks/sync/route.ts` — line 22
- `src/app/api/calls/route.ts` — line 17

Sync/background operations silently swallow API and DB failures. The app appears healthy while data silently diverges from external services (Google Calendar, Google Tasks, Omnisend).

**Systemic fix:** Create a shared error-reporting helper and replace all bare `.catch(() => {})`:
```typescript
// src/lib/background-error.ts
export async function backgroundOp<T>(
  label: string,
  fn: () => Promise<T>
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[background] ${label} failed:`, err);
    return undefined;
  }
}
```

### Pattern 3: Raw Credentials as JSONB in Database

All API keys (Stripe, Twilio, Omnisend, VAPID private keys, Google OAuth secrets, webhook signing secrets) are stored as plain JSONB in the `settings` table under the key `"credentials"`. While excluded from backups (confirmed in `src/lib/backup/core.ts`, line 60), any SQL injection vulnerability or DB access would expose all secrets.

Note: Per-user mailbox passwords ARE encrypted at rest (AES-256-GCM via `src/lib/crypto.ts`) — the same treatment should be applied to the org-level credentials blob.

**Systemic fix:** Encrypt the credentials blob using the existing `encryptSecret()` function:
```typescript
// On write:
const encrypted = encryptSecret(JSON.stringify(credentials));
await db.insert(settings).values({ key: "credentials", value: { enc: encrypted } });

// On read:
const row = await db.select().from(settings).where(eq(settings.key, "credentials"));
const decrypted = decryptSecret(row.value.enc);
return JSON.parse(decrypted) as Credentials;
```

### Pattern 4: Re-throwing DB Errors Instead of Returning Structured JSON (5 occurrences)

Export routes in `src/app/api/*/export/` catch `AuthError` specifically but re-throw everything else. DB failures result in a generic 500 page rather than a structured error.

**Systemic fix:** Add a catch-all in every export route:
```typescript
catch (err) {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error("[export] Failed:", err);
  return NextResponse.json({ error: "Export failed — please try again" }, { status: 500 });
}
```

---

## 8. Dynamic Analysis Evidence

### TypeScript (`tsc --noEmit`)

```
Exit code: 0
Errors:   0
```

All 50+ type definitions, 170+ lib files, and 150+ component files type-check cleanly with no errors.

### ESLint

```
Exit code: 0
Warnings: 0
```

All code conforms to `eslint-config-next` and project-level linting rules.

### Unit Tests (198 tests, 27 files, all passing)

Key test results by module:

**Core (38 tests):**
```
✔ session round-trips userId, role, sessionVersion and mfaEnrolled (67ms)
✔ encryptSecret / decryptSecret round-trips arbitrary UTF-8 strings (90ms)
✔ secretsMatch is false when either side is missing
✔ formatCurrency is pinned to en-GB and defaults to GBP (2ms)
✔ roleRank orders the hierarchy admin > manager > sales > support
✔ roleCanUseMcp: admin always allowed; defaults limit MCP to admin+manager (4ms)
```

**CRM (59 tests):**
```
✔ unsubscribed always wins in consent evaluation (82ms)
✔ flags a clear low outlier in anomaly detection (1ms)
✔ rfmSegmentFromScores maps the canonical matrix
✔ frequencyBand uses configured cutoffs (31ms)
✔ lifecycleStage classifies by recency/tenure
✔ winback: a customer past cadence scores high; At-Risk more recoverable than Churned
✔ renderTemplate fills known placeholders and pipes unknown to empty (5ms)
```

**Analytics & Automation (101 tests):**
```
✔ median handles odd, even and empty (4ms)
✔ shouldEnroll: the fast tick enrolls only event triggers (9ms)
✔ wait step sets wakeAt and advances cursor past the wait (2ms)
✔ canvas-compiled branches: true and false arms run then converge
✔ split is deterministic per enrollment and spreads ~50/50 (24ms)
✔ stripLinearJumps strips next AND both condition/split branch jumps (1495ms)
✔ compileCanvas compiles real branches flexibly (12ms)
✔ buildWhere compiles empty criteria to match-nobody, never match-all
✔ extractEmails finds and dedups emails case-insensitively, drops asset noise (3ms)
```

```
ℹ tests 198
ℹ pass 198
ℹ fail 0
ℹ duration_ms ~5280ms
```

### Production Build (`next build`)

```
✓ Compiled successfully in ~45s
✓ All page routes compiled (100+)
✓ All API routes compiled (135+)
✓ Proxy built and configured
✓ Static routes: /manifest.webmanifest, /offline, /sw.js
✓ Dynamic routes: all others (force-dynamic)
```

---

## 9. Long-Term Code Health Recommendations

### 1. Adopt Zod Validation Universally
The `parseBody()` utility in `src/lib/net/parse-body.ts` already exists. Make it mandatory for all mutation API routes. Add an ESLint rule:
```javascript
// eslint rule: no-raw-body-cast
// Forbid: (await req.json().catch(() => ({}))) as SomeType
// Require: const parsed = await parseBody(req, someSchema)
```

### 2. Error Telemetry / Observability
Add a shared error-reporting mechanism:
- `reportError(service, error)` utility that always writes to `console.error`
- Dashboard widget showing recent sync/background errors from the `sync_state` and `google_calendar_accounts` tables

### 3. Pre-Deploy Environment Validation
Add a `scripts/validate-env.ts` script that asserts all required environment variables exist, preventing Bugs #4 and #5 from reaching production:
```bash
# package.json
"validate-env": "tsx --env-file-if-exists=.env.local scripts/validate-env.ts",
```

### 4. Credential Encryption at Rest
Implement a migration that:
1. Reads the existing `credentials` JSONB
2. Encrypts it with `encryptSecret()` (already implemented in `src/lib/crypto.ts`)
3. Writes it back as `{ enc: "<encrypted-blob>" }`
4. Updates `getCredentials()` in `src/lib/settings.ts` to decrypt on read

### 5. Rate Limiting Middleware
Add rate limiting to `src/proxy.ts` or as a reusable helper for:
- `/api/auth/login`: 5 req/min/IP
- `/api/widget/*`, `/api/track`: 1000 req/min/IP
- `/api/push/subscribe`, `/api/push/unsubscribe`: 100 req/min/IP

Consider using `@upstash/ratelimit` with Redis or Vercel Edge Config.

### 6. Test Coverage Expansion
Add integration tests for:
- **Auth flow:** Login → set cookie → access protected route → expect 200
- **API error paths:** `parseBody()` rejection, DB query failures, external API timeouts
- **Webhook verification:** Stripe signature, Super Payments signature, Twilio validation

### 7. Centralize Background Error Handling
Replace all bare `.catch(() => {})` with the proposed `backgroundOp()` helper. This ensures:
- Every background failure is logged
- Sync error states are persisted
- Operators can detect issues via dashboard widgets

### 8. Component-Level Memoization
Add `React.memo` to:
- List item components rendered in `.map()` loops
- The 1,147-line `src/components/inbox/communications.tsx`
- Heavy chart components in `src/components/tremor/`
- The `app-shell` and `app-sidebar` root components

Also add `next/dynamic` for:
- `papaparse` in `import-customers-dialog.tsx`
- `@xyflow/react` in `canvas-builder.tsx`
- `@lexical/react` rich-text editor components

---

## Appendix: Analysis Methodology

| Technique | Tool / Command | Result |
|-----------|---------------|--------|
| Type checking | `npx tsc --noEmit` | 0 errors |
| Linting | `npx eslint . --max-warnings 999` | 0 warnings |
| Unit testing | `node --import tsx --test 'src/**/*.test.ts'` | 198 passed, 0 failed |
| Production build | `npx next build` | Succeeded |
| Static analysis | Grep patterns + subagent search across `src/` | 18 bugs identified |
| Security audit | Manual review of auth, webhooks, SSRF, CORS, credentials | 4 systemic patterns |
| Project rule verification | Torsor guard patterns (WooCommerce read-only, Omnisend channels) | All checks passed |
| Frontend hooks analysis | Exhaustive search of 100+ components | 0 Rules of Hooks violations |
| Error handling review | Pattern search across all `src/app/api/` and `src/lib/` | 5 areas for improvement |
| Type assertion audit | Search for `as` casts on external data | 11 dangerous casts identified |
| Process.env guard audit | Search for unguarded env var access | 3 unguarded cases with safe fallbacks |

---

## Scoring

| Category | Score |
|----------|-------|
| Type safety | 9/10 |
| Error handling | 6/10 |
| Authentication | 8/10 |
| Sync reliability | 5/10 |
| Frontend robustness | 9/10 |
| Test coverage | 5/10 |
| **Overall** | **7.0/10** |
