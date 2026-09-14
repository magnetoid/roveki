/**
 * Public surface of the Medusa sync. Package internals (page iteration,
 * checkpoints, the id map) stay behind this file.
 */
export type { SyncType, EntityStat, SyncResult } from "./shared";
export { orderStatus, amount, address } from "./shared";
export { localIdFor, localIdsFor, externalIdFor, type IdKind } from "./ids";
export { upsertCustomers, upsertCustomerById, syncCustomers } from "./customers";
export { upsertProducts, syncProducts } from "./products";
export { processOrderBatch, upsertOrderById, syncOrders } from "./orders";
export { runSync, isMedusaSyncRunning } from "./runner";
