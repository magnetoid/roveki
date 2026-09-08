import pkg from "../../../package.json";
import type { ChangelogEntry } from "./types";
import { ENTRIES_0_5 } from "./entries-0.5";
import { ENTRIES_0_4 } from "./entries-0.4";
import { ENTRIES_LEGACY } from "./entries-legacy";

export type { ChangelogEntry };

/** The full changelog, newest first — current minor, then prior minors, then
 * legacy. Split across files (ADR 0018 data-as-code); this is the barrel. */
export const CHANGELOG: ChangelogEntry[] = [...ENTRIES_0_5, ...ENTRIES_0_4, ...ENTRIES_LEGACY];

/** The running build string: package version + short commit sha when on Vercel. */
export function buildVersion(): string {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  return `v${pkg.version}${sha ? ` · ${sha.slice(0, 7)}` : ""}`;
}
