---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-07-02T04:20:51'
updated: '2026-07-02T04:20:51'
rules:
- name: modular-plugins
  severity: should
  rule: "Non-core features must be built as plugins: register in src/lib/plugins.ts\
    \ PLUGINS and gate their sidebar nav (NavItem.plugin), pages and API routes with\
    \ isPluginEnabled(<id>). Do not hard-wire non-core features into the always-on\
    \ core (auth, customers, orders/analytics, inbox, tasks). Plugin secrets go in\
    \ the credentials settings blob, configured under Super Admin \u2192 Plugins."
---

# ADR 0014: Modular, plugin-based architecture — non-core features are pluggable on/off

## Context
The owner wants Roveki 360 to be a small always-on core plus modular features. Anything not essential to the core should be built as a plugin that can be switched on/off per deployment (and, later, per tenant), so the product is composable rather than monolithic. First concrete example: Stripe/Invoices shipped as a plugin.

## Decision
Non-core features are built as plugins. A registry lives in src/lib/plugins.ts (PLUGINS: id, name, category, description, configHref, featureHref, defaultEnabled). On/off state is persisted in the settings 'credentials' blob under a `plugins` map (settings.ts: pluginEnabledMap / setPluginEnabled; plugins.ts: isPluginEnabled / enabledPluginIds / listPluginViews). A plugin's surfaces are gated by isPluginEnabled(id): sidebar entries via a NavItem.plugin marker (filtered in app-sidebar using enabledPlugins passed from the root layout through AppShell), its pages, and its API routes (return 403 / a disabled state when off). Plugin config + secrets are DB-backed credentials edited in Super Admin → Plugins → <plugin>. Core surfaces (auth/session, customers, orders + analytics, inbox, tasks, segments) stay always-on and are NOT plugins. Non-core plugins default to off (opt-in).

## Consequences
Every new non-core feature must (1) register in PLUGINS, (2) gate its nav item, pages and API routes behind isPluginEnabled(id), and (3) store its keys via the credentials blob. Enables per-deployment composition and future per-tenant plugin enablement, and keeps the core lean. Cost: a small amount of boilerplate per feature (registry entry + gates) and the layout must resolve enabled plugins on each request.
