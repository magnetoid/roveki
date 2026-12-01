# Dynamic newsletters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Books for this reader" block for campaign emails, behind a `dynamic-newsletters` plugin. The author picks up to 12 books, and each recipient's email shows 3 books they don't own, filled from best-sellers when the picks run out.

**Architecture:** On save, the designer compiles the books section from `{book_N_*}` placeholder tokens and stores the picks on the campaign (`campaigns.book_picks`). At send time, `renderContent` adds each recipient's `book_N_*` variables. Candidates (picks plus best-sellers) are loaded once per batch, then one ownership query runs per recipient. Ownership matching (product id → SKU → normalised title) and slot filling are pure functions. Only loading data touches the DB.

**Tech Stack:** Next 16 (async `params`, `proxy.ts`), React 19, GrapesJS + grapesjs-mjml (mjml-browser 4.18), Drizzle + PGlite, `node:test` via `node --import tsx --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-dynamic-newsletters-design.md`

## Global Constraints

- Before writing route or page code, read the relevant guide in `node_modules/next/dist/docs/`. This is Next 16, and it has breaking changes.
- Store access is read-only. Nothing writes to Medusa or WooCommerce, and products and orders come from the local `woo_*` mirror. The Medusa sync may only ask for more fields on its existing GET call.
- Plugin id `dynamic-newsletters`, `defaultEnabled: false`, config page at `/admin/plugins/dynamic-newsletters`.
- 3 slots per email (`BOOK_SLOTS = 3`). Up to 12 picks (`MAX_BOOK_PICKS = 12`). Best-sellers count distinct buyers over the last 90 days.
- Fill order: unowned picks, then unowned best-sellers, then owned picks, then owned best-sellers. A slot is never empty while the catalogue has a candidate.
- Not owned: an order with status `cancelled`, `failed`, `refunded`, `draft`, `checkout-draft` or `trash`. Any other status counts as owned, including NULL, `pending`, `on-hold` and `partially-refunded`.
- Book values are HTML-escaped once, by our code. `renderTemplate` inserts values as they are.
- If the plugin is off, every reader is treated as owning nothing: they get the first picks, then best-sellers. Nothing errors.
- Don't add `projectScope()` to anything new and don't filter on `org_id`/`project_id`. The only schema change is one nullable column.
- Use controls from `src/components/ui/` (Button, Input, Checkbox, Switch, Label). `src/lib/test/ui-standard.test.ts` fails on hand-made controls.
- Every new route calls `requireRole`, and every route under the plugin's surfaces calls `guardPlugin("dynamic-newsletters")`. After adding routes, regenerate the auth matrix with `UPDATE_AUTH_MATRIX=1 node --import tsx --test src/lib/test/route-auth-matrix.test.ts` and read the diff.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Single test file: `node --import tsx --test <path>`. Full suite: `pnpm test`.

## Review Focus

1. **Merged customers.** Orders under an email that was merged into the recipient's key (`customer_aliases.old_key → new_key`) count as owned. Pinned in Task 5.
2. **Book names with `&`, `<`, `"`.** They appear escaped exactly once in the sent HTML: never raw, never double-escaped. Pinned in Task 3.
3. **A catalogue with fewer than 3 usable books.** Empty slots render as empty strings, never as a literal `{book_3_name}`, and the same book never appears twice. Pinned in Tasks 3 and 6.
4. **GrapesJS re-serialising the books section.** If attributes are reordered, an attribute is added, or a section follows it, the swap still replaces exactly that one section. Pinned in Task 4.
5. **A pick unpublished or deleted between design and send.** It is skipped and the next candidate takes its slot. Pinned in Task 5.

---

### Task 1: The plugin, its settings and its config page

**Files:**
- Create: `src/lib/dynamic-newsletters/links.ts`, `src/lib/dynamic-newsletters/links.test.ts`
- Create: `src/lib/settings/newsletters.ts`, `src/lib/settings/newsletters.test.ts`
- Modify: `src/lib/settings/core.ts` (the `Credentials` interface), `src/lib/settings/index.ts` (add `export * from "./newsletters";`)
- Modify: `src/lib/plugins.ts`: the registry entry, `READINESS`, and `ConfigSnapshot` plus `listPluginViews`
- Modify: `src/lib/plugins-readiness.test.ts`, `src/lib/test/plugin-gate-manifest.test.ts` (`EXEMPT`)
- Create: `src/lib/dynamic-newsletters/categories.ts`
- Create: `src/app/admin/plugins/dynamic-newsletters/page.tsx`, `src/components/admin/dynamic-newsletters-plugin-form.tsx`
- Create: `src/app/api/admin/plugins/dynamic-newsletters/route.ts`
- Modify: `src/lib/test/route-auth-matrix.snapshot.json` (regenerated)

**Interfaces:**
- Produces: `buildShopLink(pattern: string, handle: string | null | undefined): string | null` and `validateShopLinkPattern(pattern: string): string | null` in `links.ts`.
- Produces: `interface DynamicNewsletterSettings { shopLinkPattern: string; fillCategoryIds: number[] }`, `getDynamicNewsletterSettings(): Promise<DynamicNewsletterSettings>` and `saveDynamicNewsletterSettings(patch: Partial<DynamicNewsletterSettings>): Promise<DynamicNewsletterSettings>`, exported from `@/lib/settings`.
- Produces: `listStoreCategories(): Promise<{ id: number; name: string }[]>` in `categories.ts`.

- [ ] **Step 1: Write the failing link tests** in `links.test.ts`:

```ts
const P = "https://shop.example.com/products/{handle}";
test("builds a link from the pattern", () => {
  assert.equal(buildShopLink(P, "hitlers-war"), "https://shop.example.com/products/hitlers-war");
});
test("encodes the handle", () => {
  assert.equal(buildShopLink(P, "a b/c"), "https://shop.example.com/products/a%20b%2Fc");
});
test("no pattern or no handle gives no link", () => {
  assert.equal(buildShopLink("", "x"), null);
  assert.equal(buildShopLink(P, null), null);
  assert.equal(buildShopLink(P, ""), null);
});
test("pattern validation", () => {
  assert.equal(validateShopLinkPattern(""), null); // empty clears the setting
  assert.match(validateShopLinkPattern("shop.example.com/{handle}") ?? "", /http/);
  assert.match(validateShopLinkPattern("https://shop.example.com/products") ?? "", /\{handle\}/);
  assert.equal(validateShopLinkPattern(P), null);
});
```

- [ ] **Step 2: Run it.** `node --import tsx --test src/lib/dynamic-newsletters/links.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `links.ts`.** Pure and client-safe, with no imports. `buildShopLink` replaces every `{handle}` with `encodeURIComponent(handle)`. Validation: after substituting `{handle}` with `x`, `new URL()` must parse the pattern with protocol `http:` or `https:`, and the pattern must contain `{handle}`.

- [ ] **Step 4: Run it.** Same command. Expected: PASS.

- [ ] **Step 5: Write the failing settings test** in `src/lib/settings/newsletters.test.ts`. Use `installTestDb` / `resetTestDb` / `teardownTestDb` from `@/lib/test/db`, following `src/lib/campaigns/products.test.ts`.

```ts
test("defaults are empty", async () => {
  assert.deepEqual(await s.getDynamicNewsletterSettings(), { shopLinkPattern: "", fillCategoryIds: [] });
});
test("round-trips and sanitises category ids", async () => {
  await s.saveDynamicNewsletterSettings({ shopLinkPattern: " https://shop.example.com/products/{handle} ", fillCategoryIds: [3, 3, -1, 2.5, 7] as number[] });
  assert.deepEqual(await s.getDynamicNewsletterSettings(), { shopLinkPattern: "https://shop.example.com/products/{handle}", fillCategoryIds: [3, 7] });
});
test("empty pattern clears it, and a patch leaves other fields alone", async () => {
  await s.saveDynamicNewsletterSettings({ shopLinkPattern: "https://a.example/{handle}", fillCategoryIds: [4] });
  await s.saveDynamicNewsletterSettings({ shopLinkPattern: "" });
  assert.deepEqual(await s.getDynamicNewsletterSettings(), { shopLinkPattern: "", fillCategoryIds: [4] });
});
```

- [ ] **Step 6: Run it.** `node --import tsx --test src/lib/settings/newsletters.test.ts`. Expected: FAIL.

- [ ] **Step 7: Implement the settings.**
  - Add `dnShopLinkPattern?: string` and `dnFillCategoryIds?: number[]` to `Credentials` in `core.ts`.
  - `newsletters.ts` reads with `readStored()` and writes only the keys the patch names, with `mergeCredentials` (the `saveVoiceSettings` pattern).
  - Sanitising: trim the pattern and cap it at 500 characters. For ids, keep positive integers, de-duplicate in order, and cap at 50.
  - Export it from `settings/index.ts`.

- [ ] **Step 8: Run it.** Same command. Expected: PASS.

- [ ] **Step 9: Write the failing readiness test.** Add a case to `src/lib/plugins-readiness.test.ts`, following that file's existing setup:
  - Medusa configured and no pattern: `dynamic-newsletters` view has `configured === false`.
  - With a pattern: `configured === true` and `detail` contains the pattern's host.
  - With no Medusa: `configured === true`.

- [ ] **Step 10: Register the plugin in `src/lib/plugins.ts`.** Append to `PLUGINS`:

```ts
{
  id: "dynamic-newsletters",
  name: "Dynamic newsletters",
  category: "Marketing",
  description:
    "A \"Books for this reader\" block for campaign emails. You pick up to 12 books; each reader gets 3 they don't already own, topped up from best-sellers.",
  configHref: "/admin/plugins/dynamic-newsletters",
  featureHref: "/campaigns",
  defaultEnabled: false,
  surfaces: { pages: ["/admin/plugins/dynamic-newsletters"], api: ["/api/dynamic-newsletters"] },
},
```

  Then:
  - Add `medusa: boolean` (`isMedusaConfigured()`) and `shopLinkPattern: string` (`getDynamicNewsletterSettings()`) to `ConfigSnapshot` and to the `Promise.all` in `listPluginViews`.
  - Add the `READINESS` entry: `configured: !s.medusa || Boolean(s.shopLinkPattern)`. `detail` is `Links: <host>` when a pattern is set, `"Uses the store's product links"` when there's no Medusa, and otherwise `null`.
  - Add the `EXEMPT` entry `"/admin/plugins/dynamic-newsletters": "the plugin's own setup page — opens while off so the link pattern can be set first"` to `plugin-gate-manifest.test.ts`.

- [ ] **Step 11: Build the config page, form and API.**
  - `categories.ts`: `listStoreCategories()` runs `SELECT id, coalesce(name, '(unnamed)') AS name FROM woo_categories ORDER BY name`.
  - Page: mirror `src/app/admin/plugins/leadfinder/page.tsx`: admin-only, `PluginToggle id="dynamic-newsletters"`, a status card, a short explainer, then the form.
  - Form fields:
    - "Shop link pattern", an `Input` with the hint "Used for Medusa products, which have no page address of their own. Example: https://shop.example.com/products/{handle}".
    - "Fill gaps from these categories", a `Checkbox` per category, with the hint "When set, only these categories fill the slots your picks leave. Leave all unticked to allow every published product."
    - A "Save" `Button`.
  - API: `PUT /api/admin/plugins/dynamic-newsletters`:
    - `requireRole("admin")`.
    - zod body `{ shopLinkPattern: z.string().max(500), fillCategoryIds: z.array(z.number().int().positive()).max(50) }`.
    - Return 400 `{ error }` when `validateShopLinkPattern` fails.
    - Save, call `audit({ action: "plugin.dynamic-newsletters.update", … })`, and return the saved settings.
    - It is not plugin-gated: the page configures the plugin before it is switched on, like `/api/admin/plugins/leadfinder/test`.

- [ ] **Step 12: Verify.** Regenerate the auth matrix (see Global Constraints), then run `node --import tsx --test src/lib/test/plugin-gate-manifest.test.ts src/lib/test/route-auth-matrix.test.ts src/lib/test/ui-standard.test.ts src/lib/plugins-readiness.test.ts src/lib/plugins-new-defaults.test.ts` and `pnpm typecheck`. Expected: all PASS. The matrix diff adds exactly one admin route.

- [ ] **Step 13: Commit.** `git commit -m "feat(dynamic-newsletters): plugin, settings and config page"`

---

### Task 2: Medusa products get images and links in the catalogue

**Files:**
- Modify: `src/lib/medusa/client.ts`. Add `thumbnail?: string | null` and `images?: Array<{ url?: string | null }> | null` to `MedusaProductRaw`, and `product_title?: string | null` to the `MedusaOrderRaw.items` element.
- Modify: `src/lib/medusa/sync/products.ts:125`: set `fields: "*variants,*variants.prices,*categories,+thumbnail,*images"`.
- Modify: `src/lib/campaigns/products.ts`
- Test: `src/lib/campaigns/products.test.ts`

**Interfaces:**
- Consumes: `buildShopLink` (Task 1) and `getDynamicNewsletterSettings` (Task 1).
- Produces, in `products.ts`:
  - `PUBLISHED_STATUSES: readonly ["publish", "published"]`.
  - `productCardColumns(alias: string): string`, the SQL select list giving `id, name, price, "regularPrice", sku, "imageUrl", permalink, slug` from `woo_products <alias>`.
  - `interface ProductCardRow extends CampaignProduct { slug: string | null }`.
  - `toCampaignProduct(row: ProductCardRow, shopLinkPattern: string): CampaignProduct`.

- [ ] **Step 1: Write the failing tests.** Add to `products.test.ts`. The `beforeEach` also inserts a Medusa-shaped row:

```sql
(4, 'Hitler''s War', NULL, 'published', 12, 12, NULL,
 '{"thumbnail":"https://cdn.example/hw.jpg","images":[{"url":"https://cdn.example/hw-2.jpg"}]}'::jsonb)
```
  with `slug = 'hitlers-war'`. Add `slug` to the INSERT column list and use NULL for the Woo rows.

```ts
test("Medusa products are searchable, with thumbnail image and a link from the pattern", async () => {
  const settings = await import("@/lib/settings");
  await settings.saveDynamicNewsletterSettings({ shopLinkPattern: "https://shop.example.com/products/{handle}" });
  const [hw] = await lib.searchCampaignProducts("hitler");
  assert.equal(hw.id, 4);
  assert.equal(hw.imageUrl, "https://cdn.example/hw.jpg");
  assert.equal(hw.permalink, "https://shop.example.com/products/hitlers-war");
});
test("without a pattern a Medusa product has no link; Woo keeps its own permalink", async () => {
  assert.equal((await lib.searchCampaignProducts("hitler"))[0].permalink, null);
  const settings = await import("@/lib/settings");
  await settings.saveDynamicNewsletterSettings({ shopLinkPattern: "https://shop.example.com/products/{handle}" });
  assert.equal((await lib.searchCampaignProducts("serum"))[0].permalink, "https://shop.example/p/serum");
});
```
  Update the existing "empty query" expectation to `[2, 1, 4]`. Total sales are NULL, so it sorts last.

- [ ] **Step 2: Run it.** `node --import tsx --test src/lib/campaigns/products.test.ts`. Expected: the new tests FAIL. Product 4 is not returned (status filter), and there's no image or link.

- [ ] **Step 3: Implement.**
  - Image SQL: `coalesce(<a>.raw->'images'->0->>'src', nullif(<a>.raw->>'thumbnail', ''), <a>.raw->'images'->0->>'url')`.
  - Permalink SQL: `<a>.raw->>'permalink'`, then `toCampaignProduct` falls back to `buildShopLink(pattern, row.slug)` and drops `slug` from the result.
  - `searchCampaignProducts` filters `status = ANY($3)` with `PUBLISHED_STATUSES`, reads the pattern once, and maps rows through `toCampaignProduct`.

- [ ] **Step 4: Run it.** Same command plus `node --import tsx --test src/lib/medusa/*.test.ts`. Expected: PASS. The Medusa read-only test still passes, because only `fields` changed.

- [ ] **Step 5: Commit.** `git commit -m "feat(campaigns): Medusa products get images and shop links in the designer"`

---

### Task 3: Matching owned books and filling the slots (pure)

**Files:**
- Create: `src/lib/dynamic-newsletters/titles.ts`, `slots.ts`, `vars.ts`, and their `.test.ts` files.
- Modify: `src/lib/campaigns/commerce-mjml.ts`. Rename the private `priceLabel` to exported `formatPrice(value: string, currency: string): string`, with the same behaviour.

**Interfaces:**
- Produces in `titles.ts`: `normaliseTitle(title: string): string`.
- Produces in `slots.ts`:
  - Constants: `BOOK_SLOTS = 3`, `MAX_BOOK_PICKS = 12`.
  - `interface BookCandidate extends CampaignProduct { skus: string[] }`.
  - `interface OwnedBooks { productIds: Set<number>; skus: Set<string>; titles: Set<string> }`. SKUs are lower-cased and trimmed, and titles are already normalised.
  - `NOTHING_OWNED: OwnedBooks`.
  - `isOwned(book: BookCandidate, owned: OwnedBooks): boolean`.
  - `type SlotReason = "pick" | "best-seller" | "owned-pick" | "owned-best-seller"` and `interface FilledSlot { book: BookCandidate; reason: SlotReason }`.
  - `fillBookSlots(picks: BookCandidate[], bestSellers: BookCandidate[], owned: OwnedBooks, slots?: number): FilledSlot[]`.
- Produces in `vars.ts`: `BOOK_FIELDS = ["name", "image", "url", "price"] as const` and `bookVars(books: BookCandidate[], currency: string): Record<string, string>`. The result always holds all 12 keys `book_1_name` … `book_3_price`.

- [ ] **Step 1: Write the failing tests.**

`titles.test.ts`:
```ts
test("formats of one title normalise to the same string", () => {
  assert.equal(normaliseTitle("Hitler's War (Hardback)"), "hitlers war");
  assert.equal(normaliseTitle("HITLERS WAR – Paperback"), "hitlers war");
  assert.equal(normaliseTitle("Café Society [eBook]"), "cafe society");
  assert.equal(normaliseTitle("The Road - Audiobook"), "the road");
});
test("& and 'and' match; inner format words are kept", () => {
  assert.equal(normaliseTitle("War & Peace"), normaliseTitle("War and Peace"));
  assert.equal(normaliseTitle("Paperback Writer"), "paperback writer");
});
test("blank stays blank", () => assert.equal(normaliseTitle("  "), ""));
```

`slots.test.ts` (with a helper `b(id, name, skus = [])` building a `BookCandidate`):
```ts
const owned = (o: Partial<{ ids: number[]; skus: string[]; titles: string[] }>): OwnedBooks => ({
  productIds: new Set(o.ids ?? []), skus: new Set(o.skus ?? []), titles: new Set(o.titles ?? []) });
test("owned by id, by SKU (case-insensitive), or by normalised title", () => {
  assert.ok(isOwned(b(1, "A"), owned({ ids: [1] })));
  assert.ok(isOwned(b(2, "B", ["BK-2"]), owned({ skus: ["bk-2"] })));
  assert.ok(isOwned(b(3, "Hitler's War - Paperback"), owned({ titles: ["hitlers war"] })));
  assert.ok(!isOwned(b(4, ""), owned({ titles: [""] })));
});
test("fill order: unowned picks, unowned best-sellers, owned picks", () => {
  const r = fillBookSlots([b(1, "A"), b(2, "B")], [b(9, "Z"), b(8, "Y")], owned({ ids: [1] }));
  assert.deepEqual(r.map((s) => [s.book.id, s.reason]), [[2, "pick"], [9, "best-seller"], [8, "best-seller"]]);
});
test("owned picks fill only when nothing unowned is left", () => {
  const r = fillBookSlots([b(1, "A"), b(2, "B"), b(3, "C")], [b(1, "A")], owned({ ids: [1, 2] }));
  assert.deepEqual(r.map((s) => [s.book.id, s.reason]), [[3, "pick"], [1, "owned-pick"], [2, "owned-pick"]]);
});
test("never the same product or the same title twice", () => {
  const r = fillBookSlots([b(1, "Dune (Hardback)")], [b(1, "Dune (Hardback)"), b(2, "Dune - Paperback"), b(3, "Emma")], NOTHING_OWNED);
  assert.deepEqual(r.map((s) => s.book.id), [1, 3]);
});
test("a tiny catalogue gives fewer slots, not repeats", () => {
  assert.equal(fillBookSlots([b(1, "A")], [], NOTHING_OWNED).length, 1);
});
```

`vars.test.ts`:
```ts
test("names are escaped exactly once through renderTemplate", () => {
  const v = bookVars([{ ...b(1, 'Tom & Jerry <"Deluxe">'), price: "12.5", imageUrl: "https://c/x.jpg?a=1&b=2", permalink: "https://s/p/tj" }], "GBP");
  assert.equal(v.book_1_name, "Tom &amp; Jerry &lt;&quot;Deluxe&quot;&gt;");
  const html = renderTemplate("<p>{book_1_name}</p><img src=\"{book_1_image}\">", v);
  assert.ok(html.includes("Tom &amp; Jerry"));
  assert.ok(!html.includes("&amp;amp;"));
  assert.ok(html.includes("x.jpg?a=1&amp;b=2"));
  assert.ok(v.book_1_price.includes("12.50"));
});
test("missing slots are empty strings, never left as tokens", () => {
  const v = bookVars([b(1, "A"), b(2, "B")], "GBP");
  assert.equal(Object.keys(v).length, 12);
  assert.equal(v.book_3_name, "");
  assert.equal(renderTemplate("[{book_3_name}]", v), "[]");
});
```

- [ ] **Step 2: Run them.** `node --import tsx --test src/lib/dynamic-newsletters/titles.test.ts src/lib/dynamic-newsletters/slots.test.ts src/lib/dynamic-newsletters/vars.test.ts`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `normaliseTitle`.** The tests don't fully pin the algorithm, so here it is:

```ts
const FORMAT = "hardback|hardcover|paperback|softcover|trade paperback|mass market paperback|ebook|e-book|kindle edition|kindle|audiobook|audio book|audio cd|large print|board book";
const TRAILING_FORMAT = new RegExp(`\\s*(?:[(\\[]\\s*(?:${FORMAT})(?:\\s+edition)?\\s*[)\\]]|[-–—:]\\s*(?:${FORMAT})(?:\\s+edition)?)\\s*$`, "i");
// lower-case → NFKD + strip \p{M} → drop TRAILING_FORMAT once → "&" → " and " →
// delete apostrophes ['’`] → every other non-[a-z0-9] → space → collapse spaces → trim
```

- [ ] **Step 4: Implement `slots.ts` and `vars.ts`.**
  - `fillBookSlots`: four passes in the fill order. Skip any product id or non-empty normalised title already used.
  - `bookVars`: `escapeHtml` from `@/lib/html` on name, `imageUrl ?? ""` and `permalink ?? ""`. The price is `escapeHtml(formatPrice(price, currency))` when `price` is set, otherwise `""`.

- [ ] **Step 5: Run them.** Same command plus `node --import tsx --test src/lib/campaigns/commerce-mjml.test.ts`. Expected: PASS.

- [ ] **Step 6: Commit.** `git commit -m "feat(dynamic-newsletters): owned-book matching and slot filling"`

---

### Task 4: The books section and its token grid (client-safe MJML)

**Files:**
- Modify: `src/lib/campaigns/commerce-mjml.ts`. Change the signature to `productGridMjml(ps, o, kind: "products" | "books" = "products")`. The marker becomes `${KIND_ATTR}="${kind}"`.
- Create: `src/lib/dynamic-newsletters/books.ts`, `books.test.ts`

**Interfaces:**
- Consumes: `BOOK_SLOTS`, `MAX_BOOK_PICKS` and `BOOK_FIELDS` (Task 3).
- Produces in `books.ts`:
  - `BOOKS_KIND = "books"`.
  - `interface BookPicks { productIds: number[]; showPrices: boolean }`.
  - `booksSectionMjml(picks: CampaignProduct[], o: CommerceOpts): string` (the first 3 picks).
  - `booksTokenSectionMjml(o: CommerceOpts): string`.
  - `swapBooksSection(mjml: string, replacement: string): string`.
  - `hasBooksSection(mjml: string): boolean`.
  - `usesBookTokens(body: string): boolean`.
  - `sanitiseBookPicks(v: unknown): BookPicks | null`.

- [ ] **Step 1: Write the failing tests** in `books.test.ts`. `p(id, name)` builds a `CampaignProduct` with price `"10"` and an image and link.

```ts
const O = { brandColor: "#0f766e", currency: "GBP" };
test("the section shows the first 3 picks, marked as books", () => {
  const m = booksSectionMjml([1, 2, 3, 4, 5].map((i) => p(i, `Book ${i}`)), O);
  assert.equal((m.match(/<mj-column>/g) ?? []).length, 3);
  assert.ok(m.includes('data-roveki-kind="books"') && m.includes("Book 3") && !m.includes("Book 4"));
});
test("the token grid carries every slot's tokens", () => {
  const t = booksTokenSectionMjml(O);
  for (const s of [1, 2, 3]) assert.ok(t.includes(`{book_${s}_name}`) && t.includes(`src="{book_${s}_image}"`) && t.includes(`href="{book_${s}_url}"`) && t.includes(`{book_${s}_price}`));
  assert.ok(!booksTokenSectionMjml({ ...O, showPrices: false }).includes("_price}"));
});
test("swap replaces only the books section, wherever its attribute sits", () => {
  const src = `<mj-body><mj-section padding="16px 0" css-class="x" data-roveki-kind="books"><mj-column><mj-text>Old</mj-text></mj-column></mj-section><mj-section data-roveki-kind="products"><mj-column><mj-text>Keep</mj-text></mj-column></mj-section></mj-body>`;
  const out = swapBooksSection(src, "<mj-section>NEW</mj-section>");
  assert.ok(out.includes("NEW") && !out.includes("Old") && out.includes("Keep"));
  assert.equal(swapBooksSection("<mj-body></mj-body>", "X"), "<mj-body></mj-body>");
  assert.ok(hasBooksSection(src) && !hasBooksSection(out));
});
test("usesBookTokens", () => {
  assert.ok(usesBookTokens("<p>{book_2_url}</p>"));
  assert.ok(!usesBookTokens("<p>{first_name}</p>"));
});
test("sanitiseBookPicks keeps positive ints, de-duplicates in order, caps at 12", () => {
  assert.deepEqual(sanitiseBookPicks({ productIds: [3, 3, 0, -2, "7", 1.5, 9], showPrices: false }), { productIds: [3, 9], showPrices: false });
  assert.equal(sanitiseBookPicks({ productIds: [] }), null);
  assert.equal(sanitiseBookPicks(null), null);
  assert.equal(sanitiseBookPicks({ productIds: Array.from({ length: 20 }, (_, i) => i + 1) })!.productIds.length, 12);
  assert.equal(sanitiseBookPicks({ productIds: [1] })!.showPrices, true);
});
```

- [ ] **Step 2: Run it.** `node --import tsx --test src/lib/dynamic-newsletters/books.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `booksTokenSectionMjml` reuses `productGridMjml` with three token products: `name: "{book_N_name}"`, `imageUrl: "{book_N_image}"`, `permalink: "{book_N_url}"`, `price: "{book_N_price}"`, `regularPrice: null`, and kind `"books"`. `formatPrice` returns a non-numeric value unchanged, so the price token survives.
  - Swap: find the opening tag with `/<mj-section\b[^>]*\bdata-roveki-kind=(["'])books\1[^>]*>/`, then the first `</mj-section>` after it. `mj-section` never nests inside `mj-section`, so that is its close.
  - `usesBookTokens` matches `/\{book_[1-9]\d*_(?:name|image|url|price)\}/`.
  - Verified on 2026-11-30 with mjml-browser 4.18.0: compiling keeps `src="{book_1_image}"` and `href="{book_1_url}"` byte-for-byte.

- [ ] **Step 4: Run it.** Same command plus `node --import tsx --test src/lib/campaigns/commerce-mjml.test.ts`. Expected: PASS. The products grid is unchanged.

- [ ] **Step 5: Commit.** `git commit -m "feat(dynamic-newsletters): books section and token grid"`

---

### Task 5: Candidates, ownership and each reader's books (DB)

**Files:**
- Create: `src/lib/dynamic-newsletters/candidates.ts`, `ownership.ts`, `context.ts`, `context.test.ts`

**Interfaces:**
- Consumes: `productCardColumns`, `toCampaignProduct` and `PUBLISHED_STATUSES` (Task 2). `normaliseTitle`, `fillBookSlots`, `NOTHING_OWNED`, `BookCandidate` and `OwnedBooks` (Task 3). `BookPicks` and `usesBookTokens` (Task 4). `bookVars` (Task 3). `getDynamicNewsletterSettings` (Task 1). Also `isPluginEnabled` (`@/lib/plugins`), `storeCurrency` (`@/lib/analytics/queries`) and `normalizeEmail` (`@/lib/auth/users`).
- Produces:
  - In `candidates.ts`:
    - `BEST_SELLER_POOL = 50`.
    - `loadPickCandidates(ids: number[], shopLinkPattern: string): Promise<BookCandidate[]>` returns rows in the order given, published only.
    - `loadBestSellers(o: { fillCategoryIds: number[]; shopLinkPattern: string; limit?: number }): Promise<BookCandidate[]>`.
  - In `ownership.ts`:
    - `NOT_OWNED_STATUSES = ["cancelled", "failed", "refunded", "draft", "checkout-draft", "trash"] as const`.
    - `loadOwnedBooks(customerKey: string): Promise<OwnedBooks>`.
    - `resolveCustomerKey(email: string): Promise<string>`.
  - In `context.ts`:
    - `interface BookContext { picks: BookCandidate[]; bestSellers: BookCandidate[]; ownershipOn: boolean; currency: string }`.
    - `loadBookContext(picks: BookPicks | null): Promise<BookContext>`.
    - `bookSlotsFor(ctx: BookContext, customerKey: string | null): Promise<{ slots: FilledSlot[]; skippedPicks: BookCandidate[]; hasOrders: boolean }>`.
    - `createBookRenderer(c: { body: string; bookPicks: BookPicks | null }): (customerKey: string | null) => Promise<Record<string, string>>`.
    - `checkReader(email: string, productIds: number[]): Promise<{ hasOrders: boolean; books: { id: number; name: string; reason: SlotReason }[]; skipped: { id: number; name: string }[] }>`. This is what the "Check a reader" route returns. It runs `resolveCustomerKey`, then `loadBookContext({ productIds, showPrices: true })`, then `bookSlotsFor`.

- [ ] **Step 1: Write the failing tests** in `context.test.ts`.

  Seed in `beforeEach`:
  - `woo_products` 1 `Hitler's War (Hardback)`, 2 `Hitler's War - Paperback`, 3 `Book C`, 4 `Book D` with raw `{"variants":[{"sku":"BK-D-PB"}]}`, 5 `Book E`, all `published`; 6 `Draft Book` with status `draft`; 7 `Gift card`, `published`.
  - `woo_categories` 10 "Books" (products 1–6) and 99 "Gifts" (product 7).

  Seed orders with a helper `order(id, email, status, items, raw?)`, which inserts into `woo_orders` (`email_normalized`, `status`, `date_created = now()`, `raw`) and `woo_order_items` (`product_id`, `name`, `sku`).

```ts
const R = "r@x.com";
test("an imported, unlinked order line counts as owned (by title)", async () => {
  await order(1, R, "pending", [{ productId: null, name: "Book C", sku: null }]);
  const ctx = await ctxs.loadBookContext({ productIds: [3, 4, 5], showPrices: true });
  const { slots } = await ctxs.bookSlotsFor(ctx, R);
  assert.deepEqual(slots.slice(0, 2).map((s) => s.book.id), [4, 5]);
  assert.ok(!slots.some((s) => s.book.id === 3 && s.reason === "pick"));
});
test("buying the hardback makes the separate paperback owned", async () => {
  await order(1, R, "completed", [{ productId: 1, name: "Hitler's War (Hardback)", sku: null }]);
  const { slots, skippedPicks } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [2, 4], showPrices: true }), R);
  assert.equal(slots[0].book.id, 4);
  assert.deepEqual(skippedPicks.map((b) => b.id), [2]);
});
test("an unlinked line matches by variant SKU", async () => {
  await order(1, R, "on-hold", [{ productId: null, name: "Something else", sku: "bk-d-pb" }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [4, 5], showPrices: true }), R);
  assert.equal(slots[0].book.id, 5);
});
test("Medusa product_title in the order raw counts", async () => {
  await order(1, R, "completed", [{ productId: null, name: "Variant 1", sku: null }], { items: [{ product_title: "Book E" }] });
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [5, 4], showPrices: true }), R);
  assert.equal(slots[0].book.id, 4);
});
test("cancelled, failed and refunded orders don't count", async () => {
  await order(1, R, "cancelled", [{ productId: 3, name: "Book C", sku: null }]);
  await order(2, R, "refunded", [{ productId: 3, name: "Book C", sku: null }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [3], showPrices: true }), R);
  assert.deepEqual([slots[0].book.id, slots[0].reason], [3, "pick"]);
});
test("orders under a merged-away email count for the surviving key", async () => {
  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ('old@x.com', $1)`, [R]);
  await order(1, "old@x.com", "completed", [{ productId: 3, name: "Book C", sku: null }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [3, 4], showPrices: true }), R);
  assert.equal(slots[0].book.id, 4);
  assert.equal(await own.resolveCustomerKey(" OLD@x.com "), R);
});
test("a pick that is no longer published is skipped", async () => {
  const ctx = await ctxs.loadBookContext({ productIds: [6, 4], showPrices: true });
  assert.deepEqual(ctx.picks.map((b) => b.id), [4]);
});
test("best-sellers rank by recent buyers and respect fill categories", async () => {
  for (let i = 0; i < 3; i++) await order(10 + i, `b${i}@x.com`, "completed", [{ productId: 7, name: "Gift card", sku: null }]);
  await order(20, "c@x.com", "completed", [{ productId: 5, name: "Book E", sku: null }]);
  const settings = await import("@/lib/settings");
  assert.equal((await ctxs.loadBookContext(null)).bestSellers[0].id, 7);
  await settings.saveDynamicNewsletterSettings({ fillCategoryIds: [10] });
  const ctx = await ctxs.loadBookContext(null);
  assert.equal(ctx.bestSellers[0].id, 5);
  assert.ok(!ctx.bestSellers.some((b) => b.id === 7));
});
test("with the plugin off every reader gets the first picks", async () => {
  const settings = await import("@/lib/settings");
  await settings.setPluginEnabled("dynamic-newsletters", false);
  await order(1, R, "completed", [{ productId: 3, name: "Book C", sku: null }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [3, 4], showPrices: true }), R);
  assert.deepEqual([slots[0].book.id, slots[0].reason], [3, "pick"]);
});
test("the renderer returns nothing for a body without book tokens, and fills from best-sellers without picks", async () => {
  assert.deepEqual(await ctxs.createBookRenderer({ body: "<p>{first_name}</p>", bookPicks: null })(R), {});
  const v = await ctxs.createBookRenderer({ body: "<p>{book_1_name}</p>", bookPicks: null })(R);
  assert.notEqual(v.book_1_name, "");
});
test("checkReader resolves the typed email and explains the picks", async () => {
  await order(1, R, "completed", [{ productId: 3, name: "Book C", sku: null }]);
  const r = await ctxs.checkReader(" R@X.com ", [3, 4]);
  assert.equal(r.hasOrders, true);
  assert.deepEqual([r.books[0].id, r.books[0].reason], [4, "pick"]);
  assert.deepEqual(r.skipped.map((b) => b.id), [3]);
  const stranger = await ctxs.checkReader("nobody@x.com", [3, 4]);
  assert.equal(stranger.hasOrders, false);
  assert.equal(stranger.books[0].id, 3);
});
```
  Enable the plugin in `beforeEach` with `setPluginEnabled("dynamic-newsletters", true)`.

- [ ] **Step 2: Run it.** `node --import tsx --test src/lib/dynamic-newsletters/context.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `candidates.ts`.**
  - SKUs per product: `array_remove(array_prepend(p.sku, coalesce((SELECT array_agg(v->>'sku') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.raw->'variants') = 'array' THEN p.raw->'variants' ELSE '[]'::jsonb END) v), '{}')), NULL)`.
  - Best-sellers: published products, left-joined to linked order lines whose order status is not in `NOT_OWNED_STATUSES`.
  - Ranking: `count(DISTINCT email_normalized) FILTER (WHERE date_created >= now() - interval '90 days') DESC`, then all-time distinct buyers `DESC`, then `id DESC`.
  - Filter `EXISTS (SELECT 1 FROM woo_product_categories pc WHERE pc.product_id = p.id AND pc.category_id = ANY($n))` only when `fillCategoryIds` is non-empty. Limit `BEST_SELLER_POOL`.
  - Products with no sales are included, so the pool is never empty while anything is published.

- [ ] **Step 4: Implement `ownership.ts`.**
  - One query keyed by `o.email_normalized IN (SELECT $1 UNION SELECT old_key FROM customer_aliases WHERE new_key = $1)` and `coalesce(o.status, '') <> ALL($2)`, so it uses the `email_normalized` index and doesn't use `foldedCk`.
  - It returns `product_id`, `sku`, the line `name` and the linked `woo_products.name` per line, `UNION ALL` the `jsonb_array_elements(o.raw->'items')->>'product_title'` of the same orders.
  - Build the sets in JS: ids > 0, SKUs lower-cased and trimmed, and titles through `normaliseTitle` with blanks dropped.
  - `resolveCustomerKey`: `normalizeEmail(email)`, then `customer_aliases.new_key` for that `old_key` when there is one.

- [ ] **Step 5: Implement `context.ts`.**
  - `loadBookContext` reads settings, plugin state and `storeCurrency()` in parallel.
  - `bookSlotsFor` uses `NOTHING_OWNED` when `!ctx.ownershipOn` or the key is null. `skippedPicks` lists the picks that were owned and passed over. `hasOrders` is true when any owned set is non-empty.
  - `createBookRenderer` returns `async () => ({})` when `!usesBookTokens(body)`. Otherwise it memoises one `loadBookContext(bookPicks)` promise and returns `bookVars(slots.map((s) => s.book), ctx.currency)`.

- [ ] **Step 6: Run it.** Same command. Expected: PASS.

- [ ] **Step 7: Commit.** `git commit -m "feat(dynamic-newsletters): candidates, ownership and per-reader books"`

---

### Task 6: Picks saved with the campaign, used at send, test send and wizard preview

**Files:**
- Modify: `src/db/schema/campaigns.ts`. Add `bookPicks: jsonb().$type<BookPicks | null>()` after `designDoc`, with a doc comment.
- Create: `drizzle/0113_campaign_book_picks.sql` and its meta, via `pnpm db:generate --name campaign_book_picks`. Expected SQL: `ALTER TABLE "campaigns" ADD COLUMN "book_picks" jsonb;`
- Modify: `src/lib/campaigns/store.ts`. Add `bookPicks?: BookPicks | null` to `CampaignInput`. `updateDraft` writes `sanitiseBookPicks(patch.bookPicks)` when it is not `undefined`. `duplicateCampaign` copies `bookPicks` for both copy and resend, through the same follow-up `updateDraft` that copies `designDoc`.
- Modify: `src/lib/campaigns/engine.ts`. Export `renderCampaignContent(campaign: Campaign, key: string, variant: "a" | "b" | null | undefined, bookVarsFor: (key: string | null) => Promise<Record<string, string>>): Promise<{ subject: string; body: string }>`, holding today's `renderContent` body with `vars = { ...(await buildTemplateVars(key)), ...(await bookVarsFor(key)) }`. `defaultDeps` creates `createBookRenderer(campaign)` once and calls it.
- Modify: `src/app/api/campaigns/[id]/test/route.ts`. Merge `await createBookRenderer(campaign)(null)` into `vars`.
- Modify: `src/app/campaigns/[id]/build/page.tsx` and `src/components/campaigns/campaign-builder/index.tsx`. The page passes `bookPreviewVars={await createBookRenderer(campaign)(null)}`. The builder sets `previewVars = { ...(bookPreviewVars ?? {}), ...(realContact?.vars ?? SAMPLES[sampleIdx].vars) }`.
- Test: `src/lib/campaigns/book-picks.test.ts`

**Interfaces:**
- Consumes: `BookPicks` and `sanitiseBookPicks` (Task 4), and `createBookRenderer` (Task 5).
- Produces: `Campaign.bookPicks: BookPicks | null` and `CampaignInput.bookPicks` for Task 7's PATCH.

- [ ] **Step 1: Write the failing tests** in `book-picks.test.ts`.
  - Use the DB harness and seed a user like `store.characterization.test.ts`.
  - Seed products 4 `Book D` and 5 `Book E` (published), and one `completed` order for `r@x.com` with a line for product 4. Use the same INSERTs as Task 5's `order` helper.
  - Enable the plugin with `setPluginEnabled("dynamic-newsletters", true)`.

```ts
test("updateDraft sanitises and saves the picks; null clears them", async () => {
  const id = await store.createCampaign({ name: "N", channel: "email", segmentId: null, body: "" }, userId);
  await store.updateDraft(id, { bookPicks: { productIds: [4, 4, 5], showPrices: false } });
  assert.deepEqual((await store.getCampaign(id))!.bookPicks, { productIds: [4, 5], showPrices: false });
  await store.updateDraft(id, { bookPicks: null });
  assert.equal((await store.getCampaign(id))!.bookPicks, null);
});
test("duplicating keeps the picks", async () => {
  const id = await store.createCampaign({ name: "N", channel: "email", segmentId: null, body: "<p>{book_1_name}</p>" }, userId);
  await store.updateDraft(id, { bookPicks: { productIds: [4], showPrices: true } });
  const copy = await store.duplicateCampaign(id, userId, {});
  assert.deepEqual((await store.getCampaign((copy as { id: number }).id))!.bookPicks, { productIds: [4], showPrices: true });
});
test("each recipient's body gets their own books, and no token is left", async () => {
  const id = await store.createCampaign({ name: "N", channel: "email", segmentId: null, subject: "S", body: "<p>{book_1_name}|{book_2_name}|{book_3_name}</p>" }, userId);
  await store.updateDraft(id, { bookPicks: { productIds: [4, 5], showPrices: true } });
  const c = (await store.getCampaign(id))!;
  const render = createBookRenderer(c);
  const mine = await engine.renderCampaignContent(c, "r@x.com", null, render);
  const other = await engine.renderCampaignContent(c, "new@x.com", null, render);
  assert.ok(mine.body.startsWith("<p>Book E|"));
  assert.ok(other.body.startsWith("<p>Book D|Book E|"));
  assert.ok(!/\{book_/.test(mine.body));
});
```

- [ ] **Step 2: Run it.** `node --import tsx --test src/lib/campaigns/book-picks.test.ts`. Expected: FAIL, because `bookPicks` and `renderCampaignContent` don't exist.

- [ ] **Step 3: Implement** the schema column, the migration (`pnpm db:generate --name campaign_book_picks`, then read the generated SQL: it must be the single `ADD COLUMN`), the store changes, the engine extraction, the test route and the builder preview vars.

- [ ] **Step 4: Run it.** Same command plus `node --import tsx --test src/lib/campaigns/engine.test.ts src/lib/campaigns/store.characterization.test.ts src/lib/test/ci-build-migrates.test.ts`, then `pnpm typecheck`. Expected: all PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(campaigns): save book picks and fill each reader's books at send"`

---

### Task 7: The designer block, its rail and "Check a reader"

**Files:**
- Modify: `src/components/campaigns/designer/product-picker.tsx`. Replace prop `multi: boolean` with `max: number`, where 1 means a single pick. The title is `max === 1 ? "Pick a product" : \`Pick products (up to ${max})\``, and the selection cap is `max`.
- Modify: `src/components/campaigns/designer/commerce-blocks.ts`:
  - `requestProducts(max: number, insert, cancel)`.
  - New options `booksBlock?: boolean`, `onBooksInserted?: (componentId: string, products: CampaignProduct[]) => void` and `onSecondBooksBlock?: () => void`.
  - When `booksBlock` is on, register block `"roveki-books"` with label "Books for this reader", title "Up to 12 books you choose. Each reader sees 3 they don't own yet.", and placeholder marker `data-roveki-pick="books"`. Add `{ id: "roveki-books", label: "Books for this reader" }` to `PRIMARY_BLOCKS` after Products. It's skipped automatically when not registered.
  - In `component:add` for kind `books`: if the wrapper already holds a `[data-roveki-kind="books"]` section, remove the new one and call `onSecondBooksBlock`. Otherwise call `requestProducts(MAX_BOOK_PICKS, …)` and replace the marker with `booksSectionMjml`.
- Create: `src/components/campaigns/designer/books-rail.tsx`, with two exports:
  - `BooksRail({ picks, showPrices, onMove(index: number, dir: -1 | 1), onRemove(index: number), onAdd(), onShowPricesChange(next: boolean) })`. An ordered list with up, down and remove buttons, where the last pick can't be removed (delete the block instead), plus "Add books…" while there are fewer than 12 and a "Show prices" `Switch`.
  - `CheckReader({ productIds })`. An email `Input` and a "Check" `Button` that POST to `/api/dynamic-newsletters/check`. It lists the 3 books with their reason ("Your pick", "Best-seller", "Already owns it, nothing else left") and one line naming skipped picks: "Owns {names}, so these were skipped." With no orders, it says "No orders on record for this email, so they'd get your first picks."
- Modify: `src/components/campaigns/designer/settings-rail.tsx`. `SelectedBlock.kind` gains `"books"`, and that kind renders `BooksRail` plus `CheckReader`. New props are passed through.
- Modify: `src/components/campaigns/campaign-designer.tsx`:
  - New prop `bookBlock?: { enabled: boolean; picks: CampaignProduct[]; showPrices: boolean }`, with state seeded from it.
  - `ownBlockAncestor` also recognises `"books"`.
  - `savedHtml()` gets `runCommand("mjml-code")`. When `hasBooksSection`, it compiles `runCommand("mjml-code-to-html", { mjml: swapBooksSection(mjml, booksTokenSectionMjml(commerceOpts(books.showPrices))) })`, then `injectEmailHead`.
  - `save()` and `sendTest()` use `savedHtml()`. Preview and "Save as template" keep `currentHtml()`, so they show the first 3 picks.
  - `patchBody` adds `bookPicks` only when `bookBlock !== undefined`: `{ productIds, showPrices }` if the canvas has a books section, otherwise `null`.
  - Every rail change rebuilds the section with `booksSectionMjml(picks.slice(0, 3), …)`.
- Modify: `src/app/campaigns/[id]/design/page.tsx`. Pass `bookBlock={{ enabled: await isPluginEnabled("dynamic-newsletters"), picks: await loadPickCandidates(campaign.bookPicks?.productIds ?? [], (await getDynamicNewsletterSettings()).shopLinkPattern), showPrices: campaign.bookPicks?.showPrices ?? true }}`. Gather these in the page's existing `Promise.all`.
- Create: `src/app/api/dynamic-newsletters/check/route.ts`:
  - `POST`, with `requireRole(...ROLE_SETS.salesUp)` and `guardPlugin("dynamic-newsletters")`.
  - zod `{ email: z.string().email().max(320), productIds: z.array(z.number().int().positive()).max(MAX_BOOK_PICKS) }`.
  - It returns `checkReader(email, productIds)` (Task 5).
  - Read-only: no audit and no write.
- Modify: `src/lib/test/route-auth-matrix.snapshot.json` (regenerated).

**Interfaces:**
- Consumes: Tasks 3–6 as named above.
- Produces: the end-to-end feature.

- [ ] **Step 1: Write the failing rail-helper tests** in `src/lib/dynamic-newsletters/rail.test.ts`. The route itself is thin over `checkReader` (tested in Task 5), and the repo has no session-backed route tests.

```ts
test("movePick moves within bounds and leaves the input alone", () => {
  const list = ["a", "b", "c"];
  assert.deepEqual(movePick(list, 2, -1), ["a", "c", "b"]);
  assert.deepEqual(movePick(list, 0, -1), ["a", "b", "c"]);
  assert.deepEqual(movePick(list, 2, 1), ["a", "b", "c"]);
  assert.deepEqual(list, ["a", "b", "c"]);
});
test("every slot reason has a label", () => {
  assert.deepEqual(Object.keys(REASON_LABEL).sort(), ["best-seller", "owned-best-seller", "owned-pick", "pick"]);
  assert.equal(REASON_LABEL.pick, "Your pick");
});
```
  Run `node --import tsx --test src/lib/dynamic-newsletters/rail.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 2: Implement.**
  - Create `src/lib/dynamic-newsletters/rail.ts` with `movePick<T>(list: T[], index: number, dir: -1 | 1): T[]` and `REASON_LABEL: Record<SlotReason, string>`. The labels are `"Your pick"`, `"Best-seller"`, `"Already owns it, nothing else left"` and `"Best-seller they own, nothing else left"`.
  - Then build the picker, blocks, rail, designer, page and route listed above. The route body is `NextResponse.json(await checkReader(email, productIds))`.
  - Run the rail test again. Expected: PASS.

- [ ] **Step 3: Static checks.** Regenerate the auth matrix, then run `node --import tsx --test src/lib/test/plugin-gate-manifest.test.ts src/lib/test/route-auth-matrix.test.ts src/lib/test/ui-standard.test.ts src/lib/campaigns/designer-copy.test.ts`, `pnpm typecheck`, and `pnpm lint` on the changed files. Expected: all PASS. The matrix diff adds exactly `POST /api/dynamic-newsletters/check` at sales.

- [ ] **Step 4: Check in the browser.** Use the local dev server (`.claude/launch.json`, else `pnpm dev`) and the seeded dev database.
  1. Turn the plugin on in Super Admin → Plugins.
  2. Open a draft email campaign → Design email. Confirm the "Books for this reader" tile is shown.
  3. Drop the tile, then pick 5 books. Expected: the canvas shows 3, and the rail lists 5.
  4. Move the 4th book up, then remove one. Expected: the canvas follows each change.
  5. Drop a second books tile. Expected: it's refused with a toast.
  6. Check a reader with a customer email that has orders. Expected: books and reasons are listed.
  7. Save. Then check the stored `body` with `GET /api/campaigns/<id>` in the page. Expected: it contains `{book_1_name}`, and `bookPicks.productIds` is in rail order.
  8. Preview. Expected: the first 3 picks.
  9. Turn the plugin off and reopen. Expected: there's no tile, the canvas still shows the section, and saving keeps the tokens.
  10. Expected: no console errors throughout.

- [ ] **Step 5: Commit.** `git commit -m "feat(dynamic-newsletters): designer block, picks rail and Check a reader"`

---

### Task 8: Version, "What's new" and full verification

**Files:**
- Modify: `package.json` to set `"version": "0.5.313"`.
- Modify: `src/lib/changelog/entries-0.5.ts`. Add a new top entry `{ version: "0.5.313", date: "2026-11-30", title: "Newsletters that skip books a reader already owns", changes: [...] }`. It has three plain-English lines:
  - The new plugin and block.
  - How the 3 books are chosen.
  - The Medusa shop link setting.

- [ ] **Step 1: Bump and write the entry.**
- [ ] **Step 2: Full verification.** Run `pnpm typecheck`, `pnpm test > <workspace>/suite.log 2>&1; tail -20 <workspace>/suite.log`, and `pnpm build`. Expected: typecheck clean, the `ℹ fail 0` line in the suite, and a successful build.
- [ ] **Step 3: Commit.** `git commit -m "chore: dynamic newsletters (0.5.313)"`
