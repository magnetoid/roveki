/**
 * Display formatting helpers.
 *
 * Locale, timezone and currency are pinned to ONE set of app-wide defaults
 * rather than left to each caller or each browser, for two reasons. The
 * server renders in UTC and every browser in its own zone, so an unpinned
 * Intl format produces different text on the two sides of hydration (the
 * recurring React #418 mismatch). And the store has one currency and one
 * working timezone, which the project preferences already record — a
 * formatter that ignored them would print pounds for a euro store, which is
 * exactly what happened before this module owned the defaults.
 *
 * Set per request on the server (root layout) and per render on the client
 * (FormatDefaultsProvider), both from the same source. A parent renders before
 * its children, so the values are in place before any formatter below runs.
 * Single value / single active tenant (ADR 0023); revisit with request-scoped
 * storage if a second tenant is ever onboarded.
 */

export interface FormatDefaults {
  /** BCP 47 tag for number and date shapes. */
  locale: string;
  /** IANA zone every date is displayed in — the store's working zone. */
  timeZone: string;
  /** ISO 4217 code used when a caller does not pass one. */
  currency: string;
  /** Project setting "Show pennies". */
  showPennies: boolean;
}

const defaults: FormatDefaults = {
  locale: "en-GB",
  timeZone: "Europe/London",
  currency: "GBP",
  showPennies: true,
};

export function setFormatDefaults(next: Partial<FormatDefaults>): void {
  if (next.locale) defaults.locale = next.locale;
  if (next.timeZone) defaults.timeZone = next.timeZone;
  if (next.currency) defaults.currency = next.currency.toUpperCase();
  if (next.showPennies != null) defaults.showPennies = next.showPennies;
}

/** @deprecated use setFormatDefaults({ showPennies }) — kept for callers that only know about pennies. */
export function setMoneyDecimals(showPennies: boolean): void {
  setFormatDefaults({ showPennies });
}

export const appLocale = (): string => defaults.locale;
export const appTimeZone = (): string => defaults.timeZone;
export const appCurrency = (): string => defaults.currency;

/**
 * Intl formatters are expensive to construct, so the fixed ones below are
 * memoised — but keyed on the current locale and zone, because the defaults
 * can change between requests and a formatter built once at module load
 * would keep the first request's zone forever.
 */
const fmtCache = new Map<string, Intl.DateTimeFormat | Intl.RelativeTimeFormat>();
function memo<T extends Intl.DateTimeFormat | Intl.RelativeTimeFormat>(key: string, build: () => T): T {
  const k = `${defaults.locale}|${defaults.timeZone}|${key}`;
  let f = fmtCache.get(k) as T | undefined;
  if (!f) {
    f = build();
    fmtCache.set(k, f);
  }
  return f;
}

export function toNumber(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = typeof value === "string" ? Number(value) : value;
  return Number.isFinite(n) ? n : null;
}

/**
 * The symbol for a currency code — "£" for GBP, "$" for USD, "€" for EUR.
 *
 * Needed wherever money is described in PROSE rather than formatted by Intl:
 * the AI Insights system prompt tells the model how to write amounts, and it
 * hardcoded "£" while the store's currency defaults to USD. Falls back to the
 * code itself for anything Intl doesn't recognise, which is honest — "USD 1,200"
 * is readable, "£1,200" for dollars is simply wrong.
 */
export function currencySymbol(currency = defaults.currency): string {
  try {
    const parts = new Intl.NumberFormat(defaults.locale, {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}

export function formatCurrency(
  value: number | string | null | undefined,
  currency: string = defaults.currency,
  // Defaults to the app-wide "Show pennies" setting; callers that pass an
  // explicit value (e.g. 0 for chart axes) keep full control. Intl clamps the
  // minimum to the maximum, so 0 yields whole amounts without a range error.
  maximumFractionDigits: number = defaults.showPennies ? 2 : 0,
): string {
  const n = toNumber(value);
  if (n == null) return "—";
  return new Intl.NumberFormat(defaults.locale, {
    style: "currency",
    currency,
    maximumFractionDigits,
  }).format(n);
}

export function formatNumber(value: number | string | null | undefined): string {
  const n = toNumber(value);
  if (n == null) return "—";
  return new Intl.NumberFormat(defaults.locale).format(n);
}

export function formatPercent(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat(defaults.locale, {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return memo("date", () => new Intl.DateTimeFormat(defaults.locale, { dateStyle: "medium", timeZone: defaults.timeZone })).format(d);
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return memo("datetime", () =>
    new Intl.DateTimeFormat(defaults.locale, { dateStyle: "medium", timeStyle: "short", timeZone: defaults.timeZone }),
  ).format(d);
}

/** Contact display name: "First Last", falling back to email, then the
 * customer key. Callers without an email simply omit it (name → key). */
export function contactDisplayName(
  c: { firstName?: string | null; lastName?: string | null; email?: string | null },
  fallbackKey: string,
): string {
  return `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || c.email || fallbackKey;
}

/** Avatar initials: first + last word ("Jane van Dam" → "JD"); a single word
 * gives its first two letters. `empty` renders when there's no usable name. */
/** Upper-case the first letter of a string, leaving the rest untouched. */
export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function initials(name: string | null | undefined, empty = "?"): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return empty;
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Calendar-day bucket key for grouping timelines by day. */
export const dayKey = (d: string | Date): string => new Date(d).toDateString();

/** "Today" / "Yesterday" / a formatted date — for day dividers in feeds. */
export function dayLabel(d: string | Date): string {
  const day = new Date(d);
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const dd = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const diff = Math.round((t0 - dd) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return formatDate(day);
}

/** Human-readable byte size ("512 B" / "1.4 KB" / "3.2 MB"). `empty` renders
 * for null/0; `kbDigits` sets the KB decimal places (MB always shows one). */
export function formatBytes(
  n: number | null,
  opts: { empty?: string; kbDigits?: number } = {},
): string {
  const { empty = "—", kbDigits = 1 } = opts;
  if (!n) return empty;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(kbDigits)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDays(value: number | string | null | undefined): string {
  const n = toNumber(value);
  if (n == null) return "—";
  return `${Math.round(n)}d`;
}

const rtf = () => memo("rtf", () => new Intl.RelativeTimeFormat(defaults.locale, { numeric: "auto" }));

export function formatRelative(value: string | Date | null | undefined): string {
  if (!value) return "never";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  const seconds = (d.getTime() - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
    ["second", 1],
  ];
  for (const [unit, secs] of units) {
    if (Math.abs(seconds) >= secs || unit === "second") {
      return rtf().format(Math.round(seconds / secs), unit);
    }
  }
  return "just now";
}

// Store-day and clock formatters for `listTimestamp`. Pinned to the store zone
// for the same reason every other formatter here is: the server renders in UTC
// and the browser in its own zone, and an unpinned "today" would disagree
// across hydration for any message sent near midnight. en-CA for the day key
// is deliberate — it is the locale whose short date is ISO yyyy-MM-dd.
const storeDayFmt = () =>
  memo("storeDay", () => new Intl.DateTimeFormat("en-CA", { timeZone: defaults.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }));
const clockFmt = () =>
  memo("clock", () => new Intl.DateTimeFormat(defaults.locale, { timeZone: defaults.timeZone, hour: "2-digit", minute: "2-digit", hour12: false }));
const weekdayFmt = () => memo("weekday", () => new Intl.DateTimeFormat(defaults.locale, { timeZone: defaults.timeZone, weekday: "short" }));

/**
 * Absolute list stamp: "14:05" today, "Wed" within the last week, a date beyond.
 *
 * `formatRelative` is the right answer for one timestamp in isolation, but an
 * inbox is read as a COLUMN: "3 hours ago" above "5 hours ago" above "yesterday"
 * gives the eye nothing to align on, while 14:05 / 09:12 / Wed does. Same reason
 * mail clients have always shown the clock rather than the elapsed time.
 *
 * Computed against the current day, so a rendered stamp needs
 * `suppressHydrationWarning` exactly like `formatRelative` does.
 */
export function listTimestamp(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  const today = storeDayFmt().format(new Date());
  const day = storeDayFmt().format(d);
  if (day === today) return clockFmt().format(d);
  // Difference in whole store-days, via the YYYY-MM-DD strings the formatter
  // already produced — no local-zone arithmetic to drift between the two renders.
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  if (diff >= 1 && diff < 7) return weekdayFmt().format(d);
  return formatDate(d);
}
