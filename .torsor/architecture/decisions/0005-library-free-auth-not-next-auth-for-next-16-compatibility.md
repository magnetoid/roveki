---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:25:33'
updated: '2026-06-24T22:25:33'
rules: []
---

# ADR 0005: Library-free auth (not next-auth) for Next 16 compatibility

## Context
A multi-user CRM (≤15 staff) needs email/password auth + RBAC. next-auth was not compatible with the Next 16 conventions in use (proxy.ts, async cookies/params) at build time.

## Decision
Auth is implemented without a library: scrypt (node:crypto) password hashing in lib/users.ts; an HMAC-signed session cookie (Web Crypto) carrying {userId, role} in lib/auth.ts; the gate runs in src/proxy.ts; server helpers getCurrentUser/requireUser/requireRole + AuthError(status) in lib/session.ts. Roles: admin/sales/support. AUTH_SECRET signs cookies (required in prod). Staff onboarded via `pnpm user:create`.

## Consequences
Login is always required (no shared-password gate). Google SSO is a future add. Every mutation/export is audited via lib/audit.ts.
