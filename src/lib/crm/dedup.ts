/**
 * Duplicate-account analyzers for the dedup page: company-name variants of the
 * same firm ("Acme Ltd" / "ACME Limited" / "acme ltd.") and staff-user accounts
 * that look like the same person. Companies are derived from
 * customer_contact.company strings, so "merging" companies = normalizing the
 * contacts onto one canonical spelling.
 */
import { getClient } from "@/db";
import { listUsers } from "@/lib/auth/users";

/** Legal suffixes ignored when comparing company names. */
const LEGAL_SUFFIX = /\b(ltd|limited|llc|llp|plc|inc|incorporated|co|company|corp|corporation|gmbh|uk)\b\.?/g;

/** Normalize a company name for duplicate grouping: case, punctuation,
 * whitespace and legal suffixes are ignored. Pure — unit-tested. */
export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(LEGAL_SUFFIX, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface CompanyVariant {
  name: string;
  contacts: number;
  totalSpent: string;
}
export interface CompanyDupGroup {
  key: string;
  variants: CompanyVariant[];
  /** The variant with the most contacts — the sensible canonical spelling. */
  suggested: string;
}

/** Group company spellings that normalize to the same key; ≥2 variants = dup. */
export async function findCompanyDuplicateGroups(): Promise<CompanyDupGroup[]> {
  const client = getClient();
  const { rows } = await client.query(
    `SELECT cc.company AS name,
            count(DISTINCT cc.customer_key)::int AS contacts,
            COALESCE(SUM(cm.total_spent), 0)::text AS "totalSpent"
       FROM customer_contact cc
       LEFT JOIN customer_metrics cm ON cm.customer_key = cc.customer_key
      WHERE cc.company IS NOT NULL AND TRIM(cc.company) <> ''
      GROUP BY cc.company`,
    [],
  );
  const groups = new Map<string, CompanyVariant[]>();
  for (const r of rows as unknown as CompanyVariant[]) {
    const key = normalizeCompanyName(r.name);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: CompanyDupGroup[] = [];
  for (const [key, variants] of groups) {
    if (variants.length < 2) continue;
    const sorted = [...variants].sort((a, b) => b.contacts - a.contacts);
    out.push({ key, variants: sorted, suggested: sorted[0].name });
  }
  // Biggest clusters first (most contacts affected).
  return out.sort((a, b) => sumContacts(b) - sumContacts(a)).slice(0, 100);
}
const sumContacts = (g: CompanyDupGroup) => g.variants.reduce((s, v) => s + v.contacts, 0);

/** Rewrite every contact on `from` to the canonical `to` spelling — and make
 * it PERSIST: a company_canonical row maps the normalized name to the chosen
 * spelling, and the Woo contact upsert applies that map on every sync, so
 * order billing re-importing "ACME Limited" keeps landing as the canonical
 * spelling instead of resurrecting the variant. */
export async function renameCompany(from: string, to: string, userId?: number): Promise<number> {
  if (!from.trim() || !to.trim() || from === to) return 0;
  const client = getClient();
  const { rows } = await client.query(
    `UPDATE customer_contact SET company = $2 WHERE company = $1 RETURNING customer_key`,
    [from, to],
  );
  // Persist the canonical choice for both normalization keys (they're the same
  // inside a dedup group; they differ for a free-form rename).
  const norms = [...new Set([normalizeCompanyName(from), normalizeCompanyName(to)])].filter(Boolean);
  for (const normalized of norms) {
    await client.query(
      `INSERT INTO company_canonical (normalized, canonical, created_by, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (project_id, normalized) DO UPDATE
         SET canonical = excluded.canonical, created_by = excluded.created_by, updated_at = now()`,
      [normalized, to, userId ?? null],
    );
  }
  return rows.length;
}

export interface UserDupGroup {
  reason: "same name" | "same email prefix";
  users: { id: number; name: string | null; email: string; role: string; active: boolean }[];
}

/** Staff accounts that look like one person: identical normalized full name,
 * or identical email local-part on different addresses. Analyzer only — the
 * fix (deactivate one) lives on Settings → Users. */
export async function findUserDuplicateGroups(): Promise<UserDupGroup[]> {
  const users = await listUsers();
  const slim = users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active }));
  const out: UserDupGroup[] = [];
  const seen = new Set<string>();

  const byName = new Map<string, typeof slim>();
  for (const u of slim) {
    const key = (u.name ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!key) continue;
    byName.set(key, [...(byName.get(key) ?? []), u]);
  }
  for (const [key, group] of byName) {
    if (group.length < 2) continue;
    out.push({ reason: "same name", users: group });
    for (const u of group) seen.add(`${key}:${u.id}`);
  }

  const byLocal = new Map<string, typeof slim>();
  for (const u of slim) {
    const key = u.email.split("@")[0].toLowerCase();
    byLocal.set(key, [...(byLocal.get(key) ?? []), u]);
  }
  for (const group of byLocal.values()) {
    if (group.length < 2) continue;
    // Skip if the same cluster was already reported by name.
    const nameKey = (group[0].name ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    if (nameKey && group.every((u) => seen.has(`${nameKey}:${u.id}`))) continue;
    out.push({ reason: "same email prefix", users: group });
  }
  return out;
}
