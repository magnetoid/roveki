# Dashboard UI/UX Changelog

## Scope

This changelog documents the dashboard UI and UX refinement pass focused on:

- improving visual hierarchy
- reducing misleading interface states
- adding subtle, low-friction microinteractions
- preserving responsive behavior and existing dashboard workflows

## Files Updated

- `src/app/dashboard/page.tsx`
- `src/components/dashboard/sync-alerts-panel.tsx`
- `src/components/dashboard/draggable-widget-list.tsx`
- `src/components/dashboard/collapsible-section.tsx`
- `src/components/dashboard/daily-plan-card.tsx`
- `src/lib/crm/dashboard.ts`

## UX Improvements

- Replaced placeholder daily progress math with real dashboard-backed counts for completed-today tasks.
- Reframed the top alert strip from a misleading auto-sync panel into a truthful `Live dashboard snapshot`.
- Improved queue readability by adding supporting descriptions to core dashboard cards.
- Opened `Recent team notes` by default to keep key context visible without extra clicks.
- Replaced dead-looking top-panel CTAs with real navigation links to existing app destinations.

## Visual Improvements

- Added softer card elevation and hover lift on key dashboard surfaces.
- Improved row spacing and hover treatment for tasks, customers, and recent orders.
- Tightened header hierarchy for the main work queues.
- Kept color usage aligned with existing semantic states:
  - overdue = rose
  - due today / active = blue
  - healthy / clear = emerald

## Microinteractions

- Added subtle hover lift on cards and queue rows.
- Added light scale/press feedback on action buttons.
- Added drag-state emphasis for widget cards while reordering.
- Added gentle expand/collapse animation to secondary sections.
- Added low-intensity pulse treatment only where urgency is meaningful, such as overdue alerts.

## Accessibility Notes

- Preserved keyboard focus visibility on interactive controls.
- Added button-based move up/down controls for widget reordering to improve keyboard and non-drag access.
- Kept contrast aligned to the existing high-contrast status palette already in the dashboard.
- Avoided motion-heavy effects that would distract from daily workflow execution.

## Data Integrity Fixes

- Added `timing` classification for dashboard tasks at the query layer.
- Added `completedToday` metrics to support truthful daily progress reporting.
- Removed UI logic that implied completed task states from open-task-only data.

## Verification

- Diagnostics passed for all touched dashboard files.
- Focused linting should be run on the updated dashboard files.

## Known Limitations

- Full cross-browser and cross-device manual validation was not completed inside this environment.
- Workspace-wide lint still contains unrelated pre-existing issues outside the dashboard files.
