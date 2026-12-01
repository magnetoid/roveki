# Dynamic newsletters: design

**Date:** 2026-11-30 · **Status:** draft for approval · **Plugin id:** `dynamic-newsletters`

## Why

The shop sends the same newsletter to every subscriber, so people keep being offered books they already
own. A dynamic newsletter knows which books each reader has bought and shows them other books instead.

This is the first of several marketing features from the same list: remarketing, segment emails,
personalised popups and best send time. The user asked that **each one be its own plugin**, switched on and
off in Super Admin → Plugins (ADR 0014).

## What it does

- **A new email block, "Books for this reader".** It sits in the campaign designer's rail next to "Products"
  and appears only while the plugin is on. Its settings rail shows the picks, which can be added, removed
  and reordered.
- **The author picks the books.** In the block, the author chooses up to 12 books from the store catalogue,
  in order, for example this month's releases.
- **Each reader gets 3 books.** At send time each recipient's email shows 3 books, filled in this order:
  1. the author's picks the reader doesn't own, in the author's order;
  2. then best-sellers the reader doesn't own;
  3. then, only if the catalogue is too small for 3, the author's picks they do own.

  A slot is never left empty. A reader with no orders sees the first 3 picks.
- **What "owned" means.** A book is owned if it was in any order Roveki has for that customer whose status
  is not `cancelled`, `failed`, `refunded` or `draft`. That includes the historical orders imported into
  Medusa. *(My call.)*
  - **Why not the analytics paid list.** The Medusa sync maps an imported order with no captured payment
    or fulfilment to `pending`, an authorised-only one to `on-hold`, and a partly refunded one to
    `partially-refunded`. None of those are in the analytics paid list, so using it would silently drop
    history.
  - **Owning is not revenue.** A book in an old pending order was still bought. The analytics paid list is
    not changed.

  A candidate book counts as owned when any of the reader's order lines matches it:
  1. **by product id**, when the line is linked to a product;
  2. **by SKU**, compared against the candidate's variant SKUs. Those are read from `raw`, because the
     mirror's product `sku` is null for multi-variant products;
  3. **by title**, for every line, linked or not. A line's titles are its `product_title` when Medusa's
     `raw` has it, its `title`, and for a linked line also the linked product's name. Titles are compared
     after normalising: case, punctuation and extra spaces are ignored, and a trailing format label from a
     fixed list (hardback, hardcover, paperback, ebook, audiobook and the like), in brackets or after a
     dash, is dropped. *(My call on the label list.)*

  Step 3 applies to every line because **a book bought in one format counts as owned in every format**
  (decided by the user). Someone who bought the hardback is not offered the paperback when it is listed as
  a separate product. Formats that are variants of one product are already one book by step 1. The cost:
  two different books with exactly the same title count as one, so a reader could miss the second. That
  is rare and accepted.

  Lines imported without a product link are why steps 2 and 3 exist. Today `customer_product_stats`
  drops them (`product_id > 0`), so ownership is its own query, not a read of that table.
- **Only the books the author chooses, or best-sellers from chosen categories.** The plugin's config page has
  an optional **"Fill gaps from these categories"** list. When it is set, the best-seller fallback only uses
  products in those categories, so gift cards or merchandise never fill a slot. When it is empty, every
  published product qualifies. Picks are never filtered: the author chose them. *(My call.)*
- **What the email looks like.** Each book is drawn exactly like the existing product grid: image, title,
  price, and a "Shop now" button linking to the book's shop page. Links get the usual send-time click
  tracking.
- **Preview.** The designer canvas, the builder's preview and "test to me" all show the first 3 picks,
  which is what a reader with no orders gets. Today's test send emails the signed-in staff member and fills
  only sample values, and that stays as it is.

  To check the result for a real person, the block's settings rail has a **"Check a reader"** field: type a
  customer's email and it lists the 3 books that reader would get and why ("owns Book A, so Book D
  instead"). It uses the same function a real send uses. *(My call.)*
- **Where the block appears.** Only in the campaign designer. The same designer component also serves
  Settings → Templates and automation steps, and the block is not registered there, because its picks
  belong to a campaign.
  - **Saving a campaign as a template** saves the books section as a fixed grid of the first 3 picks, so a
    template never carries book tokens.
  - **Tokens without picks.** If a body ever contains book tokens with no picks behind it, the send fills
    every slot from best-sellers the reader doesn't own, so a slot is never empty. *(My call.)*

## Decided by the user

- **Picks minus owned.** The other option was automatic per-reader recommendations ("readers of X also
  bought…"); it is deferred and could later fill the best-seller fallback slot instead.
- **The source is Medusa.** The catalogue and orders come from the Medusa store, and the old orders were
  imported into Medusa, so Medusa's order history is the whole history. The feature also works on a
  WooCommerce store, because both stores land in the same `woo_*` mirror tables. Ownership uses its own
  status rule (above), so status naming differences between the two stores don't matter.
- **It is a plugin.** Registered in `src/lib/plugins.ts`, `defaultEnabled: false` (a new feature is
  opt-in), with a config page at `/admin/plugins/dynamic-newsletters`.
- **Formats are the same book.** Owning a title in one format means owning it in all of them, even when
  the formats are separate products (see "What owned means").

## Constraints

- **Read-only towards the store.** Nothing is written to Medusa or WooCommerce. Products, orders and images
  come from the local mirror; the Medusa sync may only ask for more fields on its existing GET calls.
- **Roveki campaigns only.** Omnisend is pull-only, so newsletters sent from Omnisend can't be
  personalised. The feature applies to email campaigns sent from Roveki. It does not apply to SMS or
  WhatsApp, and in v1 not to automation emails.
- **Behaviour when the plugin is off.** The block disappears from the designer, and its config page and API
  are blocked. A campaign that already contains the block still sends, but every reader gets the first 3
  picks (graceful-off, never a broken email).
- **One store connected at a time** (charter). Medusa ids are allocated from 1 in the same tables
  WooCommerce uses, so Roveki must not hold WooCommerce data while Medusa is connected. That is outside
  this feature, but "owned" is only right when the mirror holds one store's data.
- **Sending is unaffected.** Consent, A/B, batching, pacing and cancel all stay as they are. The only cost
  per recipient is one indexed lookup of that reader's owned books among the candidates; the send loop
  already pauses 600 ms between emails.

## What has to change

1. **Medusa products need an image and a link.**
   - The product sync asks Medusa for `thumbnail` and `images` too.
   - A book's link is built from the plugin's **shop link pattern** setting, e.g.
     `https://shop.example.com/products/{handle}`, because Medusa gives a handle, not a page URL.
   - The designer's product search also lists Medusa products: status `published` as well as `publish`,
     image from `thumbnail` or `images[0].url`, link from the pattern. Woo products keep `permalink` and
     `images[0].src`.
2. **The block.**
   - A designer block whose MJML is the existing product grid for the first 3 picks, marked
     `data-roveki-kind="books"`.
   - When the design is compiled for saving, that section is swapped for the same grid built from
     placeholder tokens: `{book_1_name}`, `{book_1_image}`, `{book_1_url}`, `{book_1_price}`, and the same
     for slots 2 and 3.
   - The saved `body` therefore contains tokens, and the canvas keeps the real picks. The picks themselves
     are saved with the campaign.
3. **The send-time fill.**
   - When a campaign has picks, the campaign engine's `renderContent` adds the `book_N_*` variables for
     each recipient.
   - Values are HTML-escaped by this code, because `renderTemplate` inserts them as they are.
   - The candidate books are worked out once per campaign batch: the picks' product data and the
     best-seller list. Best-sellers are the published products, optionally limited to the fill
     categories, with the most distinct buyers in the last 90 days, from the mirror, because Medusa
     reports no sales counts.
   - If the imported orders carry their import date instead of the original date, the 90-day window
     simply leans on recent orders. That is acceptable for a fallback.
   - Per recipient, only that reader's owned candidates are looked up.
4. **The plugin.**
   - The registry entry, and the config page with the shop link pattern and the fill categories.
   - Gates on the block, the page and the API.
   - The "Check a reader" endpoint, and a "What's new" entry.

## Approaches considered (how the per-reader books get into the email)

- **A. Token slots filled at send time (chosen).** The designer saves the books section as the normal product
  grid with `{book_N_*}` tokens. Sending already fills `{first_name}`-style tokens per recipient, so this
  adds variables, not a new rendering path, and the email looks exactly like the designer's grid. The cost
  is a fixed 3 slots, which is why a slot is never left empty.
- **B. Replace a marked region with server-built HTML.** This allows any number of books, but it needs a
  second hand-written, Outlook-safe email layout on the server that would drift from the designer's MJML
  output.
- **C. Compile MJML per recipient on the server.** This is the most flexible, but it adds the MJML compiler
  to the server and costs a compile for every email. Not worth it for 3 books.

## Non-goals (v1)

- Automatic recommendations ("also bought").
- More than one books block per email.
- Books blocks in automations.
- SMS and WhatsApp.
- Recording which books each recipient received.
- Matching books by ISBN or author. Between formats listed as separate products, the normalised title is
  the only link.

## Left to the builder

- Where the picks are stored. A column on `campaigns` or a small plugin-owned table, without
  `projectScope()`.
- Exact token names, and the shape of the settings-rail UI for reordering picks.
- How best-sellers are cached within a send.
- The test layout. Pure functions (slot filling, tokenising the section, link building, title
  normalising) should get unit tests. DB tests should prove that an imported, unlinked order line counts as
  owned, and that buying the hardback product makes a separate paperback product with the same title owned.
