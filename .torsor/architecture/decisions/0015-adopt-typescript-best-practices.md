---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-07-04T01:42:02'
updated: '2026-07-04T01:42:02'
rules:
- kind: forbid_pattern
  target: catch\s*(\([^)]*\))?\s*\{\s*\}
  scope: '*.[jt]s'
  severity: error
  message: "empty catch \u2014 log, rethrow, or handle"
- kind: forbid_pattern
  target: (^|[^.\w])eval\s*\(|new\s+Function\s*\(|set(Timeout|Interval)\(\s*[\"'`]
  scope: '*.[jt]s'
  severity: error
  message: code-execution sink
- kind: forbid_pattern
  target: \.(innerHTML|outerHTML)\s*=|\.insertAdjacentHTML\(|document\.write(ln)?\(|dangerouslySetInnerHTML
  scope: '*.[jt]s'
  severity: error
  message: "DOM-XSS sink \u2014 use textContent or a sanitizer"
- kind: forbid_pattern
  target: (^|[\s;({])var\s+\w
  scope: '*.[jt]s'
  severity: error
  message: use const/let, not var
- kind: forbid_pattern
  target: '[^=!<>]==(?!=)(?!\s*null\b)'
  scope: '*.[jt]s'
  severity: warning
  message: use === (or `== null` for null/undefined)
- kind: forbid_pattern
  target: console\.(log|debug)\(
  scope: src/*.[jt]s
  severity: warning
  message: "leftover console.log \u2014 use a logger"
- kind: forbid_pattern
  target: module\.exports|(^|[\s;(=])require\s*\(\s*[\"']
  scope: src/*.[jt]s
  severity: hint
  message: prefer ESM import/export
- kind: forbid_pattern
  target: '@ts-(ignore|nocheck)\b'
  scope: '*.ts'
  severity: error
  message: use @ts-expect-error with a description
- kind: forbid_pattern
  target: (:\s*|as\s+|<)any\b
  scope: '*.ts'
  severity: warning
  message: "type it properly \u2014 `any` defeats TypeScript"
- kind: forbid_pattern
  target: \"strict(NullChecks)?\"\s*:\s*false
  scope: tsconfig*.json
  severity: error
  message: don't loosen tsconfig strictness
- kind: forbid_pattern
  target: (^|\s)(export\s+)?(const\s+)?enum\s+\w
  scope: '*.ts'
  severity: hint
  message: consider a union type / as-const object
---

# ADR 0015: Adopt TypeScript best practices

## Context
Adopt the curated TypeScript best-practice pack (consensus of major style guides and default linter rules, weighted toward documented AI-coding failure modes).

## Decision
- No empty catch — every catch logs, rethrows, or handles: A silent `catch {}` hides failures (eslint:recommended no-empty); error swallowing is a recurring theme in AI-mistake analyses. The regex catches the single-line form; the principle binds for multi-line too.
- No eval / new Function / string-arg setTimeout: Arbitrary code-execution sinks, universally banned (Airbnb, Google, OWASP).
- No dynamic HTML sinks (innerHTML & friends): Canonical DOM-XSS sinks; Veracode 2025 found AI code failed XSS defenses in 86% of relevant samples. Use textContent/safe APIs or a sanitizer.
- const/let over var: `var` is function-scoped and hoisted — shadowing/closure bugs (ESLint no-var; Airbnb).
- === over ==, with the `== null` carve-out: Loose equality coerces unpredictably; `x == null` is the one idiomatic exception (ESLint eqeqeq 'smart').
- No console.log/debug in library code: Leftover debug output is one of the best-documented agent drift behaviors; use a real logger (console.warn/error exempt).
- ESM over CommonJS for new code: import/export is the standard; agents pattern-match older training data and emit require(). Legacy CJS codebases and .cjs configs are fine — hint only.
- No @ts-ignore / @ts-nocheck: Suppresses errors silently forever; @ts-expect-error (with a description) self-expires when the error is fixed (typescript-eslint ban-ts-comment, in recommended). Suppression-to-make-it-compile is a documented agent pattern.
- No `any` / `as any`: `any` disables type checking transitively; agents reach for it to silence errors instead of fixing types (typescript-eslint no-explicit-any, in recommended).
- Keep tsconfig strict: `"strict": true` is the official baseline for new projects; agents loosen flags as a quick fix. (Checked when tsconfig files are passed to guard.)
- Prefer union types / as-const objects over enum: Enums emit runtime JS and numeric enums aren't type-safe; TS 5.8's erasableSyntaxOnly signals the direction. Weakest-consensus item — hint.
- No floating promises — await, return, or void explicitly: An unawaited promise loses errors and breaks sequencing; needs type info to check mechanically — enable typescript-eslint's no-floating-promises (recommended-type-checked).
- Avoid non-null assertions (x!): `!` silences the compiler with zero runtime check — a common agent shortcut to silence strictNullChecks; use a real runtime check.

## Consequences
11 practices carry machine-readable rules `torsor guard` enforces; 2 are prose principles surfaced by `torsor rules`. Run `torsor guard --update-baseline` once to grandfather pre-existing violations.
