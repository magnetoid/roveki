/**
 * Public surface of the backup engine, exactly what the single-file core.ts
 * exported. Package internals stay behind this file.
 */
export { BackupError, tableRegistry, archiveChecksum } from "./registry";
export type { Archive } from "./registry";
export { dumpTable } from "./dump";
export { buildArchive } from "./archive";
export type { RunResult } from "./archive";
export { applyArchive, restoreChain, restorePreview, restoreBackup, downloadArchive } from "./restore";
export type { RestorePreview, RestoreResult } from "./restore";
export { auditArchive, runBackupSelfTest, runDueSelfTest } from "./self-test";
export type { ArchiveAuditProblem, SelfTestResult } from "./self-test";
export { fileStamp, runBackup, pruneOldBackups, sweepAbandonedBackups, runDueBackup } from "./runner";
