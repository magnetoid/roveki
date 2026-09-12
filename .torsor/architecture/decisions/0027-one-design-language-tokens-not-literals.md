---
type: decision
status: accepted
tags:
- adr
- design
- redesign-2026-09
links:
- "[[0011-widgets-explain-themselves]]"
created: '2026-09-12T00:00:00'
updated: '2026-09-12T00:00:00'
rules:
- kind: forbid_pattern
  target: font-(medium|semibold)
  scope: src/**/*.tsx
  severity: warning
  message: "the design language has three weights — 400, font-bold (700), font-black (900). 500 and 600 render differently on each of the selectable typefaces and are not in the canvases (ADR 0027)."
- kind: forbid_pattern
  target: text-\[[0-9.]+px\]
  scope: src/**/*.tsx
  severity: warning
  message: "use the rem type scale (text-11, text-12p5, text-13, …) — a px literal ignores Settings → Appearance → Text size (ADR 0027)."
---

# ADR 0027 — one design language, expressed as tokens rather than literals

The September 2026 redesign arrived as a set of canvases covering fourteen
screens. Applying them screen by screen produced a working design and a growing
problem: the language was being re-typed at each site, so it drifted. Nine
spellings of the same small-caps label. Five sizes of section heading. Two table
header treatments on adjacent pages.

This ADR records the language and where it lives, so the next screen inherits it
instead of re-deriving it.

## The language

**Weight — three, never five.** 400 for prose, `font-bold` (700) for anything
that names or labels, `font-black` (900) for a figure or a title. Weight 500 and
600 are out. They are not a stylistic preference: the app lets a user pick their
typeface in Settings → Appearance, and those weights resolve differently on each
one. Lato ships 400/700/900, so a requested 500 walks DOWN to 400 and renders as
plain body text — which is why labels that asked for `font-medium` showed no
emphasis at all. Inter and Poppins ship a real 500, so the same element rendered
a notch lighter than the design on those fonts and correct on none.

**Size — the rem scale in `globals.css`, never a px literal.** `text-12p5` is
the canvases' 12.5px caption; the name is the pixel size at the default 16px
root. They are rem because Settings → Appearance → Text size scales the root,
and a px literal is a place that setting cannot reach. Sizes that already have a
Tailwind name (12, 14, 16, 18 → `text-xs` / `-sm` / `-base` / `-lg`) keep it;
a second name for a size that has one is how a scale starts drifting.

**Radius — two, by role.** `rounded-lg` (7px, `--radius`) is the CONTROL corner:
buttons, chips, inputs, select triggers. `rounded-xl` (~10px) is the SURFACE
corner: cards, panels, empty states. Sharing one made a card and the button
inside it read as the same kind of object.

**Motion — a ground tint, not a lift.** Nothing in the canvases moves under the
pointer. Interactive surfaces mark themselves with `hover:bg-accent/40`. A card
that rises and drops a shadow promises a click, and most containers do not have
one.

**Tone — the five in `briefing/tone.ts`.** ok / warn / risk / info / neutral. A
sixth meaning re-uses one of these rather than widening the set: the reader is
learning a colour language, and a language with nine words for "bad" is not one.

## Where it lives

Shared before local, always:

| Thing | Lives in |
| --- | --- |
| Type scale, radius, palette | `src/app/globals.css` (`@theme inline`) |
| Tones | `src/components/briefing/tone.ts` |
| Chips, dots, tabs, `chipClass` | `src/components/briefing/chips.tsx` |
| Answer, stat strips, panels | `src/components/briefing/primitives.tsx` |
| Bars, rows, notices | `briefing/bars.tsx`, `rows.tsx`, `notices.tsx` |
| Tables, cards, controls, overlays | `src/components/ui/*` |
| Page identity | `page-intro.tsx`, `page-header.tsx` |

A screen that needs a shape none of these express should add it to the shared
module, not next to itself. The reach is the point: restyling `ui/table` moved
every list in the app at once, and the twenty-eight screens that had hand-rolled
their own `<table>` are exactly the ones that had to be found and fixed by hand
afterwards.

## What this does not decide

Nothing here says what a screen should SAY. That is ADR 0011 (widgets explain
themselves) and ADR 0016 (computed narration, never fabricated). This ADR is
only about the vocabulary the saying is done in.
