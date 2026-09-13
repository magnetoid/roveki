---
type: decision
status: accepted
tags:
- adr
- testing
- ci
links:
- "[[0018-version-and-changelog-on-every-push]]"
- "[[0027-one-design-language-tokens-not-literals]]"
created: '2026-09-13T00:00:00'
updated: '2026-09-13T00:00:00'
---

# ADR 0028 — a browser opens the app before every release

The unit suite is 1,735 tests and it is good: guard tests that forbid whole
classes of mistake, characterization tests around the sync, pure copy modules
tested as pure functions. It has one blind spot, and the blind spot shipped.

For three days every screen rendered in the browser's fallback serif. One line
of CSS defined a custom property in terms of itself, the browser resolved the
cycle to invalid, and every `font-family: var(--font-sans)` fell back to Times.
Typecheck passed. Lint passed. 1,735 tests passed. The production build passed.
Nothing in the pipeline had ever loaded a page.

## The decision

`pnpm test:e2e` signs in and opens the screens people live in, in Chromium,
against a production build and a throwaway database. CI runs it after the unit
gates on every push and pull request.

Four assertions per screen, chosen because each one is a failure the unit suite
structurally cannot see:

| Check | The failure it catches |
| --- | --- |
| Response status | a route that 500s only when actually rendered |
| An `h1` with expected words | a page that renders its shell and loses its content |
| Computed font is Lato | the bug above, and anything else that breaks the token layer |
| No unexplained console error | 404s on assets and prefetched links, hydration errors |

## What it is not

**Not a second unit suite.** It asserts nothing about numbers, layout, copy or
business rules. Those belong to the 1,735, where they are cheaper to write and
faster to run. Every assertion added here is a future false failure to
triage, so the bar is: could this only be seen in a browser?

**Not comprehensive.** Sixteen checks over thirteen routes. It answers one
question — can a person open the app today — and answers it in about a minute.

## What it found on its first run

All three were live in production, and none was visible to any existing gate:

- **Two 404s on every page load.** `@vercel/analytics` and
  `@vercel/speed-insights` fetch a script from `/_vercel/…`, which exists only
  on Vercel's edge; the app deploys to Coolify. Removed.
- **`/inbox` had no `h1`.** The full-bleed shell replaced the heading block and
  nothing put one back, leaving screen-reader users nothing to navigate by.
  `PageIntro` now emits a visually hidden heading on the chrome-replaced routes.
- **Two home-page buttons pointed at `/tasks`,** which has never existed. Next
  prefetches links, so the page made two failed requests on every visit.

That is the argument for the whole thing: a one-minute check found three real
faults that four other gates and 1,735 tests had all passed over.

## Constraints worth keeping

- **It cannot reach a hosted database.** `scripts/e2e-server.sh` exports
  `DATABASE_URL` as empty rather than leaving it unset, because Next's env
  loader leaves an existing variable alone — a developer's `.env.local` must not
  be able to point the run at Neon.
- **It seeds AND recomputes.** The seed fills the WooCommerce mirror; almost
  every screen reads the derived tables. Without `pnpm recompute` the app is
  technically up and entirely empty, and the run proves nothing.
- **Failures are diagnosable.** A console error carries its URL; without that,
  every 404 reads identically and the report tells you nothing.
