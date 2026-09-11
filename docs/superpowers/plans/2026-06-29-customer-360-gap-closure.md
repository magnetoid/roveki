# Customer 360 Brief Gap-Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Execute phases in order (1 → 2 → 3 → 4); within a phase, tasks are numbered from 1.

**Goal:** Close the remaining ~10% of the Customer 360 brief across four independently-shippable phases — profile/order completeness, complaints & risk, owned-data engagement, and Omnisend campaign intelligence.

**Architecture:** Additive-only migrations on production Neon; each phase is a batch of TDD tasks, each ending in its own commit. Pure logic (engagement band, health adjustment, complaint warning) is unit-tested with the Node test runner; API routes follow the existing RBAC + audit pattern; UI extends existing customer panels. Source spec: `docs/superpowers/specs/2026-06-29-customer-360-gap-closure-design.md`.

**Tech Stack:** Next.js 16 (App Router), React 19, Drizzle ORM + Neon Postgres, Tailwind v4, Resend (notifications), Omnisend REST (read-only), Vercel Blob (documents).

## Global Constraints

- **Next.js 16 App Router** — `export const dynamic = "force-dynamic"`; route `params` is a Promise (`const key = decodeURIComponent((await params).key)`). Read `node_modules/next/dist/docs/` before writing any new route/page.
- **DB** via `getDb()` (Drizzle, await it) / `getClient()` (raw pg `.query<T>`) from `@/db`; columns camelCase→snake_case (`casing:"snake_case"`); money is `numeric(14,4)` returned as a **STRING**. Schema helpers `money()` / `days()` / `ts()`.
- **Migrations:** edit `src/db/schema.ts` → `pnpm db:generate` → confirm the SQL is **ADDITIVE only** (ADD COLUMN / CREATE TABLE; no DROP/ALTER COLUMN/NOT NULL) → `pnpm db:migrate`. `.env.local` targets **PRODUCTION Neon**.
- **Auth:** `requireUser()` / `requireRole("admin","sales")` from `@/lib/session` (throws `AuthError` with `.status`); audit every mutation via `audit({ userId, action, entity, entityId, detail })` from `@/lib/audit`.
- **Tests:** `pnpm test` (= `node --import tsx --test 'src/**/*.test.ts'`); single file `node --import tsx --test <path>`. Prefer pure functions; `import { test } from "node:test"; import assert from "node:assert/strict";`.
- **UI:** icons from `@/lib/icons/remix-shim` (confirm the `Ri*` name already exists in repo); primitives in `src/components/ui`; **base-ui Menu unreliable → plain-React dropdowns**; client panels use `"use client"` + `useTransition` + `useRouter().refresh()` + sonner toast.
- **Read-only integrations:** WooCommerce is strictly READ-ONLY (ADR 0007). Omnisend pushes never alter consent (ADR 0008); GET reads allowed, writes gated by `isOmnisendWriteEnabled`.
- **Commits:** one per task; commit body ends with `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. Secret-scan the staged diff before each commit.

---

## Phase 1 — Profile & Order Completeness

This phase adds: account-status override (badge + editor), shipping address from the latest order, order-line categories, shipping-collected in profitability, document types, two suggested tags, and a help-desk quick-action. One additive migration (`documents.type`). Order: migration first, then pure logic + tests, then API, then UI.

Verified facts the tasks rely on:
- `customer_profile.accountStatusOverride` ALREADY exists (schema.ts:476) — no migration for §3.
- `woo_orders.shipping` is `jsonb()` (schema.ts:128); `woo_orders.shipping_total` is `money()` → returns a STRING (schema.ts:121).
- `getCustomerProfile` builds `ProfileSummary` from a raw SQL SELECT (customer-profile.ts:198-211) that does NOT yet select `accountStatusOverride`.
- Test runner: `node --import tsx --test 'src/**/*.test.ts'` (package.json:21). Single file: `node --import tsx --test src/lib/x/y.test.ts`.
- `woo_categories` / `woo_product_categories` are populated by `src/lib/woo/sync.ts` and already queried in `src/lib/analytics/category-profile.ts`.

---

### Task 1: Migration — add `documents.type` column

**Files:**
- Modify `src/db/schema.ts` (documents table, lines 694-708)
- Create `drizzle/NNNN_*.sql` (generated)

**Interfaces:**
- Produces: `documents.type` column (text, nullable); `DocumentRow` now has `type: string | null`.

- [ ] **Step 1: Add the `type` column to the documents table.**
  In `src/db/schema.ts`, edit the `documents` table so the columns block reads (add the one new line after `contentType`):
  ```typescript
  export const documents = pgTable(
    "documents",
    {
      id: serial().primaryKey(),
      customerKey: text().notNull(),
      filename: text().notNull(),
      url: text().notNull(),
      pathname: text(), // blob pathname, for deletion
      size: integer(),
      contentType: text(),
      type: text(), // §18 document type: certificate | training_eligibility | prescriber | clinic | distributor_agreement | nda | business_plan | registration | pricing_agreement | quote | other
      uploadedBy: integer(),
      createdAt: ts().defaultNow(),
    },
    (t) => [index("documents_customer_idx").on(t.customerKey)],
  );
  ```

- [ ] **Step 2: Generate the migration SQL.**
  Run: `pnpm db:generate`

- [ ] **Step 3: Verify the generated SQL is ADDITIVE only.**
  Open the newest file in `drizzle/` (`drizzle/NNNN_*.sql`). Confirm it contains exactly:
  ```sql
  ALTER TABLE "documents" ADD COLUMN "type" text;
  ```
  There must be NO `DROP`, no `ALTER COLUMN`, no `NOT NULL`. If anything else appears, stop and fix the schema edit.

- [ ] **Step 4: Apply the migration to Neon.**
  Run: `pnpm db:migrate`
  Expected: migration applies with no error (`type` column added).

- [ ] **Step 5: Commit.**
  ```bash
  git add src/db/schema.ts drizzle/
  git commit -m "$(cat <<'EOF'
  feat(crm): add documents.type column (§18)

  Additive migration: ALTER TABLE documents ADD COLUMN type text.
  Nullable; values validated in the API layer (Task 5).

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 2: Constants — document types, account statuses, two new suggested tags (§13, §18, §3)

**Files:**
- Modify `src/lib/crm/constants.ts` (SUGGESTED_TAGS lines 33-51; append new constants at end)
- Create `src/lib/crm/constants.test.ts`

**Interfaces:**
- Produces: `DOCUMENT_TYPES` (array of `{value,label}`), `DOCUMENT_TYPE_VALUES` (`readonly string[]`), `documentTypeLabel(v)`, `ACCOUNT_STATUSES` (string array), `ACCOUNT_STATUS_VALUES` (`readonly string[]`); two new entries in `SUGGESTED_TAGS`.

- [ ] **Step 1: Write the failing test for the new constants.**
  Create `src/lib/crm/constants.test.ts`:
  ```typescript
  import { test } from "node:test";
  import assert from "node:assert/strict";
  import {
    SUGGESTED_TAGS,
    DOCUMENT_TYPES,
    DOCUMENT_TYPE_VALUES,
    documentTypeLabel,
    ACCOUNT_STATUSES,
    ACCOUNT_STATUS_VALUES,
  } from "./constants";

  test("SUGGESTED_TAGS includes the two new locality tags (§13)", () => {
    assert.ok((SUGGESTED_TAGS as readonly string[]).includes("Local to Nottingham"));
    assert.ok((SUGGESTED_TAGS as readonly string[]).includes("London clinic"));
  });

  test("DOCUMENT_TYPES covers every §18 value", () => {
    const expected = [
      "certificate", "training_eligibility", "prescriber", "clinic",
      "distributor_agreement", "nda", "business_plan", "registration",
      "pricing_agreement", "quote", "other",
    ];
    assert.deepEqual([...DOCUMENT_TYPE_VALUES].sort(), [...expected].sort());
    assert.equal(DOCUMENT_TYPES.length, expected.length);
  });

  test("documentTypeLabel maps known values and falls back to the raw value", () => {
    assert.equal(documentTypeLabel("training_eligibility"), "Training eligibility");
    assert.equal(documentTypeLabel("nope"), "nope");
  });

  test("ACCOUNT_STATUSES are the §3 manual override values (no 'Auto')", () => {
    assert.deepEqual(
      [...ACCOUNT_STATUS_VALUES],
      ["New", "Active", "VIP", "Reactivated", "At-Risk", "Churned"],
    );
    assert.equal(ACCOUNT_STATUSES, ACCOUNT_STATUS_VALUES);
  });
  ```

- [ ] **Step 2: Run the test — expect FAIL (constants not defined).**
  Run: `node --import tsx --test src/lib/crm/constants.test.ts`
  Expected: failures / import errors for `DOCUMENT_TYPES`, `ACCOUNT_STATUSES`, etc.

- [ ] **Step 3: Add the two suggested tags (§13).**
  In `src/lib/crm/constants.ts`, edit the `SUGGESTED_TAGS` array — add the two entries before the closing `] as const;` (after `"Distributor lead",`):
  ```typescript
    "Distributor lead",
    "Local to Nottingham",
    "London clinic",
  ] as const;
  ```

- [ ] **Step 4: Add the document-type and account-status constants.**
  Append to the END of `src/lib/crm/constants.ts`:
  ```typescript
  /** Document types (§18). value = stored, label = displayed. */
  export const DOCUMENT_TYPES = [
    { value: "certificate", label: "Certificate" },
    { value: "training_eligibility", label: "Training eligibility" },
    { value: "prescriber", label: "Prescriber" },
    { value: "clinic", label: "Clinic" },
    { value: "distributor_agreement", label: "Distributor agreement" },
    { value: "nda", label: "NDA" },
    { value: "business_plan", label: "Business plan" },
    { value: "registration", label: "Registration" },
    { value: "pricing_agreement", label: "Pricing agreement" },
    { value: "quote", label: "Quote" },
    { value: "other", label: "Other" },
  ] as const;
  export const DOCUMENT_TYPE_VALUES = DOCUMENT_TYPES.map((t) => t.value) as readonly string[];
  const documentTypeLabels = Object.fromEntries(DOCUMENT_TYPES.map((t) => [t.value, t.label]));
  export const documentTypeLabel = (v: string) => documentTypeLabels[v] ?? v;

  /** Account status manual override (§3). "Auto" in the UI clears the override
   * (stored as null) and the computed lifecycle/health is shown instead. */
  export const ACCOUNT_STATUSES = [
    "New",
    "Active",
    "VIP",
    "Reactivated",
    "At-Risk",
    "Churned",
  ] as const;
  export const ACCOUNT_STATUS_VALUES = ACCOUNT_STATUSES as readonly string[];
  ```

- [ ] **Step 5: Run the test — expect PASS.**
  Run: `node --import tsx --test src/lib/crm/constants.test.ts`
  Expected: all tests pass.

- [ ] **Step 6: Commit.**
  ```bash
  git add src/lib/crm/constants.ts src/lib/crm/constants.test.ts
  git commit -m "$(cat <<'EOF'
  feat(crm): document-type + account-status constants, locality tags (§3/§13/§18)

  Adds DOCUMENT_TYPES/labels, ACCOUNT_STATUSES override values, and the
  "Local to Nottingham" / "London clinic" suggested tags. Covered by a
  pure constants test.

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 3: Pure helper — normalise a Woo shipping JSONB into a ProfileContact-shaped address (§3)

The latest order's `woo_orders.shipping` JSONB has Woo's own keys (`address_1`, `address_2`, `postcode`, …) and is NOT camelCase-mapped by Drizzle (raw jsonb). This task builds a pure function to normalise it and fall back to `customer_contact`, so the page render stays trivial and testable.

**Files:**
- Create `src/lib/crm/shipping-address.ts`
- Create `src/lib/crm/shipping-address.test.ts`

**Interfaces:**
- Consumes: `ProfileContact` (from `./customer-profile`), a raw `unknown` shipping JSONB value.
- Produces: `resolveShippingAddress(shipping: unknown, fallback: ProfileContact | null): ProfileContact | null` and `formatAddressLine(c: ProfileContact | null): string`.

- [ ] **Step 1: Write the failing test.**
  Create `src/lib/crm/shipping-address.test.ts`:
  ```typescript
  import { test } from "node:test";
  import assert from "node:assert/strict";
  import { resolveShippingAddress, formatAddressLine } from "./shipping-address";
  import type { ProfileContact } from "./customer-profile";

  const fallback: ProfileContact = {
    phone: "0115 000", company: "Old Clinic", address1: "1 Old St",
    address2: null, city: "Nottingham", state: null, postcode: "NG1 1AA", country: "GB",
  };

  test("normalises a Woo shipping JSONB (snake_case keys) into ProfileContact shape", () => {
    const shipping = {
      company: "Bright Skin Clinic", address_1: "10 New Road", address_2: "Unit 4",
      city: "London", state: "", postcode: "EC1 2AB", country: "GB", phone: "020 7000",
    };
    const r = resolveShippingAddress(shipping, fallback)!;
    assert.equal(r.company, "Bright Skin Clinic");
    assert.equal(r.address1, "10 New Road");
    assert.equal(r.address2, "Unit 4");
    assert.equal(r.city, "London");
    assert.equal(r.postcode, "EC1 2AB");
    assert.equal(r.country, "GB");
    assert.equal(r.state, null); // empty string normalised to null
  });

  test("falls back to customer_contact when shipping is null/empty", () => {
    assert.equal(resolveShippingAddress(null, fallback), fallback);
    assert.equal(resolveShippingAddress({}, fallback), fallback);
    assert.equal(resolveShippingAddress({ address_1: "", city: "" }, fallback), fallback);
  });

  test("returns null when neither shipping nor fallback has anything", () => {
    assert.equal(resolveShippingAddress(null, null), null);
  });

  test("formatAddressLine joins present parts and skips blanks", () => {
    assert.equal(
      formatAddressLine({ phone: null, company: null, address1: "10 New Road", address2: null, city: "London", state: null, postcode: "EC1 2AB", country: "GB" }),
      "10 New Road, London EC1 2AB, GB",
    );
    assert.equal(formatAddressLine(null), "");
  });
  ```

- [ ] **Step 2: Run the test — expect FAIL (module not found).**
  Run: `node --import tsx --test src/lib/crm/shipping-address.test.ts`
  Expected: failure — cannot import `./shipping-address`.

- [ ] **Step 3: Implement the helper.**
  Create `src/lib/crm/shipping-address.ts`:
  ```typescript
  /** §3 — resolve the address shown on the profile: prefer the latest order's
   * shipping JSONB (Woo keys), fall back to the customer_contact row. Pure. */
  import type { ProfileContact } from "./customer-profile";

  const clean = (v: unknown): string | null => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t.length ? t : null;
  };

  function hasAny(c: ProfileContact | null): boolean {
    if (!c) return false;
    return Boolean(c.company || c.address1 || c.address2 || c.city || c.postcode || c.state || c.country);
  }

  /** Map a raw Woo shipping JSONB object (address_1, postcode, …) to ProfileContact. */
  export function resolveShippingAddress(
    shipping: unknown,
    fallback: ProfileContact | null,
  ): ProfileContact | null {
    if (shipping && typeof shipping === "object" && !Array.isArray(shipping)) {
      const s = shipping as Record<string, unknown>;
      const mapped: ProfileContact = {
        phone: clean(s.phone) ?? fallback?.phone ?? null,
        company: clean(s.company),
        address1: clean(s.address_1),
        address2: clean(s.address_2),
        city: clean(s.city),
        state: clean(s.state),
        postcode: clean(s.postcode),
        country: clean(s.country),
      };
      if (hasAny(mapped)) return mapped;
    }
    return hasAny(fallback) ? fallback : null;
  }

  /** Single-line address string for display / map link. */
  export function formatAddressLine(c: ProfileContact | null): string {
    if (!c) return "";
    return [
      c.address1,
      c.address2,
      [c.city, c.postcode].filter(Boolean).join(" "),
      c.state,
      c.country,
    ]
      .filter(Boolean)
      .join(", ");
  }
  ```

- [ ] **Step 4: Run the test — expect PASS.**
  Run: `node --import tsx --test src/lib/crm/shipping-address.test.ts`
  Expected: all 4 tests pass.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/crm/shipping-address.ts src/lib/crm/shipping-address.test.ts
  git commit -m "$(cat <<'EOF'
  feat(crm): pure shipping-address resolver with contact fallback (§3)

  resolveShippingAddress maps a Woo shipping JSONB (snake_case keys) to
  ProfileContact, falling back to customer_contact; formatAddressLine
  renders a one-line address. Fully unit-tested.

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 4: Profile data layer — accountStatusOverride, order-line category, shipping in profitability, latest-order shipping (§3/§4/§16)

First confirm the category bridge tables are populated; then extend the SQL + types in `getCustomerProfile`.

**Files:**
- Modify `src/lib/crm/customer-profile.ts`:
  - `ProfileSummary` (lines 9-41), `ProfileOrderLine` (lines 43-50), `ProfileProfitability` (lines 109-117)
  - summary SELECT (lines 199-211), order-items SELECT (lines 245-254) + item mapper (lines 256-260), profit SELECT (lines 313-323) + profitability object (lines 339-347)
  - add a `shipping` field to the order SELECT (lines 222-234) and to `ProfileOrder` (lines 52-69)

**Interfaces:**
- Consumes: `woo_product_categories`, `woo_categories` (bridge + names); `woo_orders.shipping_total`, `woo_orders.shipping`.
- Produces: `ProfileSummary.accountStatusOverride: string | null`; `ProfileOrderLine.category: string | null`; `ProfileOrder.shipping: unknown`; `ProfileProfitability.shippingCollected: number`.

- [ ] **Step 1: Verify the category bridge tables are populated (first-step check).**
  Run:
  ```bash
  node --import tsx -e "import('./src/db/index.ts').then(async ({ getClient }) => { const c = await getClient(); const a = await c.query('SELECT count(*)::int AS n FROM woo_categories'); const b = await c.query('SELECT count(*)::int AS n FROM woo_product_categories'); console.log('woo_categories', a.rows[0].n, 'woo_product_categories', b.rows[0].n); process.exit(0); }).catch(e => { console.error(e); process.exit(1); });"
  ```
  If both counts are > 0, proceed normally. If either is 0, note in the commit body that a category backfill is pending; the LEFT JOIN below yields blank categories (no crash), so still proceed.

- [ ] **Step 2: Add `accountStatusOverride` to ProfileSummary and its SELECT.**
  In `src/lib/crm/customer-profile.ts`, add to the `ProfileSummary` interface after `agreedPricing: string | null;` (line 40):
  ```typescript
    agreedPricing: string | null;
    accountStatusOverride: string | null;
  ```
  Then in the summary SELECT, change the `cp.agreed_pricing` line (line 203) to also select the override:
  ```typescript
              cp.customer_type AS "customerType", cp.whatsapp,
              cp.agreed_pricing AS "agreedPricing",
              cp.account_status_override AS "accountStatusOverride"
  ```

- [ ] **Step 3: Add `category` to ProfileOrderLine.**
  Edit the `ProfileOrderLine` interface (lines 43-50):
  ```typescript
  export interface ProfileOrderLine {
    productId: number | null;
    name: string | null;
    brand: string | null;
    quantity: number | null;
    total: string | null; // ex-VAT line total
    cost: string | null; // unit cost if known
    category: string | null; // §4 primary Woo category name (LEFT JOIN; null if none)
  }
  ```

- [ ] **Step 4: Add the category LEFT JOIN to the order-items query and carry it through the mapper.**
  Replace the order-items query (lines 236-254) — extend the row type and SQL, picking ONE category per product via a correlated `LIMIT 1` (the bridge is many-to-many; we render the first):
  ```typescript
    const { rows: orderItemRows } = await client.query<{
      orderId: number;
      productId: number | null;
      name: string | null;
      brand: string | null;
      quantity: number | null;
      total: string | null;
      cost: string | null;
      category: string | null;
    }>(
      `SELECT i.order_id AS "orderId", i.product_id AS "productId", i.name, p.brand,
              i.quantity, i.total, pc.cost,
              (SELECT wc.name FROM woo_product_categories wpc
                 JOIN woo_categories wc ON wc.id = wpc.category_id
                WHERE wpc.product_id = i.product_id
                ORDER BY wc.id LIMIT 1) AS category
       FROM woo_order_items i
       JOIN woo_orders o ON o.id = i.order_id
       LEFT JOIN product_cost pc ON pc.product_id = i.product_id
       LEFT JOIN woo_products p ON p.id = i.product_id
       WHERE o.email_normalized = $1
       ORDER BY i.order_id, i.id`,
      [customerKey],
    );
  ```
  Then in the items-by-order loop (line 258), include `category`:
  ```typescript
      arr.push({ productId: r.productId, name: r.name, brand: r.brand, quantity: r.quantity, total: r.total, cost: r.cost, category: r.category });
  ```

- [ ] **Step 5: Add `shipping` to ProfileOrder and the order SELECT.**
  In the `ProfileOrder` interface (lines 52-69) add after `createdVia`:
  ```typescript
    createdVia: string | null;
    shipping: unknown; // §3 raw Woo shipping JSONB of this order
  ```
  In the order SELECT, the row type is `Omit<ProfileOrder, "grossProfit" | "marginPct" | "items">` (line 222) so `shipping` is included automatically — add `o.shipping` to the column list by changing the `o.created_via` line (line 229):
  ```typescript
              o.coupon_codes AS "couponCodes", o.refunded_total AS "refundedTotal",
              o.created_via AS "createdVia", o.shipping
  ```

- [ ] **Step 6: Add `shippingCollected` to ProfileProfitability and the profit query.**
  Edit the `ProfileProfitability` interface (lines 109-117) — add after `netProfit`:
  ```typescript
    netProfit: number; // grossProfit - refundsTotal
    shippingCollected: number; // §16 sum of shipping_total over paid orders (revenue, NOT a cost)
  ```
  Add shipping to the profit aggregate query. Change the profit SELECT (lines 313-323) to also sum shipping; since `shipping_total` lives on `woo_orders` and the FROM joins items→orders, sum it DISTINCT per order via a separate correlated aggregate to avoid double-counting across lines. Add a new query right after `adjRows` (after line 329):
  ```typescript
    const { rows: shipRows } = await client.query<{ shipping_collected: string }>(
      `SELECT COALESCE(SUM(shipping_total), 0) AS shipping_collected
       FROM woo_orders WHERE email_normalized = $1 AND status IN ('completed','processing')`,
      [customerKey],
    );
  ```
  Then in the `profitability = { ... }` object (lines 339-347) add:
  ```typescript
        netProfit: grossProfit - refundsTotal,
        shippingCollected: Number(shipRows[0]?.shipping_collected ?? 0),
  ```

- [ ] **Step 7: Type-check the changes.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no errors introduced by `customer-profile.ts` (pre-existing unrelated errors, if any, are out of scope — confirm none reference this file).

- [ ] **Step 8: Run the full test suite (no regressions).**
  Run: `pnpm test`
  Expected: existing tests pass; the new constants + shipping-address tests pass.

- [ ] **Step 9: Commit.**
  ```bash
  git add src/lib/crm/customer-profile.ts
  git commit -m "$(cat <<'EOF'
  feat(crm): profile data — status override, line category, shipping (§3/§4/§16)

  - ProfileSummary.accountStatusOverride from customer_profile
  - ProfileOrderLine.category via woo_product_categories→woo_categories LEFT JOIN (first category, blank if none)
  - ProfileOrder.shipping (raw Woo JSONB of each order)
  - ProfileProfitability.shippingCollected = SUM(shipping_total) over paid orders (revenue, not a cost)

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 5: API — allow accountStatusOverride on profile PATCH; accept type on document upload (§3/§18)

**Files:**
- Modify `src/app/api/customers/[key]/profile/route.ts` (lines 14-26, audit at 34-40)
- Modify `src/app/api/customers/[key]/documents/route.ts` (POST body lines 23-55)

**Interfaces:**
- Consumes: `ACCOUNT_STATUS_VALUES`, `DOCUMENT_TYPE_VALUES` (Task 2).
- Produces: PATCH writes `customer_profile.account_status_override`; POST writes `documents.type`.

- [ ] **Step 1: Allow `accountStatusOverride` in the profile PATCH.**
  In `src/app/api/customers/[key]/profile/route.ts`, change the import (line 6):
  ```typescript
  import { CUSTOMER_TYPE_VALUES, ACCOUNT_STATUS_VALUES } from "@/lib/crm/constants";
  ```
  Add to the request body type (after `agreedPricing?: string | null;`, line 17):
  ```typescript
      agreedPricing?: string | null;
      accountStatusOverride?: string | null;
  ```
  Add the validated set after the `agreedPricing` line (line 26):
  ```typescript
    if ("agreedPricing" in b) set.agreedPricing = b.agreedPricing?.trim() || null;
    if ("accountStatusOverride" in b) {
      const v = b.accountStatusOverride?.trim() || null;
      set.accountStatusOverride = v && ACCOUNT_STATUS_VALUES.includes(v) ? v : null;
    }
  ```

- [ ] **Step 2: Emit the `customer.status` audit when only the status changed.**
  Still in the PATCH, replace the single `audit({ ... })` call (lines 34-40) with a conditional action so a status-only edit is auditable as `customer.status`:
  ```typescript
      const action = "accountStatusOverride" in b && Object.keys(b).length === 1
        ? "customer.status"
        : "customer.profile_update";
      await audit({
        userId: user.id,
        action,
        entity: "customer",
        entityId: customerKey,
        detail: set,
      });
  ```

- [ ] **Step 3: Accept and validate `type` on document upload.**
  In `src/app/api/customers/[key]/documents/route.ts`, add the import after line 8:
  ```typescript
  import { blobConfigured } from "@/lib/crm/documents";
  import { DOCUMENT_TYPE_VALUES } from "@/lib/crm/constants";
  ```
  Read + validate `type` after the file-size check (after line 30, before the `put(...)` call):
  ```typescript
      const typeRaw = form.get("type");
      const type = typeof typeRaw === "string" && DOCUMENT_TYPE_VALUES.includes(typeRaw) ? typeRaw : null;
  ```
  Add `type` to the insert values (in the `.values({ ... })` block, after `contentType: file.type || null,`, line 49):
  ```typescript
          contentType: file.type || null,
          type,
  ```
  Include it in the audit detail (line 54):
  ```typescript
      await audit({ userId: user.id, action: "document.upload", entity: "customer", entityId: customerKey, detail: { filename: file.name, type } });
  ```

- [ ] **Step 4: Type-check.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no new errors in either route file.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/app/api/customers/[key]/profile/route.ts src/app/api/customers/[key]/documents/route.ts
  git commit -m "$(cat <<'EOF'
  feat(crm): API accepts accountStatusOverride + document type (§3/§18)

  - PATCH /profile validates accountStatusOverride against ACCOUNT_STATUS_VALUES;
    status-only edits audit as customer.status.
  - POST /documents reads+validates `type` from FormData (DOCUMENT_TYPE_VALUES),
    persists it, and records it in the upload audit.

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 6: UI — account-status editor + badge in ProfileAttributes (§3)

**Files:**
- Modify `src/components/customers/profile-attributes.tsx` (props lines 12-24, body)
- Modify `src/app/customers/[key]/page.tsx` (ProfileAttributes render, lines 383-389)

**Interfaces:**
- Consumes: `ACCOUNT_STATUSES` (Task 2); `s.accountStatusOverride`, `s.lifecycleStage` (Task 4).
- Produces: PATCH `{ accountStatusOverride }`.

- [ ] **Step 1: Extend ProfileAttributes props + import.**
  In `src/components/customers/profile-attributes.tsx`, change the import (line 7):
  ```typescript
  import { CUSTOMER_TYPES, ACCOUNT_STATUSES } from "@/lib/crm/constants";
  ```
  Add two props to the function signature object (after `agreedPricing,` line 16 and its type after line 22):
  ```typescript
  export function ProfileAttributes({
    customerKey,
    customerType,
    whatsapp,
    agreedPricing,
    accountStatusOverride,
    computedStatus,
    canEdit,
  }: {
    customerKey: string;
    customerType: string | null;
    whatsapp: string | null;
    agreedPricing: string | null;
    accountStatusOverride: string | null;
    computedStatus: string | null;
    canEdit: boolean;
  }) {
  ```
  Add local state after the `type` state (line 26):
  ```typescript
    const [status, setStatus] = useState(accountStatusOverride ?? "");
  ```

- [ ] **Step 2: Render the status badge + editor.**
  In `profile-attributes.tsx`, insert this block as the FIRST child inside the top `<div className="flex flex-wrap items-center gap-3 text-sm">` (before the customer-type `{canEdit ? (` block at line 47):
  ```tsx
        {/* Account status (§3): manual override badge, else computed lifecycle */}
        <span
          className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium"
          title={accountStatusOverride ? "Manual status override" : "Computed status"}
        >
          {accountStatusOverride || computedStatus || "Unknown"}
        </span>
        {canEdit ? (
          <select
            value={status}
            disabled={pending}
            onChange={(e) => {
              setStatus(e.target.value);
              patch({ accountStatusOverride: e.target.value || null }, "Status updated");
            }}
            className="h-8 rounded-md border bg-background px-2.5 text-sm"
            title="Account status override (Auto = computed)"
          >
            <option value="">Auto</option>
            {ACCOUNT_STATUSES.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
        ) : null}
  ```

- [ ] **Step 3: Pass the new props from the page.**
  In `src/app/customers/[key]/page.tsx`, update the `<ProfileAttributes ... />` render (lines 383-389):
  ```tsx
          <ProfileAttributes
            customerKey={s.customerKey}
            customerType={s.customerType}
            whatsapp={s.whatsapp}
            agreedPricing={s.agreedPricing}
            accountStatusOverride={s.accountStatusOverride}
            computedStatus={s.lifecycleStage}
            canEdit={canAssign}
          />
  ```

- [ ] **Step 4: Build the customer route to catch JSX/type errors.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no new errors. (If a full `pnpm build` is fast enough in this repo, prefer it; otherwise tsc suffices for these client/server type changes.)

- [ ] **Step 5: Commit.**
  ```bash
  git add src/components/customers/profile-attributes.tsx src/app/customers/[key]/page.tsx
  git commit -m "$(cat <<'EOF'
  feat(crm): account-status badge + inline override editor (§3)

  ProfileAttributes shows accountStatusOverride when set, else the computed
  lifecycle stage. Editors get an Auto/New/Active/VIP/Reactivated/At-Risk/
  Churned select that PATCHes accountStatusOverride (Auto clears it).

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 7: UI — shipping address in the Contact card (§3)

**Files:**
- Modify `src/app/customers/[key]/page.tsx` (compute address after line 134; Contact card lines 585-592)

**Interfaces:**
- Consumes: `orders[0].shipping`, `contact` (Task 4); `resolveShippingAddress`, `formatAddressLine` (Task 3).
- Produces: read-only address block sourced from the latest order's shipping, falling back to contact.

- [ ] **Step 1: Import the resolver.**
  In `src/app/customers/[key]/page.tsx`, add to the imports near the other `@/lib/crm` imports (e.g. after line 7's `getCustomerProfile` import):
  ```typescript
  import { resolveShippingAddress, formatAddressLine } from "@/lib/crm/shipping-address";
  ```

- [ ] **Step 2: Compute the shipping-preferred address.**
  After the existing `addressLine` block (ends line 134), add (orders are sorted DESC, so `orders[0]` is the latest):
  ```typescript
    const shipContact = resolveShippingAddress(orders[0]?.shipping ?? null, contact);
    const shipAddressLine = formatAddressLine(shipContact);
  ```

- [ ] **Step 3: Use the shipping address in the Contact card (company + address rows).**
  In the Contact card, replace the company `<span>` (line 587) and the address `<span>` (line 591) to prefer the shipping-resolved values:
  ```tsx
                <span>{shipContact?.company || contact?.company || <span className="text-muted-foreground">No clinic / company</span>}</span>
  ```
  ```tsx
                <span>{shipAddressLine || addressLine || <span className="text-muted-foreground">No address</span>}</span>
  ```

- [ ] **Step 4: Type-check.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no new errors.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/app/customers/[key]/page.tsx
  git commit -m "$(cat <<'EOF'
  feat(crm): show latest-order shipping address in contact card (§3)

  Contact card now prefers the most recent order's shipping JSONB (via
  resolveShippingAddress) and falls back to customer_contact; read-only.

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 8: UI — order-line category label + category filter in OrderHistory (§4)

**Files:**
- Modify `src/components/customers/order-history.tsx` (filter state line 44; memos lines 54-57; filter predicate line 65; filter UI lines 105-112; item render lines 179-192)

**Interfaces:**
- Consumes: `ProfileOrderLine.category` (Task 4).
- Produces: category dropdown filter + per-item category label.

- [ ] **Step 1: Add category filter state.**
  In `src/components/customers/order-history.tsx`, after `const [minValue, setMinValue] = useState("");` (line 44):
  ```typescript
    const [category, setCategory] = useState("");
  ```

- [ ] **Step 2: Build the category option list.**
  After the `brands` memo (lines 54-57):
  ```typescript
    const categories = useMemo(
      () => [...new Set(orders.flatMap((o) => o.items.map((i) => i.category).filter(Boolean)))].sort() as string[],
      [orders],
    );
  ```

- [ ] **Step 3: Apply the category predicate + dependency.**
  In the `filtered` memo, add after the brand line (line 65):
  ```typescript
        if (category && !o.items.some((i) => i.category === category)) return false;
  ```
  Add `category` to the memo dependency array (line 77), e.g.:
  ```typescript
    }, [orders, status, product, brand, category, dateFrom, dateTo, refundedOnly, discountedOnly, minValue]);
  ```

- [ ] **Step 4: Render the category filter dropdown.**
  After the brands `<select>` block (closes line 112), add:
  ```tsx
          {categories.length > 1 ? (
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={fieldCls} aria-label="Filter by category">
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          ) : null}
  ```

- [ ] **Step 5: Show the category under each item.**
  In the expanded items list, change the product `<span className="truncate">` (lines 181-189) to append the category after the qty:
  ```tsx
                                <span className="truncate">
                                  {it.productId ? (
                                    <Link href={`/products/${it.productId}`} className="hover:underline">
                                      {it.name ?? "—"}
                                    </Link>
                                  ) : (
                                    it.name ?? "—"
                                  )}{" "}
                                  × {formatNumber(it.quantity)}
                                  {it.category ? <span className="ml-1 text-xs text-muted-foreground">· {it.category}</span> : null}
                                </span>
  ```

- [ ] **Step 6: Type-check.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no new errors.

- [ ] **Step 7: Commit.**
  ```bash
  git add src/components/customers/order-history.tsx
  git commit -m "$(cat <<'EOF'
  feat(crm): order-line category label + category filter (§4)

  OrderHistory renders each item's primary Woo category under the product
  name and adds a category dropdown filter (shown when >1 category present).

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 9: UI — "Shipping collected" stat card (§16)

**Files:**
- Modify `src/app/customers/[key]/page.tsx` (profitability stat grid, lines 482-510)

**Interfaces:**
- Consumes: `profitability.shippingCollected` (Task 4); `StatCard`, `formatCurrency` (already imported).
- Produces: a fifth stat card labelled "Shipping collected".

- [ ] **Step 1: Add the card and widen the grid to fit 5 cards.**
  In `src/app/customers/[key]/page.tsx`, change the grid wrapper (line 482) from `lg:grid-cols-4` to `lg:grid-cols-5`:
  ```tsx
            <div className="dc-stagger mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
  ```
  Then add a new `<StatCard>` after the "Discounts given" card (after line 509, before the closing `</div>` on line 510):
  ```tsx
              <StatCard
                label="Shipping collected"
                value={formatCurrency(profitability.shippingCollected, currency)}
                sub="charged to customers (not a cost)"
              />
  ```

- [ ] **Step 2: Type-check.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no new errors.

- [ ] **Step 3: Commit.**
  ```bash
  git add src/app/customers/[key]/page.tsx
  git commit -m "$(cat <<'EOF'
  feat(crm): "Shipping collected" stat card in profitability (§16)

  Surfaces SUM(shipping_total) over paid orders as revenue collected, not a
  cost line (no carrier-cost source). Grid widened to five cards.

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 10: UI — document type selector, badge, and filter in DocumentsPanel (§18)

**Files:**
- Modify `src/components/customers/documents-panel.tsx` (DocItem lines 10-16; upload lines 41-59; render lines 74-127)
- Modify `src/app/customers/[key]/page.tsx` (DocumentsPanel `documents` map, lines 793-799)

**Interfaces:**
- Consumes: `DOCUMENT_TYPES`, `documentTypeLabel` (Task 2); `DocumentRow.type` (Task 1); `Badge` (`@/components/ui/badge`).
- Produces: `type` sent in upload FormData; type badge per row; type filter dropdown.

- [ ] **Step 1: Imports + DocItem type.**
  In `src/components/customers/documents-panel.tsx`, add imports after line 7:
  ```typescript
  import { Badge } from "@/components/ui/badge";
  import { DOCUMENT_TYPES, documentTypeLabel } from "@/lib/crm/constants";
  ```
  Add `type` to the `DocItem` interface (after `url: string;`, line 13):
  ```typescript
    url: string;
    type: string | null;
  ```

- [ ] **Step 2: Add upload-type + filter state, and send `type` on upload.**
  After `const [busy, setBusy] = useState(false);` (line 39):
  ```typescript
    const [uploadType, setUploadType] = useState("");
    const [filterType, setFilterType] = useState("");
  ```
  In `upload`, append the chosen type to the FormData (after `fd.append("file", file);`, line 43):
  ```typescript
      fd.append("file", file);
      if (uploadType) fd.append("type", uploadType);
  ```

- [ ] **Step 3: Render the type selector next to the upload button.**
  Replace the editor block (lines 78-93, the `{canEdit && configured ? ( ... ) : null}`) with a type select + upload button:
  ```tsx
          {canEdit && configured ? (
            <div className="flex items-center gap-2">
              <select
                value={uploadType}
                onChange={(e) => setUploadType(e.target.value)}
                className="h-8 rounded-md border bg-background px-2 text-xs"
                title="Document type for the next upload"
              >
                <option value="">Type…</option>
                {DOCUMENT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f);
                }}
              />
              <Button size="sm" variant="outline" className="gap-1" disabled={busy} onClick={() => fileRef.current?.click()}>
                <RiUploadLine className="size-4" /> {busy ? "Uploading…" : "Upload"}
              </Button>
            </div>
          ) : null}
  ```

- [ ] **Step 4: Add a type filter and filter the listed documents.**
  Just before the list render — replace `documents.length === 0 ? (` branch entry: first compute the filtered list. Add right after the header `</div>` (after line 94, before the `{!configured ...}` block at line 96):
  ```tsx
        {configured && documents.some((d) => d.type) ? (
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="h-8 rounded-md border bg-background px-2 text-xs"
            aria-label="Filter documents by type"
          >
            <option value="">All types</option>
            {DOCUMENT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
        ) : null}
  ```
  Then change the list source: replace `documents.map((d) => (` (line 104) so it maps a filtered array — add this const just inside the component body (after the `del` function, before `return`, ~line 73):
  ```typescript
    const shown = filterType ? documents.filter((d) => d.type === filterType) : documents;
  ```
  And update the two references: the empty check `documents.length === 0` (line 100) → `shown.length === 0`, and `{documents.map((d) => (` (line 104) → `{shown.map((d) => (`.

- [ ] **Step 5: Render a type badge per row.**
  In the row, add the badge between the filename link and the size/date block — after the `</a>` (line 114), before `<div className="flex shrink-0 items-center gap-2 ...">` (line 115):
  ```tsx
                {d.type ? <Badge variant="secondary" className="shrink-0">{documentTypeLabel(d.type)}</Badge> : null}
  ```

- [ ] **Step 6: Pass `type` from the page into the panel.**
  In `src/app/customers/[key]/page.tsx`, add `type` to the `documents={docs.map(...)}` object (after `url: d.url,`, line 796):
  ```tsx
              url: d.url,
              type: d.type ?? null,
  ```

- [ ] **Step 7: Type-check.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no new errors (`d.type` exists on `DocumentRow` from Task 1).

- [ ] **Step 8: Commit.**
  ```bash
  git add src/components/customers/documents-panel.tsx src/app/customers/[key]/page.tsx
  git commit -m "$(cat <<'EOF'
  feat(crm): document type selector, badge, and filter (§18)

  Upload now sends a validated type; each row shows a type Badge; a type
  filter appears when any document is typed. Wired through the profile page.

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 11: UI — help-desk quick-action button (§20)

**Files:**
- Modify `src/components/customers/quick-actions.tsx` (icon import line 6; button block lines 105-107)

**Interfaces:**
- Consumes: `customerKey` (already a prop); `RiCustomerService2Line` (`@/lib/icons/remix-shim`, confirmed present at line 92).
- Produces: an outline button linking to the customer's chat/inbox thread.

- [ ] **Step 1: Import the help-desk icon.**
  In `src/components/customers/quick-actions.tsx`, add `RiCustomerService2Line` to the existing remix-shim import (line 6):
  ```typescript
  import { RiAlertLine, RiCustomerService2Line, RiDeleteBinLine, RiDownloadLine, RiExternalLinkLine, RiFileCopyLine, RiPhoneLine, RiPriceTag3Line, RiShoppingBag3Line, RiStarLine } from "@/lib/icons/remix-shim";
  ```

- [ ] **Step 2: Add the Help-desk button.**
  After the "View orders" button (closes line 107), add:
  ```tsx
        <Button variant="outline" size="sm" className="gap-1" render={<a href={`/chat?customer=${encodeURIComponent(customerKey)}`} />}>
          <RiCustomerService2Line className="size-3.5" /> Help desk
        </Button>
  ```

- [ ] **Step 3: Type-check.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no new errors.

- [ ] **Step 4: Commit.**
  ```bash
  git add src/components/customers/quick-actions.tsx
  git commit -m "$(cat <<'EOF'
  feat(crm): help-desk quick-action linking to customer chat thread (§20)

  Adds a "Help desk" button in QuickActions that opens the chat inbox
  filtered to this customer (chat_sessions.customer_key).

  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 12: Phase verification — full suite + type check

**Files:** none (verification only)

**Interfaces:** confirms the whole phase builds and tests green.

- [ ] **Step 1: Run all tests.**
  Run: `pnpm test`
  Expected: all pass, including `constants.test.ts` and `shipping-address.test.ts`.

- [ ] **Step 2: Type-check the whole project.**
  Run: `pnpm exec tsc --noEmit`
  Expected: no errors attributable to Phase 1 files.

- [ ] **Step 3: Sanity-check the migration is recorded.**
  Run: `git log --oneline -12` and confirm each §item commit is present and that the `drizzle/` migration from Task 1 is committed. No code changes needed; if a step regressed, fix in the owning task's file and amend that task's commit.


---

## Phase 2 — Complaints & risk

This phase adds a typed `complaints` table, a pure complaints lib (list/add/6-month count), an RBAC+audited GET/POST route, a manual-complaints section in `complaints-panel.tsx`, a repeated-complaint warning surfaced through `opportunities.ts`/priority rail, a `complaint` kind in the unified action history, and a small due/overdue task-count badge in the app shell (no new digest email — `notifications.ts` already covers that).

Order: schema/migration → constants → pure logic + tests (complaints lib, opportunities rule, action-history kind) → API route → UI panel + page wiring → task badge.

---

### Task 1: Add `complaints` table to schema + Migration 2

**Files:**
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/db/schema.ts` (insert after `tasks` table, ends line 674; before `customerTags`, line 678)
- Create `drizzle/00NN_<adjective>_<noun>.sql` (auto-generated by `pnpm db:generate`; latest is `0016_daffy_wendigo.sql`)

**Interfaces:**
- Produces: `complaints` pgTable export; row type `typeof complaints.$inferSelect` (consumed by Task 3 lib).

- [ ] **Step 1: Add the `complaints` table to schema.ts.** Insert this block immediately after the closing `);` of the `tasks` table (line 674) and before the `customerTags` comment (line 676). Mirror `tasks`/`notes` helpers (`ts()` already defined line 32; `serial`, `text`, `integer`, `index` already imported lines 1-13):

```typescript
/** Typed complaints (§15, §4): logged customer issues, distinct from the
 * order-derived "issues" shown in the complaints panel. Status open | resolved
 * | dismissed (default open). orderId is the optional WooCommerce order it
 * relates to. Categories live in src/lib/crm/constants.ts (COMPLAINT_CATEGORY_VALUES). */
export const complaints = pgTable(
  "complaints",
  {
    id: serial().primaryKey(),
    customerKey: text().notNull(),
    orderId: integer(),
    category: text().notNull().default("other"),
    severity: text().notNull().default("medium"),
    body: text().notNull(),
    status: text().notNull().default("open"),
    createdBy: integer().notNull(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("complaints_customer_idx").on(t.customerKey),
    index("complaints_category_idx").on(t.category),
  ],
);
```

- [ ] **Step 2: Generate the migration.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && pnpm db:generate
```

- [ ] **Step 3: Confirm the SQL is ADDITIVE.** Open the new `drizzle/00NN_*.sql` and verify it contains ONLY `CREATE TABLE "complaints" (...)` and two `CREATE INDEX` statements (no `DROP`/`ALTER ... DROP`). It should match this shape (column names snake_case via `casing: "snake_case"`):

```sql
CREATE TABLE "complaints" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text NOT NULL,
	"order_id" integer,
	"category" text DEFAULT 'other' NOT NULL,
	"severity" text DEFAULT 'medium' NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "complaints_customer_idx" ON "complaints" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "complaints_category_idx" ON "complaints" USING btree ("category");
```

If `db:generate` produced anything destructive, STOP and re-review schema.ts before continuing.

- [ ] **Step 4: Apply the migration to Neon.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && pnpm db:migrate
```

Expected: applies `00NN_*` with no errors; re-running is a no-op.

- [ ] **Step 5: Secret-scan and commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add src/db/schema.ts drizzle/ && git diff --cached | grep -iE "(api[_-]?key|secret|password|token|BEGIN .*PRIVATE)" || echo "no secrets" && git commit -m "$(cat <<'EOF'
feat(crm): add complaints table + migration (§15)

Typed complaints { customerKey, orderId?, category, severity, body,
status, createdBy, createdAt } with customer + category indexes.
Additive migration only.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Add complaint enum constants

**Files:**
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/constants.ts` (append after `NOTE_TYPE_VALUES`/`TASK_TYPE_VALUES`/`TASK_PRIORITY_VALUES`, end of file line 93)

**Interfaces:**
- Produces: `COMPLAINT_CATEGORIES`, `COMPLAINT_CATEGORY_VALUES`, `COMPLAINT_SEVERITIES`, `COMPLAINT_SEVERITY_VALUES`, `COMPLAINT_STATUS_VALUES`, `complaintCategoryLabel()`, `complaintSeverityLabel()` (consumed by Tasks 5, 6, 7).

- [ ] **Step 1: Append the complaint taxonomies to constants.ts.** Add at the end of the file (after line 93), mirroring the existing `{ value, label }` + derived `_VALUES` + label-map pattern (lines 15-24, 83-93):

```typescript
/** Typed-complaint taxonomies (§15, §4). value = stored, label = displayed. */
export const COMPLAINT_CATEGORIES = [
  { value: "refund", label: "Refund" },
  { value: "damaged_parcel", label: "Damaged parcel" },
  { value: "missing_item", label: "Missing item" },
  { value: "late_delivery", label: "Late delivery" },
  { value: "product_issue", label: "Product issue" },
  { value: "chargeback", label: "Chargeback" },
  { value: "support_ticket", label: "Support ticket" },
  { value: "other", label: "Other" },
] as const;

export const COMPLAINT_SEVERITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;

export const COMPLAINT_STATUSES = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "dismissed", label: "Dismissed" },
] as const;

const complaintCategoryLabels = Object.fromEntries(COMPLAINT_CATEGORIES.map((c) => [c.value, c.label]));
const complaintSeverityLabels = Object.fromEntries(COMPLAINT_SEVERITIES.map((s) => [s.value, s.label]));

export const complaintCategoryLabel = (v: string) => complaintCategoryLabels[v] ?? v;
export const complaintSeverityLabel = (v: string) => complaintSeverityLabels[v] ?? v;

export const COMPLAINT_CATEGORY_VALUES = COMPLAINT_CATEGORIES.map((c) => c.value) as readonly string[];
export const COMPLAINT_SEVERITY_VALUES = COMPLAINT_SEVERITIES.map((s) => s.value) as readonly string[];
export const COMPLAINT_STATUS_VALUES = COMPLAINT_STATUSES.map((s) => s.value) as readonly string[];
```

- [ ] **Step 2: Typecheck the constants change.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && npx tsc --noEmit -p tsconfig.json 2>&1 | grep -i "constants.ts" || echo "constants OK"
```

Expected: `constants OK` (no errors referencing constants.ts).

- [ ] **Step 3: Commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add src/lib/crm/constants.ts && git commit -m "$(cat <<'EOF'
feat(crm): complaint category/severity/status constants (§15)

8 categories (refund, damaged_parcel, missing_item, late_delivery,
product_issue, chargeback, support_ticket, other) + severity/status
enums with label maps and *_VALUES for route validation.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Pure helper `countRecentComplaints` + complaints lib (`complaints.ts`)

**Files:**
- Create `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/complaints.ts`
- Create `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/complaints.test.ts`

**Interfaces:**
- Produces: `ComplaintView` interface; `countRecentComplaints(rows, now?, windowDays?)` (PURE, consumed by Task 4 opportunities); `listComplaints(customerKey)`, `addComplaint(input)`, `recentComplaintCount(customerKey, windowDays?)` (DB; consumed by Tasks 5, 6, 7).
- Consumes: `complaints` table (Task 1), `getDb()` from `@/db`, `users` from `@/db/schema`.

- [ ] **Step 1: Write the failing test for the pure counter.** Create `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/complaints.test.ts`. `countRecentComplaints` counts complaints whose `createdAt` is within `windowDays` (default 180) of `now`. Use the Node test runner pattern (`node:test` + `node:assert/strict`):

```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { countRecentComplaints, type ComplaintView } from "./complaints";

const NOW = new Date("2026-06-29T00:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function mk(id: number, createdAt: Date | null): ComplaintView {
  return {
    id,
    customerKey: "a@b.com",
    orderId: null,
    category: "other",
    severity: "medium",
    body: "x",
    status: "open",
    createdBy: 1,
    createdAt,
    createdByName: null,
  };
}

test("counts complaints inside the 180-day window", () => {
  const rows = [mk(1, daysAgo(10)), mk(2, daysAgo(170)), mk(3, daysAgo(200))];
  assert.equal(countRecentComplaints(rows, NOW), 2);
});

test("respects a custom window", () => {
  const rows = [mk(1, daysAgo(10)), mk(2, daysAgo(40))];
  assert.equal(countRecentComplaints(rows, NOW, 30), 1);
});

test("ignores rows with null createdAt and is empty-safe", () => {
  assert.equal(countRecentComplaints([mk(1, null)], NOW), 0);
  assert.equal(countRecentComplaints([], NOW), 0);
});

test("includes the boundary (exactly windowDays ago counts)", () => {
  assert.equal(countRecentComplaints([mk(1, daysAgo(180))], NOW, 180), 1);
});
```

- [ ] **Step 2: Run the test — expect FAIL (module not found).** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && node --import tsx --test src/lib/crm/complaints.test.ts
```

Expected: fails to resolve `./complaints` (module does not exist yet).

- [ ] **Step 3: Implement `complaints.ts`.** Create `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/complaints.ts`. The pure `countRecentComplaints` first; then the DB helpers mirroring `activity.ts` (`getDb()`, `select`, `leftJoin users`, `desc`, `eq`) and the `addComplaint` insert via `.returning()`:

```typescript
/** Typed complaints (§15, §4): logged customer issues, distinct from the
 * order-derived "issues" in the complaints panel. Pure 6-month counter +
 * list/add/recent-count DB helpers. */
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { complaints, users } from "@/db/schema";

export interface ComplaintView {
  id: number;
  customerKey: string;
  orderId: number | null;
  category: string;
  severity: string;
  body: string;
  status: string;
  createdBy: number;
  createdAt: Date | null;
  createdByName: string | null;
}

/** Count complaints whose createdAt falls within `windowDays` (default 180) of
 * `now`. Pure; the boundary (exactly windowDays ago) is inclusive. */
export function countRecentComplaints(
  rows: Pick<ComplaintView, "createdAt">[],
  now: Date = new Date(),
  windowDays = 180,
): number {
  const since = now.getTime() - windowDays * 86_400_000;
  let n = 0;
  for (const r of rows) {
    if (!r.createdAt) continue;
    const t = new Date(r.createdAt).getTime();
    if (!Number.isNaN(t) && t >= since) n += 1;
  }
  return n;
}

/** All logged complaints for a customer, newest first, with the author's name. */
export async function listComplaints(customerKey: string): Promise<ComplaintView[]> {
  const db = await getDb();
  return db
    .select({
      id: complaints.id,
      customerKey: complaints.customerKey,
      orderId: complaints.orderId,
      category: complaints.category,
      severity: complaints.severity,
      body: complaints.body,
      status: complaints.status,
      createdBy: complaints.createdBy,
      createdAt: complaints.createdAt,
      createdByName: users.name,
    })
    .from(complaints)
    .leftJoin(users, eq(users.id, complaints.createdBy))
    .where(eq(complaints.customerKey, customerKey))
    .orderBy(desc(complaints.createdAt));
}

/** Insert a complaint and return the new id. Caller validates enums + auth. */
export async function addComplaint(input: {
  customerKey: string;
  orderId: number | null;
  category: string;
  severity: string;
  body: string;
  createdBy: number;
}): Promise<{ id: number }> {
  const db = await getDb();
  const [created] = await db
    .insert(complaints)
    .values({
      customerKey: input.customerKey,
      orderId: input.orderId,
      category: input.category,
      severity: input.severity,
      body: input.body,
      createdBy: input.createdBy,
    })
    .returning({ id: complaints.id });
  return { id: created.id };
}

/** Number of complaints logged for a customer in the last `windowDays` (6mo). */
export async function recentComplaintCount(customerKey: string, windowDays = 180): Promise<number> {
  const rows = await listComplaints(customerKey);
  return countRecentComplaints(rows, new Date(), windowDays);
}
```

- [ ] **Step 4: Run the test — expect PASS.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && node --import tsx --test src/lib/crm/complaints.test.ts
```

Expected: 4 tests pass.

- [ ] **Step 5: Commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add src/lib/crm/complaints.ts src/lib/crm/complaints.test.ts && git commit -m "$(cat <<'EOF'
feat(crm): complaints lib + pure 6-month counter (§15)

countRecentComplaints (pure, tested) + listComplaints/addComplaint/
recentComplaintCount over the new complaints table.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Repeated-complaint warning rule in `opportunities.ts`

**Files:**
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/opportunities.ts` (signature line 19-22; insert rule after the existing order-issues block, after line 159)
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/opportunities.test.ts` (if present; otherwise create it)

**Interfaces:**
- Consumes: new optional `complaintCount: number` param.
- Produces: an `Opportunity` (`level: "high"`, `title: "Repeated complaints"`) when `complaintCount >= 2`; unchanged output when `< 2`.

- [ ] **Step 1: Check for an existing opportunities test.** Run:

```bash
ls /Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/opportunities.test.ts 2>/dev/null && echo "EXISTS" || echo "MISSING"
```

- [ ] **Step 2: Write the failing test for the repeated-complaint rule.** Create or append to `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/opportunities.test.ts`. Build a minimal `CustomerProfile` stub (only the fields the function reads: `summary`, `orders`, `products`, `profitability`). `computeOpportunities` now takes a 3rd arg `complaintCount`:

```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeOpportunities } from "./opportunities";
import type { CustomerProfile } from "./customer-profile";

function profile(): CustomerProfile {
  return {
    summary: {
      frequencyBand: "regular",
      rfmSegment: null,
      recencyDays: 10,
      mScore: 2,
      lifecycleStage: "Healthy",
      reorderStatus: "unknown",
      predictedNextOrderAt: null,
      medianInterpurchaseDays: 30,
      paidOrdersCount: 4,
      ownerUserId: 1,
    },
    orders: [],
    products: [],
    profitability: null,
  } as unknown as CustomerProfile;
}

test("flags repeated complaints (>=2 in 6 months) as high", () => {
  const out = computeOpportunities(profile(), [], 2);
  const hit = out.find((o) => o.title === "Repeated complaints");
  assert.ok(hit, "expected a Repeated complaints opportunity");
  assert.equal(hit!.level, "high");
  assert.match(hit!.action, /2 complaints/);
});

test("does not flag a single complaint", () => {
  const out = computeOpportunities(profile(), [], 1);
  assert.equal(out.find((o) => o.title === "Repeated complaints"), undefined);
});

test("complaintCount is optional (defaults to 0, no flag)", () => {
  const out = computeOpportunities(profile(), []);
  assert.equal(out.find((o) => o.title === "Repeated complaints"), undefined);
});
```

- [ ] **Step 3: Run the test — expect FAIL.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && node --import tsx --test src/lib/crm/opportunities.test.ts
```

Expected: fails — `computeOpportunities` currently takes 2 args, no `Repeated complaints` rule.

- [ ] **Step 4: Add the optional param to the signature.** In `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/opportunities.ts`, change the function signature (lines 19-22) to accept the count:

```typescript
export function computeOpportunities(
  p: CustomerProfile,
  tags: string[],
  complaintCount = 0,
): Opportunity[] {
```

- [ ] **Step 5: Add the repeated-complaint rule.** Insert this block immediately after the existing order-derived issues block (after line 159, the closing `}` of the `else if (issues >= 1)` branch) and before the "Margin warning" comment (line 161):

```typescript
  // Repeated logged complaints (§15) — typed complaints table, last 6 months.
  // N>=2 is a warning prompt with a recommended recovery action.
  if (complaintCount >= 2) {
    out.push({
      level: "high",
      title: "Repeated complaints",
      action: `${complaintCount} complaints logged in the last 6 months — review the account, fix the root cause and call to recover the relationship.`,
    });
  }
```

- [ ] **Step 6: Run the test — expect PASS.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && node --import tsx --test src/lib/crm/opportunities.test.ts
```

Expected: 3 tests pass.

- [ ] **Step 7: Commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add src/lib/crm/opportunities.ts src/lib/crm/opportunities.test.ts && git commit -m "$(cat <<'EOF'
feat(crm): repeated-complaint warning opportunity (§15)

computeOpportunities takes an optional complaintCount; >=2 logged
complaints in 6 months yields a high-level recovery prompt.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Add `complaint` kind to the unified action history

**Files:**
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/action-history.ts` (`ActionKind` line 16-28; `buildActionHistory` arg type line 95-104; add an emit loop after the orders loop, after line 149)
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/action-history.test.ts` (if present; otherwise create it)

**Interfaces:**
- Consumes: `ComplaintView[]` (Task 3) via a new optional `complaints` field on the `buildActionHistory` input.
- Produces: timeline `ActionEvent`s with `kind: "complaint"`, id `complaint-<id>`.

- [ ] **Step 1: Check for an existing action-history test.** Run:

```bash
ls /Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/action-history.test.ts 2>/dev/null && echo "EXISTS" || echo "MISSING"
```

- [ ] **Step 2: Write the failing test.** Create or append to `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/action-history.test.ts`. Call `buildActionHistory` with all source arrays empty except one complaint:

```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildActionHistory } from "./action-history";
import type { ComplaintView } from "./complaints";

const empty = {
  orders: [],
  notes: [],
  tasks: [],
  messages: [],
  deals: [],
  webEvents: [],
  pushSends: [],
  currency: "GBP",
};

test("emits a complaint event from a ComplaintView", () => {
  const complaint: ComplaintView = {
    id: 7,
    customerKey: "a@b.com",
    orderId: 1234,
    category: "damaged_parcel",
    severity: "high",
    body: "Box arrived crushed",
    status: "open",
    createdBy: 1,
    createdAt: new Date("2026-06-01T10:00:00.000Z"),
    createdByName: "Jo",
  };
  const ev = buildActionHistory({ ...empty, complaints: [complaint] });
  const hit = ev.find((e) => e.id === "complaint-7");
  assert.ok(hit, "expected a complaint-7 event");
  assert.equal(hit!.kind, "complaint");
  assert.match(hit!.title, /Damaged parcel/);
  assert.equal(hit!.actor, "Jo");
});

test("complaints field is optional", () => {
  const ev = buildActionHistory(empty);
  assert.equal(ev.length, 0);
});
```

- [ ] **Step 3: Run the test — expect FAIL.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && node --import tsx --test src/lib/crm/action-history.test.ts
```

Expected: fails — no `complaints` field and no `complaint` kind.

- [ ] **Step 4: Add the `complaint` kind to the union.** In `action-history.ts`, extend `ActionKind` (lines 16-28) by adding `| "complaint"` after `"issue"`:

```typescript
export type ActionKind =
  | "order"
  | "issue"
  | "complaint"
  | "note"
  | "task"
  | "task_done"
  | "meeting"
  | "sample"
  | "message"
  | "message_in"
  | "deal"
  | "web"
  | "push";
```

- [ ] **Step 5: Import the type and add the optional input field.** At the top of `action-history.ts`, add to the existing type imports (after line 13's `DealView` import):

```typescript
import type { ComplaintView } from "@/lib/crm/complaints";
import { complaintCategoryLabel } from "@/lib/crm/constants";
```

Then add `complaints?: ComplaintView[];` to the `buildActionHistory` argument object type (lines 95-104), after the `pushSends: PushSend[];` line:

```typescript
  pushSends: PushSend[];
  complaints?: ComplaintView[];
  currency: string;
```

- [ ] **Step 6: Emit complaint events.** Insert this loop immediately after the orders loop (after line 149, the closing `}` of `for (const o of d.orders)`) and before the notes loop (line 151):

```typescript
  for (const c of d.complaints ?? []) {
    const ts = iso(c.createdAt);
    if (!ts) continue;
    const order = c.orderId ? ` · order #${c.orderId}` : "";
    ev.push({
      id: `complaint-${c.id}`,
      ts,
      kind: "complaint",
      title: `Complaint: ${complaintCategoryLabel(c.category)}`,
      detail: `${c.body}${order}`,
      actor: c.createdByName,
    });
  }
```

- [ ] **Step 7: Run the test — expect PASS.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && node --import tsx --test src/lib/crm/action-history.test.ts
```

Expected: 2 tests pass.

- [ ] **Step 8: Commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add src/lib/crm/action-history.ts src/lib/crm/action-history.test.ts && git commit -m "$(cat <<'EOF'
feat(crm): surface logged complaints in unified timeline (§6, §15)

buildActionHistory accepts an optional complaints[] and emits
"complaint" kind events with category label, body and order ref.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: GET/POST `/api/customers/[key]/complaints` route

**Files:**
- Create `/Users/magnetoid/Documents/trae_projects/roveki/src/app/api/customers/[key]/complaints/route.ts`

**Interfaces:**
- Consumes: `requireUser`, `AuthError` from `@/lib/session`; `audit` from `@/lib/audit`; `listComplaints`, `addComplaint` from `@/lib/crm/complaints`; `COMPLAINT_CATEGORY_VALUES`, `COMPLAINT_SEVERITY_VALUES` from `@/lib/crm/constants`.
- Produces: `GET` → `{ complaints: ComplaintView[] }`; `POST` → `{ ok: true, id }`.

- [ ] **Step 1: Create the route.** Create `/Users/magnetoid/Documents/trae_projects/roveki/src/app/api/customers/[key]/complaints/route.ts`, mirroring the notes route exactly (`dynamic`, `requireUser`, `decodeURIComponent((await params).key)`, enum validation against `*_VALUES`, `.returning()` via the lib, `audit`, `AuthError` catch returning `.status`):

```typescript
import { NextResponse } from "next/server";
import { requireUser, AuthError } from "@/lib/session";
import { audit } from "@/lib/audit";
import { listComplaints, addComplaint } from "@/lib/crm/complaints";
import { COMPLAINT_CATEGORY_VALUES, COMPLAINT_SEVERITY_VALUES } from "@/lib/crm/constants";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const complaints = await listComplaints(customerKey);
    return NextResponse.json({ complaints });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[complaints] list failed:", err);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const b = (await req.json().catch(() => ({}))) as {
      body?: string;
      category?: string;
      severity?: string;
      orderId?: number | string | null;
    };

    const body = String(b.body ?? "").trim();
    if (!body) return NextResponse.json({ error: "Complaint body is required." }, { status: 400 });

    const category = b.category && COMPLAINT_CATEGORY_VALUES.includes(b.category) ? b.category : "other";
    const severity = b.severity && COMPLAINT_SEVERITY_VALUES.includes(b.severity) ? b.severity : "medium";
    const orderIdNum = b.orderId != null && b.orderId !== "" ? Number(b.orderId) : NaN;
    const orderId = Number.isInteger(orderIdNum) ? orderIdNum : null;

    const { id } = await addComplaint({ customerKey, orderId, category, severity, body, createdBy: user.id });

    await audit({
      userId: user.id,
      action: "complaint.create",
      entity: "complaint",
      entityId: id,
      detail: { customerKey, category, severity },
    });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[complaints] create failed:", err);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
```

- [ ] **Step 2: Typecheck the route.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && npx tsc --noEmit -p tsconfig.json 2>&1 | grep -iE "complaints/route" || echo "route OK"
```

Expected: `route OK`.

- [ ] **Step 3: Commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add "src/app/api/customers/[key]/complaints/route.ts" && git commit -m "$(cat <<'EOF'
feat(crm): GET/POST complaints route (RBAC + audit) (§15)

requireUser-gated list/create with enum validation and a
complaint.create audit entry.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Complaints panel — logged complaints table + create form (above order-derived issues)

**Files:**
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/components/customers/complaints-panel.tsx`
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/app/customers/[key]/page.tsx` (import `listComplaints`/`recentComplaintCount` line ~24; add to `Promise.all` lines 86-108; pass `complaints` to `buildActionHistory` line 170; pass `complaintCount` to `computeOpportunities` line 115; render block lines 528-540)

**Interfaces:**
- Consumes: `ComplaintView[]` (Task 3), `complaintCategoryLabel`/`complaintSeverityLabel`/`COMPLAINT_CATEGORIES`/`COMPLAINT_SEVERITIES` (Task 2), `ProfileOrder[]` issues (existing).
- Produces: a client panel with a manual create form, the logged-complaints list first, then the existing order-derived issues.

- [ ] **Step 1: Rewrite `complaints-panel.tsx` as a client panel.** Replace the whole file. The manual complaints table + create form render first; the existing order-derived issues list renders below. Mirror the notes-panel client pattern (`"use client"`, `useState`, `useTransition`, `useRouter().refresh()`, `toast`):

```typescript
"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAlertLine, RiAddLine } from "@/lib/icons/remix-shim";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency, formatDate } from "@/lib/format";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_SEVERITIES,
  complaintCategoryLabel,
  complaintSeverityLabel,
} from "@/lib/crm/constants";
import type { ProfileOrder } from "@/lib/crm/customer-profile";
import type { ComplaintView } from "@/lib/crm/complaints";

const SEVERITY_TONE: Record<string, string> = {
  high: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400",
  medium: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400",
  low: "bg-muted text-muted-foreground",
};

export function ComplaintsPanel({
  customerKey,
  complaints,
  issues,
  currency,
}: {
  customerKey: string;
  complaints: ComplaintView[];
  issues: ProfileOrder[];
  currency: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("other");
  const [severity, setSeverity] = useState("medium");
  const [orderId, setOrderId] = useState("");
  const [pending, start] = useTransition();

  function add() {
    if (!body.trim()) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/complaints`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, category, severity, orderId: orderId || null }),
      });
      if (res.ok) {
        setBody("");
        setCategory("other");
        setSeverity("medium");
        setOrderId("");
        setOpen(false);
        toast.success("Complaint logged");
        router.refresh();
      } else {
        toast.error("Could not log complaint");
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Logged complaints (typed table) — manual create + list */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            Logged complaints{complaints.length ? ` (${complaints.length})` : ""}
          </span>
          <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)}>
            <RiAddLine className="size-4" /> Log complaint
          </Button>
        </div>

        {open ? (
          <div className="space-y-2 rounded-lg border bg-card/60 p-3">
            <textarea
              className="min-h-[64px] w-full rounded-md border bg-background p-2 text-sm"
              placeholder="What happened?"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <select
                className="rounded-md border bg-background px-2 py-1.5 text-sm"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {COMPLAINT_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                className="rounded-md border bg-background px-2 py-1.5 text-sm"
                value={severity}
                onChange={(e) => setSeverity(e.target.value)}
              >
                {COMPLAINT_SEVERITIES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <Input
                className="w-32"
                placeholder="Order # (optional)"
                inputMode="numeric"
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
              />
              <Button size="sm" onClick={add} disabled={pending || !body.trim()}>
                {pending ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        ) : null}

        {complaints.length ? (
          <ul className="space-y-2">
            {complaints.map((c) => (
              <li key={c.id} className="rounded-lg border bg-card/60 p-2.5 text-sm">
                <div className="flex items-center gap-2">
                  <RiAlertLine className="size-4 shrink-0 text-rose-500" />
                  <span className="font-medium">{complaintCategoryLabel(c.category)}</span>
                  <Badge className={SEVERITY_TONE[c.severity] ?? SEVERITY_TONE.low}>
                    {complaintSeverityLabel(c.severity)}
                  </Badge>
                  {c.orderId ? <span className="text-xs text-muted-foreground">#{c.orderId}</span> : null}
                  <span className="ml-auto text-xs text-muted-foreground">{formatDate(c.createdAt)}</span>
                </div>
                <p className="mt-1 text-sm">{c.body}</p>
                {c.createdByName ? (
                  <span className="text-xs text-muted-foreground">— {c.createdByName}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No complaints logged yet.</p>
        )}
      </div>

      {/* Order-derived issues (refunded / cancelled / failed) */}
      {issues.length ? (
        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">Order issues ({issues.length})</span>
          <ul className="space-y-2">
            {issues.map((o) => {
              const refunded = Number(o.refundedTotal) > 0;
              return (
                <li key={o.id} className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2">
                    <RiAlertLine className="size-4 shrink-0 text-rose-500" />
                    <span>#{o.number ?? o.id}</span>
                    <span className="text-xs text-muted-foreground">{formatDate(o.dateCreated)}</span>
                    <Badge className="bg-rose-100 capitalize text-rose-700 dark:bg-rose-500/15 dark:text-rose-400">
                      {o.status}
                    </Badge>
                  </div>
                  {refunded ? (
                    <span className="shrink-0 text-sm tabular-nums text-rose-600">
                      −{formatCurrency(o.refundedTotal, currency)}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 2: Verify `RiAddLine` exists in the icon shim.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && grep -rn "RiAddLine" src/lib/icons/remix-shim.ts src/components | head -3
```

Expected: at least one prior usage. If `RiAddLine` is NOT exported by the shim, replace the import and usage with `RiAlertLine` (already valid) to avoid inventing a glyph.

- [ ] **Step 3: Wire the page — load complaints + count.** In `/Users/magnetoid/Documents/trae_projects/roveki/src/app/customers/[key]/page.tsx`, add the import near line 24:

```typescript
import { listComplaints, recentComplaintCount } from "@/lib/crm/complaints";
```

Add both to the `Promise.all` (after `listCustomerSegments(customerKey),` line 107), and add `complaints, recentComplaints` to the destructured array (line 86):

```typescript
    listCustomerSegments(customerKey),
    listComplaints(customerKey),
    recentComplaintCount(customerKey),
  ]);
```

(Append `complaints, recentComplaints` to the end of the destructuring list on line 86.)

- [ ] **Step 4: Feed the count into opportunities and the timeline.** Update the `computeOpportunities` call (line 115) and the `buildActionHistory` call (line 170):

```typescript
  const opportunities = computeOpportunities(profile, tags, recentComplaints);
```

```typescript
  const actionEvents = buildActionHistory({ orders, notes, tasks, messages, deals, webEvents: events, pushSends, complaints, currency });
```

- [ ] **Step 5: Update the panel render block.** Replace the conditional block at lines 528-540 so the panel always renders when there are logged complaints OR order issues, and passes the new props:

```typescript
      {complaints.length > 0 || issues.length > 0 ? (
        <Card className="mt-4 border-rose-200 dark:border-rose-500/20">
          <CardHeader>
            <CardTitle className="text-base">
              Complaints &amp; issues{" "}
              <span className="text-sm font-normal text-muted-foreground">
                ({complaints.length + issues.length})
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ComplaintsPanel
              customerKey={customerKey}
              complaints={complaints}
              issues={issues}
              currency={currency}
            />
          </CardContent>
        </Card>
      ) : null}
```

- [ ] **Step 6: Typecheck the page + panel.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && npx tsc --noEmit -p tsconfig.json 2>&1 | grep -iE "complaints-panel|customers/\[key\]/page" || echo "page+panel OK"
```

Expected: `page+panel OK`.

- [ ] **Step 7: Commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add src/components/customers/complaints-panel.tsx "src/app/customers/[key]/page.tsx" && git commit -m "$(cat <<'EOF'
feat(crm): logged-complaints table + create form in panel (§15)

Manual complaints (typed table) render above order-derived issues;
page wires listComplaints + recentComplaintCount into the panel, the
repeated-complaint opportunity, and the unified timeline.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: Due/overdue task-count badge in the app shell

**Files:**
- Create `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/task-badge.ts` (tiny server query)
- Create `/Users/magnetoid/Documents/trae_projects/roveki/src/components/task-badge.tsx` (client badge)
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/components/app-shell.tsx` (accept `taskBadge` prop; render in header after the "Customer 360 CRM" span, line 133)
- Modify `/Users/magnetoid/Documents/trae_projects/roveki/src/app/layout.tsx` (load counts; pass `taskBadge` prop)

**Interfaces:**
- Consumes: `getClient()` from `@/db`; logged-in `user.id` (scope `assigned_user_id = $1`).
- Produces: `getTaskBadgeCounts(userId)` → `{ overdue: number; today: number }`; `<TaskBadge counts={...} />`.

This reuses the existing dashboard query shape (dashboard.ts lines 111-113); it does NOT touch `notifications.ts` / the Resend digest.

- [ ] **Step 1: Create the server query.** Create `/Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/task-badge.ts`, using the raw `getClient()` pattern (mirrors dashboard.ts lines 109-119):

```typescript
/** Tiny app-shell badge: open tasks for the signed-in user that are overdue or
 * due today (scoped to assigned_user_id). Reuses the dashboard task-count shape;
 * does NOT touch the Resend owner digest in notifications.ts. */
import { getClient } from "@/db";

export interface TaskBadgeCounts {
  overdue: number;
  today: number;
}

export async function getTaskBadgeCounts(userId: number): Promise<TaskBadgeCounts> {
  const client = await getClient();
  const { rows } = await client.query<{ overdue: string; today: string }>(
    `SELECT
       (SELECT count(*) FROM tasks
          WHERE assigned_user_id = $1 AND status = 'open' AND due_at < now()) AS overdue,
       (SELECT count(*) FROM tasks
          WHERE assigned_user_id = $1 AND status = 'open'
            AND due_at >= date_trunc('day', now())
            AND due_at < date_trunc('day', now()) + interval '1 day') AS today`,
    [userId],
  );
  return { overdue: Number(rows[0]?.overdue ?? 0), today: Number(rows[0]?.today ?? 0) };
}
```

- [ ] **Step 2: Create the client badge.** Create `/Users/magnetoid/Documents/trae_projects/roveki/src/components/task-badge.tsx`, linking to the existing tasks/dashboard view. Render nothing when both counts are zero:

```typescript
"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { RiCalendarCheckLine } from "@/lib/icons/remix-shim";

export function TaskBadge({ counts }: { counts: { overdue: number; today: number } }) {
  const { overdue, today } = counts;
  if (overdue === 0 && today === 0) return null;
  return (
    <Link href="/dashboard" className="inline-flex items-center gap-1.5" aria-label="My tasks">
      <RiCalendarCheckLine className="size-4 text-muted-foreground" />
      {overdue > 0 ? (
        <Badge className="bg-rose-500/10 text-rose-600 dark:text-rose-400">{overdue} overdue</Badge>
      ) : null}
      {today > 0 ? (
        <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400">{today} today</Badge>
      ) : null}
    </Link>
  );
}
```

- [ ] **Step 3: Confirm `RiCalendarCheckLine` and `/dashboard` exist.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && grep -rn "RiCalendarCheckLine" src/components/customers/priority-rail.tsx && ls src/app/dashboard/page.tsx 2>/dev/null && echo "deps OK"
```

Expected: `RiCalendarCheckLine` is already used in priority-rail.tsx, and `deps OK`. If `/dashboard` does not exist, change the `href` to `/` (root) instead.

- [ ] **Step 4: Add a `taskBadge` prop to AppShell and render it.** In `/Users/magnetoid/Documents/trae_projects/roveki/src/components/app-shell.tsx`, import the badge after line 9:

```typescript
import { TaskBadge } from "@/components/task-badge";
```

Add `taskBadge` to the `AppShell` props type (lines 110-118):

```typescript
export function AppShell({
  children,
  user,
  companyName,
  taskBadge,
}: {
  children: React.ReactNode;
  user: SessionUser | null;
  companyName?: string;
  taskBadge?: { overdue: number; today: number } | null;
}) {
```

Render it in the header, between the "Customer 360 CRM" span (line 133) and the `user ? ...` block (line 134):

```typescript
          <span className="hidden text-sm text-muted-foreground sm:inline">{adminChrome ? "Super Admin" : "Customer 360 CRM"}</span>
          {!adminChrome && taskBadge ? <TaskBadge counts={taskBadge} /> : null}
          {user ? (
            <div className="ml-auto">
              <UserMenu user={user} />
            </div>
          ) : null}
```

- [ ] **Step 5: Load counts in the layout and pass them in.** In `/Users/magnetoid/Documents/trae_projects/roveki/src/app/layout.tsx`, import the helper after line 9:

```typescript
import { getTaskBadgeCounts } from "@/lib/crm/task-badge";
```

After `const [user, prefs] = await Promise.all(...)` (line 31), compute the badge only when signed in, then pass it to `AppShell`:

```typescript
  const [user, prefs] = await Promise.all([getCurrentUser(), getProjectPreferences()]);
  const taskBadge = user ? await getTaskBadgeCounts(user.id) : null;
```

Update the `AppShell` JSX (lines 39-44):

```typescript
          <AppShell
            user={user ? { name: user.name, email: user.email, role: user.role } : null}
            companyName={prefs.companyName}
            taskBadge={taskBadge}
          >
            {children}
          </AppShell>
```

- [ ] **Step 6: Typecheck the badge, shell and layout.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && npx tsc --noEmit -p tsconfig.json 2>&1 | grep -iE "task-badge|app-shell|app/layout" || echo "badge OK"
```

Expected: `badge OK`.

- [ ] **Step 7: Run the full test suite as a regression check.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && pnpm test 2>&1 | tail -20
```

Expected: all colocated tests (including Tasks 3-5) pass.

- [ ] **Step 8: Commit.** Run:

```bash
cd /Users/magnetoid/Documents/trae_projects/roveki && git add src/lib/crm/task-badge.ts src/components/task-badge.tsx src/components/app-shell.tsx src/app/layout.tsx && git commit -m "$(cat <<'EOF'
feat(crm): due/overdue task badge in app shell (§9)

Tiny scoped task-count query + client badge in the header; reuses the
dashboard task-count shape. Does not touch the Resend owner digest.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

## Phase 3 — Engagement & messaging depth

This phase adds engagement signals on top of data we already own (Omnisend status/recency + on-site tracking events). No schema changes: engagement is computed on read. All five items are additive. Order: pure logic + tests first, then the read query that feeds them, then the dashboard widget query, then UI.

> Migration 3: **none**. Engagement and the email-status health adjustment are computed on read from `omnisend_contacts` + `tracking_events`. A cache is not needed — these are per-view reads on already-indexed columns (`omnisend_contacts_status_idx`, `tracking_events_*`). If a future hot path needs it, persist a `customer_metrics.engagement_band` column then, but default to compute-on-read now.

---

### Task 1: Email-status health adjustment (§12) — pure function + test

Add a behaviour-preserving engagement adjustment to health scoring: a penalty when an Omnisend row exists AND `status === "unsubscribed"`, plus a small recency decay from `omnisendUpdatedAt`. When no Omnisend row exists (null), the adjustment is exactly `0` (health unchanged).

**Files:**
- Modify `src/lib/analytics/scoring.ts` (add `engagementHealthAdjustment` after `baseHealth`, line 109)
- Modify `src/lib/analytics/scoring.test.ts` (add tests; import list lines 3–13)

**Interfaces:**
- Produces `engagementHealthAdjustment(arg: { status: string | null; omnisendUpdatedAt: string | Date | null; now?: Date }): number` — a signed integer delta (pre-clamp), `0` when `status == null`.
- Consumes nothing new (pure).

- [ ] **Step 1: Write the failing test.** Append to `src/lib/analytics/scoring.test.ts`:
```typescript
import { engagementHealthAdjustment } from "./scoring";

test("engagementHealthAdjustment is 0 when there is no Omnisend row (null status)", () => {
  // Behaviour-preserving: customers never synced must be unaffected.
  assert.equal(engagementHealthAdjustment({ status: null, omnisendUpdatedAt: null }), 0);
  assert.equal(engagementHealthAdjustment({ status: null, omnisendUpdatedAt: "2026-06-01T00:00:00Z" }), 0);
});

test("engagementHealthAdjustment penalises unsubscribed contacts", () => {
  const now = new Date("2026-06-29T00:00:00Z");
  assert.equal(engagementHealthAdjustment({ status: "unsubscribed", omnisendUpdatedAt: now, now }), -12);
});

test("engagementHealthAdjustment rewards recent activity and decays stale subscribers", () => {
  const now = new Date("2026-06-29T00:00:00Z");
  const recent = new Date(now.getTime() - 10 * 86_400_000); // 10 days ago
  const stale = new Date(now.getTime() - 200 * 86_400_000); // ~200 days ago
  assert.equal(engagementHealthAdjustment({ status: "subscribed", omnisendUpdatedAt: recent, now }), 5);
  assert.equal(engagementHealthAdjustment({ status: "subscribed", omnisendUpdatedAt: stale, now }), -5);
  // Subscribed but unknown recency → neutral.
  assert.equal(engagementHealthAdjustment({ status: "subscribed", omnisendUpdatedAt: null, now }), 0);
});
```

- [ ] **Step 2: Run the test — expect FAIL** (`engagementHealthAdjustment` is not exported yet):
```
node --import tsx --test src/lib/analytics/scoring.test.ts
```
Expect: `TypeError: engagementHealthAdjustment is not a function` / import error.

- [ ] **Step 3: Implement the function.** Add to `src/lib/analytics/scoring.ts` immediately after `baseHealth` (after line 109):
```typescript
/**
 * Engagement adjustment for health (§12), from Omnisend status + recency.
 * Returns a signed pre-clamp delta. Behaviour-preserving: returns 0 when there
 * is no Omnisend row (status == null) so unsynced customers are unaffected.
 *
 * Uses `omnisendUpdatedAt` (last Omnisend activity), NOT `syncedAt` (our fetch).
 */
export function engagementHealthAdjustment(arg: {
  status: string | null;
  omnisendUpdatedAt: string | Date | null;
  now?: Date;
}): number {
  if (arg.status == null) return 0; // no row → no change
  if (arg.status === "unsubscribed") return -12;
  if (arg.omnisendUpdatedAt == null) return 0; // subscribed, unknown recency → neutral
  const now = arg.now ?? new Date();
  const updated = new Date(arg.omnisendUpdatedAt);
  if (Number.isNaN(updated.getTime())) return 0;
  const days = (now.getTime() - updated.getTime()) / DAY;
  if (days <= 30) return 5; // recently active
  if (days >= 120) return -5; // gone quiet
  return 0;
}
```
(`DAY` is already declared at line 3.)

- [ ] **Step 4: Wire it into `computeHealth` (still behaviour-preserving when null).** In `src/lib/crm/customer-profile.ts`, extend the `computeHealth` signature and apply the delta. Change the import on line 7 and the function at lines 165–180:

Import (line 7):
```typescript
import { healthBaseScore, healthStatusOf, engagementHealthAdjustment } from "@/lib/analytics/scoring";
```
Function (replace lines 165–180):
```typescript
export function computeHealth(
  s: ProfileSummary,
  extras?: {
    marginPct?: number | null;
    refundRate?: number;
    productVariety?: number;
    engagement?: { status: string | null; omnisendUpdatedAt: string | Date | null } | null;
  },
): HealthScore {
  // Base score (RFM + overdue) is shared with the persisted recompute health.
  let score = healthBaseScore(s.rScore ?? 0, s.fScore ?? 0, s.mScore ?? 0, s.reorderStatus ?? "");

  // Per-view extras refine the score on the profile (not persisted).
  if (extras) {
    if (extras.marginPct != null) score += extras.marginPct >= 35 ? 5 : extras.marginPct < 10 ? -5 : 0;
    if (extras.refundRate != null && extras.refundRate > 0.1) score -= 10;
    if (extras.productVariety != null && extras.productVariety >= 5) score += 5;
    // Email engagement (§12): 0 when no Omnisend row → behaviour-preserving.
    if (extras.engagement)
      score += engagementHealthAdjustment({
        status: extras.engagement.status,
        omnisendUpdatedAt: extras.engagement.omnisendUpdatedAt,
      });
  }
  score = Math.max(0, Math.min(100, score));
  return { score, status: healthStatusOf(score, s.rfmSegment, s.frequencyBand) };
}
```
Note: the existing call at lines 453–457 passes no `engagement` key, so behaviour is unchanged until Task 3 wires the data in.

- [ ] **Step 5: Run — expect PASS:**
```
node --import tsx --test src/lib/analytics/scoring.test.ts
```
Expect all tests (existing + 3 new) to pass.

- [ ] **Step 6: Commit.**
```
git add src/lib/analytics/scoring.ts src/lib/analytics/scoring.test.ts src/lib/crm/customer-profile.ts
git commit -m "$(cat <<'EOF'
feat(crm): email-status engagement adjustment in health scoring (§12)

Adds engagementHealthAdjustment() — penalises unsubscribed, rewards recent
Omnisend activity, decays stale subscribers. Returns 0 when no Omnisend row
exists, so health is behaviour-preserving for unsynced customers. Wired into
computeHealth via an optional `engagement` extra (data wired in a later task).

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Engagement band — pure function + test (§7)

A pure classifier that maps Omnisend status/recency + on-site tracking recency to a single band. No DB import (mirrors `templates.ts` — safe to import in client components).

**Files:**
- Create `src/lib/crm/engagement.ts`
- Create `src/lib/crm/engagement.test.ts`

**Interfaces:**
- Produces `type EngagementBand = "highly" | "moderately" | "not_engaging" | "unsubscribed" | "sms_only" | "whatsapp_only"`
- Produces `engagementBand(input: EngagementInput): EngagementBand` where
  `EngagementInput = { status: string | null; omnisendUpdatedAt: string | Date | null; lastTrackingAt: string | Date | null; hasSmsEngagement?: boolean; hasWhatsappEngagement?: boolean; now?: Date }`
- Produces `ENGAGEMENT_LABELS: Record<EngagementBand, string>` and `engagementBadgeClass(band: EngagementBand): string` for UI reuse.

- [ ] **Step 1: Write the failing test.** Create `src/lib/crm/engagement.test.ts`:
```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { engagementBand, ENGAGEMENT_LABELS } from "./engagement";

const now = new Date("2026-06-29T00:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

test("unsubscribed always wins", () => {
  assert.equal(
    engagementBand({ status: "unsubscribed", omnisendUpdatedAt: now, lastTrackingAt: now, now }),
    "unsubscribed",
  );
});

test("recent email activity AND recent site activity is highly engaging", () => {
  assert.equal(
    engagementBand({ status: "subscribed", omnisendUpdatedAt: daysAgo(5), lastTrackingAt: daysAgo(3), now }),
    "highly",
  );
});

test("subscribed but quiet on both channels is not engaging", () => {
  assert.equal(
    engagementBand({ status: "subscribed", omnisendUpdatedAt: daysAgo(200), lastTrackingAt: daysAgo(120), now }),
    "not_engaging",
  );
});

test("one fresh signal is moderately engaging", () => {
  assert.equal(
    engagementBand({ status: "subscribed", omnisendUpdatedAt: daysAgo(5), lastTrackingAt: null, now }),
    "moderately",
  );
});

test("channel exclusivity overrides when email isn't the channel", () => {
  // Not email-subscribed, but engaged over SMS only.
  assert.equal(
    engagementBand({ status: "nonSubscribed", omnisendUpdatedAt: null, lastTrackingAt: null, hasSmsEngagement: true, now }),
    "sms_only",
  );
  assert.equal(
    engagementBand({ status: "nonSubscribed", omnisendUpdatedAt: null, lastTrackingAt: null, hasWhatsappEngagement: true, now }),
    "whatsapp_only",
  );
});

test("null everything (never synced) is not engaging, not a crash", () => {
  assert.equal(
    engagementBand({ status: null, omnisendUpdatedAt: null, lastTrackingAt: null, now }),
    "not_engaging",
  );
});

test("every band has a label", () => {
  for (const b of ["highly", "moderately", "not_engaging", "unsubscribed", "sms_only", "whatsapp_only"] as const)
    assert.ok(ENGAGEMENT_LABELS[b]);
});
```

- [ ] **Step 2: Run — expect FAIL** (module does not exist):
```
node --import tsx --test src/lib/crm/engagement.test.ts
```
Expect: `Cannot find module './engagement'`.

- [ ] **Step 3: Implement.** Create `src/lib/crm/engagement.ts`:
```typescript
/** Engagement band (§7). PURE module — no DB, safe to import in client
 * components (mirrors templates.ts). Combines Omnisend subscription status +
 * recency with on-site tracking recency and per-channel engagement flags. */

export type EngagementBand =
  | "highly"
  | "moderately"
  | "not_engaging"
  | "unsubscribed"
  | "sms_only"
  | "whatsapp_only";

export interface EngagementInput {
  status: string | null; // Omnisend subscription: subscribed | unsubscribed | nonSubscribed
  omnisendUpdatedAt: string | Date | null; // last Omnisend activity (NOT syncedAt)
  lastTrackingAt: string | Date | null; // most recent on-site tracking event
  hasSmsEngagement?: boolean; // engaged over SMS but not email
  hasWhatsappEngagement?: boolean; // engaged over WhatsApp but not email
  now?: Date;
}

const DAY = 86_400_000;
const EMAIL_FRESH_DAYS = 90; // Omnisend activity within → "fresh" email signal
const SITE_FRESH_DAYS = 60; // tracking activity within → "fresh" site signal

function daysSince(value: string | Date | null, now: Date): number | null {
  if (value == null) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return (now.getTime() - d.getTime()) / DAY;
}

export function engagementBand(input: EngagementInput): EngagementBand {
  const now = input.now ?? new Date();

  // Hard stop: an explicit unsubscribe trumps everything.
  if (input.status === "unsubscribed") return "unsubscribed";

  const emailDays = daysSince(input.omnisendUpdatedAt, now);
  const siteDays = daysSince(input.lastTrackingAt, now);
  const emailFresh = emailDays != null && emailDays <= EMAIL_FRESH_DAYS;
  const siteFresh = siteDays != null && siteDays <= SITE_FRESH_DAYS;

  // Channel exclusivity: when email isn't a live channel but another is.
  const emailLive = input.status === "subscribed" && emailFresh;
  if (!emailLive) {
    if (input.hasSmsEngagement) return "sms_only";
    if (input.hasWhatsappEngagement) return "whatsapp_only";
  }

  const fresh = (emailFresh ? 1 : 0) + (siteFresh ? 1 : 0);
  if (fresh >= 2) return "highly";
  if (fresh === 1) return "moderately";
  return "not_engaging";
}

export const ENGAGEMENT_LABELS: Record<EngagementBand, string> = {
  highly: "Highly engaging",
  moderately: "Moderately engaging",
  not_engaging: "Not engaging",
  unsubscribed: "Unsubscribed",
  sms_only: "SMS only",
  whatsapp_only: "WhatsApp only",
};

export function engagementBadgeClass(band: EngagementBand): string {
  switch (band) {
    case "highly":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";
    case "moderately":
      return "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300";
    case "unsubscribed":
      return "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300";
    case "sms_only":
    case "whatsapp_only":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300";
    default:
      return "bg-muted text-muted-foreground";
  }
}
```

- [ ] **Step 4: Run — expect PASS:**
```
node --import tsx --test src/lib/crm/engagement.test.ts
```
Expect all tests pass.

- [ ] **Step 5: Commit.**
```
git add src/lib/crm/engagement.ts src/lib/crm/engagement.test.ts
git commit -m "$(cat <<'EOF'
feat(crm): engagement band classifier (§7)

Pure engagementBand() maps Omnisend status/recency + tracking recency + channel
flags to one of highly/moderately/not_engaging/unsubscribed/sms_only/
whatsapp_only. No DB import (client-safe). Adds ENGAGEMENT_LABELS and
engagementBadgeClass for UI reuse.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Surface engagement recency on read (Omnisend status + tracking)

Extend the per-customer Omnisend read so `omnisendUpdatedAt` is available (currently `getOmnisendStatus` does not select it), add a tracking-recency read, and feed both into `computeHealth` (Task 1) so the email-status adjustment actually applies.

**Files:**
- Modify `src/lib/omnisend/enrich.ts` (`OmnisendStatus` interface lines 66–73; `getOmnisendStatus` SELECT lines 76–84)
- Modify `src/lib/crm/customer-profile.ts` (`getCustomerProfile`: add tracking read + pass `engagement` into `computeHealth`; expose on profile)

**Interfaces:**
- Produces `OmnisendStatus.omnisendUpdatedAt: string | Date | null`
- Produces `CustomerProfile.engagement: { status: string | null; omnisendUpdatedAt: string | Date | null; lastTrackingAt: string | null }`
- Consumes `engagementHealthAdjustment` (Task 1) indirectly via `computeHealth`

- [ ] **Step 1: Add `omnisendUpdatedAt` to `OmnisendStatus`.** In `src/lib/omnisend/enrich.ts` replace the interface (lines 66–73):
```typescript
export interface OmnisendStatus {
  status: string | null;
  emailStatus: string | null;
  consentAt: string | Date | null;
  tags: string[] | null;
  segmentsCount: number | null;
  omnisendUpdatedAt: string | Date | null; // last Omnisend activity (for §7/§12 recency)
  syncedAt: string | Date | null;
}
```

- [ ] **Step 2: Select it in `getOmnisendStatus`.** Replace the SELECT (lines 76–84):
```typescript
export async function getOmnisendStatus(customerKey: string): Promise<OmnisendStatus | null> {
  const { rows } = await getClient().query(
    `SELECT status, email_status AS "emailStatus", consent_at AS "consentAt",
            tags, segments_count AS "segmentsCount",
            omnisend_updated_at AS "omnisendUpdatedAt", synced_at AS "syncedAt"
       FROM omnisend_contacts WHERE customer_key = $1`,
    [customerKey],
  );
  return (rows[0] as unknown as OmnisendStatus | undefined) ?? null;
}
```

- [ ] **Step 3: Add the `engagement` field to the profile type.** In `src/lib/crm/customer-profile.ts`, add to the `CustomerProfile` interface (after line 160, before the closing `}` at line 161):
```typescript
  engagement: { status: string | null; omnisendUpdatedAt: string | null; lastTrackingAt: string | null };
```

- [ ] **Step 4: Read Omnisend status + last tracking event inside `getCustomerProfile`.** Add these two queries just before the `refundRate` block (before line 449). Use the raw client already declared as `client` (line 185):
```typescript
  const { rows: engRows } = await client.query<{ status: string | null; omnisendUpdatedAt: string | null }>(
    `SELECT status, omnisend_updated_at AS "omnisendUpdatedAt"
       FROM omnisend_contacts WHERE customer_key = $1 LIMIT 1`,
    [customerKey],
  );
  const { rows: trackRows } = await client.query<{ lastTrackingAt: string | null }>(
    `SELECT MAX(created_at) AS "lastTrackingAt"
       FROM tracking_events WHERE customer_key = $1`,
    [customerKey],
  );
  const engagement = {
    status: engRows[0]?.status ?? null,
    omnisendUpdatedAt: engRows[0]?.omnisendUpdatedAt ?? null,
    lastTrackingAt: trackRows[0]?.lastTrackingAt ?? null,
  };
```

- [ ] **Step 5: Feed engagement into `computeHealth` and the return.** Replace the `computeHealth(...)` call (lines 453–457) with:
```typescript
  const health = computeHealth(summary, {
    marginPct: profitability?.marginPct ?? null,
    refundRate,
    productVariety: products.length,
    engagement: { status: engagement.status, omnisendUpdatedAt: engagement.omnisendUpdatedAt },
  });
```
Then add `engagement,` to the returned object (the `return { summary, ... }` block at lines 459–471), e.g. right after `health,`:
```typescript
    health,
    engagement,
```

- [ ] **Step 6: Verify the whole suite + typecheck still green** (no new unit test here — pure logic is covered by Tasks 1–2; this is the DB wiring):
```
pnpm test && pnpm exec tsc --noEmit
```
Expect: tests pass, no type errors.

- [ ] **Step 7: Commit.**
```
git add src/lib/omnisend/enrich.ts src/lib/crm/customer-profile.ts
git commit -m "$(cat <<'EOF'
feat(crm): expose Omnisend recency + tracking recency on profile read (§7/§12)

getOmnisendStatus now selects omnisend_updated_at. getCustomerProfile reads the
contact status + MAX(tracking_events.created_at) and passes them into
computeHealth, activating the email-status health adjustment, and exposes a
`engagement` object on CustomerProfile for the panel/summary.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Show engagement band on the Omnisend panel + customer summary (§7)

Display the computed band on `omnisend-panel.tsx` and in the customer 360 summary strip.

**Files:**
- Modify `src/components/customers/omnisend-panel.tsx` (props + render; current props line 15, status strip lines 24–36)
- Modify `src/app/customers/[key]/page.tsx` (pass band; `<OmnisendPanel>` at line 690; summary strip near lines 239–256)

**Interfaces:**
- Consumes `engagementBand`, `ENGAGEMENT_LABELS`, `engagementBadgeClass` from `@/lib/crm/engagement` (Task 2)
- Consumes `profile.engagement` (Task 3)
- `OmnisendPanel` gains prop `band?: EngagementBand | null`

- [ ] **Step 1: Accept and render the band in the panel.** In `src/components/customers/omnisend-panel.tsx`:

Add imports at the top (after line 3):
```typescript
import { ENGAGEMENT_LABELS, engagementBadgeClass, type EngagementBand } from "@/lib/crm/engagement";
```
Change the component signature (line 15):
```typescript
export function OmnisendPanel({ omnisend, band }: { omnisend: OmnisendStatus | null; band?: EngagementBand | null }) {
```
Add a band badge inside the status strip — insert right after the `<span className={...}>{st.label}</span>` line (after line 25):
```typescript
        {band ? (
          <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${engagementBadgeClass(band)}`}>
            {ENGAGEMENT_LABELS[band]}
          </span>
        ) : null}
```

- [ ] **Step 2: Compute the band on the customer page and pass it down.** In `src/app/customers/[key]/page.tsx`:

Add the import near the other `@/lib/crm` imports (e.g. by line 7 area):
```typescript
import { engagementBand } from "@/lib/crm/engagement";
```
After `const cadence = ...` (line 165), compute the band once from the profile's engagement data:
```typescript
  const engagement = profile.engagement;
  const band = engagementBand({
    status: engagement.status,
    omnisendUpdatedAt: engagement.omnisendUpdatedAt,
    lastTrackingAt: engagement.lastTrackingAt,
  });
```
Update the panel usage (line 690):
```typescript
        <OmnisendPanel omnisend={omnisend} band={band} />
```

- [ ] **Step 3: Add the band to the summary strip.** In `src/app/customers/[key]/page.tsx`, inside the contact summary block that already renders `omnisend?.status` (around lines 241–256), add a band chip next to it. Insert after the existing Omnisend status chip's closing element (just before the block that checks `enrichment?.website`):
```typescript
          <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${engagementBadgeClass(band)}`}>
            {ENGAGEMENT_LABELS[band]}
          </span>
```
Add the labels/class import at the top of the page alongside `engagementBand`:
```typescript
import { engagementBand, ENGAGEMENT_LABELS, engagementBadgeClass } from "@/lib/crm/engagement";
```

- [ ] **Step 4: Typecheck + run app build of the route.** No unit test (UI). Verify it compiles:
```
pnpm exec tsc --noEmit
```
Expect: no type errors.

- [ ] **Step 5: Commit.**
```
git add src/components/customers/omnisend-panel.tsx "src/app/customers/[key]/page.tsx"
git commit -m "$(cat <<'EOF'
feat(crm): show engagement band on Omnisend panel + customer summary (§7)

Computes engagementBand once on the server from profile.engagement and renders
a coloured band chip in the Omnisend panel and the 360 summary strip.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Abandoned-cart / browsed-no-order dashboard widget (§21)

A widget listing customers who fired `add_to_cart` or `product_view` recently with NO later `checkout`/order in the window. Mirrors the `dashboard.ts` widget pattern and is owned-book-scoped for reps.

**Files:**
- Modify `src/lib/crm/dashboard.ts` (add `DashAbandoned` type + query; `DashboardData` lines 56–73; `Promise.all` block lines 91–191; return lines 194–211)
- Modify `src/app/dashboard/page.tsx` (destructure + render a widget inside `<DraggableWidgetList>`)

**Interfaces:**
- Produces `interface DashAbandoned { customerKey: string; name: string; lastEventType: string; lastEventName: string | null; lastEventAt: string | null }`
- Produces `DashboardData.abandoned: DashAbandoned[]`
- Consumes `tracking_events` (`type IN ('product_view','add_to_cart')`, `checkout`), `customer_metrics`, `customer_ownership`

- [ ] **Step 1: Add the type.** In `src/lib/crm/dashboard.ts`, after the `DashOrder` interface (after line 54):
```typescript
export interface DashAbandoned {
  customerKey: string;
  name: string;
  lastEventType: string; // add_to_cart | product_view
  lastEventName: string | null; // product / event name
  lastEventAt: string | null;
}
```
Add it to `DashboardData` (inside the interface, after `newCustomers: DashCustomer[];` at line 72):
```typescript
  abandoned: DashAbandoned[];
```

- [ ] **Step 2: Add the query to the `Promise.all`.** In `getDashboard`, add a new entry to the destructured array (after `{ rows: newCustomers },` at line 99):
```typescript
    { rows: abandoned },
```
and append this query as the last element of the `Promise.all([...])` array (after the `newCustomers` query that ends at line 190, before the closing `])`). It is owned-book-scoped via `ownJoin`/`ownParams` exactly like the customer widgets:
```typescript
    client.query<DashAbandoned>(
      `SELECT m.customer_key AS "customerKey", ${NAME_EXPR} AS name,
              te.type AS "lastEventType", te.name AS "lastEventName",
              te.created_at AS "lastEventAt"
       FROM customer_metrics m
       ${ownJoin}
       JOIN LATERAL (
         SELECT e.type, e.name, e.created_at
           FROM tracking_events e
          WHERE e.customer_key = m.customer_key
            AND e.type IN ('product_view','add_to_cart')
            AND e.created_at > now() - interval '14 days'
          ORDER BY e.created_at DESC
          LIMIT 1
       ) te ON true
       WHERE NOT EXISTS (
         SELECT 1 FROM tracking_events c
          WHERE c.customer_key = m.customer_key
            AND c.type = 'checkout'
            AND c.created_at >= te.created_at
       )
       AND NOT EXISTS (
         SELECT 1 FROM woo_orders o
          WHERE o.email_normalized = m.customer_key
            AND o.date_created >= te.created_at
       )
       ORDER BY te.created_at DESC
       LIMIT 12`,
      ownParams,
    ),
```
(`NAME_EXPR` line 9 and `ownJoin`/`ownParams` lines 88–89 are already in scope.)

- [ ] **Step 3: Return it.** Add `abandoned,` to the returned object in `getDashboard` (after `newCustomers,` at line 210):
```typescript
    newCustomers,
    abandoned,
```

- [ ] **Step 4: Render the widget on the dashboard.** In `src/app/dashboard/page.tsx`:

Add to the destructure (line 118) — change to include `abandoned`:
```typescript
  const { counts, scopeLabel, tasks, dueReorder, atRiskVips, unassigned, recentNotes, recentOrders, newCustomers, abandoned } = data;
```
Add the `DashAbandoned` type import (line 4):
```typescript
import { getDashboard, type DashCustomer, type DashTask, type DashOrder, type DashAbandoned } from "@/lib/crm/dashboard";
```
Add the cart icon import (line 2 already imports `RiShoppingCartLine`).
Add a presentational row helper near `OrderRow` (after line 103):
```typescript
function AbandonedRow({ a }: { a: DashAbandoned }) {
  return (
    <div className="group flex items-center justify-between gap-3 rounded-lg border border-transparent px-2 py-3 transition-all duration-200 hover:border-border/70 hover:bg-muted/35">
      <div className="min-w-0">
        <Link href={custHref(a.customerKey)} className="text-base font-semibold text-foreground hover:text-primary hover:underline transition-colors">
          {a.name}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary" className="text-xs">
            {a.lastEventType === "add_to_cart" ? "Added to cart" : "Viewed product"}
          </Badge>
          {a.lastEventName ? <span className="truncate font-medium text-foreground">{a.lastEventName}</span> : null}
        </div>
      </div>
      {a.lastEventAt ? <span className="shrink-0 text-sm text-muted-foreground">{formatRelative(a.lastEventAt)}</span> : null}
    </div>
  );
}
```
Add a widget as a direct child of `<DraggableWidgetList>` (e.g. right before `<CalendarWidget ... />` at line 300):
```typescript
        <div className="h-full">
          <CardHeader className="border-b pb-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg font-bold">
                  <RiShoppingCartLine className="size-5" /> Browsed, no order — {scopeLabel}
                </CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">Recent cart adds and product views with no checkout since — warm outreach.</p>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            {abandoned.length === 0 ? (
              <p className="text-base text-muted-foreground">No abandoned browsing in the last 14 days.</p>
            ) : (
              <div className="flex flex-col">
                {abandoned.map((a) => (
                  <AbandonedRow key={`${a.customerKey}-${a.lastEventAt}`} a={a} />
                ))}
              </div>
            )}
          </CardContent>
        </div>
```

- [ ] **Step 5: Typecheck.** No unit test (DB-backed widget; logic is the SQL):
```
pnpm exec tsc --noEmit
```
Expect: no type errors.

- [ ] **Step 6: Commit.**
```
git add src/lib/crm/dashboard.ts src/app/dashboard/page.tsx
git commit -m "$(cat <<'EOF'
feat(crm): browsed-no-order dashboard widget (§21)

Adds DashAbandoned + a getDashboard query for customers with a recent
add_to_cart/product_view and no later checkout or order (14-day window),
owned-book-scoped for reps. Renders a "Browsed, no order" widget.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Store product / reorder URLs — pure URL builder + test (§10)

A pure helper to build a store product URL and a reorder URL from a base store URL + product slug/id. Used by the composer and per-product suggestions. Pure → unit-tested.

**Files:**
- Create `src/lib/crm/store-links.ts`
- Create `src/lib/crm/store-links.test.ts`

**Interfaces:**
- Produces `productUrl(baseUrl: string | null, p: { slug?: string | null; id?: number | null }): string | null`
- Produces `reorderUrl(baseUrl: string | null, p: { slug?: string | null; id?: number | null }): string | null`
- Consumes the normalized `wooStoreUrl` from `getCredentials()` (already trailing-slash-stripped).

- [ ] **Step 1: Write the failing test.** Create `src/lib/crm/store-links.test.ts`:
```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { productUrl, reorderUrl } from "./store-links";

test("productUrl prefers slug, falls back to id, null when neither", () => {
  assert.equal(productUrl("https://shop.test", { slug: "roveki-cream", id: 42 }), "https://shop.test/product/roveki-cream");
  assert.equal(productUrl("https://shop.test", { slug: null, id: 42 }), "https://shop.test/?p=42");
  assert.equal(productUrl("https://shop.test", { slug: null, id: null }), null);
});

test("URL builders are null-safe when base is missing", () => {
  assert.equal(productUrl(null, { slug: "x", id: 1 }), null);
  assert.equal(reorderUrl(null, { slug: "x", id: 1 }), null);
});

test("reorderUrl adds the product to the cart", () => {
  assert.equal(reorderUrl("https://shop.test", { slug: "x", id: 42 }), "https://shop.test/?add-to-cart=42");
  // No id → fall back to the product page.
  assert.equal(reorderUrl("https://shop.test", { slug: "roveki-cream", id: null }), "https://shop.test/product/roveki-cream");
});

test("a trailing slash on the base is tolerated", () => {
  assert.equal(productUrl("https://shop.test/", { slug: "x", id: 1 }), "https://shop.test/product/x");
});
```

- [ ] **Step 2: Run — expect FAIL** (module missing):
```
node --import tsx --test src/lib/crm/store-links.test.ts
```
Expect: `Cannot find module './store-links'`.

- [ ] **Step 3: Implement.** Create `src/lib/crm/store-links.ts`:
```typescript
/** Store URL builders (§10). PURE — no DB. The base store URL comes from
 * getCredentials().wooStoreUrl (already trailing-slash-stripped); we still
 * tolerate a trailing slash here for safety. WooCommerce permalinks:
 *   product page : {base}/product/{slug}  (or fallback {base}/?p={id})
 *   add to cart  : {base}/?add-to-cart={id} */

function normBase(baseUrl: string | null): string | null {
  if (!baseUrl) return null;
  const b = baseUrl.trim().replace(/\/+$/, "");
  return b.length ? b : null;
}

export function productUrl(baseUrl: string | null, p: { slug?: string | null; id?: number | null }): string | null {
  const base = normBase(baseUrl);
  if (!base) return null;
  if (p.slug) return `${base}/product/${p.slug}`;
  if (p.id != null) return `${base}/?p=${p.id}`;
  return null;
}

export function reorderUrl(baseUrl: string | null, p: { slug?: string | null; id?: number | null }): string | null {
  const base = normBase(baseUrl);
  if (!base) return null;
  if (p.id != null) return `${base}/?add-to-cart=${p.id}`;
  if (p.slug) return `${base}/product/${p.slug}`; // can't add-to-cart without id → product page
  return null;
}
```

- [ ] **Step 4: Run — expect PASS:**
```
node --import tsx --test src/lib/crm/store-links.test.ts
```
Expect all tests pass.

- [ ] **Step 5: Commit.**
```
git add src/lib/crm/store-links.ts src/lib/crm/store-links.test.ts
git commit -m "$(cat <<'EOF'
feat(crm): pure store product/reorder URL builders (§10)

productUrl/reorderUrl build WooCommerce product and add-to-cart links from the
store base URL + product slug/id. Null-safe when the base or identifiers are
missing.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Per-product suggested reorder message + copy action (§17)

In the reorder-cadence section, render a template-rendered suggested reorder line per product with a copy-to-clipboard action. Reuses `renderTemplate` (with the `reorder` + `productrec` templates) and the `productUrl`/`reorderUrl` builders.

**Files:**
- Create `src/components/customers/suggested-reorder.tsx` (client component — copy button)
- Modify `src/app/customers/[key]/page.tsx` (build store URL once; render inside each cadence card, lines 630–657)

**Interfaces:**
- Consumes `renderTemplate`, `DEFAULT_TEMPLATES` from `@/lib/crm/templates`; `reorderUrl` from `@/lib/crm/store-links`
- `SuggestedReorder` props: `{ text: string; link: string | null }`

- [ ] **Step 1: Create the client copy component.** Create `src/components/customers/suggested-reorder.tsx` (mirrors the client toast/clipboard pattern of `send-message-panel.tsx`):
```typescript
"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiFileCopyLine, RiCheckLine, RiExternalLinkLine } from "@/lib/icons/remix-shim";

/** Per-product suggested reorder line (§17): a ready-to-send sentence plus a
 * copy action and an optional store reorder link. Pure presentation + clipboard. */
export function SuggestedReorder({ text, link }: { text: string; link: string | null }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link ? `${text} ${link}` : text);
      setCopied(true);
      toast.success("Suggested message copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy — copy it manually");
    }
  }

  return (
    <div className="mt-2 rounded-md bg-muted/50 p-2 text-xs">
      <p className="text-foreground">{text}</p>
      <div className="mt-1.5 flex items-center gap-2">
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-muted-foreground hover:bg-muted"
        >
          {copied ? <RiCheckLine className="size-3" /> : <RiFileCopyLine className="size-3" />} Copy
        </button>
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-muted-foreground hover:bg-muted"
          >
            <RiExternalLinkLine className="size-3" /> Reorder link
          </a>
        ) : null}
      </div>
    </div>
  );
}
```
(Confirmed icons exist in the shim: `RiFileCopyLine`, `RiCheckLine`, `RiExternalLinkLine`.)

- [ ] **Step 2: Build the suggestion data on the server page.** In `src/app/customers/[key]/page.tsx`:

Add imports (top of file, near other `@/lib/crm` imports):
```typescript
import { renderTemplate, DEFAULT_TEMPLATES } from "@/lib/crm/templates";
import { reorderUrl } from "@/lib/crm/store-links";
import { getCredentials } from "@/lib/settings";
import { SuggestedReorder } from "@/components/customers/suggested-reorder";
```
In the `Promise.all` data load (the array starting line 86), add `getCredentials()` and capture it (append to the destructure + the array). For example add `creds2` to the destructure and `getCredentials()` to the array — or reuse if `creds` already holds them; since the existing `creds` is a different shape, add a distinct binding:
```typescript
  // ... existing Promise.all destructure ..., storeCreds] = await Promise.all([
  //   ... existing entries ..., getCredentials(),
  // ]);
  const storeBaseUrl = storeCreds.wooStoreUrl ?? null;
```
After the `const cadence = ...` block (line 165), precompute per-product suggestion text/link:
```typescript
  const reorderTpl = DEFAULT_TEMPLATES.find((t) => t.key === "reorder")?.body ?? "";
  const firstNameForMsg = (displayName(s).split(" ")[0] || displayName(s));
  const cadenceSuggestions = new Map(
    cadence.map((p) => {
      const text = renderTemplate(reorderTpl, {
        name: firstNameForMsg,
        clinic: contact?.company ?? "your clinic",
        product: p.productName ?? `#${p.productId}`,
      });
      const link = reorderUrl(storeBaseUrl, { slug: null, id: p.productId });
      return [p.productId, { text, link }] as const;
    }),
  );
```
(`reorder` template body is `"Hi {name}, it's about time to restock at {clinic}. Shall I get your usual order ready?"` — `{product}` isn't in that body, so it renders cleanly; the product is conveyed by which card it sits under and the reorder link.)

- [ ] **Step 3: Render the suggestion inside each cadence card.** In the cadence map (the `<div key={p.productId} ...>` card, lines 631–656), add the component just before the card's closing `</div>` (after the frequency `<div className="mt-2 text-xs ...">...</div>` block at line 655):
```typescript
                  {cadenceSuggestions.get(p.productId) ? (
                    <SuggestedReorder
                      text={cadenceSuggestions.get(p.productId)!.text}
                      link={cadenceSuggestions.get(p.productId)!.link}
                    />
                  ) : null}
```

- [ ] **Step 4: Typecheck.** No new unit test (the renderable text is `renderTemplate` + `reorderUrl`, both unit-tested already):
```
pnpm exec tsc --noEmit
```
Expect: no type errors.

- [ ] **Step 5: Commit.**
```
git add src/components/customers/suggested-reorder.tsx "src/app/customers/[key]/page.tsx"
git commit -m "$(cat <<'EOF'
feat(crm): per-product suggested reorder message + copy action (§17)

Renders a template-rendered reorder line per product in the cadence section,
with a copy-to-clipboard button and a store reorder link (reuses renderTemplate
+ reorderUrl).

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: Product / reorder links in the composer + templates (§10)

Let the composer insert store product/reorder URLs. Adds `productUrl`/`reorderUrl` as inserts in `SendMessagePanel` and exposes the store base URL + the customer's top product to it.

**Files:**
- Modify `src/components/customers/send-message-panel.tsx` (props + a "Insert link" control; template buttons lines 143–156)
- Modify `src/app/customers/[key]/page.tsx` (pass `storeBaseUrl` + `topProductSlug`/`topProductId` to `<SendMessagePanel>`, line 406)

**Interfaces:**
- `SendMessagePanel` gains props: `storeBaseUrl: string | null; topProduct: { id: number | null; slug: string | null; name: string | null } | null`
- Consumes `productUrl`, `reorderUrl` from `@/lib/crm/store-links` (Task 6)

- [ ] **Step 1: Extend `SendMessagePanel` props + insert buttons.** In `src/components/customers/send-message-panel.tsx`:

Add the import (after line 10):
```typescript
import { productUrl, reorderUrl } from "@/lib/crm/store-links";
```
Add the two props to the destructure (after `canEdit,` line 24) and the type block (after `canEdit: boolean;` line 35):
```typescript
  storeBaseUrl,
  topProduct,
```
```typescript
  storeBaseUrl: string | null;
  topProduct: { id: number | null; slug: string | null; name: string | null } | null;
```
Compute the links near `firstName` (after line 48):
```typescript
  const prodLink = topProduct ? productUrl(storeBaseUrl, { slug: topProduct.slug, id: topProduct.id }) : null;
  const cartLink = topProduct ? reorderUrl(storeBaseUrl, { slug: topProduct.slug, id: topProduct.id }) : null;
```
Add an "Insert link" row right after the template-buttons block (after the closing `</div>` of the template buttons at line 156):
```typescript
            {prodLink || cartLink ? (
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span>Insert:</span>
                {prodLink ? (
                  <button
                    type="button"
                    onClick={() => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}${prodLink}`)}
                    className="rounded border px-2 py-0.5 hover:bg-muted/50"
                  >
                    Product link
                  </button>
                ) : null}
                {cartLink ? (
                  <button
                    type="button"
                    onClick={() => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}${cartLink}`)}
                    className="rounded border px-2 py-0.5 hover:bg-muted/50"
                  >
                    Reorder link
                  </button>
                ) : null}
              </div>
            ) : null}
```

- [ ] **Step 2: Pass the data from the customer page.** In `src/app/customers/[key]/page.tsx`, derive the customer's top product (highest spend — `products` is already ordered by `times_purchased`/`total_spent` desc from `getCustomerProfile`). After the `cadence` block (line 165 area) add:
```typescript
  const topProduct = products[0]
    ? { id: products[0].productId, slug: null as string | null, name: products[0].productName }
    : null;
```
(Note: `ProfileProduct` has no `slug`; pass `slug: null` so URL builders fall back to id-based links — `reorderUrl` uses `?add-to-cart={id}`. A follow-up could add `slug` to the product read, but id links are correct today.)
Update the `<SendMessagePanel ... />` usage (lines 406–417) to add the two new props:
```typescript
          aiConfigured={aiOn}
          canEdit={canAssign}
          storeBaseUrl={storeBaseUrl}
          topProduct={topProduct}
```
(`storeBaseUrl` was introduced in Task 7 Step 2; if Tasks are reordered, also add `getCredentials()` to the `Promise.all` here.)

- [ ] **Step 3: Typecheck.** UI wiring, no new unit test (link logic covered by `store-links.test.ts`):
```
pnpm exec tsc --noEmit
```
Expect: no type errors.

- [ ] **Step 4: Full suite sanity + commit.**
```
pnpm test
```
Expect: all tests pass.
```
git add src/components/customers/send-message-panel.tsx "src/app/customers/[key]/page.tsx"
git commit -m "$(cat <<'EOF'
feat(crm): product/reorder link inserts in the composer (§10)

SendMessagePanel can insert the customer's top-product store link and a reorder
(add-to-cart) link into the message body, built from the store base URL +
product id via the pure store-links helpers.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

## Phase 4 — Omnisend Campaign Intelligence

This phase adds **account-level** Omnisend campaign stats (the only granularity the public API exposes) plus a best-effort typed read of engagement-ish `customProperties` already on synced contacts. It follows the read-only enrichment pattern of `src/lib/omnisend/enrich.ts`: paginated GET, buffered upsert, `syncedAt: sql\`now()\``. The campaign sync is wired into the cron **error-isolated** (like `runDueDigests`/`runDueAutomations`) so it never fails the pipeline, and surfaced on the existing account-level `settings/connections` page — never per-customer.

> **Not in Phase 4 (explicitly out of scope — do NOT build):**
> 1. Per-contact opens/clicks/last-click timestamps — not exposed by the Omnisend public API.
> 2. Email-revenue attribution per contact — Omnisend does not map a campaign open/click to a contact or per-contact revenue.
> 3. Per-contact Omnisend-automation status — not available via the public API.
> 4. Dashboard widgets for "opened email but didn't order / clicked a campaign but didn't convert" — require per-contact engagement we cannot fetch. The Phase-3 owned-data widgets (site tracking, order history) substitute for these.
> 5. Campaign create/edit/delete — Phase 4 is read-only; mutations stay behind the `isOmnisendWriteEnabled()` gate and are out of scope.
>
> **Future-work note (do not build now):** true per-contact email engagement requires ingesting Omnisend webhooks (`contact.email_opened`, `contact.email_clicked`) — a separate initiative tracked outside this phase.

---

### Task 1: Migration 4 — `omnisend_campaigns` table

**Files:**
- Modify `src/db/schema.ts` (insert new table after `omnisendContacts`, which ends at line 594; helpers `money()`/`ts()` are defined at lines 30–32)
- Create `drizzle/NNNN_*.sql` (generated by `pnpm db:generate`)

**Interfaces:**
- Produces: `omnisendCampaigns` (Drizzle pgTable), `OmnisendCampaign = typeof omnisendCampaigns.$inferSelect`

- [ ] **Step 1: Add the `omnisendCampaigns` table to `src/db/schema.ts`.** Insert this immediately after the `omnisendContacts` table definition (after line 594, before the `customerEnrichment` comment at line 596). Columns are camelCase and auto-map to snake_case; `money()` = `numeric(14,4)` (returns as STRING), `ts()` = `timestamptz`:

```typescript
/** Account-level Omnisend campaign stats (§7). Omnisend's public API exposes
 * campaign aggregates only — NOT per-contact opens/clicks — so this table is
 * account-wide and is never joined to a customer. Refreshed by syncCampaigns(). */
export const omnisendCampaigns = pgTable(
  "omnisend_campaigns",
  {
    id: text().primaryKey(), // Omnisend campaign ID
    name: text(),
    type: text(), // email | sms | push | …
    status: text(), // draft | scheduled | sending | sent | …
    sendDate: ts(),
    sent: integer(),
    opened: integer(),
    clicked: integer(),
    revenue: money(), // numeric(14,4) — returns as STRING
    syncedAt: ts().defaultNow(),
  },
  (t) => [
    index("omnisend_campaigns_send_date_idx").on(t.sendDate),
    index("omnisend_campaigns_status_idx").on(t.status),
  ],
);

export type OmnisendCampaign = typeof omnisendCampaigns.$inferSelect;
```

- [ ] **Step 2: Generate the migration.** Run:
```bash
pnpm db:generate
```
This writes a new `drizzle/NNNN_*.sql`.

- [ ] **Step 3: Verify the SQL is ADDITIVE.** Open the newly generated `drizzle/NNNN_*.sql` and confirm it contains only `CREATE TABLE "omnisend_campaigns"` plus two `CREATE INDEX` statements — no `DROP`, no `ALTER ... DROP COLUMN`. Expected shape:
```sql
CREATE TABLE "omnisend_campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"type" text,
	"status" text,
	"send_date" timestamp with time zone,
	"sent" integer,
	"opened" integer,
	"clicked" integer,
	"revenue" numeric(14, 4),
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "omnisend_campaigns_send_date_idx" ON "omnisend_campaigns" USING btree ("send_date");--> statement-breakpoint
CREATE INDEX "omnisend_campaigns_status_idx" ON "omnisend_campaigns" USING btree ("status");
```
If anything is destructive, STOP and fix the schema before migrating.

- [ ] **Step 4: Apply the migration to Neon.** Run:
```bash
pnpm db:migrate
```
Confirm it reports the new migration applied with no errors.

- [ ] **Step 5: Commit.**
```bash
git add src/db/schema.ts drizzle/
git commit -m "feat(crm): phase 4 migration — omnisend_campaigns table (§7)

Account-level Omnisend campaign aggregates (sent/opened/clicked/revenue).
Additive CREATE TABLE + send_date/status indexes. Read-only, never
joined per-customer (the public API is account-level only).

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Pure helper — normalize campaign rows for display + account aggregates

**Files:**
- Create `src/lib/omnisend/campaign-stats.ts`
- Create `src/lib/omnisend/campaign-stats.test.ts`

**Interfaces:**
- Consumes: `OmnisendCampaign` (`from "@/db/schema"`), `toNumber` (`from "@/lib/format"`)
- Produces: `CampaignView` (type), `toCampaignView(row: OmnisendCampaign): CampaignView`, `aggregateCampaigns(rows: OmnisendCampaign[]): CampaignAggregates`

These are PURE functions (no DB, no fetch) so they get a fast Node-test-runner test first.

- [ ] **Step 1: Write the failing test** at `src/lib/omnisend/campaign-stats.test.ts`. Mirror the style of `src/lib/format.test.ts` (`import { test } from "node:test"; import assert from "node:assert/strict";`). `revenue` arrives as a STRING from Drizzle (`money()`), and `sent`/`opened`/`clicked` may be null — the helpers must coerce and guard against divide-by-zero:

```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { toCampaignView, aggregateCampaigns } from "./campaign-stats";
import type { OmnisendCampaign } from "@/db/schema";

function row(over: Partial<OmnisendCampaign> = {}): OmnisendCampaign {
  return {
    id: "c1",
    name: "Spring sale",
    type: "email",
    status: "sent",
    sendDate: new Date("2026-05-01T10:00:00Z"),
    sent: 1000,
    opened: 400,
    clicked: 50,
    revenue: "1234.5600", // money() returns STRING
    syncedAt: new Date("2026-05-02T00:00:00Z"),
    ...over,
  };
}

test("toCampaignView computes open/click rates and numeric revenue", () => {
  const v = toCampaignView(row());
  assert.equal(v.id, "c1");
  assert.equal(v.sent, 1000);
  assert.equal(v.opened, 400);
  assert.equal(v.clicked, 50);
  assert.equal(v.revenue, 1234.56); // string → number
  assert.equal(v.openRate, 0.4); // 400 / 1000
  assert.equal(v.clickRate, 0.05); // 50 / 1000
});

test("toCampaignView guards null counts and zero sent (no divide-by-zero)", () => {
  const v = toCampaignView(row({ sent: 0, opened: null, clicked: null, revenue: null }));
  assert.equal(v.sent, 0);
  assert.equal(v.opened, 0);
  assert.equal(v.clicked, 0);
  assert.equal(v.revenue, 0);
  assert.equal(v.openRate, null); // sent === 0 → rate undefined
  assert.equal(v.clickRate, null);
});

test("aggregateCampaigns sums counts/revenue and rolls up account-level rates", () => {
  const agg = aggregateCampaigns([
    row({ id: "a", sent: 1000, opened: 400, clicked: 50, revenue: "100.0000" }),
    row({ id: "b", sent: 1000, opened: 200, clicked: 50, revenue: "50.0000" }),
  ]);
  assert.equal(agg.campaigns, 2);
  assert.equal(agg.sent, 2000);
  assert.equal(agg.opened, 600);
  assert.equal(agg.clicked, 100);
  assert.equal(agg.revenue, 150);
  assert.equal(agg.openRate, 0.3); // 600 / 2000
  assert.equal(agg.clickRate, 0.05); // 100 / 2000
});

test("aggregateCampaigns over an empty list yields zeros and null rates", () => {
  const agg = aggregateCampaigns([]);
  assert.equal(agg.campaigns, 0);
  assert.equal(agg.sent, 0);
  assert.equal(agg.revenue, 0);
  assert.equal(agg.openRate, null);
  assert.equal(agg.clickRate, null);
});
```

- [ ] **Step 2: Run the test — expect FAIL** (module does not exist yet):
```bash
node --import tsx --test src/lib/omnisend/campaign-stats.test.ts
```
Expected: failure resolving `./campaign-stats` (cannot find module).

- [ ] **Step 3: Implement `src/lib/omnisend/campaign-stats.ts`.** Reuse `toNumber` from `@/lib/format` (it already coerces string→number and returns null for junk). Rates are `null` when `sent` is 0 so the UI shows an em dash rather than `NaN`:

```typescript
/** §7 Pure presenters for account-level Omnisend campaign stats. No DB / no fetch.
 * `revenue` arrives as a STRING from Drizzle money(); counts may be null. */
import type { OmnisendCampaign } from "@/db/schema";
import { toNumber } from "@/lib/format";

export interface CampaignView {
  id: string;
  name: string | null;
  type: string | null;
  status: string | null;
  sendDate: Date | string | null;
  sent: number;
  opened: number;
  clicked: number;
  revenue: number;
  openRate: number | null; // null when sent === 0
  clickRate: number | null;
}

export interface CampaignAggregates {
  campaigns: number;
  sent: number;
  opened: number;
  clicked: number;
  revenue: number;
  openRate: number | null;
  clickRate: number | null;
}

function count(v: number | null | undefined): number {
  const n = toNumber(v);
  return n == null ? 0 : n;
}

function rate(part: number, whole: number): number | null {
  return whole > 0 ? part / whole : null;
}

export function toCampaignView(row: OmnisendCampaign): CampaignView {
  const sent = count(row.sent);
  const opened = count(row.opened);
  const clicked = count(row.clicked);
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    status: row.status,
    sendDate: row.sendDate,
    sent,
    opened,
    clicked,
    revenue: count(row.revenue as unknown as number | null), // money() STRING → number
    openRate: rate(opened, sent),
    clickRate: rate(clicked, sent),
  };
}

export function aggregateCampaigns(rows: OmnisendCampaign[]): CampaignAggregates {
  let sent = 0;
  let opened = 0;
  let clicked = 0;
  let revenue = 0;
  for (const r of rows) {
    sent += count(r.sent);
    opened += count(r.opened);
    clicked += count(r.clicked);
    revenue += count(r.revenue as unknown as number | null);
  }
  return {
    campaigns: rows.length,
    sent,
    opened,
    clicked,
    revenue,
    openRate: rate(opened, sent),
    clickRate: rate(clicked, sent),
  };
}
```

- [ ] **Step 4: Run the test — expect PASS:**
```bash
node --import tsx --test src/lib/omnisend/campaign-stats.test.ts
```
Expected: all 4 tests pass.

- [ ] **Step 5: Commit.**
```bash
git add src/lib/omnisend/campaign-stats.ts src/lib/omnisend/campaign-stats.test.ts
git commit -m "feat(crm): phase 4 — pure campaign-stat presenters + tests (§7)

toCampaignView / aggregateCampaigns coerce money() STRING revenue and
nullable counts to numbers, guard divide-by-zero (rate=null when sent=0).
Node test runner, no DB.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Pure helper — typed read of engagement-ish `customProperties` (best-effort, no new fetch)

**Files:**
- Create `src/lib/omnisend/contact-engagement.ts`
- Create `src/lib/omnisend/contact-engagement.test.ts`

**Interfaces:**
- Consumes: a `customProperties: unknown` value (the `jsonb()` column already synced onto `omnisend_contacts` by `enrichFromOmnisend`, schema.ts line 590)
- Produces: `ContactEngagement` (type), `readContactEngagement(customProperties: unknown): ContactEngagement`

This normalizes whatever engagement-ish keys Omnisend happens to have written into `customProperties` (it is **not** a new API call). Keys vary by account, so we probe a small set of common aliases and return `null` for anything absent. PURE — test first.

- [ ] **Step 1: Write the failing test** at `src/lib/omnisend/contact-engagement.test.ts`:

```typescript
import { test } from "node:test";
import assert from "node:assert/strict";
import { readContactEngagement } from "./contact-engagement";

test("returns all-null for null / non-object input", () => {
  const empty = readContactEngagement(null);
  assert.equal(empty.lastOpenedAt, null);
  assert.equal(empty.lastClickedAt, null);
  assert.equal(empty.totalOpens, null);
  assert.equal(empty.totalClicks, null);
  assert.equal(readContactEngagement("nope").totalOpens, null);
  assert.equal(readContactEngagement(42).totalOpens, null);
});

test("reads canonical keys and coerces ISO dates + numeric counts", () => {
  const e = readContactEngagement({
    lastOpenedAt: "2026-05-01T10:00:00Z",
    lastClickedAt: "2026-05-02T11:00:00Z",
    totalOpens: 7,
    totalClicks: "3", // sometimes stringified
  });
  assert.equal(e.lastOpenedAt instanceof Date, true);
  assert.equal((e.lastOpenedAt as Date).toISOString(), "2026-05-01T10:00:00.000Z");
  assert.equal((e.lastClickedAt as Date).toISOString(), "2026-05-02T11:00:00.000Z");
  assert.equal(e.totalOpens, 7);
  assert.equal(e.totalClicks, 3);
});

test("accepts snake_case / alternate aliases Omnisend accounts use", () => {
  const e = readContactEngagement({
    last_opened_at: "2026-05-03T00:00:00Z",
    last_click: "2026-05-04T00:00:00Z",
    opens: 2,
    clicks: 1,
  });
  assert.equal((e.lastOpenedAt as Date).toISOString(), "2026-05-03T00:00:00.000Z");
  assert.equal((e.lastClickedAt as Date).toISOString(), "2026-05-04T00:00:00.000Z");
  assert.equal(e.totalOpens, 2);
  assert.equal(e.totalClicks, 1);
});

test("ignores junk values (bad dates, non-numeric counts)", () => {
  const e = readContactEngagement({
    lastOpenedAt: "not-a-date",
    totalOpens: "abc",
  });
  assert.equal(e.lastOpenedAt, null);
  assert.equal(e.totalOpens, null);
});
```

- [ ] **Step 2: Run the test — expect FAIL** (module missing):
```bash
node --import tsx --test src/lib/omnisend/contact-engagement.test.ts
```
Expected: failure resolving `./contact-engagement`.

- [ ] **Step 3: Implement `src/lib/omnisend/contact-engagement.ts`.** Probe a small alias list per field; reuse the date/number guard style from `enrich.ts` (`tsOrNull`) and `format.ts` (`toNumber`):

```typescript
/** §7 Best-effort, read-only normalization of engagement-ish values that may
 * already exist in an omnisend_contacts.customProperties blob (synced by
 * enrichFromOmnisend). This makes NO new Omnisend call — it just types whatever
 * the account happened to store. True per-contact open/click data is NOT exposed
 * by the Omnisend public API (see Phase 4 "Not in scope" / future webhooks note). */
import { toNumber } from "@/lib/format";

export interface ContactEngagement {
  lastOpenedAt: Date | null;
  lastClickedAt: Date | null;
  totalOpens: number | null;
  totalClicks: number | null;
}

const EMPTY: ContactEngagement = {
  lastOpenedAt: null,
  lastClickedAt: null,
  totalOpens: null,
  totalClicks: null,
};

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (obj[k] != null) return obj[k];
  }
  return undefined;
}

function dateOrNull(v: unknown): Date | null {
  if (typeof v !== "string" && !(v instanceof Date)) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function countOrNull(v: unknown): number | null {
  return toNumber(v as number | string | null | undefined);
}

export function readContactEngagement(customProperties: unknown): ContactEngagement {
  if (!customProperties || typeof customProperties !== "object") return { ...EMPTY };
  const p = customProperties as Record<string, unknown>;
  return {
    lastOpenedAt: dateOrNull(pick(p, ["lastOpenedAt", "last_opened_at", "lastOpened", "last_open"])),
    lastClickedAt: dateOrNull(pick(p, ["lastClickedAt", "last_clicked_at", "lastClicked", "last_click"])),
    totalOpens: countOrNull(pick(p, ["totalOpens", "total_opens", "opens", "openCount"])),
    totalClicks: countOrNull(pick(p, ["totalClicks", "total_clicks", "clicks", "clickCount"])),
  };
}
```

- [ ] **Step 4: Run the test — expect PASS:**
```bash
node --import tsx --test src/lib/omnisend/contact-engagement.test.ts
```
Expected: all 4 tests pass.

- [ ] **Step 5: Commit.**
```bash
git add src/lib/omnisend/contact-engagement.ts src/lib/omnisend/contact-engagement.test.ts
git commit -m "feat(crm): phase 4 — best-effort typed read of contact engagement (§7)

readContactEngagement normalizes engagement-ish customProperties already on
synced omnisend_contacts into typed dates/counts. No new fetch; tolerant of
camelCase/snake_case aliases and junk. Per-contact opens/clicks are NOT in the
public API — this only surfaces what the account already stored.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: `listCampaigns()` client fn + `syncCampaigns()` upsert + cron wiring

**Files:**
- Modify `src/lib/omnisend/client.ts` (add `listCampaigns()` after `validateOmnisend`, ends line 84; mirror the `omnisendFetch<T>` + `after` pagination of `enrich.ts` lines 132–163)
- Create `src/lib/omnisend/campaigns.ts`
- Modify `src/app/api/cron/route.ts` (add an error-isolated call, mirroring `runDueDigests` at lines 24–29)

**Interfaces:**
- Consumes: `omnisendFetch<T>` (`from "./client"`), `getDb` (`from "@/db"`), `omnisendCampaigns` (`from "@/db/schema"`), `isOmnisendConfigured` (`from "@/lib/settings"`), `sql` (`from "drizzle-orm"`)
- Produces: `OmnisendCampaignApi` (interface), `CampaignsResp` (interface), `listCampaigns(opts)` (async generator-style paginator returning all rows), `syncCampaigns(): Promise<{ scanned: number; upserted: number }>`

This task has DB/network side effects, so it is verified by typecheck + a focused run rather than a unit test (consistent with how `enrich.ts`/`sync.ts` are untested-pure-wise in this repo).

- [ ] **Step 1: Add `listCampaigns()` to `src/lib/omnisend/client.ts`.** Append after `validateOmnisend` (after line 84). It is a read-only GET that paginates with `limit`+`after` exactly like `enrich.ts`, and returns the accumulated raw rows:

```typescript
/** Raw Omnisend campaign shape (account-level aggregates only). */
export interface OmnisendCampaignApi {
  campaignID?: string;
  id?: string;
  name?: string;
  type?: string; // email | sms | push | …
  status?: string;
  startDate?: string;
  sentDate?: string;
  byChannels?: {
    email?: { sent?: number; opened?: number; clicked?: number; revenue?: number };
  };
  sent?: number;
  opened?: number;
  clicked?: number;
  revenue?: number;
}
interface CampaignsResp {
  campaigns?: OmnisendCampaignApi[];
  paging?: { next?: string | null };
}

/** Read-only: page the Omnisend Campaigns API and return every campaign.
 * Mirrors the limit+after cursor pagination used by enrichFromOmnisend. */
export async function listCampaigns(
  opts: { max?: number } = {},
): Promise<OmnisendCampaignApi[]> {
  const max = opts.max ?? Number.POSITIVE_INFINITY;
  const out: OmnisendCampaignApi[] = [];
  let after: string | undefined;
  do {
    const r = await omnisendFetch<CampaignsResp>("campaigns", { query: { limit: 100, after } });
    for (const c of r.campaigns ?? []) {
      out.push(c);
      if (out.length >= max) return out;
    }
    const next = r.paging?.next;
    after = next ? (new URL(next).searchParams.get("after") ?? undefined) : undefined;
  } while (after);
  return out;
}
```

- [ ] **Step 2: Create the sync `src/lib/omnisend/campaigns.ts`.** Mirror the buffered upsert of `enrich.ts` (lines 103–130): collect inserts, `onConflictDoUpdate` keyed on the PK, reference `excluded.*` in **snake_case**, always set `syncedAt: sql\`now()\``. Money is written as a string. Channel stats may live under `byChannels.email` or flat — coalesce both:

```typescript
/** §7 Omnisend READ sync for account-level campaign stats. Pages the Campaigns
 * API (GET only) and upserts aggregates into omnisend_campaigns. Never writes to
 * Omnisend; the API exposes account-level stats only (no per-contact engagement). */
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { omnisendCampaigns } from "@/db/schema";
import { listCampaigns, type OmnisendCampaignApi } from "./client";

type Insert = typeof omnisendCampaigns.$inferInsert;

function num(v?: number): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function tsOrNull(s?: string): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toRow(c: OmnisendCampaignApi): Insert | null {
  const id = c.campaignID ?? c.id;
  if (!id) return null;
  const ch = c.byChannels?.email;
  const revenue = num(ch?.revenue ?? c.revenue);
  return {
    id,
    name: c.name ?? null,
    type: c.type ?? null,
    status: c.status ?? null,
    sendDate: tsOrNull(c.sentDate ?? c.startDate),
    sent: num(ch?.sent ?? c.sent),
    opened: num(ch?.opened ?? c.opened),
    clicked: num(ch?.clicked ?? c.clicked),
    revenue: revenue == null ? null : String(revenue), // money() expects string
  };
}

export async function syncCampaigns(
  opts: { max?: number } = {},
): Promise<{ scanned: number; upserted: number }> {
  const db = await getDb();
  const apiRows = await listCampaigns({ max: opts.max });
  const rows = apiRows.map(toRow).filter((r): r is Insert => r !== null);
  if (!rows.length) return { scanned: apiRows.length, upserted: 0 };

  // Batch upsert (mirrors enrich.ts flush) in chunks of 500.
  let upserted = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await db
      .insert(omnisendCampaigns)
      .values(chunk)
      .onConflictDoUpdate({
        target: omnisendCampaigns.id,
        set: {
          name: sql`excluded.name`,
          type: sql`excluded.type`,
          status: sql`excluded.status`,
          sendDate: sql`excluded.send_date`,
          sent: sql`excluded.sent`,
          opened: sql`excluded.opened`,
          clicked: sql`excluded.clicked`,
          revenue: sql`excluded.revenue`,
          syncedAt: sql`now()`,
        },
      });
    upserted += chunk.length;
  }
  return { scanned: apiRows.length, upserted };
}
```

- [ ] **Step 3: Wire `syncCampaigns` into the cron, error-isolated.** Edit `src/app/api/cron/route.ts`. Add the import at the top alongside the existing ones, and add a guarded call after the automations block. It must be gated by `isOmnisendConfigured()` and wrapped in try/catch so a campaign-API failure never fails the cron (mirrors `runDueDigests` at lines 24–29). Add the import:

```typescript
import { syncCampaigns } from "@/lib/omnisend/campaigns";
import { isOmnisendConfigured } from "@/lib/settings";
```

Then replace the `return NextResponse.json({ ok: true, ...result, notifications, automations });` line (line 38) with this block:

```typescript
    // Read-only Omnisend campaign-stat refresh. Gated on an API key and wrapped
    // so an Omnisend outage never fails the cron (mirrors digests/automations).
    let campaigns: { scanned: number; upserted: number } | { error: string } | null = null;
    try {
      if (await isOmnisendConfigured()) campaigns = await syncCampaigns();
    } catch (err) {
      console.error("[cron] campaign sync failed:", err);
      campaigns = { error: err instanceof Error ? err.message : "campaign sync failed" };
    }
    return NextResponse.json({ ok: true, ...result, notifications, automations, campaigns });
```

- [ ] **Step 4: Typecheck and run the existing test suite** to confirm nothing regressed:
```bash
pnpm exec tsc --noEmit && pnpm test
```
Expected: typecheck clean, all tests pass (no test was removed).

- [ ] **Step 5: Commit.**
```bash
git add src/lib/omnisend/client.ts src/lib/omnisend/campaigns.ts src/app/api/cron/route.ts
git commit -m "feat(crm): phase 4 — listCampaigns client + syncCampaigns + cron wiring (§7)

Read-only paginated GET /campaigns (limit+after, mirrors enrich.ts) and a
buffered upsert into omnisend_campaigns. Wired into the cron error-isolated and
gated on isOmnisendConfigured() so an Omnisend outage never fails the pipeline.
Account-level aggregates only — no per-contact engagement (not in the API).

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Account-level "Recent campaigns" panel on the Connections page

**Files:**
- Create `src/lib/omnisend/campaigns-read.ts` (server read for the page)
- Create `src/components/connections/campaigns-panel.tsx` (server component, presentational)
- Modify `src/app/settings/connections/page.tsx` (render the panel below `ConnectionsPanel`)

**Interfaces:**
- Consumes: `getDb` (`from "@/db"`), `omnisendCampaigns`/`OmnisendCampaign` (`from "@/db/schema"`), `desc` (`from "drizzle-orm"`), `toCampaignView`/`aggregateCampaigns`/`CampaignView`/`CampaignAggregates` (`from "@/lib/omnisend/campaign-stats"`), `formatNumber`/`formatPercent`/`formatCurrency`/`formatRelative`/`formatDate` (`from "@/lib/format"`), `Card*` (`from "@/components/ui/card"`)
- Produces: `getRecentCampaigns(limit?)`, `<CampaignsPanel />`

This is account-level (never per-customer) and read-only. Money/rate rendering goes through the Task-2 pure helpers, so no test is needed here.

- [ ] **Step 1: Create the server read `src/lib/omnisend/campaigns-read.ts`.** It returns the most-recent campaigns plus account aggregates, both via the Task-2 pure presenters:

```typescript
/** §7 Server read for the account-level campaigns panel. Reads omnisend_campaigns
 * (populated by syncCampaigns) and shapes it with the pure presenters. */
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { omnisendCampaigns, type OmnisendCampaign } from "@/db/schema";
import {
  toCampaignView,
  aggregateCampaigns,
  type CampaignView,
  type CampaignAggregates,
} from "./campaign-stats";

export async function getRecentCampaigns(
  limit = 10,
): Promise<{ campaigns: CampaignView[]; totals: CampaignAggregates; syncedAt: Date | null }> {
  const db = await getDb();
  const rows = (await db
    .select()
    .from(omnisendCampaigns)
    .orderBy(desc(omnisendCampaigns.sendDate))
    .limit(limit)) as OmnisendCampaign[];
  const allRows = (await db.select().from(omnisendCampaigns)) as OmnisendCampaign[];
  const syncedAt = allRows.reduce<Date | null>((acc, r) => {
    const t = r.syncedAt ? new Date(r.syncedAt) : null;
    return t && (!acc || t > acc) ? t : acc;
  }, null);
  return {
    campaigns: rows.map(toCampaignView),
    totals: aggregateCampaigns(allRows),
    syncedAt,
  };
}
```

- [ ] **Step 2: Create the presentational server component `src/components/connections/campaigns-panel.tsx`.** Use the existing `Card*` exports and `format` helpers; render an empty state when nothing has synced yet. Use only `Ri*` icons already present in the repo (`RiMailLine` is used in `omnisend-panel.tsx`):

```typescript
import { RiMailLine } from "@/lib/icons/remix-shim";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatNumber, formatPercent, formatCurrency, formatRelative, formatDate } from "@/lib/format";
import type { CampaignView, CampaignAggregates } from "@/lib/omnisend/campaign-stats";

export function CampaignsPanel({
  campaigns,
  totals,
  syncedAt,
}: {
  campaigns: CampaignView[];
  totals: CampaignAggregates;
  syncedAt: Date | string | null;
}) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <RiMailLine className="size-4" /> Recent Omnisend campaigns
        </CardTitle>
        <CardDescription>
          Account-level send / open / click aggregates from Omnisend (read-only). Per-contact
          engagement is not exposed by the Omnisend API.
          {syncedAt ? <> Synced {formatRelative(syncedAt)}.</> : null}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {campaigns.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No campaigns synced yet — they refresh on the next scheduled sync once an Omnisend API
            key is set.
          </p>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Sent" value={formatNumber(totals.sent)} />
              <Stat label="Open rate" value={formatPercent(totals.openRate, 1)} />
              <Stat label="Click rate" value={formatPercent(totals.clickRate, 1)} />
              <Stat label="Revenue" value={formatCurrency(totals.revenue)} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Campaign</th>
                    <th className="py-2 pr-3 font-medium">Sent</th>
                    <th className="py-2 pr-3 font-medium">Sent #</th>
                    <th className="py-2 pr-3 font-medium">Open</th>
                    <th className="py-2 pr-3 font-medium">Click</th>
                    <th className="py-2 font-medium">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <span className="font-medium">{c.name ?? c.id}</span>
                        {c.status ? (
                          <span className="ml-2 text-xs text-muted-foreground">{c.status}</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-muted-foreground">{formatDate(c.sendDate)}</td>
                      <td className="py-2 pr-3">{formatNumber(c.sent)}</td>
                      <td className="py-2 pr-3">{formatPercent(c.openRate, 1)}</td>
                      <td className="py-2 pr-3">{formatPercent(c.clickRate, 1)}</td>
                      <td className="py-2">{formatCurrency(c.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}
```

- [ ] **Step 3: Render the panel on the Connections page.** Edit `src/app/settings/connections/page.tsx`. Add the imports and fetch, then render `<CampaignsPanel />` below `<ConnectionsPanel />`. New imports:

```typescript
import { getRecentCampaigns } from "@/lib/omnisend/campaigns-read";
import { CampaignsPanel } from "@/components/connections/campaigns-panel";
```

Change the component body so it awaits both reads and renders the panel:

```typescript
export default async function ConnectionsPage() {
  const [infos, campaignData] = await Promise.all([getConnectionInfos(), getRecentCampaigns()]);
  return (
    <div>
      <PageHeader
        title="Connections"
        description="Validate every data source and destination. WooCommerce feeds the CRM with orders and customers; Omnisend receives your segments. The read-only Omnisend connection is used only for safe reads."
      >
        <SyncButton type="full" variant="outline" />
      </PageHeader>
      <ConnectionsPanel initial={infos} />
      <CampaignsPanel
        campaigns={campaignData.campaigns}
        totals={campaignData.totals}
        syncedAt={campaignData.syncedAt}
      />
    </div>
  );
}
```

- [ ] **Step 4: Typecheck and run the test suite:**
```bash
pnpm exec tsc --noEmit && pnpm test
```
Expected: typecheck clean, all tests pass.

- [ ] **Step 5: Commit.**
```bash
git add src/lib/omnisend/campaigns-read.ts src/components/connections/campaigns-panel.tsx src/app/settings/connections/page.tsx
git commit -m "feat(crm): phase 4 — account-level Recent Campaigns panel (§7)

Connections page now shows account-wide sent/open/click/revenue aggregates and
recent campaigns from omnisend_campaigns, via the pure presenters. Read-only,
account-level only (never per-customer); empty state until first sync. Copy
notes that per-contact engagement is not exposed by the Omnisend API.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```
