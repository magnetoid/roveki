# Automation full-screen builder — design

Status: approved 2026-07-11. First of two releases (automation now, campaigns next:
full-screen checklist setup + enhanced GrapesJS).

## Goal
Turn the automation canvas from a height-clamped tab into a dedicated full-screen
visual builder, with a recipe-gallery create flow and four upgrades: insert-between-
nodes, analytics overlay, review+dry-run, and (cheap) unsaved-changes guard.

## Non-negotiables (unchanged)
- No engine/schema change, no migration. Same `toCanvas → validateCanvas → PATCH
  /api/automations/[id] {canvas}` loop; `graph.ts` compiler + `engine.ts` untouched.
- `automation` plugin gate + `requirePageUser` on the new route.
- Append-only `locked` state when enrollments are live is preserved.
- Plain-React dropdowns (base-ui Menu banned). Icons via remix-shim.

## Architecture
- **New chrome-free route `/automation/[id]/build`** — add `automation/[^/]+/build`
  to the app-shell bypass alternation (`app-shell.tsx` ~:256). Server page loads the
  automation, guards, renders `<BuilderShell>`.
- **`BuilderShell`** (new, mirrors `campaign-designer` `flex h-svh flex-col`): slim
  top bar — Exit (← detail) · inline-editable name · trigger summary · validation
  status · **Analytics** toggle · **Test** (dry-run) · **Save** · **Activate/Deactivate**
  — over a `flex-1` canvas.
- **`canvas-builder.tsx`**: remove the `h-[clamp(420px,60vh,620px)]` cap so it fills
  the parent; lift its top toolbar into the shell (canvas keeps the React Flow
  Controls/MiniMap/Background + node config drawer). Same save loop.
- **Detail page `/automation/[id]`** stays the monitoring dashboard (funnel stats,
  goal editor, Enrollments, Approvals). Canvas tab → read-only preview + "Open
  builder" CTA. Legacy Sequence editor kept reachable (unify later).

## Creation flow
`new-automation-dialog.tsx` (unified chooser): **Blank** / **From template**
(reuse `AUTOMATION_RECIPES` gallery) / **Generate with AI** (reuse existing dialog).
All create then `router.push('/automation/[id]/build')`. `automations-list.tsx`
"New automation" opens it.

## Canvas upgrades
1. **Insert-between-nodes** — `insert-edge.tsx` custom React Flow edge with a `+` at
   midpoint → step-picker popover (reuse `STEP_PICKER`) → splice node into the edge
   (rewire source→new→target, re-autoLayout, recompile). Palette "Add step" stays.
   Disabled with tooltip when `locked`.
2. **Analytics overlay** — top-bar toggle flips nodes from config-summary to
   sent/open/click/conversion (last 30d). Reuses `getStepStats` node badges.
3. **Recipe gallery** — the create chooser above.
4. **Review + dry-run** — Activate is gated on `validateCanvas` (lists errors +
   summary: trigger/steps/goal/enrollment). Dry-run a real contact through the
   compiled flow (reuse `simulate.ts` / `TestRunDialog`, zero DB writes).

## Also included
- Unsaved-changes guard on exit (beforeunload + intercept the Exit link when dirty).
- Zoom/fit/tidy controls (React Flow + existing `autoLayout`).

## Save model
Explicit **Save** button + "Saved ✓" indicator + dirty guard (matches today's
canvas and the email designer). Not autosave.

## Files
New: `app/automation/[id]/build/page.tsx`, `builder-shell.tsx`, `insert-edge.tsx`,
`new-automation-dialog.tsx`, `review-activate.tsx`. Changed: `canvas-builder.tsx`,
`automations-list.tsx`, `automation-detail.tsx`, `app-shell.tsx`. Reused unchanged:
`graph.ts`, both stores, `engine.ts`, `simulate.ts`, `recipe-gallery.tsx`,
`generate-automation-dialog.tsx`, `nodes.tsx`, `step-card.tsx`.

## Tests
Pure: edge-insert splice helper; validation-gate; recipe→canvas stamp. Reuse existing
graph.ts + simulate.ts tests. Keep engine/store green.

## Risk
Low: no engine/schema/migration change. Main care points: edge-insert vs `locked`
append-only; full-height layout inside the bypassed route; dirty-guard not blocking
legit navigation.
