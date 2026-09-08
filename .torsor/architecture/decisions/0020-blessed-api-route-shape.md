---
type: decision
status: accepted
tags:
- adr
- refactor-2026-07
links: []
created: '2026-07-21T00:00:00'
updated: '2026-07-21T00:00:00'
rules:
- kind: forbid_pattern
  target: req(uest)?\.json\(
  scope: src/app/api/*route.ts
  severity: error
  message: "raw req.json() is unvalidated — use parseBody(req, schema) from @/lib/net/parse-body"
- kind: forbid_pattern
  target: 'status: 500'
  scope: src/app/api/*route.ts
  severity: error
  message: "hand-rolled 500 — end the handler with handleApiError(err, { tag }) from @/lib/net/api-error"
- kind: forbid_pattern
  target: isPluginEnabled\(
  scope: src/app/api/*route.ts
  severity: error
  message: "use guardPlugin(id) in route handlers — one gate, one response shape"
---

# ADR 0020 — Blessed API route shape

Every API route handler follows ONE shape:

```ts
export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(...);          // throws AuthError → handleApiError
    const off = await guardPlugin("plugin-id");   // feature flag, early-return
    if (off) return off;
    const parsed = await parseBody(req, Schema);  // zod-validated, ready 400
    if (!parsed.ok) return parsed.response;
    // ... work ...
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[area] verb failed:" });
  }
}
```

Why: 240 routes accumulated three idioms per concern (raw `req.json()` casts in
~124 routes vs validated `parseBody` in 12; 62 hand-rolled `status: 500`
literals vs `handleApiError`; 19 manual `isPluginEnabled` checks vs
`guardPlugin`). Uniformity is a security property here: the unvalidated-body
class and the leak-`err.message`-on-500 class both exist because of drift.

The three rules above are RATCHETS: pre-existing violations are grandfathered
in `baseline.json` and burned down in sweep batches (~25-30 routes per
release); new violations block immediately. Routes where `{}` is a *valid*
body keep `req.json().catch(() => ({}))` deliberately and stay baselined with
a comment.

Extra error branches (409 conflicts etc.) stay as `instanceof` checks before
the `handleApiError` fall-through — the helper's contract already blesses this.
