import pkg from "../../../package.json";
import type { ChangelogEntry } from "./types";
import { ENTRIES_0_5 } from "./entries-0.5";
import { ENTRIES_0_4 } from "./entries-0.4";
import { ENTRIES_LEGACY } from "./entries-legacy";

export type { ChangelogEntry };

/** The full changelog, newest first — current minor, then prior minors, then
 * legacy. Split across files (ADR 0018 data-as-code); this is the barrel. */
export const CHANGELOG: ChangelogEntry[] = [...ENTRIES_0_5, ...ENTRIES_0_4, ...ENTRIES_LEGACY];

/** The running build string: package version + short commit sha when the host supplies one. */
export function buildVersion(): string {
  // Coolify sets SOURCE_COMMIT on the container; GIT_COMMIT_SHA is the generic
  // escape hatch for any other builder.
  const sha = process.env.SOURCE_COMMIT ?? process.env.GIT_COMMIT_SHA;
  return `v${pkg.version}${sha ? ` · ${sha.slice(0, 7)}` : ""}`;
}
