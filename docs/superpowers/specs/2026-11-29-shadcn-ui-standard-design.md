# One standard UI on shadcn — Design

**Date:** 2026-11-29
**Status:** The owner first chose option A ("Standard"), then switched to **option C ("Clinic")** on 2026-11-30, after the component work was done and before merge. §1a gives C's values and overrides §1 wherever they differ. Everything not marked "owner" is my call.
**Branch:** `shadcn-ui-standard`, stacked on `janus-inside-brain` (PR #2).
**Mockups:** https://claude.ai/artifact/HWoTWLMzbZgcfUQgfYqPzC (three looks on the Contacts screen and the Add customer dialog; C is the one being built). **Where this document and the option C pictures differ, the pictures win** — they are what the owner chose.

## Intent

The owner's words: "use shadcn for ui and ux, please redesign whole app to be
nice designed and use this framework" and "i need app to be more standardized
to use nice designed ui and ux".

Two things are being asked for. **Standard:** one way to draw a button, a field,
a dropdown, a dialog, a menu, a table — the shared component — used everywhere.
**Nice:** the look of stock shadcn, which the owner picked from three drawn
options.

## Where the app is today

It is already a shadcn project (`components.json`, style `base-nova`, on Base UI,
Tailwind 4, tokens in `src/app/globals.css`). 28 components live in
`src/components/ui/`. Adoption is about half:

| | hand-made | shadcn component |
|---|---|---|
| buttons | 226 `<button>` in 117 files | 502 `<Button>` |
| text fields | 202 `<input>` in 77 files | 122 `<Input>` |
| dropdowns | 77 `<select>` in 44 files | 20 `<Select>` |
| text areas | 37 `<textarea>` | no component exists |
| checkboxes / radios | 30 / 5 | no component exists |
| labels | 209 `<label>` | 53 `<Label>` |
| tables | 31 `<table>` in 28 files | 20 `<Table>` |

52 files each declare their own `fieldCls` / `inputCls` string, with different
heights, paddings and text sizes. Dialogs go through one hand-rolled `Modal`
(41 uses) and `ConfirmDialog` (88 uses); six menus are hand-rolled; two places
outside the rich-text editor still call the browser's `confirm`. Icons are
FontAwesome Solid behind a shim that keeps Remix names (`RiCloseLine`), 149
names, imported in 276 files — while `components.json` says the icon library is
lucide.

The look: Lato, loaded at 400 and 700 only (`font-bold` 888 uses, `font-black`
201 — which renders at 700 — and `font-medium`/`font-semibold` zero),
capital-letter labels (`uppercase` 80 uses), 7px corners, 32px controls, and a
private text scale (`text-12p5`, `text-13`, … 631 uses) that sets most content
at 12.5–13.5px.

A June pass (`2026-06-29-ui-standardisation-design.md`) unified page wrappers,
status chips and icon sizes. It did not touch form controls, dialogs or menus.

## Goals

1. Every control on every screen is the shared component. A hand-made one is
   a build failure, not a review comment.
2. The app looks like option A: Inter, medium and semibold weights, line
   icons, sentence-case labels, 36px controls, 8px corners, 14px text.
3. One dialog, one menu, one of each control — and each looks like shadcn's.
4. Nothing a user does changes: same screens, same fields, same data, same
   permissions.

## Non-goals

- New screens, new features, re-arranged pages or changed copy (labels lose
  their capitals; their words stay).
- Colour. The neutral palette, dark mode, the chart palette and the status
  tones stay as they are. The admin brand-colour setting keeps working.
- Charts. `src/components/tremor/` (Recharts) stays; it already reads the
  shared tokens.
- Replacing the engines of the overlays that already work: `Modal` (see
  Dialogs below), the settings drawer, the ⌘K palette and the notifications
  panel. They are restyled, not rebuilt.
- Native `<details>`, the rich-text editor's internals (its link prompt
  included), the public chat widget and landing pages rendered for visitors
  (their look is the customer's brand, not the app's).
- Schema or API changes. One data change is made on purpose: see Font.

## Anti-goals

- A control that looks standard but lost behaviour: a dialog that now closes
  mid-save, a dropdown that no longer submits its value, a form whose button
  stopped submitting.
- A sweep that silently skips files. What is left hand-made is listed, by
  file, with the reason, in a test.
- Per-user appearance settings (font, text size, density, theme) no longer
  doing what they say.

## Approaches

**A. Restyle in place.** Keep every hand-made control and bring its classes in
line through shared class strings. Smallest diff, no behaviour risk. But it
leaves 52 private copies of "a field", and nothing stops the 53rd; it is the
state the June pass left forms in.

**B. Shared components everywhere, behind a ratchet (chosen).** Add the
missing shadcn pieces, move every hand-made control onto them, and add a test
that counts hand-made controls per file and can only go down. Larger diff,
mostly mechanical.

**C. Rebuild screen by screen from shadcn blocks.** The best-looking result
per screen, but it re-designs 108 pages, changes layouts people know, and
cannot be verified in one pass. Wrong for "standardise".

B, because the owner asked for a standard and only a component plus a failing
test makes one.

## Design

### 1. The look (tokens and shared components)

- **Font.** Inter becomes the base (`--font-sans`), preloaded; Lato becomes a
  selectable option like the others. The default moves from `lato` to `inter`
  (`preferences-constants.ts`, `layout.tsx`, the preferences route, the
  appearance screen). Because the save route writes the merged defaults back,
  anyone who ever saved any preference has `fontChoice: "lato"` stored and
  would never see the change. So a migration rewrites a stored `lato` to
  `inter`, once. A person who really wanted Lato picks it again in
  Settings → Appearance. *Cost if wrong: that one re-pick.*
- **Weights.** `font-black` → `font-semibold`, `font-bold` → `font-medium`,
  everywhere, by a scripted replace. Lato has no 500/600, so
  `html[data-font="lato"]` maps both to 700: a Lato user sees today's weights.
- **Text sizes.** The private scale is mapped onto Tailwind's and removed:
  9 / 10 / 10.5 → `text-2xs` (11px, the one size added); 11 / 11.5 → `text-xs`;
  12.5 / 13 / 13.5 → `text-sm`; 14.5 / 15 → `text-base`; 16.5 → `text-lg`;
  19 → `text-xl`; 21 / 23 → `text-2xl`; 26 / 30 → `text-3xl`. Text grows
  about 10%, as drawn. The per-user text-size and density settings keep
  working (everything stays in rem).
- **Corners.** `--radius` 0.4375rem → 0.5rem. Literal corners
  (`rounded-[7px]`, `[10px]`, `[6px]`, `[4px]` …) become the token classes.
- **Controls.** Button/Input/Select heights move up one step: default 36px
  (`h-9`), `sm` 32px, `xs` 28px, `lg` 40px; icon sizes follow. Controls use
  `text-sm font-medium`.
- **Labels.** Capital-letter labels become sentence case: the `Eyebrow`
  primitive, table heads, sidebar group labels, and each remaining
  `uppercase` use (initials, codes and units keep theirs).
- **Headings.** `PageHeader` / `PageIntro` title `text-2xl font-semibold
  tracking-tight`, description `text-sm text-muted-foreground`. The briefing
  `Answer` line becomes `text-lg font-medium`.
- **Tables.** `Table` takes shadcn's defaults: `text-sm`, heads `font-medium
  text-muted-foreground`, sentence case.
- **Dialog chrome.** As drawn: 24px padding, title `text-lg font-semibold`,
  description `text-sm text-muted-foreground`, no divider under the header or
  above the footer, 12px corners.
- **Icons.** lucide-react replaces FontAwesome. A scripted pass rewrites every
  `Ri…` import to the lucide `…Icon` name (the `Icon` suffix avoids clashes
  with `Link`, `Calendar`, `Table`, `User`). The shim, its build alias and the
  three FontAwesome packages are removed. An icon with no size class keeps
  taking the text size and sitting inline (a base-layer rule on `.lucide`), as
  it does today.

### 1a. Look C, "Clinic" (owner, 2026-11-30)

The owner looked at the three boards again and chose C. Everything in §1 that is
not a value (one text scale, sentence case, lucide, the scripted weight pass,
the shared components) stands; C changes the values. Taken from the
`C-Contacts` and `C-Dialog` boards:

- **Font.** Figtree is the base (`--font-sans`). Inter joins the selectable
  options. Migration `0112` (not yet shipped) moves a stored `lato` to
  `figtree` instead of `inter`; it is renamed `0112_figtree_default_font`.
- **Weights.** C sets emphasis one step heavier than A: names, buttons, table
  heads and nav items at 600, headings at 700. Under Figtree
  `--font-weight-medium` is 600 and `--font-weight-semibold` is 700, the same
  device Lato already uses, so no class names change. *My call:* the shift is
  tied to Figtree; a person who picks Inter gets Inter's own 500/600.
- **Colour.** Light: page `#f3f7f7`, cards and popovers white, text `#10201f`,
  secondary text `#566867`, borders `#dbe5e4` (fields `#d3dfde`), primary teal
  `#0d6e6e` on white, headings `#0f3a3c` (a new `heading` token), sidebar
  `#0f3a3c` with `#d5e8e6` text, the active item white on a 14% white wash and
  the brand mark white with teal text. Fields are white rather than
  transparent, so they read on the grey page. *My call:* dark mode, which the
  boards do not draw — a dark teal page (`#0b1918`), slightly lighter cards, a
  lighter teal primary (`#3fb5ae`) and the same structure.
- **Size and shape.** Text `text-sm` is 14.5px. `--radius` 0.625rem: 10px
  controls, 14px cards and tables. Buttons, inputs and selects 38px (`h-9.5`),
  `sm` 34px, `xs` 28px, `lg` 40px; icon buttons follow. Filter chips and
  status pills are fully rounded. *My call:* one control height for page and
  dialog (the dialog board draws 40px fields; the page draws 38px).
- **Headings.** Page title `text-3xl` (the board's 28px is between steps;
  30px is the nearer Tailwind step) in the heading colour, bold; the briefing
  answer line `text-xl`.
- **Tables.** A tinted header row (13px heads drawn; `text-xs` here), rows
  tall enough for an avatar; the contacts list gets the initials avatar the
  board shows beside each name.
- **Dialogs.** 26px padding, 18px corners (`rounded-2xl`; the board draws 16),
  title `text-xl` bold in the heading colour, a round grey close button, no
  dividers.
- **Filled controls take the theme's colours.** A primary action is
  `bg-primary`; a selected chip, tab or identity mark is `bg-heading`. Under A
  a hand-made `bg-foreground text-background` button passed for primary; under
  C it stays black beside the teal ones, so the guard now refuses it.
- **After the independent review of C (2026-11-30).** The pictures win where
  the first pass strayed: the briefing answer line is 600 in the text colour;
  the dialog is borderless over a teal-grey backdrop (a new `overlay` token,
  heading teal at 50%; black at 60% in dark mode); the brand mark is 34px with
  heading-teal letters; avatars (header, profile) are pale teal circles;
  lifecycle badges carry a status dot; the contacts filter row is 38px
  throughout. Every page title (`h1`) is in the heading colour, detail pages
  at the list pages' `text-3xl`. Selected tabs and segments, and the
  rich-text editor, are white (`bg-card`), not the grey page. A brand colour
  also sets `--ring`. Guards in `ui-standard.test.ts` refuse page tokens inside
  a `<Sidebar>`, page-coloured raised segments, hand-set `h-8`/`h-9` on shared
  controls, and untinted page titles.
- **Wide tables scroll in their own box.** The main column (`SidebarInset`)
  is `min-w-0`, so a table wider than the window scrolls inside its overflow
  box instead of widening the page. C's roomier cells made the contact list
  overflow at 1280px, which A's narrower table had hidden.

### 2. The component layer

Added from the shadcn registry (base-nova), unmodified except for the sizes
above: `dropdown-menu`, `checkbox`, `radio-group`, `textarea`,
`native-select`, `field`. Existing `button`, `label` and `separator` are not
overwritten.

- **Dropdowns.** A hand-made `<select>` becomes `NativeSelect` — shadcn's
  styled native select. Same `value` / `onChange` / `<option>`, so no handler
  changes and form posts keep working. The global `select:not([multiple])`
  rule in `globals.css` that draws a chevron on every native select is
  removed with the last hand-made one (it would draw a second chevron). The
  existing Base UI `Select` stays where it is already used.
- **Fields.** `<input>` → `Input`, `<textarea>` → `Textarea`, `<label>` →
  `Label`; a label-plus-control pair uses `Field`. Local `fieldCls` /
  `inputCls` constants are deleted. `type="hidden"`, `file`, `range` and
  `color` inputs may stay native.
- **Checkboxes and radios.** → `Checkbox` / `RadioGroup` (Base UI). Handlers
  change from `onChange(e)` to `onCheckedChange(v)`. No checkbox uses an
  indeterminate state today, so none is added.
- **Dialogs.** `Modal`, `ModalHeader/Body/Footer`, `ConfirmDialog` and
  `InputDialog` stay the one dialog system, on their existing engine, with the
  new chrome. They are **not** re-built on Base UI's Dialog. Reason, from
  reading Base UI 1.6: it treats a dialog as nested only when it is rendered
  inside its parent's tree, and its alert dialog cannot be dismissed by the
  backdrop. Seven files open a confirm *beside* an open modal, and every
  confirm closes on backdrop today; a re-base would either change that
  behaviour or need a second open-stack bolted onto the library. The current
  engine already has the stack, the scroll lock, the focus trap and the
  mid-save guards, in one file. The standard for app code is unchanged:
  dialogs go through these components. *Cost if wrong: dialogs lack Base UI's
  exit animation and inert background; the swap stays possible later behind
  the same props.*
- **Menus.** The six hand-rolled `role="menu"` menus → `DropdownMenu`, with
  its popup layered above an open modal (the existing `Select` already does
  this). The user menu was hand-rolled on purpose ("the base-ui Menu wouldn't
  reliably open or navigate here"); it is retried on the current Base UI and,
  if it still fails, stays as it is with the reason recorded.
- **Native prompts.** The browser `confirm` in the order-draft editor and the
  user-edit modal → `ConfirmDialog`.
- **Buttons.** A `<button>` that is drawn as a button becomes `Button` with
  the nearest variant and size, and loses its hand-made classes. Base UI's
  `Button` defaults to `type="button"`, so one that submitted a form
  implicitly gets `type="submit"`. A `<button>` that is a click target with
  its own shape — a table row, a card, a sort header, a chip, a colour
  swatch, a tab — stays a `<button>`, gets `type="button"` and the shared
  focus ring, and is counted.
- **Tables.** `<table>` → `Table` and its parts.

### 3. Keeping it standard

`src/lib/test/ui-standard.test.ts`, a static scan in the style of
`plugin-gate-manifest.test.ts`:

- Outside `src/components/ui/`, a file may not contain `<select`,
  `<textarea`, `<table`, `<input` (other than the four native types),
  a call to the browser's `confirm` / `alert` / `prompt` (with or without
  `window.`), an import of FontAwesome or the icon shim, a private text-scale
  class, or a `fieldCls`-style control class constant.
- Hand-made `<button>`s are budgeted per file in a `RAW_BUTTONS` map with a
  reason. Over budget fails; under budget also fails ("lower the number"), so
  the count only goes down and a new file starts at zero.
- An `EXEMPT` map with reasons covers the non-goals (chat widget, landing
  renderer, rich-text editor), checked both ways like the plugin manifest.

### 4. Order of work

1. Guard test written first, failing, with today's counts.
2. Foundation, alone, because it touches almost every file: tokens, font and
   its migration, weights, text sizes, corners, icons, shared-component sizes
   and chrome, new components.
3. Screens, by area (customers; inbox and calls; campaigns, automation and
   segments; settings and admin; orders, deals, analytics and the rest). Areas
   do not share files, so they can run side by side.
4. Whole-app check: typecheck, lint, full tests, build, the browser smoke run
   (its "headings are Lato" assertion becomes Inter), and a look at the main
   screens in light and dark.
5. Independent review, then one pull request.

## Left to the builder

- Which lucide icon stands for each of the 149 names.
- Variant and size for each converted button.
- Whether a given `uppercase` is a label (drop) or a code (keep).
- Batch boundaries inside an area.

## Verification

- `pnpm typecheck`, `pnpm lint`, `pnpm test` (with the new guard), `pnpm build`.
- Playwright: the existing smoke run.
- Browser, light and dark: Contacts, a contact profile, Conversations, My Day,
  Orders, Pipeline, Segments, Automation, Settings (project and account),
  Super Admin, Janus, login. Each compared with the option A picture for
  type, weights, controls and icons.
- Dialogs, by hand in the browser: a guarded form (Add customer with text
  typed: backdrop and Escape do not close it), a confirm opened beside a
  modal (Escape closes only the confirm), a dropdown menu and a select inside
  a modal (open above it), a toast while a modal is open.
- Appearance settings: switch font to Lato, text size to large, density to
  compact; each still takes effect.

## Risks

- **Text grows about 10%.** Dense screens (wide tables, the calendar, the
  pipeline board, fixed-width rails) can wrap or scroll where they did not.
  Accepted as the chosen look; the screens listed above are checked for it.
- **Size step-up** makes toolbars and rows a little taller. Same reason.
- **Very large diff** (most `.tsx` files, from the weight, size and icon
  passes). The scripted passes are separate commits so a reviewer can skip
  them.
- **This Mac** has little free disk; full builds and test runs are slow and
  can die. Runs are guarded and the heavy checks also run in CI.
