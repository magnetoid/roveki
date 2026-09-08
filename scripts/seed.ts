/**
 * Seed the raw mirror tables with realistic synthetic WooCommerce data so the
 * analytics engine, segments and dashboard can be built/demoed without a live
 * store. Deterministic (fixed PRNG seed) so re-running yields the same dataset.
 *
 * Run with: pnpm seed
 */
import { getDb, closeDb, type DB } from "@/db";

/**
 * SAFETY GATE: this script WIPES the woo mirror + computed analytics before
 * inserting synthetic data. `tsx --env-file-if-exists=.env.local` loads
 * DATABASE_URL, so a plain `pnpm seed` on a configured machine would hit the
 * HOSTED database — refuse unless that is explicitly requested.
 * To seed local PGlite: unset DATABASE_URL (or run without .env.local).
 * To really seed a remote DB: pnpm seed -- --force-remote
 */
if (process.env.DATABASE_URL && !process.argv.includes("--force-remote")) {
  console.error(
    "✗ Refusing to seed: DATABASE_URL is set, so this would WIPE the hosted database.\n" +
      "  Seed is for local demo data. If you truly want to seed the remote DB, run:\n" +
      "    pnpm seed -- --force-remote",
  );
  process.exit(1);
}
import {
  wooCategories,
  wooProducts,
  wooProductCategories,
  wooCustomers,
  wooOrders,
  wooOrderItems,
  syncState,
  syncRuns,
  segments,
  segmentMembers,
  customerMetrics,
  customerProductStats,
  productReplenishment,
  cohortRetention,
  productAffinity,
} from "@/db/schema";

const CUSTOMERS = 600;
const DAY = 86_400_000;
const NOW = Date.now();

let db: DB;

/* Deterministic PRNG */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20240622);
const randInt = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
const money = (n: number) => n.toFixed(2);

async function chunkedInsert<T>(table: Parameters<typeof db.insert>[0], rows: T[], size = 400) {
  for (let i = 0; i < rows.length; i += size) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.insert(table).values(rows.slice(i, i + size) as any);
  }
}

async function clearAll() {
  // Order matters only loosely (no FKs); clear computed + raw + segments.
  for (const t of [
    segmentMembers,
    segments,
    customerProductStats,
    customerMetrics,
    productReplenishment,
    cohortRetention,
    productAffinity,
    wooOrderItems,
    wooOrders,
    wooProductCategories,
    wooProducts,
    wooCategories,
    wooCustomers,
    syncState,
  ]) {
    await db.delete(t);
  }
}

async function main() {
  db = await getDb();
  console.log("clearing existing data…");
  await clearAll();

  /* Categories */
  const categoryNames = ["Cleansers", "Moisturizers", "Serums", "Sunscreen", "Masks", "Supplements"];
  const categories = categoryNames.map((name, i) => ({
    id: i + 1,
    name,
    slug: name.toLowerCase(),
    parent: 0,
    count: 0,
    raw: {},
  }));
  await chunkedInsert(wooCategories, categories);

  /* Products — some flagged as fast-cycling consumables. */
  const products: {
    id: number;
    name: string;
    sku: string;
    price: number;
    categoryId: number;
    cycle: number; // typical replenishment days
  }[] = [];
  let pid = 1000;
  const adjectives = ["Gentle", "Hydra", "Vitamin C", "Retinol", "Daily", "Repair", "Calm", "Glow", "Pure", "Bright"];
  for (let c = 0; c < categories.length; c++) {
    const perCat = randInt(4, 6);
    for (let k = 0; k < perCat; k++) {
      pid += 1;
      const name = `${pick(adjectives)} ${categoryNames[c].replace(/s$/, "")}`;
      // Consumables (cleansers, sunscreen, supplements) cycle faster.
      const fast = [1, 4, 6].includes(c + 1);
      products.push({
        id: pid,
        name,
        sku: `SKU-${pid}`,
        price: randInt(12, 120),
        categoryId: c + 1,
        cycle: fast ? randInt(28, 50) : randInt(70, 160),
      });
    }
  }
  await chunkedInsert(
    wooProducts,
    products.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.name.toLowerCase().replace(/\s+/g, "-"),
      sku: p.sku,
      type: "simple",
      status: "publish",
      price: money(p.price),
      regularPrice: money(p.price),
      totalSales: 0,
      dateCreated: new Date(NOW - 800 * DAY),
      dateModified: new Date(NOW - 800 * DAY),
      raw: {},
    })),
  );
  await chunkedInsert(
    wooProductCategories,
    products.map((p) => ({ productId: p.id, categoryId: p.categoryId })),
  );

  /* Customers + orders */
  type Profile = { orders: [number, number]; cycle: [number, number] };
  const profiles: { p: Profile; w: number }[] = [
    { p: { orders: [1, 1], cycle: [0, 0] }, w: 40 }, // one-time
    { p: { orders: [2, 3], cycle: [45, 160] }, w: 32 }, // occasional
    { p: { orders: [4, 8], cycle: [30, 90] }, w: 22 }, // regular
    { p: { orders: [9, 22], cycle: [18, 55] }, w: 6 }, // vip
  ];
  const weightedProfile = (): Profile => {
    const total = profiles.reduce((s, x) => s + x.w, 0);
    let r = rnd() * total;
    for (const x of profiles) {
      if ((r -= x.w) <= 0) return x.p;
    }
    return profiles[0].p;
  };

  const customerRows: (typeof wooCustomers.$inferInsert)[] = [];
  const orderRows: (typeof wooOrders.$inferInsert)[] = [];
  const itemRows: (typeof wooOrderItems.$inferInsert)[] = [];
  let orderId = 50000;
  let itemId = 900000;
  let registeredId = 1;

  for (let i = 0; i < CUSTOMERS; i++) {
    const profile = weightedProfile();
    const firstName = pick(["Ana", "Marko", "Iva", "Luka", "Sara", "Petar", "Maja", "Nina", "Filip", "Tara"]);
    const lastName = pick(["Kovac", "Novak", "Horvat", "Jovic", "Babic", "Maric", "Knez", "Vidic"]);
    const email = `${firstName}.${lastName}.${i}@example.com`.toLowerCase();
    const isRegistered = rnd() < 0.6;
    let customerId = 0;
    if (isRegistered) {
      customerId = registeredId++;
      customerRows.push({
        id: customerId,
        email,
        emailNormalized: email,
        firstName,
        lastName,
        username: email.split("@")[0],
        isPayingCustomer: true,
        ordersCount: 0,
        totalSpent: "0",
        dateCreated: new Date(NOW - randInt(60, 760) * DAY),
        dateModified: new Date(NOW - randInt(0, 60) * DAY),
        raw: {},
      });
    }

    const nOrders = randInt(profile.orders[0], profile.orders[1]);
    const cycleBase = profile.cycle[1] > 0 ? randInt(profile.cycle[0], profile.cycle[1]) : 0;
    // Favorite consumable this customer rebuys (drives replenishment cycles).
    const favorite = pick(products);

    let cursor = NOW - randInt(30, 720) * DAY;
    for (let o = 0; o < nOrders; o++) {
      if (cursor > NOW) break;
      orderId += 1;
      const created = new Date(cursor);

      // Build line items: favorite + 0..3 extras.
      const chosen = new Map<number, number>(); // productId -> qty
      chosen.set(favorite.id, randInt(1, 2));
      const extras = randInt(0, 3);
      for (let e = 0; e < extras; e++) {
        const p = pick(products);
        chosen.set(p.id, (chosen.get(p.id) ?? 0) + 1);
      }

      let total = 0;
      for (const [productId, qty] of chosen) {
        const prod = products.find((p) => p.id === productId)!;
        const lineTotal = prod.price * qty;
        total += lineTotal;
        itemId += 1;
        itemRows.push({
          id: itemId,
          orderId,
          productId,
          variationId: 0,
          name: prod.name,
          sku: prod.sku,
          quantity: qty,
          subtotal: money(lineTotal),
          total: money(lineTotal),
        });
      }

      const roll = rnd();
      const status = roll < 0.9 ? "completed" : roll < 0.97 ? "processing" : roll < 0.99 ? "cancelled" : "refunded";

      orderRows.push({
        id: orderId,
        number: String(orderId),
        status,
        currency: "EUR",
        total: money(total),
        totalTax: "0",
        discountTotal: "0",
        customerId,
        email,
        emailNormalized: email,
        firstName,
        lastName,
        dateCreated: created,
        datePaid: status === "completed" || status === "processing" ? created : null,
        dateCompleted: status === "completed" ? new Date(cursor + 3600_000) : null,
        dateModified: created,
        itemsCount: chosen.size,
        raw: {},
      });

      const jitter = 0.6 + rnd() * 0.8;
      cursor += (cycleBase || randInt(40, 120)) * DAY * jitter;
    }
  }

  console.log(
    `inserting ${customerRows.length} customers, ${orderRows.length} orders, ${itemRows.length} items…`,
  );
  await chunkedInsert(wooCustomers, customerRows);
  await chunkedInsert(wooOrders, orderRows);
  await chunkedInsert(wooOrderItems, itemRows);

  /* Sync bookkeeping */
  const now = new Date();
  for (const entity of ["categories", "products", "customers", "orders"]) {
    await db.insert(syncState).values({
      entity,
      lastModified: now,
      lastSyncedAt: now,
      totalSynced:
        entity === "orders"
          ? orderRows.length
          : entity === "customers"
            ? customerRows.length
            : entity === "products"
              ? products.length
              : categories.length,
    });
  }
  await db.insert(syncRuns).values({
    type: "full",
    status: "success",
    trigger: "manual",
    finishedAt: now,
    durationMs: 0,
    stats: { seeded: true, orders: orderRows.length, customers: customerRows.length },
  });

  console.log("✓ seed complete");
  await closeDb();
}

main().catch((err) => {
  console.error("✗ seed failed:", err);
  process.exit(1);
});
