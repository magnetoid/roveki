# One standard UI on shadcn — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every control on every screen is the shared shadcn component, in the option A look, and a test keeps it that way.

**Architecture:** A static AST scan (`ui-standard.test.ts`) counts hand-made controls per file against a budget that can only go down. Scripted passes move the whole app to the new font, weights, text sizes, corners and lucide icons; the shared components get the option A sizes and chrome. Screens are then converted area by area until only reasoned raw buttons remain.

**Tech Stack:** Next.js 16, React 19, Tailwind 4, shadcn `base-nova` on Base UI 1.6, lucide-react, TypeScript compiler API (scan), node:test, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-shadcn-ui-standard-design.md`

## Global Constraints

- Presentation only: no route, API, permission or copy change (labels lose capitals; words stay). One data change: stored `fontChoice: "lato"` → `"inter"`.
- Out of scope: colour tokens, charts (`src/components/tremor/` internals), the rich-text editor internals, the public chat widget and visitor-facing landing renderer, `<details>`.
- Shared components live in `src/components/ui/`; app code imports them, never re-styles a control with a private class constant.
- Option A values: Inter base; weights `font-medium` / `font-semibold`; `--radius: 0.5rem`; Button `default` h-9, `sm` h-8, `xs` h-7, `lg` h-10, icon sizes 9/8/7/10; Input and Select trigger h-9 (`sm` h-8); controls `text-sm font-medium`; dialog padding 24px, title `text-lg font-semibold`, no header/footer dividers.
- Text-scale map: `text-9|10|10p5` → `text-2xs` (new, 0.6875rem); `text-11|11p5` → `text-xs`; `text-12p5|13|13p5` → `text-sm`; `text-14p5|15` → `text-base`; `text-16p5` → `text-lg`; `text-19` → `text-xl`; `text-21|23` → `text-2xl`; `text-26|30` → `text-3xl`.
- Weight map: `font-black` → `font-semibold`; `font-bold` → `font-medium`.
- Corner map: `rounded(-side)-[2px|3px]` → `-xs`; `[4px]` → `-sm`; `[5px|6px]` → `-md`; `[7px|9px]` → `-lg`; `[10px|12px]` → `-xl`; compound radii stay.
- Icons: lucide `…Icon` names (map in Task 3); unsized icons size to `1em` via `@layer base { svg.lucide { … } }`.
- Base UI `Button` defaults to `type="button"`: a converted button that submitted a form gets `type="submit"`.
- Every push bumps `package.json` version and adds a `src/lib/changelog/entries-0.5.ts` entry.

## Review Focus

1. A raw `<button>` inside a `<form>` with no `type`, converted to `Button`, silently stops submitting — Task 5 per-area check: grep each converted `<form>` for its submit control.
2. A confirm opened beside an open modal: Escape must close only the confirm — Task 6 browser check (connector modal → delete).
3. A user who saved preferences before this change still sees Lato — Task 2 migration test.
4. A dropdown menu or native select opened inside a modal must render above it — Task 4 sets `DropdownMenu` popup `z-[200]` like `Select`; Task 6 browser check.
5. A Lato chooser must keep today's weights — Task 2 CSS test (`--font-weight-medium: 700` under `[data-font="lato"]`).

---

### Task 1: The guard

**Files:**
- Create: `src/lib/test/ui-standard.test.ts`, `src/lib/test/ui-standard-budget.json`

**Interfaces:**
- Produces: `KINDS = ["button","input","select","textarea","table","label","nativeDialog","iconImport","textScale","fieldClass"]`; budget JSON `{ "rawButtons": { [file]: { "count": number, "why": string } }, "pending": { [file]: { [kind]: number } } }`; `UPDATE_UI_BUDGET=1` rewrites `pending` from actual counts (button counts minus `rawButtons`).

- [ ] **Step 1: Write the scan and its tests.** Parse every `.tsx` under `src/` except `src/components/ui/**` and `EXEMPT` with `ts.createSourceFile`. Count per file: JSX `button`; `input` whose `type` is not `hidden|file|range|color`; `select`; `textarea`; `table`; `label`; calls to `window.confirm|alert|prompt` or bare `confirm|alert|prompt` not declared in the file; imports from `@fortawesome/*`, `@remixicon/react`, `@/lib/icons/remix-shim`; class text matching the private text scale; `const` names matching `/(field|input|select|textarea)\w*(Cls|Class|Classes|ClassName)$/i`. Tests:
  - `every file is within its budget` — over → message "use the shared component", under → "run with UPDATE_UI_BUDGET=1".
  - `every raw-button budget has a reason` — non-empty `why`.
  - `every exemption names a real file` — both ways, like `plugin-gate-manifest.test.ts`.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/test/ui-standard.test.ts` with an empty budget. Expected: FAIL, listing today's files.
- [ ] **Step 3: Generate** with `UPDATE_UI_BUDGET=1`, re-run. Expected: PASS.
- [ ] **Step 4: Commit** `test: guard the shared UI components (budget from today's counts)`.

### Task 2: Font, weights and the one data change

**Files:**
- Modify: `src/app/layout.tsx`, `src/app/globals.css`, `src/lib/crm/preferences-constants.ts`, `src/app/api/settings/preferences/route.ts`, `src/components/settings/appearance-settings.tsx`, `e2e/smoke.spec.ts`
- Create: `drizzle/0112_*.sql` (custom, via `pnpm db:generate --custom --name=inter_default_font`; renamed `0112_figtree_default_font` when the owner switched to look C, spec §1a), `src/lib/crm/default-font.test.ts`

- [ ] **Step 1: Failing tests** in `default-font.test.ts`:
  - `DEFAULT_PREFERENCES.fontChoice === "inter"`.
  - migration: insert users with `fontChoice` `lato`, `poppins`, none; run the SQL of the new migration file; expect `inter`, `poppins`, none.
  - css: `globals.css` contains `html[data-font="lato"]` setting `--font-sans: var(--font-lato)`, `--font-weight-medium: 700` and `--font-weight-semibold: 700`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Base `fontSans = Inter({ variable: "--font-sans", subsets: ["latin"], display: "swap" })`; Lato becomes `fontLato` (`--font-lato`, 400/700, `preload: false`); the separate `fontInter` is removed and `data-font="inter"` resolves to the base. Defaults `lato` → `inter` in the three readers. Migration: `UPDATE users SET preferences = jsonb_set(preferences, '{fontChoice}', '"inter"') WHERE preferences->>'fontChoice' = 'lato';`. Smoke spec: `expectLatoHeading` → `expectInterHeading`, `/Inter/`.
- [ ] **Step 4: Weight pass** (script over `src/**/*.tsx|ts`): weight map from Global Constraints.
- [ ] **Step 5: Run tests, expect PASS; commit** `feat(ui): Inter by default, medium/semibold weights`.

### Task 3: Sizes, corners, labels and icons (scripted passes)

**Files:**
- Modify: `src/app/globals.css`; every `.tsx` the passes touch; `package.json` (+`lucide-react`, −`@fortawesome/*`), `next.config.ts` (drop FA from `optimizePackageImports`, add `lucide-react`), `src/app/layout.tsx` (drop FA css import)
- Delete: `src/lib/icons/remix-shim.tsx`

**Interfaces:**
- Produces: `text-2xs` utility; `LucideIcon` replaces `RemixiconComponentType`, `LucideProps` replaces `RemixIconProps`.

- [ ] **Step 1: Text-scale pass** per the map; replace the `--text-*` block in `globals.css` with `--text-2xs: 0.6875rem; --text-2xs--line-height: 1rem`.
- [ ] **Step 2: Corner pass** per the map; `--radius: 0.5rem`.
- [ ] **Step 3: Label pass.** In a class string holding `uppercase`, remove `uppercase` and any positive `tracking-[…]` / `tracking-wide|wider|widest`; keep `uppercase` where the text is a code (`settings/mcp/page.tsx` method badge, `recipients-table.tsx` tag). Negative `tracking-[-0.0Nem]` → `tracking-tight`.
- [ ] **Step 4: Icon pass.** `pnpm add lucide-react`; rewrite each shim import with this map (`Ri…` → lucide name + `Icon`, de-duplicated), replace identifiers, then delete the shim and FontAwesome. Map (Ri name without `Ri`/`Line`): AddBox→SquarePlus, Add→Plus, Alert→TriangleAlert, ArrowDownCircle→CircleArrowDown, ArrowDownS→ChevronDown, More→Ellipsis, ArrowGoBack→Undo2, ArrowLeftDown→ArrowDownLeft, ArrowLeft→ArrowLeft, ArrowLeftS→ChevronLeft, ArrowRightDown→ArrowDownRight, ArrowRight→ArrowRight, ArrowRightS→ChevronRight, ArrowRightUp→ArrowUpRight, ArrowUpCircle→CircleArrowUp, ArrowUpDown→ArrowUpDown, ArrowUpS→ChevronUp, BankCard→CreditCard, BarChart→ChartColumn, Bold→Bold, BookOpen→BookOpen, Flag→Flag, Compass3→Compass, Bookmark→Bookmark, Puzzle→Puzzle, Box3→Box, Building2→Building2, Calculator→Calculator, Calendar2→CalendarDays, CalendarCheck→CalendarCheck, CalendarEvent→Calendar, CalendarSchedule→CalendarClock, Chat1→MessageCircle, Chat3→MessagesSquare, Check→Check, CheckboxBlankCircle→Circle, CheckboxCircleFill/CheckboxCircle→CircleCheck, Circle→Circle, Clipboard→ClipboardList, CloseCircle→CircleX, Close→X, Cloud→Cloud, Coins→Coins, ContractLeftRight→ArrowLeftRight, Cursor→MousePointer2, CustomerService2→Headset, Feedback→MessageSquareMore, Bug→Bug, Megaphone→Megaphone, Camera→Camera, Dashboard→Gauge, DeleteBin→Trash2, DoubleQuotesL→Quote, DownloadCloud2→CloudDownload, Download→Download, Draggable→GripVertical, Edit2→Pencil, EditBox→SquarePen, ErrorWarning→CircleAlert, ExpandLeftRight→MoveHorizontal, ExternalLink→ExternalLink, Eye→Eye, CodeSSlash→Code, FileCopy→Copy, FileDownload→FileDown, FileList2/FileList3/FileText→FileText, Flask→FlaskConical, FlowChart→Workflow, FullscreenExit→Minimize2, Fullscreen→Maximize2, Gift→Gift, GitBranch→GitBranch, GitMerge→GitMerge, Global→Globe, GraduationCap→GraduationCap, Group/Team→Users, H2→Heading2, Inbox→Inbox, Information→Info, Italic→Italic, Key2→KeyRound, LayoutLeft→PanelLeft, Lightbulb→Lightbulb, Link→Link, ListCheck2→ListChecks, ListOrdered→ListOrdered, ListUnordered→List, Loader4→LoaderCircle, Lock→Lock, LogoutBoxR→LogOut, LoopLeft→RotateCcw, Repeat→Repeat, Magic→WandSparkles, Mail→Mail, MapPin→MapPin, Message2→MessageSquare, MoneyDollarCircle→CircleDollarSign, Notification3→Bell, NotificationBadge→BellDot, Palette→Palette, PauseCircle→CirclePause, Pencil→PencilLine, Phone→Phone, Plug→Plug, Sun→Sun, PriceTag3→Tag, Printer→Printer, Pulse→Activity, HeartPulse→HeartPulse, Server→Server, Database2→Database, Cpu→Cpu, Pushpin2→Pin, Question→CircleHelp, Refresh→RefreshCw, Reply→Reply, Robot2→Bot, Mic→Mic, MicOff→MicOff, VolumeUp→Volume2, VolumeMute→VolumeX, Route→Route, Save→Save, Search→Search, SendPlane→Send, Settings3→Settings, ShakeHands→Handshake, ShieldCheck→ShieldCheck, ShoppingBag3/ShoppingBag→ShoppingBag, ShoppingCart→ShoppingCart, Sparkling2→Sparkles, Stack→Layers, Star→Star, StickyNote→StickyNote, Target→Target, Time→Clock, Timer→Timer, Translate2→Languages, Upload→Upload, User3→User, UserAdd→UserPlus, UserFollow→UserCheck, VipCrown→Crown, Webhook→Webhook.
  Add `@layer base { svg.lucide { width: 1em; height: 1em; flex-shrink: 0; vertical-align: -0.125em } }`.
- [ ] **Step 5: Verify** `pnpm typecheck` clean; guard regenerated (`iconImport`, `textScale` counts drop to 0 and stay); `node --test` on the guard and the touched unit tests. Commit each pass separately: `style(ui): …`.

### Task 4: Shared components and dialog chrome

**Files:**
- Modify: `src/components/ui/{button,input,select,table,modal,confirm-dialog,sidebar}.tsx`, `src/components/page-header.tsx`, `src/components/page-intro.tsx`, `src/components/briefing/primitives.tsx`
- Create (registry, `pnpm exec shadcn add … -y`, no overwrite): `src/components/ui/{dropdown-menu,checkbox,radio-group,textarea,native-select,field}.tsx`

- [ ] **Step 1:** Button/Input/Select sizes per Global Constraints; Table `text-sm`, head `h-10 font-medium text-muted-foreground`, no uppercase; sidebar group label `text-xs font-medium text-sidebar-foreground/70`; PageHeader/PageIntro title `text-2xl font-semibold tracking-tight`, description `text-sm text-muted-foreground`; `Eyebrow` `text-sm font-medium text-muted-foreground`; `Answer` lead `text-lg font-medium`.
- [ ] **Step 2:** Modal chrome: panel `rounded-xl`; `ModalHeader` `px-6 pt-6 pb-2`, title `text-lg font-semibold`, no border; `ModalBody` `px-6 py-4`; `ModalFooter` `px-6 pb-6 pt-2`, no border. ConfirmDialog description `text-sm`.
- [ ] **Step 3:** Add the registry components; `DropdownMenu` content and `NativeSelect` checked for `z-[200]` above a modal; remove the global `select:not([multiple])` chevron rule only in Task 5's last area.
- [ ] **Step 4:** `pnpm typecheck`, `pnpm lint`; commit `feat(ui): option A sizes and chrome for the shared components`.

### Task 5: Screens, by area

Areas (disjoint): **customers** (`src/components/customers/**`, `src/components/companies/**`, `src/app/contacts/**`, `src/app/companies/**`); **conversations** (`inbox`, `chat`, `calls`, `email`, `live`, `notifications-bell.tsx`, their `src/app` routes); **marketing** (`campaigns`, `automation`, `segments`, `landing`, `winback`, their routes); **settings & admin** (`settings`, `admin`, `users`, `connectors`, `connections`, `janus`, `help`, `feedback`, `pwa`, their routes); **the rest** (everything else with a non-zero budget).

For each file in the area with a `pending` entry:
- `<select>` → `NativeSelect`; `<input>` → `Input` (checkbox → `Checkbox`, radio → `RadioGroup`); `<textarea>` → `Textarea`; `<label>` → `Label` (or `Field` + `FieldLabel`); `<table>` → `Table`; browser `confirm` → `ConfirmDialog`; hand-rolled `role="menu"` → `DropdownMenu`; private field-class constants deleted.
- `<button>` drawn as a button → `Button` (nearest variant/size, `type="submit"` when it submitted); a click target with its own shape stays, gets `type="button"`, and its count goes into `rawButtons` with a reason.
- Verify: `pnpm typecheck`; guard with `UPDATE_UI_BUDGET=1` shows the area's `pending` entries gone; touched unit tests pass. Commit `refactor(ui): <area> on the shared components`.

After the last area: remove the global native-select chevron rule; add test `nothing is pending` (`pending` is `{}`), watch it pass.

### Task 6: Whole-app check

- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test` (guarded, `--test-concurrency=4`), `pnpm build`, `bash scripts/e2e-server.sh` + `pnpm exec playwright test`.
- [ ] Browser, light and dark, against the option A picture: Contacts, a contact profile, Conversations, My Day, Orders, Pipeline, Segments, Automation, Settings (project, account), Super Admin, Janus, login. Review Focus 2 and 4 by hand. Appearance: Lato, large text, compact density.

### Task 7: Review and pull request

- [ ] Independent whole-branch review; Critical/Important fixed with a failing test first.
- [ ] Version bump + "What's new" entry; push; PR against `janus-inside-brain`.
