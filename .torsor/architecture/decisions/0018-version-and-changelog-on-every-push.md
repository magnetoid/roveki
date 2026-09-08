---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-07-06T00:00:00'
updated: '2026-07-06T00:00:00'
rules: []
---

# 0018: Bump the version and update "What's new" on every push

## Context

The in-app version string (`buildVersion()` in `src/lib/changelog.ts`, from
`package.json` `version`) and the user-facing **What's new** page (`/version`) are
only useful if they track what actually shipped. Left to memory they drift: the
version stays `0.1.0` across dozens of releases and the changelog goes stale.

This is a workflow invariant, not a code-content pattern, so `torsor guard`'s
`forbid_pattern` rules can't express it — the enforcement lives in a git hook.

## Decision

Every push MUST:
1. Bump `package.json` `version` (semver — patch for fixes, minor for features).
2. Add or extend an entry in `src/lib/changelog.ts` describing what shipped.

## Enforcement

`.githooks/pre-push` blocks a push whose outgoing commit range does not change the
`package.json` version line AND touch `src/lib/changelog.ts`. It is installed
automatically by the `prepare` script (`git config core.hooksPath .githooks`), so a
fresh `pnpm install` wires it up. A genuine exception (e.g. re-pushing an identical
range) uses `git push --no-verify`.

## Consequences

- The version shown in the account menu / `/version` always reflects the live build.
- The changelog is written while the change is fresh, not reconstructed later.
- Trivial pushes cost a one-line changelog entry + a patch bump — an acceptable tax
  for an always-honest version + release log.
