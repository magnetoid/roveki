import { test, expect, type Page } from "@playwright/test";

/**
 * Smoke: the screens people live in, as a person first sees them.
 *
 * Four checks per screen, each one a failure that unit tests cannot see:
 *
 *   status   the page came back, and nothing it fetched on the way returned
 *            a 5xx — an RSC boundary that dragged server code into the client
 *            fails here, not in tsc;
 *   heading  there is an h1 with words in it — a page that rendered its shell
 *            and lost its content passes every other check;
 *   face     the heading's computed font is Figtree — the app spent three days in
 *            Times because a stylesheet defined a variable as itself, and no
 *            test looked at a pixel;
 *   console  no console error the page does not have a reason for.
 *
 * Deliberately shallow. It does not assert numbers, layouts or copy; the unit
 * suite owns those and would make this brittle. It answers one question: can a
 * person open the app today.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e@roveki.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "e2e-password-1";

/** Routes and a word their heading must contain. Loose on purpose. */
const SCREENS: [path: string, heading: RegExp][] = [
  ["/dashboard", /worth doing|nothing|today/i],
  ["/contacts", /contacts/i],
  ["/orders", /orders/i],
  ["/inbox", /conversations|inbox/i],
  ["/analytics", /analytics/i],
  ["/analytics/sales", /sales/i],
  ["/campaigns", /campaigns/i],
  ["/deals", /deals/i],
  ["/companies", /companies/i],
  ["/segments", /segments/i],
  ["/settings", /settings|project preferences/i],
  ["/admin", /admin/i],
  ["/admin/health", /health/i],
  // Janus, the inside brain: where managers approve, and where an admin sets it up.
  ["/janus", /janus/i],
  ["/admin/janus", /janus/i],
];

/** Console noise a page is allowed: static assets the demo build lacks, and
 *  the dev-only warnings Next prints about preloads. Anything else fails. */
const CONSOLE_ALLOW = [/icon-192|apple-touch-icon|favicon/i, /preloaded using link preload/i, /webpack-hmr|_next\/webpack/i];

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/email/i).fill(EMAIL);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole("button", { name: /continue|sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Watches a page for the two things a visit must not produce. */
function watch(page: Page) {
  const serverErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("response", (r) => {
    if (r.status() >= 500) serverErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // A failed resource logs "Failed to load resource…" with the URL only in
    // the message's location. Without it every 404 reads identically and the
    // failure tells you nothing — which is the one thing a smoke test must not do.
    const where = m.location()?.url ?? "";
    const text = `${m.text()} ${where}`.trim();
    if (CONSOLE_ALLOW.some((re) => re.test(text))) return;
    consoleErrors.push(text.slice(0, 300));
  });
  return { serverErrors, consoleErrors };
}

/**
 * The heading's computed typeface, retried until it settles.
 *
 * `/settings` redirects by role, so a `goto` there lands on one document and
 * is on another a tick later; a bare evaluate loses its execution context
 * mid-navigation. Polling is the honest fix — the question is "what typeface
 * does the reader end up looking at", and that is only answerable once the
 * navigation has finished.
 */
/**
 * Navigate, tolerating a goto that a still-in-flight redirect aborts.
 *
 * `/settings` and friends answer with a server redirect, so the previous test
 * can leave a navigation in flight; the next `goto` then dies with
 * ERR_ABORTED before it has asked the server anything. That is the harness
 * racing itself, not the app — checked by driving the same route alone, where
 * it answers 200. Settle, then try once more.
 */
async function visit(page: Page, path: string) {
  try {
    return await page.goto(path);
  } catch (err) {
    if (!/ERR_ABORTED/.test(String(err))) throw err;
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    return await page.goto(path);
  }
}

async function expectFigtreeHeading(page: Page, path: string) {
  await expect
    .poll(async () => page.locator("h1").first().evaluate((el) => getComputedStyle(el).fontFamily).catch(() => ""), {
      message: `${path} heading typeface`,
      timeout: 15_000,
    })
    .toMatch(/Figtree/);
}

test.describe.configure({ mode: "serial" });

let page: Page;
let watched: ReturnType<typeof watch>;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  watched = watch(page);
  await login(page);
});

test.afterAll(async () => {
  await page.close();
});

test("signs in and lands somewhere that is not the login page", async () => {
  expect(page.url()).not.toMatch(/\/login/);
});

for (const [path, heading] of SCREENS) {
  test(`${path} renders, in Figtree, without errors`, async () => {
    watched.serverErrors.length = 0;
    watched.consoleErrors.length = 0;

    const res = await visit(page, path);
    expect(res, `${path} returned no response`).not.toBeNull();
    expect(res!.status(), `${path} status`).toBeLessThan(400);

    const h1 = page.locator("h1").first();
    await expect(h1, `${path} has a heading`).toBeVisible();
    await expect(h1).toContainText(heading);

    // "Figtree Fallback" is next/font's metric-matched stand-in while the real
    // file loads; either name means the variable resolved. Times means it did not.
    await expectFigtreeHeading(page, path);

    expect(watched.serverErrors, `${path} made a request that returned 5xx`).toEqual([]);
    expect(watched.consoleErrors, `${path} logged a console error`).toEqual([]);
  });
}

test("a contact opens from the list", async () => {
  await page.goto("/contacts");
  const first = page.locator('a[href^="/contacts/"]:not([href="/contacts/duplicates"])').first();
  await expect(first).toBeVisible();
  await first.click();
  await page.waitForURL(/\/contacts\/.+/);
  await expect(page.locator("h1").first()).toBeVisible();
  expect(watched.serverErrors).toEqual([]);
});

test("an order opens from the list", async () => {
  await page.goto("/orders");
  const first = page.locator('a[href^="/orders/"]').first();
  await expect(first).toBeVisible();
  await first.click();
  await page.waitForURL(/\/orders\/.+/);
  await expect(page.locator("h1").first()).toBeVisible();
  expect(watched.serverErrors).toEqual([]);
});

test("the draft order editor renders all four of its sections and takes input", async () => {
  // The editor was one 1,125-line component and is now a package of twelve
  // (ADR 0025). The unit tests never render it, so this is the check that the
  // sections still compose: a card missing from the shell would leave the page
  // loading cleanly with a whole part of the form simply absent.
  //
  // Each section is identified by a string that exists ONLY in that section,
  // and is real TEXT — an input placeholder is not text, and getByText does not
  // see one, so a placeholder marker reports every section missing at once.
  // The first version of this test looked for the card TITLES and passed with a
  // whole card deleted — "Notes" and "Delivery" both appear elsewhere on the
  // page — which is the exact failure a guard is supposed to make impossible.
  // Verified by deleting a card and watching this fail.
  await page.goto("/orders/drafts/new");
  const marks: [string, string][] = [
    ["Customer", "Coupon code (applied at checkout)"],
    ["Products", "No items yet"],
    ["Delivery", "Pick delivery now"],
    ["Notes", "Internal note (private)"],
  ];
  for (const [section, mark] of marks) {
    await expect(page.getByText(mark, { exact: false }).first(), `${section} section is missing`).toBeVisible();
  }

  // State still crosses the seams: typing in the Customer card has to reach the
  // shell that owns the field, or the form looks alive and saves nothing.
  const email = page.getByPlaceholder("customer@example.com");
  await email.fill("smoke@roveki.test");
  await expect(email).toHaveValue("smoke@roveki.test");

  // A custom line proves the products card can write back to the shell's lines,
  // and that the footer reads them: Create draft is disabled while there are none.
  await expect(page.getByRole("button", { name: /create draft/i })).toBeDisabled();
  await page.getByRole("button", { name: /custom line/i }).click();
  await expect(page.getByPlaceholder("Item name").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /create draft/i })).toBeEnabled();

  expect(watched.serverErrors).toEqual([]);
});

test("a dialog opened from a menu leaves the page scrollable after it closes", async () => {
  // A menu and a Modal each hold the page still while open. "Send feedback"
  // opens a Modal from inside the user menu, so both locks run at once; a
  // Modal that snapshotted <body>'s inline style used to capture the menu's
  // "hidden" and restore it on close, freezing scroll on every screen after.
  await page.goto("/contacts");
  const overflow = () =>
    page.evaluate(() => [getComputedStyle(document.documentElement).overflowY, getComputedStyle(document.body).overflowY]);
  await expect.poll(overflow, { message: "the page scrolls before the menu opens" }).not.toContain("hidden");

  await page.locator('[data-slot="dropdown-menu-trigger"]').filter({ hasText: /admin/i }).first().click();
  await page.getByRole("menuitem", { name: "Send feedback" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect(dialog).toBeHidden();

  await expect.poll(overflow, { message: "the page scrolls again once the dialog has closed" }).not.toContain("hidden");
  expect(watched.serverErrors).toEqual([]);
});

test("the campaign wizard renders its chrome and the step it is on", async () => {
  // The wizard was one 915-line component and is now seven files: header,
  // footer, dialogs, menu, and two hooks. What it was cut into is the chrome
  // around the stage, so a dropped piece leaves a page that still loads and
  // simply cannot be navigated.
  //
  // The campaigns plugin ships OFF (ADR 0014) and the e2e database turns it on
  // deliberately — see scripts/e2e-plugins.ts. Without that this test would
  // skip, and a test that always skips reads as coverage it is not giving.
  await page.goto("/campaigns");
  const first = page.locator('a[href^="/campaigns/"]').first();
  await expect(first, "the campaigns list has something to open").toBeVisible();
  // A draft's row links straight into the builder — there is no detail page in
  // between, because a draft has nothing to report yet.
  await first.click();
  await page.waitForURL(/\/campaigns\/\d+\/build/);

  // Header, footer and stage, each from a different file now.
  await expect(page.getByText("← Exit"), "wizard header is missing").toBeVisible();
  await expect(page.getByText(/Step \d+ of \d+/), "wizard footer is missing").toBeVisible();
  await expect(page.getByRole("button", { name: /next:|send|schedule/i }).first()).toBeVisible();

  expect(watched.serverErrors).toEqual([]);
});
