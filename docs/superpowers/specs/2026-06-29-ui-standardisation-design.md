# UI Standardisation — Design

**Date:** 2026-06-29
**Status:** Approved (design); pending spec review → implementation plan

## Problem & goal

The Roveki 360 CRM UI has drifted as features were added. Concretely:

- **Page wrappers are inconsistent** — newer pages use `<div className="space-y-6">`; older ones (Overview, Customers, Win-back) use a bare `<div>` with manual `mb-*` on each child, and a couple (dashboard) re-declare `max-w-[1600px]` that the app shell already applies.
- **Two competing chip styles** — status pills (`lifecycleBadgeClass`, `reorderBadgeClass`) use **solid** fills (`bg-emerald-600 text-white`); the newer segment chips use **subtle tints** (`bg-violet-500/10 text-violet-700`).
- **Icon sizes** cluster around a de-facto scale (`size-4` ×204, `size-3.5` ×97, `size-3` ×24, `size-5` ×14) but with a long tail of one-offs.
- Buttons are already systematic (`Button` variants/sizes with auto icon-sizing) and `PageHeader` is already shared (38 pages) — those are NOT the problem.

**Goal:** one consistent visual language. Build four small primitives and **retrofit every page (~38) in one sweep** (full-sweep scope, chosen by the user). New code adopts the primitives going forward.

## Decisions (locked with the user)

1. **Scope:** full sweep — retrofit all pages now.
2. **Chip language:** **hybrid** — subtle tints by default; solid fills reserved for urgent/alert states (Overdue, Churned, At-Risk, failed) to keep urgency legible (WCAG).
3. **Page structure:** a shared **`<Page>`** wrapper component (plus `<PageSection>`), not just a convention.
4. **Icon sizes:** a fixed scale enforced during the sweep (convention, no component).

## 1. Icon-size scale

Fixed steps, no arbitrary sizes:

| Class | Use |
|---|---|
| `size-3.5` | inline with small text — chips, table-meta rows, helper text (absorbs the stray `size-3`, except inside `xs` buttons which auto-size) |
| `size-4` | **default** UI icon — buttons, nav, most actions |
| `size-5` | section headers, empty-state & feature icons |
| `size-6` | hero / avatar only |

Status **dots** (`size-2`/`size-2.5` `rounded-full`) are not icons and stay. One-offs (`size-7`, `size-9`) snap to the nearest step. Enforced during the sweep; no component.

## 2. Chip system (hybrid)

A single **`<Chip>`** primitive (evolution of `Badge`) with two props:

- **`tone`**: `info` (slate) · `success` (emerald) · `warning` (amber) · `danger` (rose) · `accent` (violet)
- **`emphasis`**: `"subtle"` (default → `bg-{tone}-500/10 text-{tone}-700 dark:text-{tone}-300 border-{tone}-500/25`) · `"solid"` (→ `bg-{tone}-600 text-white`)

Tone/emphasis class strings live in a static map (JIT-safe — same approach as `segment-colors.ts`). `Badge`'s existing `variant` API is preserved for non-semantic uses (e.g. `outline`, `secondary` counts); `<Chip>` is the semantic layer.

**Semantic mappers** replace the scattered color helpers, returning `{ tone, emphasis, label }` so call sites become `<Chip {...lifecycleChip(stage)} />`:

- **Lifecycle** (`lifecycleChip`): New `info·subtle` · Active `success·subtle` · At-Risk `warning·solid` · Lapsed `warning·subtle` · Churned `danger·solid`
- **Reorder** (`reorderChip`): overdue `danger·solid` · due_soon `warning·subtle` · coming_up `info·subtle` · not_yet/unknown `info·subtle`
- **Order/health states** (`orderStatusChip`): failed/cancelled/refunded → `danger·solid`; processing/on-hold → `warning·subtle`; completed → `success·subtle`; else `info·subtle`

`lifecycleBadgeClass` / `reorderBadgeClass` (in `src/lib/ui/labels.ts`) are removed; all call sites move to the mappers. `SegmentChip` stays (subtle + linked) but re-bases on `<Chip>` so there is one source of truth for pill styling. The mapper functions are **pure and unit-tested** (behaviour-preserving — they encode the same state→meaning the current helpers do).

## 3. Page structure

Two components in `src/components/ui/`:

- **`<Page>`** — owns vertical rhythm only: `<div className="space-y-6">{children}</div>`. The app shell (`app-shell.tsx`) already provides max-width + padding, so `<Page>` must **not** re-declare width. Pages become `<Page><PageHeader … />…</Page>`. Manual `mb-*` on direct children and duplicate `max-w-[1600px]` are removed.
- **`<PageSection title?>`** — a titled section block: consistent heading (`text-sm font-semibold uppercase tracking-wide text-muted-foreground` + optional count) and `space-y-3`, for grouped pages (segment categories, settings groups, dashboard sections).

`PageHeader` is unchanged. `EmptyState` (already built) is the standard empty block. Pages that legitimately skip `PageHeader` (login, the `/settings` redirect) stay as-is; `connections` gains one.

## 4. Components inventory

| Item | Path | New/changed |
|---|---|---|
| `Page`, `PageSection` | `src/components/ui/page.tsx` | new |
| `Chip` + tone/emphasis map | `src/components/ui/chip.tsx` | new |
| Semantic mappers (`lifecycleChip`, `reorderChip`, `orderStatusChip`) | `src/lib/ui/chips.ts` | new |
| Mapper unit tests | `src/lib/ui/chips.test.ts` | new |
| `lifecycleBadgeClass`, `reorderBadgeClass` | `src/lib/ui/labels.ts` | removed (callers migrated) |
| `SegmentChip` | `src/components/segments/segment-chip.tsx` | re-based on `Chip` |
| `EmptyState`, `PageHeader`, `Button`, `Badge` | existing | unchanged (reused) |

## Rollout & verification

1. **Primitives first:** `Page`/`PageSection`, `Chip` + mappers (+ tests), icon-scale documented. Verify `tsc` + targeted build.
2. **Sweep in area batches**, each batch = wrap pages in `<Page>`, swap chips to `<Chip>`/mappers, normalise icon sizes:
   - Overview + analytics
   - Customers (list + profile)
   - Segments + Win-back + Pipeline
   - Inbox + Live chat
   - Automation + Calendar
   - Products + Cohorts + Playbook
   - Settings + Admin + misc
3. **Per batch:** `npx tsc --noEmit` + `pnpm build` clean; 60 tests stay green (+ new chip tests); visual spot-check; secret-scan; **one commit per batch** (reviewable, revertable).

## Risks

- **Visual-only** except the chip-color centralisation, which is behaviour-preserving and unit-tested.
- **Main hazard:** layout shift from removing per-child `mb-*` when moving to `<Page>`'s `space-y-6`. Mitigated by area batching + building/spot-checking each batch before commit.
- **No data, schema, or API changes.**

## Out of scope

- Button variant/size changes (already systematic).
- Color-palette or typography redesign.
- Dark-mode rework beyond what tone classes already provide.
