/**
 * @deprecated import location kept as a permanent shim — the operating manual is
 * now content under ./help/, alongside the articles that render it. Nothing else
 * changes; `segmentPlay()` and `PLAYS` behave exactly as before.
 *
 * Moved because ADR 0025 §2 freezes the src/lib ROOT to the kernel, and because
 * the manual had been unreachable since /playbook was removed — its CONCEPTS,
 * WORKFLOW, AUTOMATION_RECIPES, CHANNELS, ACCOUNT_TYPES and TIPS reached nobody.
 */
export * from "./help/playbook";
