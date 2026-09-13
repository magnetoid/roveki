/**
 * Public surface of the WooCommerce sync, exactly what the single-file
 * sync.ts used to export. Package internals (page iteration, checkpoints, the
 * per-entity helpers) stay behind this file.
 */
export type { SyncType, EntityStat, SyncResult } from "./shared";
export { setAllExcept } from "./shared";
export { upsertCustomers, upsertCustomerById } from "./customers";
export { upsertOrderById, PUSH_BACKLOG_DEAD_LETTER_ATTEMPTS, drainPushBacklog, syncOrderDetails, syncOrders } from "./orders";
export { monthWindows, syncContacts } from "./contacts";
export {
  reconcileDeletedOrders,
  markOrderDeletedRemote,
  fullReconcileDue,
  fullReconcileFits,
  reconcileDeletedOrdersFull,
} from "./reconcile";
export { isWooSyncRunning, isSyncRunning } from "./lock";
export { runSync } from "./runner";
