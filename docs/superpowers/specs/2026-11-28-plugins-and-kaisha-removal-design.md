# More plugins, and Kaisha removed — Design

**Date:** 2026-11-28
**Status:** Approved in conversation (owner picked the direction; calls marked "my call" were mine)
**Size:** a project, done in two parts on one branch (`plugins-and-kaisha-removal`)

## Intent and why

The owner wants Roveki to be modular: a small always-on core, with everything
else switchable in Super Admin → Plugins (ADR 0014). Twelve plugins exist. Several
shipped features never became plugins, Win-back among them.

Separately, the owner wants the built-in AI persona, Kaisha, removed completely.
Janus will become the system's brain in the next project. Janus is **not** a
plugin and **not** an in-app assistant: it is an outside agent that operates
Roveki over MCP, with risky actions waiting for a person's approval (owner's
choice, 2026-11-28). This document does not build the Janus side; it clears the
ground for it.

## Goals

1. Win-back, Notes board, Companies, Deduplication and AI Insights become
   plugins, each with a switch in Super Admin → Plugins.
2. One place says what a plugin owns (its pages and API routes), and a test
   fails when a page or route under a plugin is missing its gate.
3. Kaisha is gone: no page, no API, no name, no portrait, no setting.

## Non-goals

- Building the Janus integration (next project).
- Restyling any screen (the shadcn standardisation is the project after that).
- Moving plugin code into per-plugin folders. Next.js keeps routes under
  `src/app`, so a physical move buys little for a lot of churn.
- Dropping database tables or columns. Nothing in this change needs a migration.

## Anti-goals

- A feature disappearing on deploy. Every newly registered plugin defaults to
  **on**, which is the registry's existing rule for already-shipped features.
- Core becoming switchable. Auth, contacts, orders, analytics, conversations,
  calendar and tasks, segments and settings stay always-on (charter).
- Losing AI features that merely wore Kaisha's face. They stay, without her.

## Constraints

- Charter (AGENTS.md): WooCommerce and Omnisend stay read-only; login always
  required; every push bumps the version and adds a "What's new" entry.
- The help guides are tested against the real route and plugin registries
  (`src/lib/help/freshness.test.ts`), so guides must be updated with the code.
- Next 16: `proxy.ts`, async `params`/`cookies`.

## Approaches considered

1. **Hand-placed gates, as today.** Add each new plugin to `PLUGINS` and call
   `isPluginEnabled`/`guardPlugin` in each file. Fastest, but nothing notices a
   forgotten route, which is how gaps appear.
2. **Declared surfaces plus a gate test (picked).** Each plugin lists the page
   and API path prefixes it owns. A static scan, in the spirit of the existing
   `route-auth-manifest.test.ts`, walks `src/app` and fails when a `page.tsx` or
   `route.ts` under a declared prefix lacks that plugin's gate, unless it is in
   an exemption list with a written reason. The same test checks that a sidebar
   item pointing into a plugin's pages carries that plugin's marker.
3. **Physical plugin folders.** Each plugin as a self-contained package. Real
   modularity on paper, but pages cannot leave `src/app`, and it rewrites
   imports across a 70k-line UI for no behaviour change.

Picked 2: it makes "modular" checkable without a rewrite. The owner did not
object when it was proposed.

## Part 1 — Plugins

### Registry

`PluginMeta` gains `surfaces: { pages: string[]; api: string[] }`, path prefixes
such as `/winback` or `/api/insights`. All seventeen plugins declare theirs.

New entries, all `defaultEnabled: true`, all "nothing to configure":

| id | Name | Category | Pages | API |
|---|---|---|---|---|
| `winback` | Win-back | Sales | `/winback` | none |
| `notes` | Notes board | Productivity | `/notes` | none (see below) |
| `companies` | Companies | Sales | `/companies` | `/api/companies` |
| `dedup` | Deduplication | Data | `/contacts/duplicates` | `/api/customers/merge`, `/api/customers/unmerge` |
| `ai-insights` | AI Insights | Analytics | `/insights` | `/api/insights` |

Calls I made:

- **Notes** gates the central board, its sidebar item and the header's
  standalone quick-note button. Notes attached to a contact, deal or company
  stay core, so `/api/notes` stays ungated: the contact profile depends on it.
- **Companies off** also removes company results from search and the company
  merge panel on the Deduplication page, which calls `/api/companies/rename`.
- **Pipeline** stays inside the existing "Deals & pipeline" plugin. The board
  and the deals list are two views of the same records.
- **AI Insights off** also hides the "explain this chart" buttons on Analytics,
  which call `/api/insights/explain`.
- MCP tools are not gated by these plugins. Janus needs a stable tool set, and
  what it may do is the next project's subject.

### Gate test

`src/lib/test/plugin-gate-manifest.test.ts`:

- every `page.tsx` under a plugin's `pages` prefix contains
  `isPluginEnabled("<id>")`;
- every `route.ts` under a plugin's `api` prefix contains `guardPlugin("<id>")`
  or `isPluginEnabled("<id>")`;
- exemptions live in the test with one reason each (public embeds and webhooks
  that must answer even when a plugin is off, for example);
- every sidebar item whose `href` falls under a plugin's pages carries
  `plugin: "<id>"`;
- no two plugins claim the same prefix.

Existing plugins are held to the same test. A page or route it finds ungated is
either gated or exempted with its reason, case by case, and the result is listed
in the hand-off.

### Surfaces to gate

Pages return `<PluginDisabled>`; routes return `guardPlugin`'s 403. Sidebar,
static search entries (`global-search.tsx`), the search API and links from other
screens follow the plugin state.

## Part 2 — Kaisha removed

**Removed outright:** the `/kaisha` page; `/api/agent` and `/api/agent/act`;
`src/lib/agent/agent.ts` and `agent-models.ts`; `components/agent/agent-chat.tsx`;
`components/kaisha-avatar.tsx`; `components/analytics/kaisha-advice.tsx`;
`public/kaisha.jpg`; the sidebar, search and breadcrumb entries; the white-label
"AI name" and "AI portrait" settings and their form fields;
`docs/kaisha-plan.md`; help guides about her.

**Kept, without her name or face (my call):** AI features that call the shared
model helper `src/lib/crm/ai-summary.ts`: contact summaries, message drafts, the
conversation copilot, segment/campaign/automation generators, the day plan, page
help, the AI playbook, chart explanations. They keep working exactly as now and
read as "AI" in the UI. The next project decides how they reach Janus.

**Moved, not deleted:** `agent-actions.ts` (note/task/tag executor used by the
MCP server) moves to `src/lib/mcp/actions.ts`; `conversation-copilot.ts` moves to
`src/lib/crm/`. `src/lib/agent/` then no longer exists.

**Left alone:** past "What's new" entries that mention Kaisha (history), and the
`playbook_advice` table (only its comment changes). A stored `aiName` or portrait
in the settings blob is simply ignored.

## Verification

- `pnpm typecheck`, `pnpm lint`, `pnpm test` green, including the new gate test.
- A test proves each new plugin's page and API answer "off" when disabled and
  work when enabled.
- `grep -ri kaisha src public docs` returns only past changelog entries.
- In the browser: Super Admin → Plugins lists seventeen; switching Win-back off
  removes it from the sidebar and its page shows the "plugin is turned off"
  card; `/kaisha` is a 404.

## Left to the builder

File-by-file wording, the exact exemption list once the scan has run, and how
links into a disabled plugin degrade on each screen (plain text is the default).
