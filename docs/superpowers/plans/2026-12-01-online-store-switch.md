# Online store switch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new "Online store" plugin (on by default) that, when switched off, removes every store-only screen, figure, field and tool from Roveki, so a business without an online store gets a clean CRM.

**Architecture:** Plugins gain a `requires` list, and a plugin whose required plugin is off resolves as off everywhere (`isPluginEnabled`, nav, guards). The store's own pages and routes are gated like any plugin surface. Store details inside core screens are hidden through one shared module of store-only keys (`src/lib/store/visibility.ts`). Server code asks `isStoreOn()`; client code reads `useStoreOn()` from a provider in the app shell. Nothing is deleted, and sync and ingest are never gated.

**Tech Stack:** Next 16 (App Router, `proxy.ts`, async params), TypeScript, Drizzle + Postgres (PGlite in tests), `node --import tsx --test`, GrapesJS (campaign designer).

**Spec:** `docs/superpowers/specs/2026-12-01-online-store-switch-design.md`

## Global Constraints

- Irving Books must be unchanged after deploy. `store` defaults on, and the saved state of `commerce` is never read as the store's state.
- Nothing is deleted. Switching off only hides; switching back on restores every screen, figure and each dependent plugin's own state.
- Sync and the store webhook keep running if a store connection is configured, whatever the switch says. Never gate `src/lib/pipeline.ts`, `src/app/api/ingest/**` or the sync call in `src/app/api/cron/route.ts`.
- Rules that already use store data keep working. Only *adding* new store-based segment fields, triggers, conditions, recipes and blocks is hidden. Existing ones still render their labels and still evaluate.
- The per-role sales-data access (`canSeeCommerce`, `requireCommerceUser`, `requireSalesCommerceUser`) is unchanged. The store switch sits above it.
- WooCommerce is GET-only, and Omnisend is pull-only by default. Nothing here writes to either.
- Login is always required. `route-auth-manifest.test.ts`, `route-auth-matrix.test.ts` and `plugin-gate-manifest.test.ts` stay green.
- Plugin rules (ADR 0014): register in `src/lib/plugins.ts`, gate nav, pages and API with `isPluginEnabled`/`guardPlugin`, and declare `surfaces`.
- Do not spread `projectScope()` into anything new. Use `src/components/ui` controls. Next 16 conventions (read `node_modules/next/dist/docs/` before Next-specific code).
- Copy: plugin name "Online store"; badge "Needs Online store"; route refusal "Turn on Online store first."
- Every push bumps `package.json` (to 0.5.314) and adds a "What's new" entry in `src/lib/changelog/entries-0.5.ts` (ADR 0018).
- Tests: `node --import tsx --test <file>`. Typecheck: `pnpm typecheck`. Full suite: `pnpm test` (~6.5 min; redirect output to a file and read its tail).
- The disk is tight. Delete `.next` and `.e2e-pgdata` after any build or e2e run.

## Review Focus

1. **A saved contacts-column choice that includes store columns, used while the store is off.** The store columns are hidden, but the saved choice is not rewritten, so switching the store on brings them back. Pinned in Task 3 (`visibleContactColumns`).
2. **An existing segment or automation that uses a store field, opened while the store is off.** It still shows its condition with the right label and still evaluates. Pinned in Task 5 (label lookups use the full lists; the evaluate test runs with the store off).
3. **Irving Books' saved settings, with `commerce` once switched off and `store` never set.** Store Pulse, Orders and Analytics stay on; Products and Cohorts stay off. Pinned in Task 1.
4. **The store switched off while a WooCommerce connection is configured.** Sync and the webhook keep running, and only the connector *listing* hides. Pinned in Task 6 (static scan and a `listConnectorViews` test).
5. **Store on, but no orders imported yet.** Money shows in the Display currency, not US dollars. Pinned in Task 7.

---

### Task 1: Plugin dependencies and the Online store plugin

**Files:**
- Modify: `src/lib/plugins.ts`. Add `PluginMeta.requires`, register `store`, add `requires: ["store"]` to `commerce`, `winback`, `dynamic-newsletters` and `ai-insights`, make the dependency-aware `resolveEnabled`, add `isStoreOn` and `PluginView.blockedBy`, and add the `READINESS.store` entry.
- Modify: `src/lib/help/types.ts`. Add `"store"` to `PluginRef` and `PLUGIN_LABELS` ("Online store").
- Modify: `src/app/api/admin/plugins/route.ts`. Refuse to toggle a blocked plugin.
- Modify: `src/app/admin/plugins/page.tsx` and `src/components/admin/plugin-toggle.tsx`. Show the "Needs Online store" badge and a disabled switch.
- Test: `src/lib/plugins-store.test.ts` (new). Copy the DB setup from `src/lib/plugins-new-defaults.test.ts`: `installTestDb`, `resetTestDb` and `settings.mergeCredentials({})` in `beforeEach`.

**Interfaces:**
- Produces:
  - `PluginMeta.requires?: readonly string[]`.
  - `isStoreOn(): Promise<boolean>` (= `isPluginEnabled("store")`).
  - `pluginBlockedBy(id: string, map: Record<string, boolean>): string | null` returns the *name* of the first required plugin that resolves off.
  - `PluginView.blockedBy: string | null`.
  - Plugin id `"store"` (name "Online store", category "Commerce", `defaultEnabled: true`, `configHref: "/settings/connectors"`, `featureHref: "/"`). Its surfaces are filled in Task 2; start with `{ pages: ["/orders"], api: ["/api/orders", "/api/pulse"] }` so the manifest's dead-surface check passes.

- [ ] **Step 1: Write the failing tests** in `src/lib/plugins-store.test.ts`:
  - `"Online store is registered, on by default, and needs a store connection to count as configured"`: `getPlugin("store")?.defaultEnabled === true`. `listPluginViews()` gives `store` `configured === false` with no Woo or Medusa credentials.
  - `"with the store off, every plugin that needs it is off and refuses"`: `setPluginEnabled("store", false)`. For each of `commerce`, `winback`, `dynamic-newsletters` and `ai-insights`: `isPluginEnabled(id) === false`, `(await guardPlugin(id))?.status === 403`, and `!(await enabledPluginIds()).includes(id)`. Also `isStoreOn() === false`.
  - `"switching the store back on restores each dependent plugin's own state"`: `setPluginEnabled("winback", false)`, store off, then store on. Then `isPluginEnabled("winback") === false` and `isPluginEnabled("commerce") === true`.
  - `"a blocked plugin says what it needs"`: store off. `listPluginViews()` gives `blockedBy === "Online store"` for the four dependents, and `null` for `store` and `notes`.
  - `"Irving Books: commerce once switched off does not turn the store off"`: `setPluginEnabled("commerce", false)` only. Then `isStoreOn() === true` and `isPluginEnabled("commerce") === false`.
  - `"pluginBlockedBy names the required plugin that is off"`: `pluginBlockedBy("commerce", { store: false }) === "Online store"`, `pluginBlockedBy("commerce", {}) === null`, `pluginBlockedBy("notes", { store: false }) === null`.

- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import tsx --test src/lib/plugins-store.test.ts`
  Expected: FAIL (`getPlugin("store")` is undefined; `isStoreOn` and `pluginBlockedBy` are not exported).

- [ ] **Step 3: Implement it** in `src/lib/plugins.ts`. `resolveEnabled(map, p)` becomes: the plugin's own state (map value, else `defaultEnabled`) AND every `requires` id resolved the same way, recursively. There are no cycles; a test-time assertion isn't needed. Use it in `isPluginEnabled`, `enabledPluginIds` and `listPluginViews`. `READINESS.store`: `needs: "config"`; `configured = s.woo || s.medusa`; `detail = "WooCommerce"`, `"Medusa"` or `null`. Help label: `"store": "Online store"`.

- [ ] **Step 4: Refuse the toggle while blocked.** In `src/app/api/admin/plugins/route.ts`, after the unknown-id check: `const blocked = pluginBlockedBy(id, await pluginEnabledMap()); if (blocked) return NextResponse.json({ error: \`Turn on ${blocked} first.\` }, { status: 409 });`. Copy: "Turn on Online store first."

- [ ] **Step 5: Show it on the Plugins page.** In `src/app/admin/plugins/page.tsx`, when `p.blockedBy` is set: render `<Badge variant="outline">Needs {p.blockedBy}</Badge>` in place of the on/off badge, and pass `disabled` to `PluginToggle`. `PluginToggle` gets an optional `disabled?: boolean` that is ORed into the `Switch`'s `disabled`.

- [ ] **Step 6: Run the tests and the existing plugin tests**
  Run: `node --import tsx --test src/lib/plugins-store.test.ts src/lib/plugins-new-defaults.test.ts src/lib/plugins-readiness.test.ts src/lib/test/plugin-gate-manifest.test.ts src/lib/help/freshness.test.ts && pnpm typecheck`
  Expected: all pass. (If the freshness test lives elsewhere, find it with `ls src/lib/help/*.test.ts`.)

- [ ] **Step 7: Commit**: `feat(store): an Online store plugin, and plugins that need it switch off with it`

---

### Task 2: Gate the store's own screens and routes

**Files:**
- Modify: `src/lib/plugins.ts`. Add `surfaces.exactPages?: readonly string[]` to `PluginMeta`. The `store` surfaces become `{ pages: ["/orders", "/settings/costs"], exactPages: ["/", "/analytics"], api: ["/api/orders", "/api/pulse", "/api/costs"] }`.
- Modify: `src/lib/test/plugin-gate-manifest.test.ts`, which must understand `exactPages`:
  - `ownerOf`: a page whose route equals an exact page.
  - The clean-prefix test: an exact page starts with `/` (it may be `/`) and is not under `/api`.
  - The dead-surface test: the exact page exists.
  - The clash test: an exact page clashes only with an identical exact page, or with another plugin's prefix that covers it (`under(exact, prefix)`).
- Modify: `src/app/page.tsx`. First line of the component: `if (!(await isStoreOn())) redirect("/dashboard");`, before `requireCommerceUser()`.
- Modify: `src/app/analytics/page.tsx`, and every `page.tsx` under `src/app/orders/` and `src/app/settings/costs/`. Gate with `isPluginEnabled("store")` and return the existing `<PluginDisabled …/>` card, following the pattern in `src/app/winback/page.tsx`.
- Modify: every `route.ts` under `src/app/api/orders/`, `src/app/api/pulse/` and `src/app/api/costs/`. Each exported handler starts with `const off = await guardPlugin("store"); if (off) return off;`.
- Modify: `src/components/app-sidebar.tsx`. Orders, Store Pulse and Analytics get `plugin: "store"`.
- Modify: `src/components/global-search.tsx` (`PAGES`). Overview `/` and Analytics `/analytics` get `plugin: "store"`, plus an Orders entry if there is one.
- Modify: `src/components/settings/settings-tabs.tsx`. The costs tab gets `plugin: "store"`.

**Interfaces:**
- Consumes: `isStoreOn`, the `store` plugin and `guardPlugin` from Task 1.
- Produces: `PluginMeta.surfaces.exactPages`.

- [ ] **Step 1: Write the failing manifest tests** in `src/lib/test/plugin-gate-manifest.test.ts`. The existing tests, plus:
  - `"an exact page belongs to its plugin and nothing beneath it does"`: `/` and `/analytics` are owned by `store`; `/analytics/sales` is owned by `deals`; `/analytics/website` by `tracking`.

  Then point `store` at its full surfaces (above) *before* gating anything.

- [ ] **Step 2: Run it to verify it fails**
  Run: `node --import tsx --test src/lib/test/plugin-gate-manifest.test.ts`
  Expected: FAIL, listing `/`, `/analytics`, the `/orders` pages and the `/api/orders`, `/api/pulse` and `/api/costs` routes as ungated `(plugin "store")`.

- [ ] **Step 3: Gate each listed file** as described under Files, until the list is empty. Then make the sidebar, global search and settings-tab changes.

- [ ] **Step 4: Run the guardrails**
  Run: `node --import tsx --test src/lib/test/plugin-gate-manifest.test.ts src/lib/test/route-auth-manifest.test.ts src/lib/test/route-auth-matrix.test.ts src/lib/plugins-store.test.ts && pnpm typecheck`
  Expected: all pass. The auth matrix must not change; no route is added or removed.

- [ ] **Step 5: Commit**: `feat(store): Store Pulse, Orders and the store analytics follow the Online store switch`

---

### Task 3: Store state for client code, and the contacts screens

**Files:**
- Create: `src/lib/store/visibility.ts`. The store-only keys and the filter. It's pure and client-safe, and imports only constants.
- Create: `src/components/plugins-provider.tsx` (`"use client"`).
- Modify: `src/components/app-shell.tsx`. Wrap its children in `<PluginsProvider enabled={enabledPlugins ?? []}>`.
- Modify: `src/lib/crm/preferences-constants.ts`. Move `DEFAULT_KEYS` here from `columns.tsx` as `DEFAULT_CONTACT_COLUMN_KEYS`, and have `columns.tsx` re-export it as `DEFAULT_KEYS`. `visibility.ts` must not import a `.tsx` file full of cells.
- Modify: `src/components/customers/contacts-table/columns.tsx` (`normalize`), `columns-context.tsx` (the picker's `OPTIONAL`) and `index.tsx` (line 73 filter). Store columns drop out while the store is off.
- Modify: `src/components/customers/customer-filters.tsx`. Hide the RFM, band and reorder selects, the store sort options and the "Last order" date picker.
- Modify: `src/app/contacts/page.tsx`. Hide the "Due to reorder" chip, the reorder/stake part of `contactsAnswer` and the store `SORT_LABEL` entries.
- Modify: `src/app/contacts/[key]/page.tsx` and its components:
  - Drop the orders and products tabs and their bodies, `StoreActivityCard`, and the reorder and order parts of `contactBrief`.
  - Make `canOrder` false while off.
  - Filter the `kpi-health.tsx` `stats[]`: no spend, aov, cycle or margin.
  - `overview-tab.tsx`: no OverviewStats, SpendByQuarter, ProductsDue, RecentOrders or ClinicCard.
  - `identity-header.tsx`: no reorder chip, Woo # or NewOrderButton.
  - `contact-rail.tsx`: no RFM row.
- Test: `src/lib/store/visibility.test.ts` (new).

**Interfaces:**
- Consumes: `isStoreOn` (Task 1).
- Produces, from `src/lib/store/visibility.ts`:
  - `STORE_CONTACT_COLUMNS: ReadonlySet<string>` = lifecycle, band, spent, orders, recency, nextOrder, clv, churn, rfm, health, reorder.
  - `NO_STORE_CONTACT_DEFAULT_KEYS = ["name", "pipeline", "lastContact", "call"]`.
  - `STORE_COMPANY_COLUMNS` = orders, spent, lastOrder.
  - `STORE_SEGMENT_FIELDS` = rfmSegment, lifecycleStage, frequencyBand, reorderStatus, totalSpent, clv, ordersCount, frequency365, recencyDays, aov, daysUntilDue, healthStatus, reorderConfidence, churnRisk, predictedClv, healthScore, boughtProduct, notBoughtProduct, timesBoughtProduct, spentInLastDays.
  - `STORE_AUTOMATION_EVENTS` = reorder_due, lifecycle_change.
  - `STORE_AUTOMATION_CONDITIONS` = lifecycleStage, rfmSegment, reorderStatus, frequencyBand, totalSpent, recencyDays, ordersCount.
  - `STORE_AUTOMATION_RECIPES` = reorder_reminder, post_first_order, vip_thankyou.
  - `withoutStore<T>(items: readonly T[], keyOf: (t: T) => string, storeKeys: ReadonlySet<string>, storeOn: boolean): T[]`.
  - `visibleContactColumns(saved: readonly string[] | undefined, storeOn: boolean): string[]`. With no saved choice, the default is `DEFAULT_CONTACT_COLUMN_KEYS` when on and `NO_STORE_CONTACT_DEFAULT_KEYS` when off. It never mutates its input.
- Also produced: `PluginsProvider({ enabled: string[]; children })`, `usePluginOn(id: string): boolean` and `useStoreOn(): boolean` from `src/components/plugins-provider.tsx`.

- [ ] **Step 1: Write the failing tests** in `src/lib/store/visibility.test.ts`:
  - `"every store-only key names a real column, field, event, condition or recipe"`. It checks that each set is a subset of its canonical list:
    - `CONTACT_COLUMN_KEYS` and `COMPANY_COLUMN_KEYS` (`src/lib/crm/preferences-constants.ts`).
    - The segment DSL `CONDITION_FIELDS` (`src/lib/segments/types.ts`).
    - `EVENT_OPTIONS` and `CONDITION_FIELDS` values (`src/components/automation/defaults.ts`).
    - `AUTOMATION_RECIPES` ids (`src/lib/automation/recipes.ts`).

    A rename anywhere then fails here instead of silently leaving a store column visible.
  - `"withoutStore drops only store keys, and only while the store is off"`.
  - `"a saved column choice is hidden, not rewritten, while the store is off"`: `const saved = ["name","spent","pipeline"]`. Then `visibleContactColumns(saved, false)` deep-equals `["name","pipeline"]`, `visibleContactColumns(saved, true)` deep-equals `["name","spent","pipeline"]`, and `saved` is unchanged.
  - `"with no saved choice, a store-less contacts list opens on the CRM columns"`: `visibleContactColumns(undefined, false)` deep-equals `NO_STORE_CONTACT_DEFAULT_KEYS`, and none of those are store columns.

- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import tsx --test src/lib/store/visibility.test.ts`
  Expected: FAIL (module not found).

- [ ] **Step 3: Implement `visibility.ts` and `plugins-provider.tsx`.** `useStoreOn()` is `usePluginOn("store")`. Wire the provider into `app-shell.tsx`. The enabled list already reflects the dependency rule from Task 1.

- [ ] **Step 4: Run the tests to verify they pass**
  Run: `node --import tsx --test src/lib/store/visibility.test.ts`
  Expected: PASS.

- [ ] **Step 5: Apply the store state to the contacts screens** (files above):
  - Client components use `useStoreOn()`; server pages use `await isStoreOn()`.
  - The column picker and table filter with `visibleContactColumns` and `withoutStore(…, STORE_CONTACT_COLUMNS, …)`.
  - The preferences API and validator stay as they are, so saved choices are never rewritten.
  - `/segments/[id]` uses the same table and follows automatically.

- [ ] **Step 6: Verify**
  Run: `pnpm typecheck && node --import tsx --test src/lib/store/visibility.test.ts src/lib/crm/*.test.ts`
  Expected: pass.

- [ ] **Step 7: Commit**: `feat(store): contacts drop their store columns, filters and panels while the store is off`

---

### Task 4: Companies, deals, the inbox, My Day and the digest

**Files:**
- Modify:
  - `src/components/companies/companies-table.tsx` and `company-filters.tsx`: no orders, spent or lastOrder columns; no hasOrders, the store sorts or the "Last order" picker.
  - `src/app/companies/[...name]/page.tsx`: drop the orders, spend, last-order and predicted `stats[]`, "Revenue by month", "Brand mix" and "Top products".
  - `src/app/companies/[...name]/components/members-table.tsx`: no Orders, Spend or Last order columns.
- Modify: `src/components/deals/deal-customer-snapshot.tsx`, which gets a `store: boolean` prop from `src/app/deals/[id]/page.tsx`. While off: no Spend, Paid orders, Last order or Reorder minis; the card is omitted if nothing is left.
- Modify:
  - `src/components/inbox/communications/context-rail.tsx`: drop the Lifetime, Usual basket and Draft order rows.
  - `copilot-pane.tsx`: no `accountStanding`, and no paid-order or last-order wording in `groundingCaption`.
  - Both use `useStoreOn()`.
- Modify: `src/app/dashboard/page.tsx`. Drop the `reorder` kind chip, the "Reorders due" count cell, the "Due to reorder" widget, CustomerRow spend, "Browsed, no order" and "Latest orders".
- Modify: `src/lib/crm/worklist.ts` `getWorklist`. While `!(await isStoreOn())`, skip the reorder SQL (lines ~129-139) and the `reorder:queue` row, and keep it out of the headline.
- Modify: `src/lib/messaging/notifications.ts` `buildDigests`. While the store is off, no reorder count, no reorder-only owners and no reorder line or stale note.
- Test: `src/lib/crm/worklist-store.test.ts` and `src/lib/messaging/digest-store.test.ts` (new). Copy the DB setup from `worklist-rank.test.ts` and `digest-bounded.test.ts`.

**Interfaces:**
- Consumes: `isStoreOn` (Task 1), `useStoreOn` and `STORE_COMPANY_COLUMNS` / `withoutStore` (Task 3).

- [ ] **Step 1: Write the failing tests.**
  - `worklist-store.test.ts`: `"with the store off, My Day has no reorder queue"`. Seed one customer whose reorder is overdue (reuse the seeding in `worklist-rank.test.ts`). With the store on, `getWorklist(userId, true)` includes an item with id `reorder:queue`; with the store off, it does not, and the headline doesn't mention reorders.
  - `digest-store.test.ts`: `"with the store off, the digest carries no reorder count"`. Same seed. With the store off, `buildDigests()` returns no digest whose html contains "reorder" (case-insensitive), and no reorder-only owner gets a digest.

- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import tsx --test src/lib/crm/worklist-store.test.ts src/lib/messaging/digest-store.test.ts`
  Expected: FAIL (the reorder queue is present with the store off).

- [ ] **Step 3: Implement the two lib changes,** then the UI changes listed under Files.

- [ ] **Step 4: Verify**
  Run: `node --import tsx --test src/lib/crm/worklist-store.test.ts src/lib/messaging/digest-store.test.ts src/lib/crm/worklist-rank.test.ts src/lib/messaging/digest-bounded.test.ts && pnpm typecheck`
  Expected: pass.

- [ ] **Step 5: Commit**: `feat(store): companies, deals, the inbox, My Day and the digest drop store figures while the store is off`

---

### Task 5: Segments, automation and the campaign designer

**Files:**
- Modify: `src/components/segments/segment-toolbar.tsx`.
  - The field *picker* (around line 352) offers `withoutStore(FIELDS, f => f.value, STORE_SEGMENT_FIELDS, useStoreOn())`.
  - Label and kind lookups for conditions that already exist keep reading the full `FIELDS`.
- Modify: `src/lib/segments/templates.ts` and `src/lib/segments/service.ts` (lines ~66-68). While the store is off, no `STATIC_TEMPLATES` or `generateProductTemplates` are installed. Templates already installed stay.
- Modify: `src/components/automation/trigger-picker.tsx`, `condition-editor.tsx` and `new-automation-dialog.tsx`.
  - The pickers offer events, conditions and recipes filtered with `STORE_AUTOMATION_EVENTS`, `STORE_AUTOMATION_CONDITIONS` and `STORE_AUTOMATION_RECIPES`.
  - The "First-order anniversary" date trigger is hidden.
  - The default event is `tag_added` while the store is off.
  - `nodes.tsx` labels keep reading the full lists.
- Modify: `src/components/campaigns/designer/commerce-blocks.ts`. `registerDesignerBlocks` gets `productBlocks: boolean`. While false, it registers no `roveki-product-grid`, `roveki-product` or `roveki-discount`, and drops them from `PRIMARY_BLOCKS`. Every caller passes it:
  - `src/components/campaigns/campaign-designer.tsx`, via `useStoreOn()`.
  - The template designer (`src/app/settings/templates/[id]/design`).
  - The automation step designer (`src/app/automation/[id]/design/[nodeId]`).
- Modify: `src/app/api/campaigns/products/route.ts`. Each handler also gets `const off = await guardPlugin("store"); if (off) return off;`, next to its existing campaigns gate.
- Test: `src/lib/segments/store-templates.test.ts` (new), plus one case appended to `src/lib/segments/evaluate.test.ts`.

**Interfaces:**
- Consumes: the `visibility.ts` exports and `useStoreOn` (Task 3), and `isStoreOn` (Task 1).
- Produces: `registerDesignerBlocks(editor, opts: { …existing, productBlocks: boolean })`.

- [ ] **Step 1: Write the failing tests.**
  - `store-templates.test.ts`: `"with the store off, no store segment templates are installed"`. Run the install path the segments page uses (`service.ts` around line 66). The segments table then gets no template rows. With the store on, it gets them as today.
  - `evaluate.test.ts`, new case `"an existing spend condition still evaluates while the store is off"`. Store off; a segment with `totalSpent gt 100` over a seeded customer who spent 150. The member is still returned.

- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import tsx --test src/lib/segments/store-templates.test.ts src/lib/segments/evaluate.test.ts`
  Expected: the templates test FAILS (templates are installed); the evaluate case already PASSES, which is correct because it pins that nothing here touches evaluation. Record that in the ledger.

- [ ] **Step 3: Implement it** (files above).

- [ ] **Step 4: Verify**
  Run: `node --import tsx --test src/lib/segments/*.test.ts src/lib/automation/*.test.ts src/lib/store/visibility.test.ts && pnpm typecheck`
  Expected: pass.

- [ ] **Step 5: Commit**: `feat(store): segments, automation and the campaign designer stop offering store fields and blocks while the store is off`

---

### Task 6: AI inputs, Janus and MCP tools, and store connectors

**Files:**
- Modify: `src/lib/crm/ai-summary.ts` `buildContext`.
  - While the store is off, omit: `lifecycle_stage`, `rfm_segment`, `frequency_band`, `health_score`, `health_status`, `total_spent_ex_vat`, `paid_orders`, `avg_order_value_ex_vat`, `days_since_last_order`, `median_reorder_interval_days`, `reorder_status`, `predicted_next_order`, `top_brands`, `top_products` and `overdue_products`.
  - The system prompts (around lines 95 and 232) drop their spend and reorder sentences.
- Modify: `src/lib/crm/conversation-copilot.ts` `ctxLines`. While off, no Lifecycle, Health, Lifetime spend, Paid orders or Reorder status lines.
- Modify: `src/app/api/mcp/[transport]/route.ts`.
  - While off, `overview_stats`, `search_products`, `list_at_risk_vips` and `list_lapsed` are not registered.
  - `get_customer` omits order and spend fields.
  - `src/lib/mcp/catalog.ts` `MCP_TOOLS` marks those four `store: true`, and `src/app/settings/mcp` lists only what's registered.
- Modify: `src/lib/janus/tools/index.ts`. Export `janusTools(storeOn: boolean): AnyTool[]`, without `listOrdersTool` while off. `src/app/api/janus/mcp/[transport]/route.ts` uses it. The customer tools in `customers.ts` omit spend fields while off.
- Modify: `src/lib/connectors/connector-defs.ts`, where `woocommerce`, `medusa` and `wordpress` get `store: true`. Then `src/lib/connectors/registry.ts`: `listConnectorViews` leaves `store` connectors out while the store is off. **`pipeline.ts` is not touched.**
- Test: `src/lib/store/store-off-ai-tools.test.ts` and `src/lib/store/sync-never-gated.test.ts` (new).

**Interfaces:**
- Consumes: `isStoreOn` (Task 1).
- Produces: `janusTools(storeOn: boolean): AnyTool[]`.

- [ ] **Step 1: Write the failing tests.**
  - `store-off-ai-tools.test.ts`:
    - `"with the store off, the contact summary prompt carries no spend or order facts"`. Use `__setAiComplete` to capture what `generateSummary` sends for a seeded customer with orders. With the store off, it contains none of `total_spent_ex_vat`, `paid_orders` or `reorder_status`. With the store on, it contains all three. Call `__resetAiComplete` in `after`.
    - `"janusTools leaves out the order tools while the store is off"`. The names of `janusTools(false)` exclude `listOrdersTool`'s name and `janusTools(true)` include it.
    - `"store connectors are hidden from the list, not disconnected"`. Save Woo credentials and switch the store off. `listConnectorViews()` has no `woocommerce`, `medusa` or `wordpress`, and `isWooConfigured()` is still true.
  - `sync-never-gated.test.ts`: `"sync and ingest never ask the store switch"`. A static scan, comments stripped as in `plugin-gate-manifest.test.ts`, of `src/lib/pipeline.ts`, every file under `src/app/api/ingest/` and `src/app/api/cron/route.ts`. None contains `isStoreOn(` or `"store")`.

- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import tsx --test src/lib/store/store-off-ai-tools.test.ts src/lib/store/sync-never-gated.test.ts`
  Expected: the AI, Janus and connector cases FAIL. The sync scan already PASSES; it pins the rule for later changes.

- [ ] **Step 3: Implement it** (files above).

- [ ] **Step 4: Verify**
  Run: `node --import tsx --test src/lib/store/*.test.ts src/lib/crm/*.test.ts src/lib/janus/**/*.test.ts src/lib/connectors/*.test.ts && pnpm typecheck`
  Expected: pass.

- [ ] **Step 5: Commit**: `feat(store): AI, Janus, MCP and the connector list leave out the store while it is off`

---

### Task 7: Currency without a store

**Files:**
- Modify: `src/lib/analytics/queries.ts`. `storeCurrency()` becomes:
  - When the store is on and orders exist: the orders' most common currency, as today.
  - Otherwise: `(await getProjectPreferences()).currency`.

  Only the orders query stays in `cached("analytics:currency", 600, …)`, and it returns `""` when there are no orders. The store check and the preference read happen outside the cache, so a switch takes effect without waiting ten minutes.
- Test: `src/lib/analytics/store-currency.test.ts` (new).

**Interfaces:**
- Consumes: `isStoreOn` (Task 1) and `getProjectPreferences` (`src/lib/crm/project-preferences.ts`).
- Produces: unchanged signature `storeCurrency(): Promise<string>`.

- [ ] **Step 1: Write the failing tests** in `store-currency.test.ts`:
  - `"store on with orders: the orders' currency, as today"`: seed two EUR orders and one USD order → `"EUR"`.
  - `"store on with no orders yet: the Display currency, not dollars"`: no orders; Display currency saved as `"SEK"` → `"SEK"`. With nothing saved → `"GBP"`.
  - `"store off: the Display currency even with orders on file"`: EUR orders, store off, Display currency `"RSD"` → `"RSD"`.

  Clear the analytics cache between cases (find the bust helper next to `cached`).

- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import tsx --test src/lib/analytics/store-currency.test.ts`
  Expected: FAIL (`"USD"` with no orders; `"EUR"` with the store off).

- [ ] **Step 3: Implement it** in `queries.ts`.

- [ ] **Step 4: Verify**
  Run: `node --import tsx --test src/lib/analytics/*.test.ts && pnpm typecheck`
  Expected: pass.

- [ ] **Step 5: Commit**: `feat(store): money shows in the Display currency when there is no store or no orders yet`

---

### Task 8: Charter, version, and the check in a browser

**Files:**
- Modify: `AGENTS.md` and `.torsor/charter.md`. Replace the line "Core (auth, customers, orders/analytics, inbox, tasks, segments) is never a plugin." with "Core (auth, customers, inbox, tasks, segments) is never a plugin. Orders and store analytics belong to the Online store plugin, which is on by default; a business without an online store switches it off."
- Modify: `package.json` version to `0.5.314`. Add a new top entry in `src/lib/changelog/entries-0.5.ts`, dated 2026-12-01, titled "Roveki without an online store". Three lines:
  1. The Online store switch, and what leaves with it.
  2. The plugins that need it follow it and come back as they were.
  3. Money uses the Display currency when there's no store or no orders yet.

- [ ] **Step 1: Make the edits above and run the full suite**
  Run: `pnpm test > .superpowers/full-suite.log 2>&1; tail -5 .superpowers/full-suite.log`
  Expected: `fail 0`.

- [ ] **Step 2: Build and check in a browser** with `.claude/launch.json` "roveki-e2e". This needs `pnpm build`; afterwards delete `.next` and `.e2e-pgdata`. Log in with the fixture admin, then:
  - With the store on, the menu, Store Pulse and a contact page look as before.
  - Switch Online store off in Super Admin → Plugins. After the 60-second settings cache, or after a restart, confirm:
    - Login lands on My Day, and the menu has no Store Pulse, Orders, Products, Cohorts, Analytics or AI Insights.
    - `/orders` shows the off card, and `/` redirects to My Day.
    - Contacts show no spend or order columns, and the segment picker has no spend fields.
    - The campaign designer has no product blocks.
    - Commerce analytics, Win-back, Dynamic newsletters and AI Insights show "Needs Online store" with disabled switches.
    - After setting Display currency to EUR, a deal shows euros.
  - Switch it back on: everything returns.
  - No app console errors.

- [ ] **Step 3: Commit**: `chore: Roveki without an online store (0.5.314)`
