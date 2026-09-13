/**
 * Public surface of the automation engine, exactly what the single-file
 * engine.ts exported. Package internals stay behind this file.
 */
export type { RecordActionInput, EngineDeps, AdvanceOutcome } from "./deps";
export { rollToWorkingDay } from "./deps";
export { advanceEnrollment } from "./interpreter";
export { resolveRecipient, buildTemplateVars, defaultDeps } from "./effects";
export { triggerCandidates, enrollNew } from "./enroll";
export type { RunResult, EnrollMode } from "./runner";
export {
  shouldEnroll,
  buildCapChecker,
  MAX_ADVANCE_ATTEMPTS,
  advanceBackoffMs,
  recoverBlockedEnrollments,
  runDueAutomations,
  refreshStats,
} from "./runner";
