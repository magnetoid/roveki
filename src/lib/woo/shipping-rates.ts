/**
 * The store's own shipping rates, read-only (ADR 0007 — GET only).
 *
 * Why read them at all: a CRM-created order gets no shipping unless we put a
 * shipping line on it, and we deliberately do NOT rate shipping inside the store
 * plugin — a REST request has no cart or session, so cart-dependent methods fatal
 * and an address-less package mis-rates against the Rest-of-World zone. Instead
 * the operator picks one of the store's REAL configured rates and we send that
 * exact amount. The store still owns the prices; the CRM only relays a choice.
 *
 * WooCommerce models this as zones (`/shipping/zones`) each holding methods
 * (`/shipping/zones/{id}/methods`). Zone 0 always exists — "locations not covered
 * by your other zones". A flat-rate cost may be a FORMULA (`10 + 2 * [qty]`)
 * rather than a number; those can't be resolved without a cart, so they're
 * surfaced with no amount and the operator types what they're quoting.
 */
import { wooGet } from "./client";
import { cached } from "@/lib/cache";
import { isWooConfigured } from "@/lib/settings";

export interface StoreShippingRate {
  /** Stable pick key: `${zoneId}:${instanceId}`. */
  key: string;
  /** What the customer would see, e.g. "Standard delivery". */
  label: string;
  /** Which zone it belongs to, for grouping in the picker. */
  zone: string;
  /** flat_rate | free_shipping | local_pickup | … */
  methodId: string;
  /** Resolved cost in major units, or null when it isn't a fixed number
   * (a formula, or a method that has no cost of its own). */
  amount: number | null;
  /** True when the rate is genuinely free (free_shipping / zero cost). */
  free: boolean;
  /** The store's own condition on this rate, when it has one — e.g. free
   * shipping only above a minimum order. Shown in the picker because we CANNOT
   * evaluate it here (no cart): offering "free" on a quote that wouldn't qualify
   * at checkout would undercharge, so the operator has to judge it. */
  condition: string | null;
}

interface WooZone {
  id: number;
  name?: string;
}
interface WooZoneMethod {
  id?: number;
  instance_id?: number;
  title?: string;
  enabled?: boolean;
  method_id?: string;
  method_title?: string;
  settings?: {
    cost?: { value?: string };
    /** free_shipping: "" | "coupon" | "min_amount" | "either" | "both". */
    requires?: { value?: string };
    min_amount?: { value?: string };
    /** flat_rate also carries `class_cost_<id>` entries — see toRates. */
    [k: string]: { value?: string } | undefined;
  };
}

/** Human phrasing of a free-shipping condition, or null when it's unconditional. */
export function rateCondition(m: WooZoneMethod): string | null {
  if (m.method_id !== "free_shipping") return null;
  const requires = (m.settings?.requires?.value ?? "").trim();
  if (!requires) return null;
  const min = (m.settings?.min_amount?.value ?? "").trim();
  if (requires === "coupon") return "needs a coupon";
  if (requires === "min_amount") return min ? `orders over ${min}` : "over a minimum";
  if (requires === "either") return min ? `coupon or over ${min}` : "coupon or minimum";
  if (requires === "both") return min ? `coupon AND over ${min}` : "coupon and minimum";
  return null;
}

/** Page budget — this feeds a picker in the draft editor, not a background job. */
const RATE_BUDGET = { retries: 1, baseDelayMs: 300, timeoutMs: 8_000 };

/** Parse a WooCommerce cost setting. Returns null for a formula or blank — never
 * a guess, because a wrong shipping price becomes a wrong customer charge. */
export function parseRateCost(raw: string | undefined | null): number | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return null; // formulas like "10 + 2 * [qty]"
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Flatten one zone's methods into pickable rates (enabled ones only). */
export function toRates(zone: { id: number; name: string }, methods: WooZoneMethod[]): StoreShippingRate[] {
  return methods
    .filter((m) => m.enabled !== false)
    .map((m) => {
      const instanceId = m.instance_id ?? m.id ?? 0;
      const free = m.method_id === "free_shipping";
      // A flat rate with per-shipping-class costs charges the headline cost PLUS
      // a class cost per product class, which needs the basket to work out. Treat
      // it like a formula — no fixed amount — rather than quoting the headline
      // number as if it were the whole price.
      const hasClassCosts = Object.entries(m.settings ?? {}).some(
        ([k, v]) => k.startsWith("class_cost_") && parseRateCost((v as { value?: string })?.value) !== null,
      );
      const amount = free ? 0 : hasClassCosts ? null : parseRateCost(m.settings?.cost?.value);
      return {
        key: `${zone.id}:${instanceId}`,
        label: (m.title || m.method_title || m.method_id || "Shipping").trim(),
        zone: zone.name,
        methodId: m.method_id ?? "",
        amount,
        free,
        condition: rateCondition(m),
      };
    });
}

/** How long the whole zone walk may take before it gives up. Each zone is a
 * round-trip, so a store with many of them must not turn opening the quote
 * editor into a multi-minute request. */
const WALK_BUDGET_MS = 15_000;

/**
 * Walk the zones, collecting rates, and report whether it got all the way.
 *
 * Split out and clock-injectable so the TRUNCATION path is testable. It was the
 * whole defect — a partial walk that returned like a complete one — and it
 * cannot be reached from a test through the real clock without either a 15-second
 * test or a timing race, which is precisely why it went unnoticed.
 */
export async function collectZoneRates(
  zones: { id: number; name: string }[],
  loadMethods: (zoneId: number) => Promise<WooZoneMethod[]>,
  opts: { budgetMs?: number; now?: () => number } = {},
): Promise<{ rates: StoreShippingRate[]; complete: boolean }> {
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? WALK_BUDGET_MS);
  const rates: StoreShippingRate[] = [];
  for (const zone of zones) {
    if (now() >= deadline) return { rates, complete: false };
    rates.push(...toRates(zone, await loadMethods(zone.id)));
  }
  return { rates, complete: true };
}

/**
 * Every enabled shipping rate the store offers, across all zones. Never throws:
 * an unreachable or unconfigured store yields an empty list, so the picker
 * degrades to "type an amount" instead of blocking the quote (graceful-off).
 */
export async function listStoreShippingRates(): Promise<StoreShippingRate[]> {
  if (!(await isWooConfigured())) return [];
  // Only a SUCCESSFUL read is cached. Caching a failure would freeze the picker
  // empty for ten minutes after one transient blip, quietly pushing every
  // operator to hand-type delivery amounts — the guesswork this exists to remove.
  const hit = await cached<StoreShippingRate[] | null>("woo:shipping-rates", 600, async () => {
    const zonesPage = await wooGet<WooZone>("shipping/zones", { per_page: 100 }, RATE_BUDGET);
    const zones = zonesPage.data ?? [];
    const walk = await collectZoneRates(
      zones.map((z) => ({ id: Number(z.id), name: (z.name ?? "").trim() || "Everywhere else" })),
      async (zoneId) => (await wooGet<WooZoneMethod>(`shipping/zones/${zoneId}/methods`, {}, RATE_BUDGET)).data ?? [],
    );
    // A TRUNCATED walk is not a successful read, and must not be cached.
    //
    // The guard above refuses to cache a thrown error for exactly the right
    // reason — but the deadline `break` walked straight through it, returning a
    // half-filled list as a normal success. The result was pinned for ten
    // minutes for every operator: a picker showing, say, only "Rest of world"
    // with nothing saying the UK zone was missing, while the editor's own copy
    // promises "every rate your store has configured".
    //
    // Worse in the commonest shape: WooCommerce lists zone 0 ("locations not
    // covered by your other zones") first and it usually has no methods, so a
    // break after the first zone cached an EMPTY list — precisely the state the
    // comment above says must never be cached.
    //
    // Throwing hands it to the .catch below, which yields [] this once and
    // leaves the cache untouched, so the next open retries instead of reading a
    // frozen half-answer.
    if (!walk.complete) {
      throw new Error(
        `shipping-rate walk timed out after ${walk.rates.length} rate(s) across ${zones.length} zone(s)`,
      );
    }
    return walk.rates;
  }).catch((err) => {
    console.warn("[shipping-rates] not cached:", err instanceof Error ? err.message : err);
    return null;
  });
  // Graceful-off: the operator can still quote, just without the picklist.
  return hit ?? [];
}
