/**
 * Project (organisation-level) preferences — company identity, regional/format
 * settings, fiscal year and business hours. Stored as a single JSON row in the
 * `settings` table under the `project_preferences` key (same pattern as
 * credentials). Admin-managed at /settings/project. Defaults are tuned for a
 * UK B2B distributor.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { CUSTOMER_TYPE_VALUES } from "@/lib/crm/constants";

const KEY = "project_preferences";

/** Normalise one custom customer-type label: trimmed, length-capped, and never a
 * duplicate of a built-in type (case-insensitive). Returns null if unusable. */
function cleanCustomerType(raw: string): string | null {
  const t = raw.trim().replace(/\s+/g, " ").slice(0, 40);
  if (!t) return null;
  if (CUSTOMER_TYPE_VALUES.some((b) => b.toLowerCase() === t.toLowerCase())) return null;
  return t;
}

export interface ProjectPreferences {
  // --- Organisation identity ---
  companyName: string;
  legalName: string;
  supportEmail: string;
  supportPhone: string;
  websiteUrl: string;
  address: string;
  vatNumber: string;
  companyNumber: string;
  // --- Regional & format ---
  currency: string; // ISO 4217 display currency, e.g. "GBP"
  moneyDecimals: boolean; // show pennies in money values (false = whole numbers, app-wide)
  timezone: string; // IANA, e.g. "Europe/London"
  dateFormat: string; // date-fns pattern
  weekStartsOn: 0 | 1; // 0 = Sunday, 1 = Monday
  vatRate: number; // default VAT % (prices are ex-VAT)
  // --- Fiscal ---
  fiscalYearStartMonth: number; // 1–12
  // --- Business hours / working days ---
  workingDays: number[]; // 0–6, 0 = Sunday
  businessHoursStart: string; // "HH:mm"
  businessHoursEnd: string; // "HH:mm"
  /** Automation quiet hours — no automated sends inside this wall-clock window
   * (project timezone; may wrap midnight). Due sends defer to the window end. */
  quietHours: { enabled: boolean; start: string; end: string };
  /** Automation frequency cap — at most `maxSends` automated messages per
   * customer in any rolling `periodDays` window, across ALL automations.
   * Capped sends are skipped (the flow continues), never delayed. */
  frequencyCap: { enabled: boolean; maxSends: number; periodDays: number };
  // --- CRM defaults ---
  defaultTaskDueDays: number; // default due window for new follow-up tasks
  senderName: string; // display "from" name for outbound messages
  /** Extra practitioner/customer types the team added on top of the built-in
   * CUSTOMER_TYPES (e.g. "pharmacy", "spa"). Admin-extendable from the contact
   * type dropdown's "Add another…". */
  customCustomerTypes: string[];
}

export const DEFAULT_PROJECT_PREFERENCES: ProjectPreferences = {
  companyName: "Roveki CRM",
  legalName: "",
  supportEmail: "",
  supportPhone: "",
  websiteUrl: "",
  address: "",
  vatNumber: "",
  companyNumber: "",
  currency: "GBP",
  moneyDecimals: true,
  timezone: "Europe/London",
  dateFormat: "dd/MM/yyyy",
  weekStartsOn: 1,
  vatRate: 20,
  fiscalYearStartMonth: 4, // UK tax year starts in April
  workingDays: [1, 2, 3, 4, 5],
  businessHoursStart: "09:00",
  businessHoursEnd: "17:30",
  quietHours: { enabled: false, start: "21:00", end: "08:00" },
  frequencyCap: { enabled: false, maxSends: 3, periodDays: 7 },
  defaultTaskDueDays: 3,
  senderName: "Roveki CRM",
  customCustomerTypes: [],
};

/**
 * In-process memo, same shape as the credentials blob's in settings/core.ts.
 * The root layout reads preferences on EVERY request (currency, timezone,
 * pennies, company name) and a dozen pages read them again, so without this
 * one row was fetched several times per page view. 60 seconds bounds how stale
 * another instance can be; the writer below clears its own copy immediately.
 * Off in tests, which seed rows between calls and must see them.
 */
let memo: ProjectPreferences | null = null;
let memoAt = 0;
const MEMO_TTL_MS = 60_000;
const testMode = () => Boolean(process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT);

export async function getProjectPreferences(): Promise<ProjectPreferences> {
  if (memo && !testMode() && Date.now() - memoAt < MEMO_TTL_MS) return { ...memo };
  const db = await getDb();
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  const stored = (row?.value as Partial<ProjectPreferences> | undefined) ?? {};
  // Read straight through. A read-time scrubber used to rewrite a set of
  // pre-rename store names to the current one; it is gone because the name it
  // was guarding against is gone from the only database it applies to, and a
  // company name the admin typed should never be silently rewritten on read.
  memo = { ...DEFAULT_PROJECT_PREFERENCES, ...stored };
  memoAt = Date.now();
  return { ...memo }; // a copy: a caller that mutates its result must not edit the memo
}

/** Merge & upsert a partial update; returns the full saved preferences. */
export async function saveProjectPreferences(patch: Partial<ProjectPreferences>): Promise<ProjectPreferences> {
  const current = await getProjectPreferences();
  const next = sanitize({ ...current, ...patch });
  const db = await getDb();
  await db
    .insert(settings)
    .values({ key: KEY, value: next, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
  memo = null; // this instance sees the save at once; others within the TTL
  return next;
}

/** Clamp/normalise numeric + enum fields so a bad payload can't corrupt config. */
function sanitize(p: ProjectPreferences): ProjectPreferences {
  const month = Math.min(12, Math.max(1, Math.round(p.fiscalYearStartMonth || 1)));
  const days = Array.from(new Set((p.workingDays ?? []).filter((d) => d >= 0 && d <= 6))).sort();
  // Quiet hours: both bounds must be valid HH:mm and distinct — a start-equals-end
  // window would mean "never allowed" and starve every automated send forever.
  const hm = /^([01]?\d|2[0-3]):[0-5]\d$/;
  const q = p.quietHours ?? DEFAULT_PROJECT_PREFERENCES.quietHours;
  const quietValid = hm.test(q.start) && hm.test(q.end) && q.start !== q.end;
  const fc = p.frequencyCap ?? DEFAULT_PROJECT_PREFERENCES.frequencyCap;
  return {
    ...p,
    weekStartsOn: p.weekStartsOn === 0 ? 0 : 1,
    vatRate: Math.min(100, Math.max(0, Number(p.vatRate) || 0)),
    fiscalYearStartMonth: month,
    workingDays: days.length ? days : [1, 2, 3, 4, 5],
    quietHours: quietValid
      ? { enabled: q.enabled === true, start: q.start, end: q.end }
      : { ...DEFAULT_PROJECT_PREFERENCES.quietHours, enabled: false },
    frequencyCap: {
      enabled: fc.enabled === true,
      maxSends: Math.min(20, Math.max(1, Math.round(Number(fc.maxSends) || 3))),
      periodDays: Math.min(90, Math.max(1, Math.round(Number(fc.periodDays) || 7))),
    },
    defaultTaskDueDays: Math.max(0, Math.round(Number(p.defaultTaskDueDays) || 0)),
    currency: (p.currency || "GBP").toUpperCase().slice(0, 3),
    moneyDecimals: p.moneyDecimals !== false,
    // Dedupe (case-insensitive), drop built-ins/blanks, cap the list so a runaway
    // client can't bloat the settings row.
    customCustomerTypes: dedupeCustomerTypes(p.customCustomerTypes ?? []).slice(0, 50),
  };
}

/** Case-insensitive de-dupe of custom customer types, keeping first spelling. */
function dedupeCustomerTypes(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const t = cleanCustomerType(String(raw));
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** The team's custom practitioner/customer types (on top of the built-ins). */
export async function getCustomCustomerTypes(): Promise<string[]> {
  return (await getProjectPreferences()).customCustomerTypes ?? [];
}

/** Register a new custom customer type (idempotent). Returns the canonical stored
 * label to save on the contact — an existing custom type (case-insensitive) or a
 * built-in returns that exact value; an unusable label returns null. */
export async function registerCustomerType(raw: string): Promise<string | null> {
  const trimmed = raw.trim().replace(/\s+/g, " ").slice(0, 40);
  if (!trimmed) return null;
  // Already a built-in? Return the built-in spelling; nothing to store.
  const builtIn = CUSTOMER_TYPE_VALUES.find((b) => b.toLowerCase() === trimmed.toLowerCase());
  if (builtIn) return builtIn;
  const cleaned = cleanCustomerType(trimmed);
  if (!cleaned) return null;
  const current = await getCustomCustomerTypes();
  const existing = current.find((c) => c.toLowerCase() === cleaned.toLowerCase());
  if (existing) return existing; // idempotent — reuse the stored spelling
  await saveProjectPreferences({ customCustomerTypes: [...current, cleaned] });
  return cleaned;
}
