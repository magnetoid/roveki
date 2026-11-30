# More Plugins and Kaisha Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five shipped features become plugins with a test that proves every plugin page and route is gated, and the Kaisha persona is removed from the app.

**Architecture:** Each plugin in `src/lib/plugins.ts` declares the page and API path prefixes it owns. A static scan test walks `src/app` and fails when a file under a declared prefix lacks that plugin's gate. Kaisha's chat, API, portrait and settings are deleted; AI features that only wore her name keep working through `src/lib/crm/ai-summary.ts`.

**Tech Stack:** Next.js 16 (App Router, `proxy.ts`, async `params`), React 19, TypeScript, Drizzle, PGlite in tests, `node --test` via `tsx`, pnpm.

**Spec:** `docs/superpowers/specs/2026-11-28-plugins-and-kaisha-removal-design.md`

## Global Constraints

- Branch `plugins-and-kaisha-removal`; commit per task; do not push.
- New plugins: `defaultEnabled: true`, readiness `{ needs: "nothing", because: … }`.
- Plugin ids and names, exact: `winback` "Win-back", `notes` "Notes board", `companies` "Companies", `dedup` "Deduplication", `ai-insights` "AI Insights".
- Core stays ungated: auth, contacts, orders, analytics, conversations, calendar and tasks, segments, settings. `/api/notes` stays ungated.
- No migrations, no dropped tables or columns.
- WooCommerce and Omnisend code paths are not touched.
- Past entries in `src/lib/changelog.ts` are history and keep their wording.
- The last task bumps `package.json` `version` (0.5.302 → 0.5.303) and adds a `src/lib/changelog.ts` entry (ADR 0018).
- Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`. One test file: `node --import tsx --test <path>`.

## Review Focus

1. **A plugin stored as off before this change.** Settings hold only explicit choices, so the five new ids are absent and must resolve to on. Pinned in Task 2 ("new plugins default to on with an empty settings row").
2. **A link into a plugin that is off.** Orders, deals and contact screens link to `/companies/...`. Expected: plain text, not a link to a "turned off" card. Pinned in Task 3 (`companyHref` returns `null` when off).
3. **Search while Companies is off.** Expected: no company rows and no error. Pinned in Task 3.
4. **A saved white-label blob that still has `aiName` / `kaishaAvatar`.** Expected: `getBranding()` ignores them and saving branding does not fail. Pinned in Task 4.
5. **An MCP client calling `create_note` / `create_task` / `add_tag` after the executor moves.** Expected: same behaviour. Pinned in Task 4 (existing MCP tests stay green; the import is the only change).

---

### Task 1: Declared surfaces and the gate test, for the twelve existing plugins

**Files:**
- Modify: `src/lib/plugins.ts` (`PluginMeta`, every `PLUGINS` entry)
- Create: `src/lib/test/plugin-gate-manifest.test.ts`
- Modify: `src/app/api/deals/[id]/payment-link/route.ts` (add the `deals` guard beside the `superpayments` one, in both handlers)

**Interfaces:**
- Produces: `PluginMeta.surfaces: { pages: readonly string[]; api: readonly string[] }`; each entry is a route prefix that starts with `/` and has no trailing slash. A prefix matches a route when `route === prefix || route.startsWith(prefix + "/")`.

Surfaces for the existing plugins:

| id | pages | api |
|---|---|---|
| stripe | `/invoices`, `/admin/plugins/stripe` | `/api/invoices`, `/api/stripe` |
| superpayments | `/admin/plugins/superpayments` | `/api/superpayments` |
| webpush | `/settings/push` | `/api/push` |
| tracking | `/settings/tracking`, `/analytics/website`, `/live` | `/api/track`, `/api/popups`, `/api/presence` |
| calls | none | `/api/calls` |
| livechat | `/chat`, `/settings/chat` | `/api/chat`, `/api/widget` |
| leadfinder | `/leads`, `/admin/plugins/leadfinder` | `/api/leadfinder` |
| deals | `/deals`, `/pipeline`, `/analytics/sales` | `/api/deals` |
| commerce | `/products`, `/cohorts` | `/api/products` |
| automation | `/automation` | `/api/automations` |
| campaigns | `/campaigns` | `/api/campaigns`, `/api/cron/campaigns` |
| landing-pages | `/landing-pages`, `/p` | `/api/landing-pages` |

- [ ] **Step 1: Write the failing test** `src/lib/test/plugin-gate-manifest.test.ts`. It is a static source scan (no route imports), modelled on `route-auth-manifest.test.ts`. Tests:
  - `every page under a plugin's pages carries that plugin's gate`: each `page.tsx` whose route is under a `pages` prefix matches `/(isPluginEnabled|guardPlugin)\("<id>"\)/`, or is in `EXEMPT`.
  - `every route under a plugin's api carries that plugin's gate`: same for `route.ts` and `api` prefixes.
  - `no two plugins claim the same prefix`.
  - `every exemption still names an ungated file under a real plugin`: an `EXEMPT` or `KNOWN_GAPS` key that is now gated, or no longer exists, fails. This keeps both lists from rotting.
  - `a sidebar item inside a plugin's pages carries its marker`: parse each `{ title: …, href: "…" … }` line of `src/components/app-sidebar.tsx`; when `href` is under a plugin's `pages`, the line contains `plugin: "<id>"`.

  `EXEMPT` (by design), keyed by route with a reason string:
  - `/invoices`, `/chat`, `/automation/[id]`: redirect only; the destination is gated.
  - `/api/push/keys`: admin VAPID setup, needed before the plugin can be enabled.
  - `/api/push/staff/subscribe`, `/api/push/staff/test`, `/api/push/staff/unsubscribe`: staff notifications, a core feature that shares the path.
  - `/api/push/sw.js`: static service-worker script.
  - `/api/push/unsubscribe`: a subscriber must always be able to leave.

  `KNOWN_GAPS` (existing behaviour, not changed here, reported to the owner): `/api/presence/contact`, `/api/widget/message`, `/api/widget/poll`, `/api/widget/session`.

- [ ] **Step 2: Run it and see it fail.** `node --import tsx --test src/lib/test/plugin-gate-manifest.test.ts`. Expected: FAIL, `surfaces` is undefined.
- [ ] **Step 3: Add `surfaces` to `PluginMeta` and to all twelve entries** with the table above. Add `guardPlugin("deals")` to both handlers in the payment-link route.
- [ ] **Step 4: Run the test.** Expected: PASS. If it names a file not listed above, read the file and either gate it or add it to the right list with its reason.
- [ ] **Step 5: `pnpm typecheck`**, then commit: `feat: plugins declare the pages and routes they own, and a test checks the gates`.

### Task 2: Five new plugins, gated

**Files:**
- Modify: `src/lib/plugins.ts` (five `PLUGINS` entries, five `READINESS` entries)
- Modify: `src/lib/help/types.ts` (`PluginRef`, `PLUGIN_LABELS`)
- Modify: `src/lib/plugins-readiness.test.ts` (`NO_CONFIG_NEEDED` gains the five ids)
- Modify pages: `src/app/winback/page.tsx`, `src/app/notes/page.tsx`, `src/app/companies/page.tsx`, `src/app/companies/[...name]/page.tsx`, `src/app/contacts/duplicates/page.tsx`, `src/app/insights/page.tsx`
- Modify routes: `src/app/api/companies/rename/route.ts`, `src/app/api/customers/merge/route.ts`, `src/app/api/customers/unmerge/route.ts`, `src/app/api/insights/explain/route.ts`, `src/app/api/insights/narrative/route.ts`
- Modify: `src/components/app-sidebar.tsx` (`plugin:` marker on Win-back, Notes, Companies, Deduplication, AI Insights)
- Create: `src/lib/plugins-new-defaults.test.ts`

**Interfaces:**
- Consumes: `surfaces` from Task 1.
- Produces: plugin ids `winback`, `notes`, `companies`, `dedup`, `ai-insights`, usable with `isPluginEnabled(id)` / `guardPlugin(id)`.

New entries:

| id | name | category | featureHref | pages | api |
|---|---|---|---|---|---|
| winback | Win-back | Sales | `/winback` | `/winback` | none |
| notes | Notes board | Productivity | `/notes` | `/notes` | none |
| companies | Companies | Sales | `/companies` | `/companies` | `/api/companies` |
| dedup | Deduplication | Data | `/contacts/duplicates` | `/contacts/duplicates` | `/api/customers/merge`, `/api/customers/unmerge` |
| ai-insights | AI Insights | Analytics | `/insights` | `/insights` | `/api/insights` |

- [ ] **Step 1: Write the failing tests.**
  - In `plugin-gate-manifest.test.ts` nothing changes: once the entries exist it fails on the eleven ungated files, which is the red state wanted.
  - `src/lib/plugins-new-defaults.test.ts` (own file: the settings cache is per process): `new plugins default to on with an empty settings row` asserts `enabledPluginIds()` includes all five ids after `resetTestDb()`; `a new plugin switched off is reported off` seeds `{"plugins":{"winback":false}}` before the first settings read and asserts `isPluginEnabled("winback") === false` and `guardPlugin("winback")` returns a response with status 403.
- [ ] **Step 2: Run both test files.** Expected: FAIL (unknown ids).
- [ ] **Step 3: Register the five plugins** with the table above, descriptions in the registry's existing voice, and `READINESS` entries `{ needs: "nothing", because: … }`. Add the ids to `PluginRef`, `PLUGIN_LABELS` and `NO_CONFIG_NEEDED`.
- [ ] **Step 4: Gate the six pages** with `if (!(await isPluginEnabled("<id>"))) return <PluginDisabled title="…" name="…" />;` as the first statement, the way `src/app/pipeline/page.tsx` does. **Gate the five routes** with `const off = await guardPlugin("<id>"); if (off) return off;` after the role check, the way `src/app/api/deals/route.ts` does.
- [ ] **Step 5: Add the sidebar markers.**
- [ ] **Step 6: Run** the gate test, the new defaults test, `src/lib/plugins-readiness.test.ts` and `src/lib/help/freshness.test.ts`. Expected: PASS.
- [ ] **Step 7: `pnpm typecheck`**, then commit: `feat: Win-back, Notes board, Companies, Deduplication and AI Insights are plugins`.

### Task 3: Screens outside a plugin follow its switch

**Files:**
- Create: `src/lib/crm/company-links.ts`, `src/lib/crm/company-links.test.ts`
- Modify: `src/app/api/search/route.ts` (no company rows when Companies is off)
- Modify: `src/components/app-shell.tsx` and `src/app/layout.tsx` (header quick-note button only when `notes` is in `enabledPlugins`, which the shell already receives)
- Modify: `src/app/analytics/page.tsx` (render `ExplainChart` only when `ai-insights` is on)
- Modify: `src/app/contacts/duplicates/page.tsx` (render `CompanyDedupPanel` only when `companies` is on)
- Modify company link sites: `src/app/orders/page.tsx`, `src/app/orders/[id]/page.tsx`, `src/components/deals/deal-detail.tsx`, `src/app/contacts/[key]/components/footer-breadcrumbs.tsx`

**Interfaces:**
- Produces: `companyHref(name: string, companiesEnabled: boolean): string | null` in `src/lib/crm/company-links.ts`. Returns `/companies/<encodeURIComponent(name)>` when enabled and `name` is non-empty after trim, otherwise `null`. Callers render plain text on `null`. Client components receive `companiesEnabled` as a prop from their server parent.

- [ ] **Step 1: Write the failing test** `company-links.test.ts`: enabled + `"Harley St Clinic"` → `/companies/Harley%20St%20Clinic`; disabled → `null`; enabled + `"  "` → `null`.
- [ ] **Step 2: Run it.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement `companyHref`** and use it at the four link sites.
- [ ] **Step 4: Search API.** Add `isPluginEnabled("companies")` to the existing `Promise.all` of plugin checks and skip the companies query and its result group when off. Add a test beside the route's existing tests if there is one; otherwise assert through the manifest that the file names `isPluginEnabled("companies")`.
- [ ] **Step 5: Header quick-note, ExplainChart, CompanyDedupPanel** conditions.
- [ ] **Step 6: Run** `pnpm typecheck` and `pnpm test`. Expected: PASS. Commit: `feat: links, search and buttons follow the new plugin switches`.

### Task 4: Kaisha removed

**Files:**
- Delete: `src/app/kaisha/`, `src/app/api/agent/`, `src/lib/agent/agent.ts`, `src/lib/agent/agent-models.ts`, `src/components/agent/`, `src/components/kaisha-avatar.tsx`, `src/components/analytics/kaisha-advice.tsx`, `public/kaisha.jpg`, `docs/kaisha-plan.md`
- Move: `src/lib/agent/agent-actions.ts` → `src/lib/mcp/actions.ts`; `src/lib/agent/conversation-copilot.ts` → `src/lib/crm/conversation-copilot.ts` (update the importers: the MCP route, `src/app/api/conversations/copilot/route.ts`, `src/components/inbox/communications/copilot-pane.tsx`)
- Modify (name, portrait, links): `src/components/app-sidebar.tsx`, `src/components/global-search.tsx`, `src/lib/breadcrumbs.ts`, `src/components/page-intro.tsx`, `src/components/app-shell.tsx`, `src/app/insights/page.tsx`, `src/components/dashboard/daily-plan-card.tsx`, `src/app/dashboard/page.tsx`, `src/components/inbox/communications/index.tsx`, `src/components/inbox/communications/copilot-pane.tsx`, `src/components/ui/markdown.tsx`, `src/app/settings/ai/page.tsx`, `src/components/settings/ai-customization-form.tsx`, `src/app/help/not-found.tsx`, `src/app/api/playbook/route.ts`, `src/lib/ai-playbook/*.ts`, `src/lib/analytics/insights-summary.ts`, `src/lib/crm/ai-errors.ts`, `src/lib/observability/server-info.ts`, `src/db/schema/ops.ts` (comment only)
- Modify (settings): `src/lib/settings/core.ts`, `src/lib/settings/branding.ts`, `src/components/branding-provider.tsx`, `src/app/api/settings/whitelabel/route.ts`, `src/components/admin/white-label-form.tsx` (drop `aiName` and `kaishaAvatar`)
- Modify (guides and their tests): the files under `src/lib/help/` that name her, including `for-agent.ts` and its test
- Modify (test wording): `src/lib/crm/deal-visibility.test.ts`, `src/lib/crm/ai-errors.test.ts`, `src/lib/crm/spend-sort.test.ts`
- Create: `src/lib/settings/branding-legacy.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `Branding` without `aiName` and `kaishaAvatar`. UI copy says "AI" where it said her name. `executeAction`, `parseAction`, `describeAction` exported from `@/lib/mcp/actions`; `conversationCopilot` from `@/lib/crm/conversation-copilot`.

- [ ] **Step 1: Write the failing test** `branding-legacy.test.ts` (own file): seed the settings row with `{"aiName":"Linda","kaishaAvatar":"data:image/png;base64,AAAA","brandName":"Acme"}` before the first read; assert `getBranding()` returns `brandName: "Acme"` and has no `aiName` or `kaishaAvatar` key; assert saving `{ brandName: "Acme 2" }` through the branding setter resolves and `getBranding().brandName === "Acme 2"`.
- [ ] **Step 2: Run it.** Expected: FAIL (`aiName` key present).
- [ ] **Step 3: Remove the settings fields**, then the provider, route and form fields.
- [ ] **Step 4: Move the two modules** and fix their importers. Delete the files listed under Delete.
- [ ] **Step 5: Follow the compiler.** `pnpm typecheck` lists every remaining use; remove the name, portrait and links at each one. Where a portrait marked an AI block, use the sparkle icon the file already imports. The AI Insights page keeps its computed insights and narrative and loses the advice card.
- [ ] **Step 6: Guides and tests.** Update the help content and the help tests so they name no removed route. Run `node --import tsx --test 'src/lib/help/**/*.test.ts'`. Expected: PASS.
- [ ] **Step 7: Check for leftovers.** `grep -rIil kaisha src public docs README.md AGENTS.md` prints only `src/lib/changelog.ts` and this plan and its spec.
- [ ] **Step 8: `pnpm typecheck`, `pnpm lint`, `pnpm test`.** Expected: PASS. Commit: `feat: remove Kaisha`.

### Task 5: Version, "What's new", and the whole-branch check

**Files:**
- Modify: `package.json` (`version` → `0.5.303`), `src/lib/changelog.ts` (new entry at the top), `README.md` and `AGENTS.md` where they count plugins or describe Kaisha

- [ ] **Step 1: Bump the version and write the entry**: five new plugins and where to switch them; Kaisha removed and what stays.
- [ ] **Step 2: Run `pnpm typecheck`, `pnpm lint`, `pnpm test`.** Expected: PASS, with any failure compared against the baseline run recorded before the work started.
- [ ] **Step 3: Browser check** on `pnpm dev` with PGlite and seeded data: Super Admin → Plugins lists seventeen; switching Win-back off removes its sidebar item and `/winback` shows the "turned off" card; switching it back restores both; `/kaisha` is a 404; the sidebar, header and AI Insights page show no Kaisha name or portrait.
- [ ] **Step 4: Commit**: `chore: 0.5.303 — five more plugins, Kaisha removed`.
